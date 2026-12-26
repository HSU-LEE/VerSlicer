// Files in and out: models, projects, sliced files, handy models.
import { S, download, hasModel } from '../state.js';
import { t, tr } from '../i18n.js';
import { prefs } from '../store.js';
import { everything, select } from './actions.js';
import { emit, question } from './bus.js';
import { about3mf, zip } from './archive.js';
import { EngineError, dataUrl, engine } from './engine.js';
import { clean, modelsChanged, place as step } from './history.js';
import { apart, fitSize, geometryOnly, readModel, readTogether, settle, stopReading } from './import.js';
import { GIVE_UP, change, friendly, inTurn, isDead, readConfig, readPresets, settled, startAgain } from './queue.js';
import { pref } from './prefs.js';
import { loadVendor, resetAll, syncPrinter, syncSlot } from './presets.js';
import { applyPurpose, forgetPurpose } from './purpose.js';
import { remember } from './recent.js';
import { scene } from './scene.js';
import { forgetSession, saveNow, saveSoon } from './session.js';
import { openGcode, readPlates } from './sliced.js';
import { allSliced, result, sendThumbnail } from './slicing.js';

export const KINDS = /\.(stl|3mf|step|stp|obj|amf|drc|svg|ply)$/i;
const GCODE = /\.(gcode|g)$/i, THREE_MF = /\.3mf$/i;
const say = (level, text, more = {}) => emit('notice', { level, text, ...more });

// ---- opening ------------------------------------------------------------------------------------

/** Before the project on the page goes (Plater::close_with_confirm). Changed models: 'saveProject' asks { name } whether to save it: 'yes',
 *  'no' or 'cancel'. Then changed presets: 'keepChanges' asks { to: 'new' | 'load', save }: 'keep', 'discard' or 'cancel'. False: stay. */
export async function mayLeaveProject(to = 'load') {
  let answer = 'no';
  if (modelsChanged()) {
    answer = await question('saveProject', { name: S.project.name }, 'cancel');
    if (answer === 'cancel') return false;
    if (answer === 'yes' && !await saveProject()) { if (!pref('save_project_choise')) return false; answer = 'no'; } // a remembered answer goes on without it, as in the program
  }
  if (S.project.only || !S.printerReady || !['print', 'filament', 'printer'].some((scope) => S.es.dirty[scope].changed.length) || (to === 'load' && answer === 'yes')) return true;
  const what = await question('keepChanges', { to, save: answer !== 'yes' }, 'keep');
  if (what === 'discard' && to === 'new') await resetAll();
  return what !== 'cancel';
}
/** "Open Project": takes the place of what is on the page, after the questions above, also when Preferences want its models alone. */
export async function openProject(file) {
  if (THREE_MF.test(file.name)) {
    if (!await mayLeaveProject()) return false;
    const how = pref('project_load_behaviour');
    file.as = how === 'load_geometry_only' ? 'models' : how === 'always_ask' ? await question('projectOrModels', { name: file.name }, 'project') : 'project';
    if (file.as === 'cancel' || (file.as === 'models' && !await newProject({ silent: true }))) return false;
  }
  await addFiles([file]);
  return true;
}
/** Adds model files, opens projects or looks at a G-code file, in the order of Plater::load_files. dropped: onto the window, not chosen in
 *  the dialog. Without a printer they wait for one. */
export async function addFiles(files, { dropped = false } = {}) {
  const known = (f) => KINDS.test(f.name) || /\.zip$/i.test(f.name) || GCODE.test(f.name), all = [...files];
  for (const f of all) if (/\.(usd[acz]?|abc)$/i.test(f.name)) emit('limit', { limit: 'N12' }); else if (!known(f)) say('error', t('badFile', { n: f.name }));
  const codes = all.filter((f) => GCODE.test(f.name)), given = all.filter((f) => known(f) && !GCODE.test(f.name)), list = [];
  if (codes.length && (given.length || codes.length > 1)) { await question('gcodeAlone', { models: given.length > 0 }); return; }
  if (codes.length) { S.pending = [...(S.pending ?? []), codes[0]]; await start(); return; }
  if (S.project.only && given.length && !given.some((f) => THREE_MF.test(f.name))) { await question('previewOnly'); return; }
  if (dropped) given.sort((a, b) => a.name.localeCompare(b.name));
  for (const f of given) if (/\.zip$/i.test(f.name)) { for (const x of await question('archive', { file: f }) ?? []) list.push(Object.assign(x, { unpacked: true })); } else list.push(f); // the files chosen in it
  if (!list.length) return;
  // The first project is asked about, of others only the models come; then the rest, together.
  const projects = list.filter((f) => THREE_MF.test(f.name)), rest = list.filter((f) => !THREE_MF.test(f.name));
  for (const f of projects.slice(1)) f.as ??= 'models';
  const group = { dropped, ask: !projects.length && !rest.some((f) => f.unpacked) };
  for (const f of rest) f.group = group;
  S.pending = [...(S.pending ?? []), ...projects, ...rest];
  if (!dropped && !S.project.only && !S.project.titled && (!S.project.name || !S.objects.length)) S.project.name = (projects[0] ?? rest[0]).name;
  emit('state');
  await start();
}
async function start() {
  if (S.printerReady) await openPending();
  else if (!S.printer || (S.engineReady && !S.working)) emit('needPrinter'); // also when the last one could not be loaded
}
let opening = null;
/** One after the other, also when more come meanwhile: each has to find room beside those before it. */
export function openPending() {
  if (opening || S.wantRecent || !S.printerReady || !S.pending?.length) return opening; // a kept job goes first
  return (opening = (async () => {
    try {
      while (S.printerReady && S.pending?.length) {
        const [file] = S.pending, together = S.pending.filter((f) => f === file || (file.group && f.group === file.group));
        S.pending = S.pending.filter((f) => !together.includes(f));
        if (GCODE.test(file.name)) { if (await mayLeaveProject('new') && await newProject({ silent: true })) await openGcode(file); } else if (THREE_MF.test(file.name)) await open3mf(file); else await openModels(together);
      }
    } finally { opening = null; }
  })());
}
const BIG = 20e6; // bytes
/** What the engine and the STEP reader say when there is no model in a file. */
const NOTHING = /^(Loading of a model file failed|no_model_in_file|The supplied file couldn't be read)/;
/** Shows the name of the file that is read. cancel: called when somebody has enough of waiting. */
const reading = (name, cancel) => { S.busy = name ? t('reading', { n: name }) : ''; emit('loading', { name, cancel }); emit('state'); };
const failure = async (error) => { if (!await question('importFailed', { error: friendly(error), empty: NOTHING.test(error.message) })) say('error', friendly(error)); };
/** What is there now that was not before. */
const added = (old) => everything().filter((i) => !old.has(i.object));

/** Model files that came together: one step of undo. */
async function openModels(files) {
  const { ask = false, dropped = false } = files[0].group ?? {}, first = !hasModel(), old = new Set(S.objects.map((o) => o.id)), problems = [];
  let left = 0, lead = null, enough = false; // lead: the only one that is selected then
  const cancel = () => { enough = true; stopReading(); };
  reading(files[0].name, cancel);
  if (files.reduce((n, f) => n + f.size, 0) > BIG) { await settled(); await saveNow(); } // when the memory is not enough, the new engine must have all that was there
  const ok = await change(`${dropped ? 'Load File' : 'Import Object'}${files.length > 1 ? 's' : ''}: ${files.map((f) => f.name).join(', ')}`, async () => {
    const read = [], clear = async (keep) => { for (const o of (await engine.call('objects')).objects) if (!old.has(o.id) && !keep.includes(o.id)) await engine.call('remove', { object: o.id }); };
    for (const file of files) {
      if (enough) throw GIVE_UP;
      reading(file.name, cancel);
      try { read.push({ file, ...await readModel(file) }); } catch (e) { // the others go on
        if (isDead(e)) throw e;
        if (enough) throw GIVE_UP;
        await clear(read.flatMap((r) => r.ids));
        if (e !== GIVE_UP) problems.push(e);
      }
    }
    const ids = read.flatMap((r) => r.ids);
    if (!ids.length || enough) throw GIVE_UP;
    const how = ask && read.length > 1 ? await question('severalFiles', {}, { one: false, drop: true }) : { one: false, drop: true };
    if (how.one || !how.drop) {
      await clear([]);
      const object = await readTogether(read, how);
      left = await settle([object], files[0].name, { empty: first });
      if (!how.one) [lead] = await apart(object);
      return;
    }
    const placed = first ? read.filter((r) => r.placed).flatMap((r) => r.ids) : []; // these say where they stand
    left = await settle(ids, files[0].name, { empty: first && !placed.length, free: ids.filter((id) => !placed.includes(id)) });
  }, { config: false, risky: true });
  reading(null);
  if (ok) {
    if (!dropped && !S.project.titled && !THREE_MF.test(S.project.name)) Object.assign(S.project, { name: files[0].name, titled: !files[0].sample });
    emit('goto', { tab: 'prepare' });
    if (first) scene.fit();
    emit('opened', { name: files[0].name, added: added(old).filter((i) => !lead || i.object === lead), first, project: false, file: files[0], files });
    if (left) say('info', t('leftAside', { n: left }));
  } else if (!S.objects.length && !S.project.titled) S.project.name = '';
  emit('state');
  for (const e of problems) await failure(e);
}

async function open3mf(file) {
  const first = !hasModel(), old = new Set(S.objects.map((o) => o.id));
  let bytes, facts, enough = false;
  const cancel = () => { enough = true; };
  reading(file.name, cancel);
  try { bytes = await file.arrayBuffer(); facts = await about3mf(bytes); } catch (e) { reading(null); say('error', t('brokenFile', { n: file.name, e: e.message })); return; }
  if (!file.sample && !facts.broken) {
    reading(null);
    file.as ??= await question('openProject', { name: file.name }, 'models'); // 'project', 'models' or 'cancel'
    if (file.as === 'cancel') { if (!S.objects.length && !S.project.only) S.project.name = ''; emit('state'); return; }
    if (file.as === 'project') await question('opening', { file, facts });
    reading(file.name, cancel);
  }
  const whole = file.as === 'project', project = whole && Boolean(facts.config) && facts.from !== 'prusa', sliced = whole && !facts.models && facts.gcodes.length > 0;
  if (bytes.byteLength > BIG) { await settled(); await saveNow(); }
  if ((whole && !project && !facts.broken) || (S.project.only && !whole)) await newProject({ silent: true }); // no settings in it: its models take the place of the project alone
  let info = null, left = 0, problem = null, results = null;
  const ok = !facts.broken && await change(project ? 'Load Project' : 'Import Object', async () => {
    try {
      if (project) info = await loadProject(file, bytes, facts, sliced); else {
        const data = bytes.slice(0);
        info = await engine.send('load', { name: file.name, bytes: data, args: {} }, [data]);
        await geometryOnly(info.ids, facts.from === 'prusa');
        await fitSize(info.ids, file.name);
        if (!first && info.plates === 1) left = await settle(info.ids, file.name, { empty: false });
      }
      if (sliced && !enough) results = await readPlates(file.name, bytes, facts.gcodes);
      if (enough) throw GIVE_UP;
    } catch (e) {
      if (isDead(e) || e === GIVE_UP) throw e;
      problem = e; // told below, in a box as on the desktop; here everything goes back quietly
      throw GIVE_UP;
    }
  }, { undo: !project, first: project, risky: true, plates: 'all' });
  if (facts.broken) problem = new EngineError('Loading of a model file failed.'); // the engine would stop at it
  reading(null);
  if (ok) {
    if (whole || first) S.project.name = file.name;
    S.project.only = sliced ? 'sliced' : null;
    if (whole) {
      emit('project');
      S.results = results ?? {};
      S.project.handle = sliced ? null : await handleOf(file);
      clean();
      saveSoon(); // the kept job can have been written a moment ago, with changes
      remember({ name: file.name, bytes, handle: S.project.handle });
    }
    emit('goto', { tab: sliced ? 'preview' : 'prepare' });
    if (sliced) emit('result', { plate: S.plate }); else if (first || whole) scene.fit();
    emit('opened', { name: file.name, added: added(old), first, project: whole, file });
    if (left) say('info', t('leftAside', { n: left }));
    if (info?.foreign) say('info', t('foreignPrinter'));
  } else if (!S.objects.length) S.project.name = '';
  emit('state');
  if (problem) await failure(problem);
}
/** Inside an action only. sliced: it has plates and G-code, but no models. */
async function loadProject(file, bytes, facts, sliced) {
  const load = (as) => { const data = bytes.slice(0); return engine.send('load', { name: file.name, bytes: data, args: { as_project: as, replace: true, without_models: sliced } }, [data]); };
  let info;
  try { info = await load(true); } catch (e) {
    if (!sliced || e.message !== 'no_model_in_file') throw e;
    await engine.call('clear'); // an engine that takes nothing without models: the plates come, the settings of the file do not
    for (let n = Math.max(...facts.gcodes); n > 0; n--) await engine.call('add_plate');
    await engine.call('set_plate', { plate: facts.gcodes[0] });
    return {};
  }
  if (info.project) {
    const entry = S.printers.find((p) => p.model === info.printer_model);
    if (!entry) { // nobody's printer here: go back to the one on the page, and take the models only
      await startAgain();
      return { ...await load(false), foreign: true };
    }
    // Read against another brand's profiles, a project loses its filaments: get the right ones and read it again.
    if (await loadVendor(entry.vendor)) { await engine.call('load_profiles'); info = await load(true); }
    const fix = await question('loadedProject', { file, info, facts }); // what somebody should look at; { print: { key: value } } when something is to be mended
    for (const [scope, values] of Object.entries(fix?.values ?? {})) await engine.call('set_options', { scope, values, force: true, keep_plates: true });
    await followProject();
  }
  if (sliced) await engine.call('set_plate', { plate: Math.min(facts.gcodes[0], info.plates - 1) }); // the first one that is sliced
  return info;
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

/** Empties the project: one plate, no models, the settings stay. silent: stay on this tab. */
export async function newProject({ silent = false } = {}) {
  select([]);
  const inside = ['print', 'filament', 'printer'].some((scope) => S.presets?.[scope]?.some((p) => p.project)); // presets of the old project go with it, what used them gets their parent
  if (await change('New Project', async () => { await engine.call('clear', { project: true }); if (inside) await readPresets(); return true; }, { config: inside, undo: false, first: true, plates: 'all' }) === false) return false;
  if (inside) { syncPrinter(); emit('job', { what: ['presets', 'config'], plates: [] }); }
  S.project = { name: '', titled: false, dirty: false, handle: null, only: null };
  S.results = {};
  emit('project'); // what was said about the one before is over
  if (!silent) emit('goto', { tab: 'prepare' });
  if (S.purpose !== 'plain') await change('New Project', () => applyPurpose('plain'));
  clean();
  forgetSession();
  emit('state');
  return true;
}

// ---- saving -------------------------------------------------------------------------------------

/** The name of the project without its ending; one without a name is called after its first model (get_export_file_path). */
export const baseName = () => (S.project.name || S.objects[0]?.name || tr('Untitled')).replace(KINDS, '').replace(/\.gcode$/i, '');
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
/** "Export all sliced file" */
export const exportAllSliced = () => saving(async () => { download(await allSliced(), `${baseName()}.gcode.3mf`, 'model/3mf'); printed(); });
/** "Export G-code file" */
export const exportGcode = (plate = S.plate) => saving(async () => { const r = made(plate); download(await r.gcode(), r.summary.file_name || `${baseName()}.gcode`, 'text/plain'); printed(); });
/** "Export Generic 3MF": all meshes in the one model file that every program reads. */
export const exportGeneric = () => saving(() => inTurn(async () => { await sendThumbnail(); download(await engine.send('exportFile', { command: 'export_3mf', path: '/work/out.3mf', args: { generic: true } }), `${baseName()}.3mf`, 'model/3mf'); }));

/** Models as STL or Draco, negative parts taken away. items: [{ object, instance? }], without any everything; each: a file for each of them. */
export async function exportMeshes({ items = [], each = false, format = 'stl' } = {}) {
  let folder = null;
  if (each && typeof globalThis.showDirectoryPicker === 'function' && !navigator.webdriver) try { folder = await globalThis.showDirectoryPicker({ mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return false; }
  return saving(async () => {
    const wanted = items.length ? items : S.objects.map((o) => ({ object: o.id })), nameOf = (id) => S.objects.find((o) => o.id === id).name.replace(KINDS, '').replace(/[\\/:*?"<>|]/g, '_'), files = [], names = new Set(), bits = format === 'drc' ? { bits: Number(pref('drc_bits')) || 0 } : {};
    let whole = true;
    const pack = async (list) => { const path = `/work/out.${format}`; whole = (await engine.call('export_mesh', { path, items: list, format, ...bits })).subtracted && whole; return engine.send('read', { path, remove: true }); };
    await inTurn(async () => {
      if (!each) files.push({ name: `${items.length && new Set(items.map((i) => i.object)).size === 1 ? nameOf(items[0].object) : baseName()}.${format}`, bytes: await pack(items) });
      else for (const item of wanted) {
        const base = nameOf(item.object);
        let name = `${base}.${format}`;
        for (let n = 1; names.has(name) || (folder && await folder.getFileHandle(name).then(() => true, () => false)); n++) name = `${base}(${n}).${format}`;
        names.add(name);
        files.push({ name, bytes: await pack([item]) });
      }
    });
    if (!whole) say('error', tr('Unable to perform boolean operation on model meshes. Only positive parts will be exported.'));
    if (folder) for (const f of files) { const out = await (await folder.getFileHandle(f.name, { create: true })).createWritable(); await out.write(f.bytes); await out.close(); }
    else if (files.length === 1) download(files[0].bytes, files[0].name, format === 'stl' ? 'model/stl' : 'application/octet-stream');
    else download(zip(files), `${baseName()}_${format}.zip`, 'application/zip');
  });
}
