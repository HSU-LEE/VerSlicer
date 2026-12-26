// Files in and out: models, projects, sliced files, handy models.
import { S, download, hasModel } from '../state.js';
import { t } from '../i18n.js';
import { prefs } from '../store.js';
import { boxOf, everything, place, select } from './actions.js';
import { emit, question } from './bus.js';
import { about3mf } from './archive.js';
import { EngineError, dataUrl, engine } from './engine.js';
import { clean, place as step } from './history.js';
import { change, friendly, inTurn, isDead, readConfig, readPresets } from './queue.js';
import { pref } from './prefs.js';
import { loadVendor, syncPrinter, syncSlot } from './presets.js';
import { applyPurpose, forgetPurpose } from './purpose.js';
import { remember } from './recent.js';
import { scene } from './scene.js';
import { forgetSession, saveNow, saveSoon } from './session.js';
import { result, sendThumbnail } from './slicing.js';

export const KINDS = /\.(stl|3mf|step|stp|obj|amf|drc|svg)$/i;
const say = (level, text, more = {}) => emit('notice', { level, text, ...more });

// ---- opening ------------------------------------------------------------------------------------

/** Before the project on the page goes: 'saveProject' asks { name } whether to save it: 'yes', 'no' or 'cancel'. False: stay. */
export async function mayLeaveProject() {
  if (!S.project.dirty || !S.objects.length) return true;
  const answer = await question('saveProject', { name: S.project.name }, 'cancel');
  return answer === 'yes' ? saveProject() : answer === 'no';
}
/** "Open Project": takes the place of what is on the page, after the question above. */
export async function openProject(file) {
  if (!await mayLeaveProject()) return false;
  file.as = 'project';
  await addFiles([file]);
  return true;
}
/** Adds model files or opens projects, one after the other. Without a printer they wait for one. */
export async function addFiles(files) {
  const list = [], good = [];
  for (const f of files) list.push(...(/\.zip$/i.test(f.name) ? await question('archive', { file: f }) ?? [f] : [f])); // the files chosen in it
  for (const f of list) if (KINDS.test(f.name)) good.push(f); else say('error', t('badFile', { n: f.name }));
  if (!good.length) return;
  S.pending = [...(S.pending ?? []), ...good];
  if (!S.project.name || !S.objects.length) S.project.name = good[0].name;
  emit('state');
  if (S.printerReady) await openPending();
  else if (!S.printer || (S.engineReady && !S.working)) emit('needPrinter'); // also when the last one could not be loaded
}
let opening = null;
/** One after the other, also when more come meanwhile: each has to find room beside those before it. */
export function openPending() {
  if (opening || S.wantRecent || !S.printerReady || !S.pending?.length) return opening; // a kept job goes first
  return (opening = (async () => { try { while (S.printerReady && S.pending?.length) await openFile(S.pending.shift()); } finally { opening = null; } })());
}
const BIG = 20e6; // bytes
/** What the engine and the STEP reader say when there is no model in a file. */
const NOTHING = /^(Loading of a model file failed|no_model_in_file|The supplied file couldn't be read)/;
async function openFile(file) {
  const reading = (on) => { S.busy = on ? t('reading', { n: file.name }) : ''; emit('loading', { name: on ? file.name : null }); emit('state'); };
  reading(true);
  let bytes, project = false, facts = null;
  try { bytes = await file.arrayBuffer(); if (/\.3mf$/i.test(file.name)) facts = await about3mf(bytes); } catch (e) { reading(false); say('error', t('brokenFile', { n: file.name, e: e.message })); return; }
  if (facts && !facts.broken && !file.sample) {
    reading(false);
    // 'project', 'models' or 'cancel'. The second question is for files without settings: only the dialog of the new page answers it.
    file.as ??= await question(facts.config ? 'openProject' : 'openForeign', { name: file.name }, 'models');
    if (file.as === 'cancel') { if (!S.objects.length) S.project.name = ''; emit('state'); return; }
    if (file.as === 'project') await question('opening', { file, facts });
    project = file.as === 'project' && Boolean(facts.config) && facts.from !== 'prusa';
    reading(true);
  }
  if (bytes.byteLength > BIG) await saveNow(); // when the memory is not enough, the new engine must have all that was there
  if (file.as === 'project' && !project && !facts?.broken) await newProject(); // "Open" of a file that is no project of ours: its models alone
  const first = !hasModel(), empty = !S.objects.length;
  const old = new Set(S.objects.map((o) => o.id));
  let left = 0, note = '', problem = null;
  const ok = await change(project ? 'Load Project' : 'Import Object', async () => {
    try {
      if (facts?.broken) throw new EngineError('Loading of a model file failed.'); // the engine would stop at it
      const got = /\.(step|stp)$/i.test(file.name) ? await loadStep(file.name, bytes) : await loadModel(file.name, bytes, project);
      note = got.note ?? '';
      if (!/\.(3mf|amf)$/i.test(file.name)) await nameAfter(file.name, got.ids);
      if (!project) await rightSize(file.name, got.ids);
      if (!first && !project && got.plates === 1) left = await place(got.ids);
    } catch (e) {
      if (isDead(e)) throw e;
      problem = e; // told below, in a box as on the desktop; here everything goes back quietly
      await engine.call('undo'); await engine.call('drop_redo');
      S.es.redo = 0;
      if (project) { await readConfig(); syncPrinter(); syncSlot(); }
      throw new EngineError('canceled', 'canceled');
    }
  }, { risky: true, plates: facts ? 'all' : 'current' }); // only a 3MF can bring settings and plates
  reading(false);
  if (ok) {
    if (empty || project) S.project.name = file.name;
    if (project) { S.results = {}; S.project.handle = await handleOf(file); clean(); remember({ name: file.name, bytes, handle: S.project.handle }); }
    emit('goto', { tab: 'prepare' });
    if (first) scene.fit();
    const added = everything().filter((i) => !old.has(i.object)), box = boxOf(added);
    emit('opened', { name: file.name, added, first, project, file });
    if (left) note = t('leftAside', { n: left });
    if (note) say('info', note);
    else if (box && !project && !file.sized && /\.(stl|obj)$/i.test(file.name) && Math.max(...box.max.map((m, i) => m - box.min[i])) < 5) emit('tooSmall', { added });
  } else if (!S.objects.length) S.project.name = '';
  emit('state');
  if (problem && !await question('importFailed', { error: friendly(problem), empty: NOTHING.test(problem.message) })) say('error', friendly(problem));

  /** The desktop's two questions about the size: metres or inches, and far too large. Inside the action, so that all is one step. */
  async function rightSize(name, ids) {
    const mine = async () => (await engine.call('objects')).objects.filter((o) => ids.includes(o.id));
    const scale = async (o, factor) => { for (const i of o.instances) await engine.call('transform', { object: o.id, instance: i.id, scale: i.scale.map((s) => s * factor) }); };
    const small = (await mine()).filter((o) => o.volume_mm3 < 8), metres = small.some((o) => o.volume_mm3 < 0.008);
    if (small.length) {
      const answer = await question('tooSmall', { name });
      file.sized = answer !== null;
      if (answer === 'yes') for (const o of small) await scale(o, metres ? 1000 : 25.4);
    }
    const area = S.es.printer.area, bed = [0, 1].map((k) => Math.max(...area.map((p) => p[k])) - Math.min(...area.map((p) => p[k])) - 2);
    for (const o of await mine()) {
      const i = o.instances[0], ratio = Math.max(...bed.map((size, k) => (i.max[k] - i.min[k]) / size));
      if (ratio > 10 && (await question('tooLarge', { name, must: ratio > 10_000 }) === 'yes' || ratio > 10_000)) await scale(o, 1 / ratio);
    }
  }
}
/** The program keeps the ending of the file in the names of its models. Inside an action only. */
async function nameAfter(name, ids) {
  const { objects } = await engine.call('objects');
  for (const o of objects) if (ids.includes(o.id)) for (const volume of [undefined, ...(o.volumes.length === 1 ? [o.volumes[0].id] : [])]) await engine.call('rename', { object: o.id, name, ...(volume && { volume }) });
}
/** All solids of a STEP file make one model, placed as in the file. */
async function loadStep(name, bytes) {
  const { readStep } = await import('../step.js').catch(() => { throw new EngineError(navigator.onLine ? 'page_changed' : 'offline'); });
  const parts = await readStep(bytes, { linear: Number(pref('linear_defletion')), angle: Number(pref('angle_defletion')) }), base = name.replace(KINDS, '');
  let into = 0;
  for (const [k, part] of parts.entries()) into = await engine.send('addMesh', { name: part.name || base, positions: part.positions, indices: part.indices, into, last: k === parts.length - 1 });
  if (!into) throw new EngineError('no_model_in_file');
  return { ids: [into], plates: 1 };
}
async function loadModel(name, bytes, project) {
  const load = (as) => { const data = as ? bytes.slice(0) : bytes; return engine.send('load', { name, bytes: data, args: { as_project: as, replace: project } }, [data]); };
  let info = await load(project), note = '';
  if (info.project) {
    const entry = S.printers.find((p) => p.model === info.printer_model);
    if (entry) {
      // Read against another brand's profiles, a project loses its filaments: get the right ones and read it again.
      if (await loadVendor(entry.vendor)) { await engine.call('load_profiles'); info = await load(true); }
      await followProject();
      if (info.pauses) note = t('pauses', { n: info.pauses }); else if (info.plate_settings) note = t('plateOwn');
    } else { // nobody's printer here: go back to the one on the page, and take the models only
      await engine.call('undo'); await engine.call('drop_redo'); await engine.call('snapshot', { name: 'Import Object' });
      info = await load(false);
      note = t('foreignPrinter');
    }
  }
  return { ids: info.ids, plates: info.plates, note };
}
/** After a project's settings are in the engine, move the page to its printer. */
async function followProject() {
  await readConfig(); await readPresets();
  forgetPurpose(); S.slot = 0;
  syncSlot();
  syncPrinter();
  emit('printer');
}

/** The desktop's "Add Handy models": a file of resources/handy_models. */
export async function addHandyModel(name) {
  try {
    const r = await fetch(dataUrl(`data/handy/${name}`));
    if (!r.ok) throw new Error(`HTTP ${r.status}: ${name}`);
    const file = new File([await r.blob()], name);
    file.sample = true;
    await addFiles([file]);
  } catch (e) { say('error', friendly(e)); }
}

/** Fetches a model from a web address, after the question 'download'. False: declined or failed. */
export async function addFrom(address) {
  const url = new URL(address), name = decodeURIComponent(url.pathname.split('/').pop());
  if (!await question('download', { name, host: url.host }, false)) return false;
  try {
    const r = await fetch(url.href);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const file = new File([await r.blob()], name);
    await addFiles([file]);
    return true;
  } catch (e) { say('error', t('brokenFile', { n: name, e: e.message })); return false; }
}

/** Empties the project: one plate, no models, the settings stay. */
export async function newProject() {
  select([]);
  if (await change('New Project', () => engine.call('clear').then(() => true), { config: false, plates: 'all' }) === false) return false;
  S.project = { name: '', dirty: false, handle: null, only: null };
  S.results = {};
  emit('goto', { tab: 'prepare' });
  if (S.purpose !== 'plain') await change('New Project', () => applyPurpose('plain'));
  clean();
  forgetSession();
  emit('state');
  return true;
}

// ---- saving -------------------------------------------------------------------------------------

export const baseName = () => (S.project.name || 'verslicer').replace(KINDS, '').replace(/\.gcode$/i, '');
const plateSuffix = (plate) => (S.plates.length > 1 ? `_${plate + 1}` : '');
async function saving(action) {
  try { await action(); say('regular', t('saved')); return true; } catch (e) { say('error', friendly(e)); return false; }
}
/** The result of a plate for a file; an error without one. */
const made = (plate) => { const r = result(plate); if (r) return r; throw new EngineError('not_sliced', 'not_sliced'); };
const printed = () => prefs.set('lastPrint', { name: baseName(), printer: S.printer.preset, at: Date.now() });

// Where the browser can write files in place (Chrome, Edge), a project keeps its file, as on the desktop; elsewhere it is a download.
const keyOf = (f) => `${f.name}|${f.size}|${f.lastModified}`, handles = new Map();
/** The file on the disk that belongs to a dropped or chosen File: a handle or a promise of one. */
export const keepHandle = (file, handle) => { if (handle) handles.set(keyOf(file), handle); };
async function handleOf(file) {
  const handle = file.handle ?? await Promise.resolve(handles.get(keyOf(file))).catch(() => null);
  handles.clear();
  return handle?.kind === 'file' ? handle : null;
}
const canWrite = () => typeof globalThis.showSaveFilePicker === 'function' && !navigator.webdriver; // nobody answers the system's dialog in a test
const chooseFile = () => globalThis.showSaveFilePicker({ suggestedName: `${baseName()}.3mf`, types: [{ description: '3MF', accept: { 'model/3mf': ['.3mf'] } }] });

/** "Save Project"; as: always asks for the file. False: canceled or failed. */
export async function saveProject({ as = false } = {}) {
  let handle = as ? null : S.project.handle;
  try {
    // First of all, while the click still counts for the browser.
    if (handle && await handle.requestPermission({ mode: 'readwrite' }) !== 'granted') handle = null;
    if (!handle && canWrite()) handle = await chooseFile();
  } catch (e) { if (e.name === 'AbortError') return false; handle = null; }
  try {
    let now;
    const bytes = await inTurn(async () => { now = step(); await sendThumbnail(); return engine.send('exportFile', { command: 'export_3mf', path: '/work/out.3mf', args: { gcode: false } }); });
    if (handle) {
      try { const out = await handle.createWritable(); await out.write(bytes); await out.close(); } catch (e) {
        console.warn(e);
        if (!await question('saveFailed')) say('error', friendly(e));
        return false;
      }
    } else download(bytes, `${baseName()}.3mf`, 'model/3mf');
    S.project.name = handle?.name ?? `${baseName()}.3mf`; S.project.handle = handle;
    clean(now);
    saveSoon(); // the kept job is no longer one to ask about
    remember({ name: S.project.name, bytes, handle });
    say('regular', t('saved'));
    emit('state');
    return true;
  } catch (e) { say('error', friendly(e)); return false; }
}
/** "Export plate sliced file" */
export const exportSliced = (plate = S.plate) => saving(async () => { download(await made(plate).sliced3mf(), `${baseName()}${plateSuffix(plate)}.gcode.3mf`, 'model/3mf'); printed(); });
/** "Export G-code file" */
export const exportGcode = (plate = S.plate) => saving(async () => { const r = made(plate); download(await r.gcode(), r.summary.file_name || `${baseName()}.gcode`, 'text/plain'); printed(); });
export const exportStl = (object) => saving(() => inTurn(async () => download(await engine.send('exportFile', { command: 'export_stl', path: '/work/out.stl', args: { object } }), `${S.objects.find((o) => o.id === object).name.replace(KINDS, '')}.stl`, 'model/stl')));
