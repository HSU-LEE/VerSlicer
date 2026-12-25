// Controller: engine, models, changes, slicing, files, input. Every change to the job goes through
// change(), so every change can be undone and marks an older slicing result as out of date.
import * as THREE from 'three';
import { Engine, EngineError } from './engine/client.js';
import { overhangAnchor, Stage } from './stage.js';
import { $, $$, S, esc, first, hasModel, isMac, nozzle, phone, touch } from './state.js';
import { L, lang, t, tr, trMessage } from './i18n.js';
import { BRIMS, PURPOSES, SUPPORTS, ownKeys, purposeOptions, sameValue } from './words.js';
import { SYMPTOMS, understand } from './understand.js';
import { prefs, store } from './store.js';
import { explain, indexSettings, isVector, labelOf, search } from './settings.js';
import * as ai from './ai.js';
import * as view from './view.js';

const BASE = new URL('./', document.baseURI).href;
const SITE = 'https://github.com/HSU-LEE/VerSlicer';
let engine, stage;

// ---- small things -------------------------------------------------------------------------------

let toastTimer;
function toast(text, undo) {
  const el = $('#toast');
  el.innerHTML = `<span>${esc(text)}</span>${undo ? `<button type="button" data-undo>${t('undo')}</button>` : ''}`;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, undo ? 8000 : 4500);
}
/** The engine and its data keep their names from release to release: the version keeps old copies out of caches. */
const VERSION = import.meta.env.VITE_DATA_VERSION ?? 'dev';
const fetchJson = async (path) => { const r = await fetch(`${BASE}${path}?v=${VERSION}`); if (!r.ok) throw new Error(`HTTP ${r.status}: ${path}`); return r.json(); };
const selected = () => S.selected ?? [];
/** What a tool acts on: the selection, or the only model. */
const targets = () => { if (selected().length) return selected(); const all = S.objects.flatMap((o) => o.instances.filter((i) => i.plate === S.plate).map((i) => ({ object: o.id, instance: i.id }))); return all.length === 1 ? all : []; };
const everything = () => S.objects.flatMap((o) => o.instances.filter((i) => i.plate === S.plate).map((i) => ({ object: o.id, instance: i.id })));
function render() {
  const items = selected().length ? selected() : everything();
  view.render({ box: boxOf(items) });
  stage.locked = S.phase === 'slicing' || reviving;
  stage.draw();
}
function boxOf(items) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const { object, instance } of items) {
    const i = S.objects.find((o) => o.id === object)?.instances.find((x) => x.id === instance);
    if (i) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], i.min[k]); max[k] = Math.max(max[k], i.max[k]); }
  }
  return max[0] > min[0] ? { min, max } : null;
}

// ---- reading the engine's state -----------------------------------------------------------------

async function readConfig() {
  const [es, print, filament, printer, project, bPrint, bFilament, bPrinter] = await Promise.all([
    engine.call('state'), engine.call('config', { scope: 'print' }), engine.call('config', { scope: 'filament' }), engine.call('config', { scope: 'printer' }), engine.call('config', { scope: 'project' }),
    engine.call('base_config', { scope: 'print' }), engine.call('base_config', { scope: 'filament' }), engine.call('base_config', { scope: 'printer' })]);
  S.es = es; S.cfg = { print, filament, printer, project }; S.base = { print: bPrint, filament: bFilament, printer: bPrinter };
}
async function readObjects() {
  const o = await engine.call('objects');
  S.objects = o.objects; S.plate = o.plate; S.plates = o.plates;
  if (S.es) { S.es.undo = o.undo; S.es.redo = o.redo; }
  const ids = new Set();
  for (const obj of S.objects) for (const v of obj.volumes) {
    ids.add(v.id);
    const stamp = `${v.triangles}:${v.painted.support}${v.painted.seam}${v.painted.color}${v.painted.fuzzy}`;
    if (!stage.hasMesh(v.id) || meshStamp.get(v.id)?.split(':')[0] !== String(v.triangles)) stage.setMesh(v.id, await engine.send('mesh', { object: obj.id, volume: v.id }));
    if (meshStamp.get(v.id) !== stamp || paintStale.has(v.id)) await readPaint(obj.id, v);
    meshStamp.set(v.id, stamp);
  }
  stage.dropMeshes(ids);
  for (const id of [...meshStamp.keys()]) if (!ids.has(id)) meshStamp.delete(id);
  S.selected = selected().filter((s) => S.objects.some((x) => x.id === s.object && x.instances.some((i) => i.id === s.instance && i.plate === S.plate)));
  stage.setObjects(S.objects, S.plate, S.es?.colors ?? []);
  stage.select(S.selected, true);
}
const meshStamp = new Map(), paintStale = new Set();
async function readPaint(object, v) {
  const layers = [];
  for (const [kind, on] of Object.entries(v.painted)) if (on)
    for (const state of kind === 'color' ? S.es.colors.map((_, i) => i + 1) : [1, 2])
      layers.push({ kind, state, arrays: await engine.send('painted', { object, volume: v.id, kind, state }) });
  stage.setPaint(v.id, layers);
  paintStale.delete(v.id);
}

let spotTimer;
function lookForSpots() {
  clearTimeout(spotTimer);
  if (!hasModel()) { S.spots = null; return; }
  spotTimer = setTimeout(async () => {
    if (S.phase === 'slicing') return;
    try {
      const found = await engine.call('weak_spots'), list = [];
      const bed = stage.box ?? null;
      for (const o of found) {
        const obj = S.objects.find((x) => x.id === o.object), inst = obj?.instances.find((i) => i.plate === S.plate);
        if (!inst) continue;
        const mid = [(inst.min[0] + inst.max[0]) / 2, (inst.min[1] + inst.max[1]) / 2];
        const largest = Math.max(...inst.max.map((m, k) => m - inst.min[k]));
        for (const s of o.spots) {
          if (s.id === 'too_big' && fitsPlate(inst)) continue; // the engine keeps a margin, the printer does not need it
          if (s.id === 'tiny_details' && (largest > 15 || obj.triangles < 200)) continue; // a plain or palm-sized part has no detail to lose
          const at = view.SPOT[s.id]?.at;
          let anchor = at === 'base' ? [mid[0], inst.min[1], inst.min[2] + 1] : [mid[0], mid[1], inst.max[2]];
          if (at === 'overhang') anchor = (await overhangOf(obj, inst)) ?? [mid[0], inst.min[1], (inst.min[2] + inst.max[2]) / 2];
          list.push({ ...s, object: o.object, name: o.name, anchor, scale: o.scale_to_fit });
        }
        if (bed && o.fits && obj.instances.some((i) => i.plate === S.plate && i.printable && (i.min[0] < bed.min.x - 0.01 || i.min[1] < bed.min.y - 0.01 || i.max[0] > bed.max.x + 0.01 || i.max[1] > bed.max.y + 0.01)))
          list.push({ id: 'outside', severity: 'high', object: o.object, name: o.name, anchor: [mid[0], mid[1], inst.max[2]] });
      }
      // One card per kind: the fix is a setting for the whole job, or acts on that object.
      const rank = { high: 0, medium: 1, low: 2 }, seen = new Set();
      S.spots = list.sort((a, b) => rank[a.severity] - rank[b.severity]).filter((s) => { const key = view.SPOT[s.id]?.act ? `${s.id}${s.object}` : s.id === 'may_tip_over' || s.id === 'small_base' ? 'base' : s.id; return !seen.has(key) && seen.add(key); });
      stage.showOverhang(S.spots.some((s) => s.id === 'steep_overhangs') && S.view === 'prepare' ? 90 - overhangAngle() : 0);
    } catch (e) { if (e.code !== 'canceled') { console.warn('weak spots', e); S.spots = []; } }
    render();
  }, 60);
}
/** The part of the plate a model can use, without the strip the printer keeps for itself. */
function freePlate() {
  const xs = S.es.printer.area.map((p) => p[0]), ys = S.es.printer.area.map((p) => p[1]), ex = S.es.printer.excluded;
  const all = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  if (S.es.printer.area.length > 8) { const r = (all.x1 - all.x0) / 2 / Math.SQRT2, x = (all.x0 + all.x1) / 2, y = (all.y0 + all.y1) / 2; return { all, round: true, options: [{ x0: x - r, y0: y - r, x1: x + r, y1: y + r }] }; }
  if (ex.length < 3) return { all, options: [all] };
  const e = { x0: Math.min(...ex.map((p) => p[0])), y0: Math.min(...ex.map((p) => p[1])), x1: Math.max(...ex.map((p) => p[0])), y1: Math.max(...ex.map((p) => p[1])) };
  const options = [{ ...all, x0: Math.max(all.x0, e.x1) }, { ...all, x1: Math.min(all.x1, e.x0) }, { ...all, y0: Math.max(all.y0, e.y1) }, { ...all, y1: Math.min(all.y1, e.y0) }].filter((o) => o.x1 - o.x0 > 20 && o.y1 - o.y0 > 20);
  return { all, options: options.length ? options : [all] };
}
function fitsPlate(i) {
  const [w, d, h] = i.max.map((m, k) => m - i.min[k]), { all, round } = freePlate();
  return h <= S.es.printer.height && (round ? Math.hypot(w, d) <= all.x1 - all.x0 : w <= all.x1 - all.x0 && d <= all.y1 - all.y0);
}
const overhangAngle = () => { const a = Number(first(S.cfg.print.support_threshold_angle)); return a > 0 && a < 89 ? a : 30; };
async function overhangOf(obj, inst) {
  let best = null;
  for (const v of obj.volumes) {
    if (v.type !== 'part') continue;
    const g = stage.geometry?.get(v.id);
    if (!g || g.index.count > 3_000_000) continue;
    const m = new THREE.Matrix4().fromArray(inst.matrix).multiply(new THREE.Matrix4().fromArray(v.matrix));
    best ??= overhangAnchor(g.attributes.position.array, g.index.array, m.elements, Math.cos(THREE.MathUtils.degToRad(overhangAngle())));
  }
  return best;
}

// ---- changes ------------------------------------------------------------------------------------

let working = Promise.resolve();
/** Everything that touches the engine's job runs here, one after the other. Never wait for it from inside. */
const queued = (action) => (working = working.then(action).catch(async (e) => { if (e.code === 'canceled') return; console.error(e); await failed(e); render(); }));
/** Tells what went wrong; a dead engine is replaced by a new one with the job as last kept. */
async function failed(e) {
  toast(friendly(e));
  if (e.code === 'crashed' || e.code === 'out_of_memory') { beforeSlice = null; await revive(); }
}
/** Runs one undoable change. Errors leave everything as it was, and the answer is false. */
function change(action, { message, objects = true, config = true, undoable = true } = {}) {
  return queued(async () => {
    let taken = false;
    try {
      if (S.phase === 'slicing') await cancelSlice();
      if (undoable) { await engine.call('snapshot'); taken = true; }
      const result = await action();
      if (config) await readConfig();
      if (objects) await readObjects(); else if (undoable) S.es.undo++;
      if (S.result) S.stale = true;
      if (S.phase === 'error') { S.phase = 'idle'; S.error = null; }
      if (objects || config) lookForSpots();
      if (message && result !== false) toast(message, undoable);
      saveSoon();
      return result;
    } catch (e) {
      if (e.code === 'canceled') return false;
      console.warn(e);
      if (e.code !== 'crashed' && e.code !== 'out_of_memory') {
        if (taken) await engine.call('undo').then(() => engine.call('drop_redo')).catch(() => {});
        if (config) { await readConfig().catch(() => {}); syncPrinter(); }
        if (objects) await readObjects().catch(() => {});
      }
      await failed(e);
      return false;
    } finally { render(); }
  });
}
const FRIENDLY = { 'Loading of a model file failed.': 'badModel', page_changed: 'pageChanged', offline: 'offline', no_profiles: 'noProfiles', 'The supplied file couldn\'t be read because it\'s empty': 'badModel', already_has_parts: 'splitOne', no_model_in_file: 'badModel', last_part: 'lastPart', system_name: 'sysName', out_of_memory: 'errMemory', crashed: 'errCrash', not_sliced: 'stale', filament_missing: 'filamentMissing', bad_name: 'badName', empty_name: 'badName' };
const friendly = (e) => (FRIENDLY[e.code] ? t(FRIENDLY[e.code]) : trMessage(e.message));

/** changes: [{ scope, key, to }]; vector settings get the same value for every nozzle variant. */
async function setOptions(changes) {
  const by = {};
  for (const c of changes) (by[c.scope] ??= {})[c.key] = c.to;
  for (const [scope, values] of Object.entries(by)) {
    const out = {};
    for (const [key, to] of Object.entries(values)) {
      const d = S.defs[key], now = S.cfg[scope]?.[key];
      let v = to === true ? '1' : to === false ? '0' : String(to);
      if (/^percent/.test(d?.type ?? '') && !v.endsWith('%') && v !== 'nil') v += '%';
      const many = d && isVector(d) && Array.isArray(now) && now.length > 1 && !(scope === 'printer' && /^machine_max|^machine_min/.test(key));
      out[key] = { v, vector: d && isVector(d), many };
    }
    const plain = Object.fromEntries(Object.entries(out).filter(([, o]) => !o.vector || o.many).map(([k, o]) => [k, o.many ? S.cfg[scope][k].map(() => o.v) : o.v]));
    const single = Object.fromEntries(Object.entries(out).filter(([, o]) => o.vector && !o.many).map(([k, o]) => [k, o.v]));
    const force = Object.keys(S.es?.dirty ?? {}).length > 0;
    if (Object.keys(plain).length) await engine.call('set_options', { scope, values: plain, force });
    if (Object.keys(single).length) await engine.call('set_options', { scope, values: single, index: 0, force });
  }
}

function resolveChanges(list) { // functions of the current value, twins, aliases
  const out = [];
  for (const c of list) {
    if (c.key === 'bed') {
      const plate = { 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp', 'Textured PEI Plate': 'textured_plate_temp', 'Textured Cool Plate': 'textured_cool_plate_temp', 'Supertack Plate': 'supertack_plate_temp' }[S.es.bed_type] ?? 'hot_plate_temp';
      for (const key of [plate, `${plate}_initial_layer`]) out.push({ ...c, key });
      continue;
    }
    if (!(c.key in (S.cfg[c.scope] ?? {}))) continue;
    out.push({ ...c, to: typeof c.to === 'function' ? c.to(first(S.cfg[c.scope][c.key])) : c.to });
    if (c.key === 'nozzle_temperature') out.push({ ...c, key: 'nozzle_temperature_initial_layer', to: typeof c.to === 'function' ? c.to(first(S.cfg.filament.nozzle_temperature_initial_layer)) : c.to });
  }
  return out.filter((c) => !sameValue(first(S.cfg[c.scope][c.key]), c.to === true ? '1' : c.to === false ? '0' : c.to));
}

function purposeChanges(id) {
  const next = id === 'plain' ? {} : purposeOptions(id, S.purposes[id].options, nozzle()), list = [];
  for (const key of S.purposeKeys) if (!(key in next)) list.push({ scope: 'print', key, to: first(S.base.print[key]) });
  for (const [key, to] of Object.entries(next)) list.push({ scope: 'print', key, to: to === 'top' && !S.defs[key]?.values?.includes('top') ? S.defs[key].values[1] : to });
  return { list, keys: Object.keys(next) };
}
async function applyPurpose(id) {
  const { list, keys } = purposeChanges(id);
  await setOptions(list.filter((c) => c.key in S.cfg.print));
  S.purpose = id; S.purposeKeys = keys;
}

// ---- printers -----------------------------------------------------------------------------------

async function loadVendor(id) {
  if (engine.vendors.has(id)) return false;
  const files = await fetchJson(`data/profiles/${encodeURIComponent(id)}.json`).catch((e) => { console.warn(e); throw new EngineError('no_profiles'); });
  await engine.send('vendor', { files });
  engine.vendors.set(id, files);
  return true;
}

async function choosePrinter(vendor, model, preset) {
  const entry = S.printers.find((p) => p.vendor === vendor && p.model === model);
  if (!entry) return;
  preset ??= (entry.variants.find((v) => v.nozzle === '0.4') ?? entry.variants[0]).preset;
  const wanted = { vendor, model, preset };
  if (!S.engineReady) { S.printer = wanted; prefs.set('printer', wanted); render(); return; }
  S.busy = t('loadingPrinter');
  render();
  await queued(() => switchPrinter(wanted, true));
  S.busy = '';
  render();
  await openPending();
}
/** Puts the engine and the page on a printer. The page follows only when the engine is there. */
async function switchPrinter(wanted, undoable) {
  if (S.phase === 'slicing') await cancelSlice();
  const before = S.printerReady ? { purpose: S.purpose, colors: S.es.colors } : null;
  let taken = false;
  try {
    const fresh = (await loadVendor('OrcaFilamentLibrary')) | (await loadVendor(wanted.vendor));
    if (before && undoable) { await engine.call('snapshot'); taken = true; }
    if (fresh || !S.printerReady) await engine.call('load_profiles');
    let now;
    try { now = await engine.call('select_printer', { name: wanted.preset }); } catch (e) {
      const entry = S.printers.find((p) => p.vendor === wanted.vendor && p.model === wanted.model); // an own preset that is gone
      if (entry.variants.some((v) => v.preset === wanted.preset)) throw e;
      wanted = { ...wanted, preset: (entry.variants.find((v) => v.nozzle === '0.4') ?? entry.variants[0]).preset };
      now = await engine.call('select_printer', { name: wanted.preset });
    }
    if (before) { // new profiles come with one spool: bring back the others, as many as this printer takes
      now = await engine.call('set_filament_count', { count: before.colors.length });
      for (const [slot, color] of before.colors.slice(0, now.filaments.length).entries()) await engine.call('set_color', { slot, color });
    }
    const bed = prefs.get(`bed.${wanted.model}`, null);
    if (bed && now.printer.multi_beds) await engine.call('set_options', { scope: 'project', values: { curr_bed_type: bed } });
    else if (wanted.vendor === 'BBL') await engine.call('set_options', { scope: 'project', values: { curr_bed_type: 'Textured PEI Plate' } });
    const spool = prefs.get(`filament.${wanted.preset}`, null);
    if (spool) await engine.call('select_filament', { slot: 0, name: spool }).catch(() => {});
    await readConfig();
    S.presets = await engine.call('presets');
    S.printer = wanted;
    prefs.set('printer', wanted);
    S.printerReady = true; S.slot = 0;
    const purpose = before?.purpose ?? S.purpose;
    S.purpose = 'plain'; S.purposeKeys = [];
    if (purpose !== 'plain') await applyPurpose(purpose).catch(console.warn);
    await readConfig();
    showPlate();
    if (S.result) S.stale = true;
    await readObjects();
    lookForSpots();
    pickLesson();
    if (S.link) await applyLink();
    saveSoon();
  } catch (e) {
    if (taken && e.code !== 'crashed' && e.code !== 'canceled') { await engine.call('undo').then(() => engine.call('drop_redo')).catch(() => {}); await readConfig(); syncPrinter(); }
    throw e;
  }
}
/** The page shows the printer the engine is on: after undo, or with a project. */
function syncPrinter() {
  const { name, model, nozzles } = S.es.printer;
  if (S.printer?.preset === name) return;
  const known = S.printers.find((p) => p.variants.some((v) => v.preset === name)) ?? S.printers.find((p) => p.model === model);
  if (!known) return;
  const variant = known.variants.find((v) => v.preset === name) ?? known.variants.find((v) => Number(v.nozzle) === nozzles[0]) ?? known.variants[0];
  const own = S.presets?.printer.some((p) => p.user && p.name === name);
  S.printer = { vendor: known.vendor, model: known.model, preset: own ? name : variant.preset };
  prefs.set('printer', S.printer);
  showPlate();
}
/** The slot whose filament is being edited: undo and projects can change it. */
const syncSlot = () => { if (S.es.filaments[S.slot] !== S.es.filament) S.slot = Math.max(0, S.es.filaments.indexOf(S.es.filament)); };
function showPlate() {
  const p = S.es.printer;
  stage.setPlate({ area: p.area, excluded: p.excluded, name: S.printer.model, height: p.height });
}
function stageTheme() {
  const css = getComputedStyle(document.documentElement), c = (n) => css.getPropertyValue(n).trim();
  stage.theme({ stage: c('--stage'), plate: c('--plate'), plateLine: c('--plate-line'), plateLine2: c('--plate-line-2'), plateSide: c('--plate-side'), onPlate: c('--on-plate'), risk: c('--risk') });
}

// ---- files --------------------------------------------------------------------------------------

const KINDS = /\.(stl|3mf|step|stp|obj|amf|drc|svg)$/i;
async function addFiles(files) {
  const list = [...files], good = list.filter((f) => KINDS.test(f.name));
  for (const f of list) if (!KINDS.test(f.name)) toast(t('badFile', { n: f.name }));
  if (!good.length) return;
  S.pending = [...(S.pending ?? []), ...good];
  if (!S.fileName || !hasModel()) S.fileName = good[0].name;
  render();
  if (S.printerReady) await openPending();
  else if (!S.printer) openWord($('[data-word="printer"]'));
}
async function openPending() {
  if (S.wantRecent) return; // openRecent() does it afterwards
  while (S.printerReady && S.pending?.length) {
    const file = S.pending.shift();
    await openFile(file);
  }
}
async function openFile(file) {
  const empty = !hasModel(), low = file.name.toLowerCase();
  S.busy = t('reading', { n: file.name });
  render();
  let bytes;
  try { bytes = await file.arrayBuffer(); } catch (e) { S.busy = ''; toast(t('brokenFile', { n: file.name, e: e.message })); render(); return; }
  let project = false;
  if (low.endsWith('.3mf') && looksLikeProject(bytes)) {
    S.busy = '';
    render();
    project = await askProject(file.name);
    S.busy = t('reading', { n: file.name });
    render();
  }
  const old = new Set(S.objects.map((o) => o.id));
  let left = 0, note = '';
  const ok = await change(async () => {
    let fresh = [], plates = 1;
    if (/\.(step|stp)$/.test(low)) {
      const { readStep } = await import('./step.js').catch(() => { throw new EngineError(navigator.onLine ? 'page_changed' : 'offline'); });
      const parts = await readStep(bytes), base = file.name.replace(KINDS, '');
      let into = 0; // all solids of a file make one model, placed as in the file
      for (const [k, part] of parts.entries()) into = await engine.send('addMesh', { name: part.name || base, positions: part.positions, indices: part.indices, into, last: k === parts.length - 1 });
      if (!into) throw new EngineError('no_model_in_file');
      if (parts.length > 1) await engine.call('rename', { object: into, name: base });
      fresh = [into];
    } else {
      const load = (as) => { const data = as ? bytes.slice(0) : bytes; return engine.send('load', { name: file.name, bytes: data, args: { as_project: as, replace: project } }, [data]); };
      let info = await load(project);
      if (info.project) {
        const entry = S.printers.find((p) => p.model === info.printer_model);
        if (entry) {
          // Read against another brand's profiles, a project loses its filaments: get the right ones and read it again.
          if (await loadVendor(entry.vendor)) { await engine.call('load_profiles'); info = await load(true); }
          await followProject();
          if (info.pauses) note = t('pauses', { n: info.pauses }); else if (info.plate_settings) note = t('plateOwn');
        } else { // nobody's printer here: go back to the one on the page, and take the models only
          await engine.call('undo'); await engine.call('drop_redo'); await engine.call('snapshot');
          info = await load(false);
          note = t('foreignPrinter');
        }
      }
      fresh = info.ids; plates = info.plates;
    }
    if (!empty && !project && plates === 1) left = await place(fresh);
    return true;
  });
  S.busy = '';
  if (ok) {
    if (empty || project) { S.fileName = file.name; S.modelUrl = file.url ?? ''; }
    S.result = project ? null : S.result;
    if (S.view === 'preview') setView('prepare');
    const added = everything().filter((i) => !old.has(i.object)), box = boxOf(added);
    if (empty) { stage.fit(); if (S.purpose === 'plain' && !file.sample && !project && !S.panel) queueMicrotask(() => openWord($('[data-word="purpose"]'))); }
    if (box && Math.max(...box.max.map((m, i) => m - box.min[i])) < 5 && /\.(stl|obj)$/.test(low)) tinyHint(added);
    if (left) note = t('leftAside', { n: left });
    if (note) toast(note);
  } else if (!hasModel()) S.fileName = '';
  render();
}
/** Our kind of 3MF carries its settings in Metadata/project_settings.config. */
function looksLikeProject(bytes) {
  const tail = new Uint8Array(bytes, Math.max(0, bytes.byteLength - 262144));
  return new TextDecoder('latin1').decode(tail).includes('Metadata/project_settings.config');
}
const askProject = (name) => askYesNo(name, t('openAs', { n: esc(name) }), t('openModels'), t('openProject'));
/** The file name in an address, readable when it can be. */
const fileNameOf = (u) => { const raw = u.pathname.split('/').pop(); try { return decodeURIComponent(raw); } catch { return raw; } };
const confirmFetch = (u) => askYesNo(fileNameOf(u), t('fetchAsk', { h: `<strong>${esc(u.host)}</strong>` }), t('cancel'), t('fetchYes'));
function askYesNo(title, html, no, yes) {
  return new Promise((resolve) => {
    const d = $('#infoDialog');
    $('#infoTitle').textContent = title;
    $('#infoBody').innerHTML = `<p>${html}</p><div class="review-foot"><button type="button" class="btn" value="no">${no}</button><button type="button" class="btn btn-yes" value="yes">${yes}</button></div>`;
    let answer = false;
    for (const b of $$('button[value]', $('#infoBody'))) b.onclick = () => { answer = b.value === 'yes'; d.close(); };
    d.addEventListener('close', () => resolve(answer), { once: true });
    d.showModal();
  });
}
/** After a project's settings are in the engine, move the page to its printer. */
async function followProject() {
  await readConfig();
  S.presets = await engine.call('presets');
  S.purpose = 'plain'; S.purposeKeys = []; S.slot = 0;
  syncSlot();
  syncPrinter();
  showPlate();
}
function tinyHint(items) {
  const el = $('#toast');
  toast(t('inches'));
  const b = document.createElement('button');
  b.type = 'button';
  b.textContent = t('toInch');
  b.onclick = () => { el.hidden = true; change(() => transformItems(items, (c) => about(c, new THREE.Matrix4().makeScale(25.4, 25.4, 25.4))), { config: false }).then(() => stage.fit()); };
  el.append(b);
}
function download(bytes, name, type = 'application/octet-stream') {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([bytes], { type }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000);
}
const baseName = () => (S.fileName || 'verslicer').replace(KINDS, '').replace(/\.gcode$/i, '');
const plateSuffix = () => (S.plates.length > 1 ? `_${S.plate + 1}` : '');

async function saveFile(kind) {
  try {
    if (kind === 'print') download(await engine.send('exportFile', { command: 'export_3mf', path: '/work/out.gcode.3mf', args: { gcode: true } }), `${baseName()}${plateSuffix()}.gcode.3mf`, 'model/3mf');
    else if (kind === 'gcode') download(await engine.send('read', { path: S.result.gcode }), S.result.file_name || `${baseName()}.gcode`, 'text/plain');
    else {
      await sendThumbnail();
      download(await engine.send('exportFile', { command: 'export_3mf', path: '/work/out.3mf', args: { gcode: false } }), `${baseName()}.3mf`, 'model/3mf');
    }
    if (kind !== 'project') { prefs.set('lastPrint', { name: baseName(), printer: S.printer.preset, at: Date.now() }); }
    toast(t('saved'));
  } catch (e) { toast(friendly(e)); }
}

// ---- remembering the job ------------------------------------------------------------------------

// The job is kept on this device: soon after a change, at the latest 5 s after the first one that is not kept yet.
let saveTimer, unsavedSince = 0;
function saveSoon() {
  unsavedSince ||= Date.now();
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, Math.max(0, Math.min(1500, unsavedSince + 5000 - Date.now())));
}
async function saveNow() {
  clearTimeout(saveTimer);
  if (!unsavedSince) return;
  if (S.phase === 'slicing' || reviving) { saveTimer = setTimeout(saveNow, 1500); return; } // the engine is busy, or still empty
  const since = unsavedSince;
  unsavedSince = 0;
  try { await keep(await saveSession()); } catch { unsavedSince = since; } // tried again with the next change
}
let lastSession = null; // this tab's own copy: the stored one is shared by all tabs, and storage can be refused
async function keep(session) { if (!session) return; lastSession = session; if (await store.set('session', session) !== false) S.kept = session.date; }
/** Everything needed to rebuild the job in a new engine: models as 3MF, settings as differences. */
async function saveSession() {
  if (!S.printerReady || !S.objects.length) return null;
  const { objects } = await engine.call('objects');
  if (objects.length !== S.objects.length) return null; // an engine that lost the job must not overwrite it
  const bytes = await engine.send('exportFile', { command: 'export_3mf', path: '/work/session.3mf', args: { gcode: false } });
  const diff = (scope) => Object.fromEntries((S.es.dirty[scope]?.changed ?? []).filter((k) => k in S.cfg[scope]).map((k) => [k, S.cfg[scope][k]]));
  return { name: S.fileName, date: Date.now(), printer: S.printer, print: S.es.print, filaments: S.es.filaments, colors: S.es.colors, bed: S.es.bed_type, diff: { print: diff('print'), filament: diff('filament'), printer: diff('printer') }, purpose: S.purpose, purposeKeys: S.purposeKeys, plate: S.plate, slot: S.es.filaments[S.slot] === S.es.filament ? S.slot : Math.max(0, S.es.filaments.indexOf(S.es.filament)), modelUrl: S.modelUrl, platesOf: objects.map((o) => o.instances.map((i) => i.plate)), bytes };
}
async function restoreSession(s) {
  await engine.call('select_printer', { name: s.printer.preset }).catch(() => engine.call('select_printer', { name: S.printer.preset })); // an own preset deleted since
  // The file holds everything, also filaments that exist only in a project. What it cannot tell is which of its values
  // are unsaved changes, and of which preset.
  await engine.send('load', { name: 'session.3mf', bytes: s.bytes, args: { as_project: true, restore: true, replace: true, plates_of: s.platesOf ?? [] } });
  const now = await engine.call('state'), presets = await engine.call('presets'), project = await engine.call('config', { scope: 'project' });
  const known = (kind, name) => presets[kind].some((p) => p.name === name), lost = [];
  if (now.print !== s.print) { if (known('print', s.print)) await engine.call('select_print', { name: s.print }); else lost.push(s.print); }
  for (let slot = 0; slot < now.filaments.length; slot++) if (now.filaments[slot] !== s.filaments[slot]) { if (known('filament', s.filaments[slot])) await engine.call('select_filament', { slot, name: s.filaments[slot] }); else lost.push(s.filaments[slot]); }
  S.slot = Math.min(s.slot ?? 0, now.filaments.length - 1); // the unsaved changes below belong to this one
  await engine.call('select_filament', { slot: S.slot });
  for (const [scope, values] of Object.entries(s.diff)) if (Object.keys(values).length) await engine.call('set_options', { scope, values, force: true, keep_plates: true }).catch((e) => console.warn(scope, e.message));
  await engine.call('set_options', { keep_plates: true, scope: 'project', values: { flush_volumes_matrix: project.flush_volumes_matrix, flush_multiplier: project.flush_multiplier }, force: true }).catch((e) => console.warn(e.message));
  if (lost.length) toast(t('presetLost', { n: lost.join(', ') }));
  if (s.plate) await engine.call('set_plate', { plate: s.plate }).catch(() => {});
  S.purpose = s.purpose; S.purposeKeys = s.purposeKeys; S.fileName = s.name; S.modelUrl = s.modelUrl ?? '';
  stage.forgetMeshes(); meshStamp.clear();
  await readConfig();
  syncPrinter();
  S.presets = await engine.call('presets');
  await readObjects();
  lookForSpots();
}
async function openRecent() {
  const s = await store.get('session');
  if (!s) return;
  const later = S.pending; // files dropped meanwhile come on top of the job
  S.pending = null;
  try { await openSession(s); } finally { if (later) S.pending = [...later, ...(S.pending ?? [])]; }
  if (!S.wantRecent) await openPending();
}
async function openSession(s) {
  if (S.printer?.preset !== s.printer.preset || !S.printerReady) await choosePrinter(s.printer.vendor, s.printer.model, s.printer.preset);
  if (!S.printerReady) { S.wantRecent = true; return; }
  S.busy = t('reading', { n: s.name });
  render();
  await queued(async () => {
    try { await restoreSession(s); lastSession = s; stage.fit(); } catch (e) {
      console.warn(e);
      toast(friendly(e));
      S.recent = null; // this job does not open: do not start the next engine with it either
      if (e.code === 'crashed' || e.code === 'out_of_memory') await revive(null);
    }
  });
  S.busy = '';
  render();
}
async function keepUserPresets() { await store.set('presets', await engine.send('userFiles')); }

// ---- slicing ------------------------------------------------------------------------------------

async function sendThumbnail() { const p = stage.thumbnail(512); if (p) await engine.send('thumbnail', p); }

let beforeSlice = null, sliceRun = 0, sliceSent = false, reviving = false;
async function slice() {
  if (S.phase === 'slicing' || !hasModel()) return;
  if (!S.engineReady || !S.printerReady) { S.wantSlice = true; render(); return; }
  await working;
  if (S.phase === 'slicing' || !hasModel()) return; // pressed twice, or the model went meanwhile
  closePop(false);
  Object.assign(S, { wantSlice: false, proposal: null, phase: 'slicing', error: null, progress: { percent: 0, text: '' } });
  const run = ++sliceRun;
  setTool('none');
  setView('prepare');
  render();
  const began = performance.now();
  try {
    beforeSlice = null;
    sliceSent = false;
    const session = await saveSession();
    if (run !== sliceRun) return;
    beforeSlice = session;
    keep(session); // a slice that takes the tab down must not take the job with it
    await sendThumbnail();
    if (run !== sliceRun) return;
    sliceSent = true;
    const r = await engine.call('slice');
    if (run !== sliceRun) return;
    if (!r.done) throw Object.assign(new Error(r.error), { code: r.error, key: r.key, objects: r.objects });
    S.previous = S.result; S.result = { ...r, plate: S.plate }; S.stale = false; S.phase = 'idle'; S.seconds = (performance.now() - began) / 1000;
    const paths = stage.setPaths(await engine.send('toolpaths'), S.es.colors);
    S.layers = paths.layerCount; S.layer = paths.layerCount - 1; S.move = 1000; S.hidden = new Set(); S.code = null;
    S.range = paths.paint(S.colorBy) ?? null;
    paths.travel.visible = S.travel;
    setView('preview');
    if (document.hidden) document.title = `✓ ${baseName()}`;
  } catch (e) {
    if (run !== sliceRun || e.code === 'canceled') return;
    if (S.result) S.stale = true; // the engine keeps one result, and gave it up for this try
    S.phase = 'error';
    S.error = { message: e.message, code: e.code, key: e.key, objects: e.objects };
    if (e.code === 'crashed' || e.code === 'out_of_memory') await queued(() => revive());
  }
  render();
}
async function cancelSlice() {
  if (S.phase !== 'slicing') return;
  sliceRun++;
  S.phase = 'idle';
  if (sliceSent) await revive(); // before that nothing runs that would have to be stopped
  render();
}
/** A fresh engine with the same job; null: without one. */
async function revive(session) {
  reviving = true;
  S.busy = t('compiling');
  render();
  try {
    const s = session === undefined ? beforeSlice ?? lastSession ?? await store.get('session') : session;
    await engine.restart();
    await engine.send('restoreUserFiles', { files: (await store.get('presets')) ?? {} });
    await engine.call('load_profiles');
    if (s) await restoreSession(s); else await switchPrinter(S.printer, false);
    if (S.result) S.stale = true;
  } catch (e) {
    console.error(e);
    if (session === undefined && e.code === 'crashed') return await revive(null); // the kept job itself stops the engine
    S.engineError = t(navigator.onLine ? 'pageChanged' : 'engineFail'); // it ran before: a release can have replaced its files
  } finally { reviving = false; S.busy = ''; }
}

function setView(v) {
  if (v === 'preview' && !view.hasResult()) return;
  S.view = v;
  if (v === 'preview') { setTool('none'); stage.showOverhang(0); } else if (S.spots?.some((s) => s.id === 'steep_overhangs')) stage.showOverhang(90 - overhangAngle());
  stage.showPaths(v === 'preview');
  if (v === 'preview') { layerInput(); stage.fit(); }
}
function layerInput() {
  const r = $('#layer');
  r.max = S.layers; r.value = S.layer + 1;
  $('#move').value = S.move;
  stage.paths?.show(S.layer, S.move / 1000);
  view.layerOut(stage.paths?.heightOf(S.layer) ?? 0);
  codeLine();
  stage.draw();
}
let codeQueued = false;
async function codeLine() {
  const el = $('#codeLine'), p = stage.paths;
  if (!p?.current) return;
  if (!S.code) {
    if (codeQueued) return;
    codeQueued = true;
    try {
      const bytes = await engine.send('read', { path: S.result.gcode }), starts = [0];
      for (let i = 0; i < bytes.length; i++) if (bytes[i] === 10) starts.push(i + 1);
      S.code = { bytes, starts };
    } catch { return; } finally { codeQueued = false; }
  }
  const line = Math.max(1, p.lineOf(p.current.segment)), { bytes, starts } = S.code;
  el.textContent = `${line}  ${new TextDecoder().decode(bytes.subarray(starts[line - 1] ?? 0, Math.min((starts[line] ?? bytes.length) - 1, (starts[line - 1] ?? 0) + 90)))}`;
}

// ---- model tools --------------------------------------------------------------------------------

function setTool(tool) { S.tool = S.tool === tool ? 'none' : tool; if (S.tool !== 'none' && !selected().length && S.tool !== 'paint' && S.tool !== 'flat') { S.selected = targets(); stage.select(S.selected, true); } stage.setTool(S.tool); if (S.tool === 'cut') stage.setCut(S.cut / 100); }

/** Applies a plate-space matrix around the centre of what is selected. */
async function transformItems(items, make) {
  const box = boxOf(items);
  if (!box) return;
  const c = new THREE.Vector3(...box.max.map((m, i) => (m + box.min[i]) / 2)), D = make(c, box);
  for (const { object, instance } of items) {
    const i = S.objects.find((o) => o.id === object).instances.find((x) => x.id === instance);
    await engine.call('transform', { object, instance, matrix: new THREE.Matrix4().multiplyMatrices(D, new THREE.Matrix4().fromArray(i.matrix)).elements });
  }
}
const about = (c, m) => new THREE.Matrix4().makeTranslation(c.x, c.y, c.z).multiply(m).multiply(new THREE.Matrix4().makeTranslation(-c.x, -c.y, -c.z));
const rotateBy = (axis, degrees) => change(() => transformItems(targets(), (c) => about(c, new THREE.Matrix4().makeRotationAxis(new THREE.Vector3(axis === 0, axis === 1, axis === 2).multiplyScalar(1), THREE.MathUtils.degToRad(degrees)))), { config: false });
const scaleBy = (x, y = x, z = x) => change(() => transformItems(targets(), (c) => about(c, new THREE.Matrix4().makeScale(x, y, z))), { config: false }).then((r) => { if (Math.max(x, y, z) > 1.5 || Math.min(x, y, z) < 0.6) stage.fit(); return r; });

/** Finds room for what was just added. The other models stay; what does not fit is put beside the plate. Returns how many. */
const place = async (only) => (only.length ? (await engine.call('arrange', { only })).left_out : 0);
const actions = {
  async rotate(a) { return rotateBy({ x: 0, y: 1, z: 2 }[a.axis] ?? 2, a.degrees); },
  async scale(a) { return scaleBy(a.factor); },
  async height(a) { const b = boxOf(targets()), i = { x: 0, y: 1, z: 2 }[a.axis] ?? 2; if (b) { const now = b.max[i] - b.min[i], to = a.by ? now + a.by * a.mm : a.mm; return to > 0 ? scaleBy(to / now) : false; } },
  async fit() {
    const items = targets().length ? targets() : everything(), b = boxOf(items);
    const [w, d, h] = b.max.map((m, k) => m - b.min[k]);
    const { s, o } = freePlate().options.map((o) => ({ o, s: 0.98 * Math.min((o.x1 - o.x0) / w, (o.y1 - o.y0) / d, S.es.printer.height / h) })).sort((x, y) => y.s - x.s)[0];
    return change(async () => { await transformItems(items, (c) => new THREE.Matrix4().makeTranslation((o.x0 + o.x1) / 2 - c.x, (o.y0 + o.y1) / 2 - c.y, 0).multiply(about(c, new THREE.Matrix4().makeScale(s, s, s)))); }, { config: false }).then((r) => { stage.fit(); return r; });
  },
  async center() { const p = stage.box; if (p) return change(() => transformItems(targets().length ? targets() : everything(), (c) => new THREE.Matrix4().makeTranslation((p.min.x + p.max.x) / 2 - c.x, (p.min.y + p.max.y) / 2 - c.y, 0)), { config: false }); },
  async mirror() { return change(() => transformItems(targets(), (c) => about(c, new THREE.Matrix4().makeScale(-1, 1, 1))), { config: false }); },
  async orient(a) { const ids = a?.object ? [a.object] : [...new Set((targets().length ? targets() : everything()).map((i) => i.object))]; return change(async () => { for (const object of ids) await engine.call('orient', { object }); }, { config: false, message: t('aiDone') }); },
  async arrange() { let r; await change(async () => { r = await engine.call('arrange', {}); }, { config: false }); if (r?.left_out) toast(t('leftOut', { n: r.left_out })); },
  async copies(a) { const i = targets()[0] ?? everything()[0]; if (i && a.add > 0) { let left = 0; const r = await change(async () => { const { added } = await engine.call('duplicate', { ...i, count: a.add }); left = await place(added); }, { config: false }); if (left) toast(t('leftAside', { n: left })); return r; } },
  async delete() { const items = selected().length ? selected() : targets(); if (!items.length) return; S.selected = []; return change(async () => { for (const i of items) await engine.call('remove', i); }, { config: false, message: t('aiDone') }); },
  async repair(a) { const ids = a?.object ? [a.object] : S.objects.filter((o) => o.open_edges).map((o) => o.id); return change(async () => { for (const object of ids) await engine.call('repair', { object }); }, { config: false, message: t('repaired') }); },
  async simplify(a) { const ids = a?.object ? [a.object] : S.objects.map((o) => o.id); return change(async () => { for (const object of ids) await engine.call('simplify', { object, ratio: 0.5 }); }, { config: false, message: t('aiDone') }); },
  async cut() {
    const item = targets()[0];
    if (!item) return;
    stage.select([item], true); S.selected = [item];
    const z = stage.setCut(S.cut / 100) ?? 0, b = boxOf([item]);
    return change(async () => { await engine.call('cut', { ...item, matrix: new THREE.Matrix4().makeTranslation((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, z).elements, upper: true, lower: S.cutBoth }); S.selected = []; }, { config: false, message: t('aiDone') });
  },
  async clearpaint() { return change(async () => { for (const o of S.objects) for (const v of o.volumes) if (v.painted[S.paint.kind]) { paintStale.add(v.id); await engine.call('paint', { object: o.id, volume: v.id, instance: o.instances[0].id, kind: S.paint.kind, clear: true }); } }, { config: false }); },
  async check() { setView('prepare'); if (phone()) close(); lookForSpots(); },
  async slice() { slice(); },
  async undo() { return undo(); },
};

async function undo(redo) {
  return queued(async () => {
    if (S.phase === 'slicing') await cancelSlice();
    if (await engine.call(redo ? 'redo' : 'undo')) {
      for (const id of meshStamp.keys()) paintStale.add(id);
      await readConfig(); syncPrinter(); syncSlot(); await readObjects();
      if (!S.fileName && S.objects.length) S.fileName = S.objects[0].name;
      S.presets = await engine.call('presets');
      if (S.purpose !== 'plain' && !S.purposeKeys.every((k) => !sameValue(S.cfg.print[k], S.base.print[k]) || sameValue(S.cfg.print[k], S.purposes[S.purpose].options[k]))) { S.purpose = 'plain'; S.purposeKeys = []; }
      if (S.result) S.stale = true;
      lookForSpots(); saveSoon();
      toast(t(redo ? 'redone' : 'undone'));
    }
    render();
  });
}

let strokes = null;
function paintEvents() {
  stage.addEventListener('paintstart', () => { strokes = new Map(); });
  stage.addEventListener('paint', ({ detail: d }) => {
    if (!strokes) return;
    const key = `${d.object}:${d.instance}:${d.volume}`, list = strokes.get(key) ?? [];
    list.push({ face: d.face, point: d.point, eye: d.eye });
    strokes.set(key, list);
    dab(d);
  });
  stage.addEventListener('paintcancel', () => { strokes = null; });
  stage.addEventListener('paintend', () => {
    const all = strokes;
    strokes = null;
    if (!all?.size) return;
    change(async () => {
      for (const [key, list] of all) {
        const [object, instance, volume] = key.split(':').map(Number), p = S.paint;
        await engine.call('paint', { object, instance, volume, kind: p.kind, state: p.state, radius: p.radius, shape: p.shape, strokes: p.shape === 'fill' ? list.slice(0, 1) : list });
        paintStale.add(volume);
      }
    }, { config: false });
  });
}
function dab() { stage.draw(); }

// ---- assistant ----------------------------------------------------------------------------------

function propose(list, purpose) {
  const rows = resolveChanges(list).map((c) => ({ ...c, on: true }));
  S.proposal = rows.length ? { rows, purpose } : null;
  return rows.length;
}
const answer = (text, extra = {}) => S.chat.push({ text, ...extra });

async function say(raw) {
  const text = raw.trim();
  if (!text) return;
  S.chat.push({ me: true, text });
  S.proposal = null;
  if (S.panel !== 'assistant') open('assistant');
  if (!S.printerReady) { answer(t('needPrinter')); render(); return; }
  const plan = understand(text), tell = S.aiMode === 'tell';
  if (plan.kind === 'question') {
    const e = explain(plan.about);
    if (e && !ai.connected()) answer(`${e.text || e.label}\n${L(['지금 값', 'Current value'])}: ${e.value}`, { title: e.label, key: e.key });
    else await cloud(text);
  } else if (plan.kind === 'none') await cloud(text);
  else if (tell) {
    const lines = resolveChanges([...(plan.purpose ? purposeChanges(plan.purpose).list : []), ...plan.changes]).map((c) => `${labelOf(c.key)}: ${c.why ? L(c.why) : c.to}`);
    if (ai.connected()) await cloud(text); else answer(`${lines.join('\n')}\n${t('aiTell')}`.trim());
  } else {
    const list = [...(plan.purpose ? purposeChanges(plan.purpose).list : []), ...plan.changes];
    const n = list.length ? propose(list, plan.purpose) : 0;
    if (plan.purpose) answer(n ? `${L(PURPOSES[plan.purpose].name)}. ${tr(S.purposes[plan.purpose].why)}` : t('aiNothing'));
    else if (list.length && !n) answer(t('aiNothing'));
    else if (plan.symptom) answer(L(['이렇게 바꾸면 나아집니다.', 'These changes should help.']));
    const acts = plan.actions.filter((a) => a.type !== 'slice');
    if (acts.length && !hasModel() && !acts.some((a) => a.type === 'undo')) answer(t('aiNoModel'));
    else if (S.phase === 'slicing' && acts.some(touches)) answer(t('whileSlicing'));
    else if (needsPick(acts)) answer(t('pickFirst'));
    else if (acts.length) { let ok = true; for (const a of acts) ok = await actions[a.type]?.(a) !== false && ok; if (ok) answer(a11yDone(acts), { undo: acts.some(touches) }); else answer(t('aiFailed')); }
    if (plan.actions.some((a) => a.type === 'slice')) { if (S.proposal) await applyProposal(); slice(); if (phone()) close(); }
  }
  render();
}
const touches = (a) => !['check', 'undo', 'slice'].includes(a.type);
/** With several models and none chosen, these would not know which one is meant. */
const needsPick = (acts) => hasModel() && !targets().length && acts.some((a) => ['rotate', 'scale', 'height', 'delete', 'cut', 'mirror', 'copies'].includes(a.type));
function a11yDone(acts) {
  if (acts.some((a) => a.type === 'check')) { const n = view.openSpots().filter((s) => !s.done).length; return n ? `${n > 1 ? t('checksTitle', { n }) : t('checksOne')}: ${view.openSpots().filter((s) => !s.done).map((s) => L(view.SPOT[s.id].text)).join(' ')}` : t('fine'); }
  return t('aiDone');
}
async function cloud(text) {
  if (!ai.connected()) {
    const hits = search(text, 1);
    if (hits.length && text.length < 24) { const e = explain(text); answer(e.text || e.label, { title: e.label, key: e.key }); return; }
    answer(t('aiUnknown'), { ideas: true });
    return;
  }
  S.aiBusy = true;
  render();
  try {
    const r = await ai.ask(text, {
      propose: (list) => (S.aiMode === 'tell' ? 'The user chose Explain. Nothing can be changed.' : propose(list) ? 'The review card is shown. Wait for the user; do not say it was applied.' : 'All of these already have that value.'),
      act: async (a) => { if (!actions[a.type]) return 'Unknown action'; if (!hasModel()) return 'There is no model on the plate.'; if (a.type === 'scale' && !(a.factor > 0.005 && a.factor < 100)) return 'factor is out of range'; if (needsPick([a])) return 'Nothing was done: there are several models. Ask the user to select one first.'; if (S.phase === 'slicing' && touches(a)) return 'Nothing was done: models cannot be changed while slicing.'; return await actions[a.type](a) === false ? 'It failed and nothing was changed.' : 'Done.'; },
    });
    answer(r.refused ? t('aiRefused') : r.text || t('aiDone'));
  } catch (e) {
    answer(t('aiError', { e: e?.status === 401 ? L(['API 키가 맞지 않습니다', 'the API key was not accepted']) : e?.status === 429 ? L(['사용 한도에 닿았습니다. 잠시 뒤 다시 해 보세요', 'the usage limit was reached, try again in a moment']) : e?.message ?? e }));
  }
  S.aiBusy = false;
}
async function applyProposal() {
  const p = S.proposal, rows = p.rows.filter((r) => r.on);
  S.proposal = null;
  const ok = await change(async () => {
    await setOptions(rows);
    if (p.purpose) { S.purpose = p.purpose; S.purposeKeys = rows.map((r) => r.key).filter((k) => k in S.purposes[p.purpose].options); }
    return true;
  });
  if (ok) answer(t('applied', { n: rows.length }), { undo: true }); else S.proposal = p;
  render();
}

let listening = null;
function speak(input) {
  const Rec = window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (!Rec) return toast(t('micNo'));
  if (listening) { listening.stop(); return; }
  listening = new Rec();
  listening.lang = lang.index ? 'en-US' : 'ko-KR';
  listening.interimResults = true;
  listening.onresult = (e) => { input.value = [...e.results].map((r) => r[0].transcript).join(''); if (e.results[e.results.length - 1].isFinal) { const v = input.value; input.value = ''; say(v); } };
  listening.onerror = (e) => toast(e.error === 'not-allowed' ? L(['마이크 사용이 막혀 있습니다', 'The microphone is blocked']) : t('micNo'));
  listening.onend = () => { listening = null; for (const b of $$('[data-mic]')) b.classList.remove('is-on'); };
  for (const b of $$('[data-mic]')) b.classList.add('is-on');
  toast(t('micNote'));
  listening.start();
}

// ---- learning from prints -----------------------------------------------------------------------

function pickLesson() { // the most frequent problem on this printer becomes a suggestion for the next model
  const book = prefs.get('lessons', {})[S.printer?.preset] ?? {};
  const [id, n] = Object.entries(book).sort((a, b) => b[1] - a[1])[0] ?? [];
  const s = n > 0 && SYMPTOMS.find((x) => x.id === id);
  S.lesson = s && resolveChanges(s.changes).length ? { id, changes: s.changes, text: s.changes[0].why } : null;
}
function feedback(id) {
  const last = S.feedback;
  S.feedback = null;
  prefs.set('lastPrint', null);
  if (id !== 'skip') {
    const all = prefs.get('lessons', {}), book = all[last.printer] ??= {};
    if (id === 'good') for (const k of Object.keys(book)) book[k] = Math.max(0, book[k] - 0.5); // good prints fade old problems
    else book[id] = (book[id] ?? 0) + 1;
    prefs.set('lessons', all);
    if (S.printerReady) pickLesson();
    toast(t('fbOk'));
  }
  render();
}

// ---- links --------------------------------------------------------------------------------------

const encode = (o) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o)))).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
const decode = (s) => JSON.parse(new TextDecoder().decode(Uint8Array.from(atob(s.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))));
async function copyLink() {
  const values = Object.fromEntries(view.ownPrintKeys().filter((k) => !/gcode|post_process|filename/.test(k)).map((k) => [k, S.cfg.print[k]]));
  // Another layer height is another preset, not a changed setting.
  if (S.es.print !== first(S.cfg.printer.default_print_profile) && !S.purposeKeys.includes('layer_height')) values.layer_height = S.cfg.print.layer_height;
  const url = `${BASE}#job=${encode({ v: 1, p: S.purpose, s: values, ...(S.modelUrl ? { m: S.modelUrl } : {}) })}`;
  try { await navigator.clipboard.writeText(url); toast(t('linkCopied')); } catch { prompt(t('mLink'), url); }
}
function readLink() {
  const hash = new URLSearchParams(location.hash.slice(1)), job = hash.get('job'), model = new URLSearchParams(location.search).get('model') ?? hash.get('model');
  if (!job && !model) return;
  let link = {};
  if (job) try { link = decode(job); } catch { link = null; }
  const plain = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);
  if (!plain(link)) link = {};
  S.link = { v: 1, p: Object.hasOwn(PURPOSES, link.p) ? link.p : 'plain', s: plain(link.s) ? link.s : {}, m: model ?? (typeof link.m === 'string' ? link.m : '') };
  history.replaceState(null, '', location.pathname);
  if (S.link.m) fetchModel(S.link.m);
}
async function applyLink() {
  const link = S.link;
  S.link = null;
  if (link.p !== 'plain') await applyPurpose(link.p).catch(console.warn);
  // Settings from a link are data from a stranger: only known print settings, never code.
  const list = Object.entries(link.s ?? {}).filter(([k]) => S.defs[k]?.scope === 'print' && !S.defs[k].multiline && !S.defs[k].code && k in S.cfg.print && !/gcode|post_process|filename/.test(k)).map(([key, to]) => ({ scope: 'print', key, to }));
  let n = 0;
  for (const c of list) try { await engine.call('set_options', { scope: 'print', values: { [c.key]: c.to }, force: true }); n++; } catch (e) { console.warn(c.key, e.message); }
  await readConfig();
  if (n || link.p !== 'plain') toast(t('linkOpened', { n: n + S.purposeKeys.length }));
}
async function fetchModel(url) {
  let u;
  try { u = new URL(url); } catch { return; }
  if (u.protocol !== 'https:' || !KINDS.test(u.pathname)) return;
  if (!await confirmFetch(u)) return; // the address came with a link: the visitor decides before anything is requested
  try {
    const r = await fetch(u.href);
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    const file = new File([await r.blob()], fileNameOf(u));
    file.url = u.href; // so that a settings link can point at it
    await addFiles([file]);
  } catch (e) { toast(t('brokenFile', { n: fileNameOf(u), e: e.message })); }
}

// ---- panels, dialogs ----------------------------------------------------------------------------

function openWord(btn) {
  if (!btn) return;
  const kind = btn.dataset.word, pop = $('#pop');
  if (kind !== 'printer' && !S.printerReady) return;
  for (const b of $$('.word')) b.setAttribute('aria-expanded', b === btn);
  const related = { filament: 'filament', purpose: 'Strength', layer: 'Quality', support: 'Support', brim: 'Others', printer: 'printer' }[kind];
  pop.innerHTML = `<h2 id="popTitle">${t(`p${kind[0].toUpperCase()}${kind.slice(1)}`)}</h2>${view.popContent[kind]()}${S.printerReady ? `<button type="button" class="btn-text pop-more" data-related="${related}">${t('more')}</button>` : ''}`;
  $('#toast').hidden = true;
  pop.dataset.kind = kind;
  pop.hidden = false;
  $('#scrim').hidden = !phone();
  const r = btn.getBoundingClientRect(), h = pop.offsetHeight, below = r.bottom + 8 + h <= innerHeight - 12;
  pop.style.left = `${below ? Math.max(12, Math.min(r.left, innerWidth - 356)) : Math.min(r.right + 10, innerWidth - 356)}px`;
  pop.style.top = `${below ? r.bottom + 8 : Math.max(60, innerHeight - h - 12)}px`;
  const q = $('input[type=search]', pop);
  if (q) q.oninput = () => { $('#popList').innerHTML = (kind === 'printer' ? view.printerRows : view.filamentRows)(q.value); };
  (q && !touch() ? q : $('[aria-pressed="true"]', pop) ?? $('button', pop))?.focus({ preventScroll: true });
}
function reopen(kind) { const b = $(`[data-word="${kind}"]`); if (b) openWord(b); }
function closePop(refocus = true) {
  const p = $('#pop');
  if (p.hidden) return;
  p.hidden = true;
  $('#scrim').hidden = true;
  for (const b of $$('.word')) b.setAttribute('aria-expanded', false);
  if (refocus) $(`[data-word="${p.dataset.kind}"]`)?.focus();
}
function open(panel, query = '') {
  closePop(false);
  S.panel = panel;
  if (panel === 'settings') { S.query = query; S.showAll = false; $('#q').value = query; }
  render();
  stage.resize();
  if (panel === 'settings' && (!touch() || !query)) $('#q').focus(); else if (panel === 'assistant' && !touch()) $('#askMain').focus();
}
function close() { const p = S.panel; S.panel = ''; render(); stage.resize(); $$(`[data-open="${p}"], [data-tool="${p}"]`).find((b) => b.offsetParent)?.focus(); }
function goTo(key) { S.cat = ''; S.onlyChanged = false; $('#onlyChanged').checked = false; open('settings', key); $(`#o-${key}`)?.focus(); }

function dialog(title, html) { $('#infoTitle').textContent = title; $('#infoBody').innerHTML = html; const d = $('#infoDialog'); if (!d.open) d.showModal(); return $('#infoBody'); }
function exportDialog() {
  if (!view.hasResult() || S.stale || S.result.outside) return;
  const bbl = S.es.printer.bbl, r = S.result, plate = S.defs.curr_bed_type, i = plate?.values.indexOf(S.es.bed_type) ?? -1;
  $('#exBody').innerHTML = `<p>${esc(S.printer.model)}, ${view.duration(r.time)}, ${r.grams.toFixed(0)} g</p>${bbl && i >= 0 ? `<p class="hint">${t('exPlate', { p: esc(tr(plate.labels[i])) })}</p>` : ''}
    ${bbl ? `<ol class="steps"><li><span>${t('ex1')}</span><br><button type="button" class="btn btn-go" data-save="print">${t('exSave')}</button></li><li><span>${t('ex2')}</span> <a href="https://wiki.bambulab.com/en/software/bambu-connect" target="_blank" rel="noopener">${t('exGet')}</a></li><li>${t('ex3')}</li></ol>`
      : `<ol class="steps"><li><button type="button" class="btn btn-go" data-save="gcode">${t('outGcode')}</button></li><li>${t('exSd')}</li></ol>`}
    <div class="other-files"><span>${t('exOther')}</span>${bbl ? '<button type="button" class="btn-text" data-save="gcode">G-code</button>' : '<button type="button" class="btn-text" data-save="print">.gcode.3mf</button>'}<button type="button" class="btn-text" data-save="project">${t('exProject')}</button></div>`;
  $('#export').showModal();
}
function presetsDialog() {
  const list = ['print', 'filament', 'printer'].flatMap((scope) => S.presets[scope].filter((p) => p.user).map((p) => ({ scope, name: p.name })));
  dialog(t('mPresets'), list.length ? `<ul class="recent">${list.map((p) => `<li class="line"><span>${esc(p.name)}</span><button type="button" class="btn-text" data-delpreset="${esc(p.scope)}:${esc(p.name)}">${t('del')}</button></li>`).join('')}</ul>` : `<p>${t('noPresets')}</p>`);
}
function savePresetDialog() {
  const scopes = ['print', 'filament', 'printer'].filter((s) => S.es.dirty[s].changed.length);
  if (!scopes.length) return;
  const names = { print: L(['출력 설정', 'Print settings']), filament: L(['필라멘트', 'Filament']), printer: L(['프린터', 'Printer']) };
  const body = dialog(t('savePreset'), `<form id="presetForm">${scopes.map((s) => `<label class="stack">${names[s]}<input name="${s}" value="${esc((s === 'print' ? S.es.print : s === 'filament' ? S.es.filament : S.es.printer.name).replace(/ @.*$/, ''))} - ${L(['내 설정', 'mine'])}" autocomplete="off"></label>`).join('')}<div class="review-foot"><button type="button" class="btn" data-closeinfo>${t('cancel')}</button><button class="btn btn-yes">${t('save')}</button></div></form>`);
  $('#presetForm', body).onsubmit = async (e) => {
    e.preventDefault();
    const data = new FormData(e.target);
    try {
      for (const s of scopes) if (data.get(s).trim()) await engine.call('save_preset', { scope: s, name: data.get(s).trim(), ...(s === 'filament' ? { slot: S.slot } : {}) });
      await keepUserPresets();
      await readConfig();
      S.presets = await engine.call('presets');
      syncPrinter();
      S.purpose = 'plain'; S.purposeKeys = [];
      $('#infoDialog').close();
      toast(t('presetSaved', { n: data.get(scopes[0]).trim() }));
    } catch (err) { toast(friendly(err)); }
    render();
  };
}
function connectDialog() {
  const body = dialog(t('ckTitle'), `<p>${t('ck1')}</p><p>${t('ck2')}</p><p>${t('ck3')}</p><form id="keyForm"><label class="stack">${t('ckKey')}<input name="key" type="password" autocomplete="off" placeholder="sk-ant-…" required></label><p><a href="https://platform.claude.com/settings/keys" target="_blank" rel="noopener">${t('ckGet')}</a></p><div class="review-foot"><button type="button" class="btn" data-closeinfo>${t('cancel')}</button><button class="btn btn-yes">${t('ckOn')}</button></div></form>`);
  $('#keyForm', body).onsubmit = (e) => { e.preventDefault(); ai.connect(new FormData(e.target).get('key')); $('#infoDialog').close(); render(); };
}
function menu(show) {
  const m = $('#menuList');
  if (!show || !m.hidden) { m.hidden = true; $('#menu').setAttribute('aria-expanded', false); return; }
  const items = [['open', 'mOpen'], ['new', 'mNew'], ...(hasModel() ? [['project', 'mProject']] : []), ...(S.printerReady ? [['link', 'mLink'], ['presets', 'mPresets']] : []), ['desktop', 'mDesktop'], ['source', 'mSource'], ['about', 'mAbout']];
  m.innerHTML = items.map(([id, k]) => `<li role="none"><button type="button" role="menuitem" data-menu="${id}">${t(k)}</button></li>`).join('');
  m.hidden = false;
  $('#menu').setAttribute('aria-expanded', true);
  $('button', m).focus();
}
const menuActions = {
  open: () => $('#file').click(),
  async new() { S.selected = []; await change(() => engine.call('clear'), { config: false }); S.fileName = ''; S.modelUrl = ''; S.result = null; S.stale = false; lastSession = beforeSlice = null; stage.clearPaths(); setView('prepare'); if (S.purpose !== 'plain') await change(() => applyPurpose('plain')); store.remove('session'); S.recent = null; render(); },
  project: () => saveFile('project'), link: copyLink, presets: presetsDialog,
  desktop: () => window.open(`${SITE}/releases/latest`, '_blank', 'noopener'), source: () => window.open(SITE, '_blank', 'noopener'),
  about: () => dialog(`VerSlicer ${S.version?.app ?? ''}`, `<p>${t('about1')}</p><p>${t('about2')}</p><p><a href="${SITE}" target="_blank" rel="noopener">${t('mSource')}</a></p>`),
};
async function useSample() {
  try {
    const r = await fetch(`${BASE}data/samples/benchy.drc`);
    const file = new File([await r.blob()], '3DBenchy.drc');
    file.sample = true;
    await addFiles([file]);
  } catch (e) { toast(friendly(e)); }
}

// ---- events -------------------------------------------------------------------------------------

const pickSetting = (kind, id) => (kind === 'support' ? SUPPORTS : BRIMS).find((c) => c.id === id).set;
const ONE_MODEL = ['slot', 'obj', 'pickobj', 'delpart', 'turn', 'act', 'fix', 'plate', 'delplate', 'addplate', 'pos', 'rot', 'size', 'percent', 'rename', 'parttype', 'objslot', 'partslot', 'addpart', 'toplate'];
const asChanges = (set) => Object.entries(set).map(([key, to]) => ({ scope: 'print', key, to }));

document.addEventListener('click', async (e) => {
  const b = e.target.closest('button, .pop-scrim, a');
  if (!e.target.closest('#pop, .word')) closePop(false);
  if (!e.target.closest('#menu, #menuList')) menu(false);
  if (!b || b.tagName === 'A') return;
  const d = b.dataset, has = (k) => k in d;
  if (S.phase === 'slicing' && ONE_MODEL.some(has)) return toast(t('whileSlicing')); // the new engine would not know this model
  if (b.id === 'scrim') return closePop();
  if (b.id === 'menu') return menu(true);
  if (d.menu) { menu(false); return menuActions[d.menu](); }
  if (d.word) return b.getAttribute('aria-expanded') === 'true' ? closePop() : openWord(b);
  if (has('custom')) { S.cat = ''; S.onlyChanged = true; $('#onlyChanged').checked = true; return open('settings'); }
  if (d.printer) { closePop(false); return choosePrinter(d.vendor, d.printer); }
  if (d.variant) { closePop(false); return choosePrinter(S.printer.vendor, S.printer.model, d.variant); }
  if (d.filament) { const slot = S.slot; closePop(false); await change(() => engine.call('select_filament', { slot, name: d.filament }), { objects: false }); if (!slot) prefs.set(`filament.${S.printer.preset}`, d.filament); return $('[data-word="filament"]')?.focus(); }
  if (d.slot !== undefined) return pickSlot(Number(d.slot));
  if (has('addfilament') || has('dropfilament')) { const n = S.es.filaments.length + (has('addfilament') ? 1 : -1); S.slot = Math.min(S.slot, n - 1); await change(() => engine.call('set_filament_count', { count: n })); return reopen('filament'); }
  if (d.purpose) { closePop(false); await change(() => applyPurpose(d.purpose)); return $('[data-word="purpose"]')?.focus(); }
  if (d.process) { closePop(false); const mine = Object.fromEntries(view.ownPrintKeys().filter((k) => k !== 'layer_height').map((k) => [k, S.cfg.print[k]])); await change(async () => { const p = S.purpose; await engine.call('select_print', { name: d.process }); await readConfig(); S.purposeKeys = []; if (p !== 'plain') { const { list, keys } = purposeChanges(p); await setOptions(list.filter((c) => c.key !== 'layer_height' && c.key in S.cfg.print)); S.purposeKeys = keys.filter((k) => k !== 'layer_height'); } if (Object.keys(mine).length) await engine.call('set_options', { scope: 'print', values: mine, force: true }); }); return $('[data-word="layer"]')?.focus(); }
  if (d.choice) { const [kind, id] = d.choice.split(':'); closePop(false); await change(() => setOptions(asChanges(pickSetting(kind, id)))); return $(`[data-word="${kind}"]`)?.focus(); }
  if (d.related) { S.cat = d.related; S.onlyChanged = false; $('#onlyChanged').checked = false; return open('settings'); }
  if (d.view) { setView(d.view); return render(); }
  if (d.open) return S.panel === d.open ? close() : open(d.open);
  if (has('close')) return close();
  if (d.cat) { S.cat = S.cat === d.cat ? '' : d.cat; S.query = $('#q').value = ''; S.showAll = false; render(); $('#opts').scrollTop = 0; return $(`[data-cat="${d.cat}"]`).focus(); }
  if (d.setscope) { S.scope = d.setscope; return render(); }
  if (d.why) { const box = b.closest('.opt'), old = $('.why-text', box); b.setAttribute('aria-expanded', !old); if (old) return old.remove(); const p = document.createElement('p'); p.className = 'why-text'; p.textContent = tr(S.defs[d.why].tooltip); return box.append(p); }
  if (d.reset) { if (S.scope === 'object') return change(() => engine.call('set_object_options', { object: selected()[0].object, values: { [d.reset]: null } }), { config: false }); return change(() => engine.call('reset_options', { scope: d.scope, keys: [d.reset] }), { objects: false }); }
  if (has('resetall')) return change(async () => { for (const s of ['print', 'filament', 'printer']) if (S.es.dirty[s].changed.length) await engine.call('reset_options', { scope: s }); S.purpose = 'plain'; S.purposeKeys = []; }, { objects: false, message: t('aiDone') });
  if (has('savepreset')) return savePresetDialog();
  if (d.delpreset) { const [scope, ...name] = d.delpreset.split(':'); try { const { changed } = await engine.call('delete_preset', { scope, name: name.join(':') }); await keepUserPresets(); await readConfig(); S.presets = await engine.call('presets'); syncPrinter(); syncSlot(); if (changed) { if (S.result) S.stale = true; saveSoon(); } } catch (err) { toast(friendly(err)); } presetsDialog(); return render(); }
  if (has('showall')) { S.showAll = true; return render(); }
  if (d.goto) return goTo(d.goto);
  if (d.fix) {
    const spot = view.SPOT[d.fix], act = has('alt') ? spot.alt.act : spot.act, object = Number(d.object);
    if (act) { if (act.type === 'fit') { const o = S.objects.find((x) => x.id === object); S.selected = o.instances.filter((i) => i.plate === S.plate).map((i) => ({ object, instance: i.id })); } return actions[act.type]({ ...act, object }); }
    return change(() => setOptions(asChanges(typeof spot.set === 'function' ? spot.set() : spot.set)), { message: L(spot.done), objects: false });
  }
  if (has('lesson')) { const c = S.lesson.changes; S.lesson = null; propose(c); answer(t('learned')); return open('assistant'); }
  if (d.pin) { const el = $(`#spot${d.pin}`); el.scrollIntoView({ block: 'nearest' }); return $('button', el)?.focus(); }
  if (d.zoom) return stage.zoomBy(Number(d.zoom));
  if (d.look) return stage.look(d.look);
  if (d.tool) { if (d.tool === 'arrange') return actions.arrange(); if (d.tool === 'trash') return S.phase === 'slicing' ? toast(t('whileSlicing')) : actions.delete(); if (d.tool === 'objects') { if (!selected().length && targets().length) { S.selected = targets(); stage.select(S.selected, true); } return S.panel === 'objects' ? close() : open('objects'); } setTool(d.tool); return render(); }
  if (d.turn) return rotateBy(Number(d.turn), 90);
  if (d.act) return actions[d.act]();
  if (d.paintkind) { S.paint.kind = d.paintkind; S.paint.state = 1; return render(); }
  if (d.paintstate) { S.paint.state = Number(d.paintstate); return render(); }
  if (d.pickobj) { const o = S.objects.find((x) => x.id === Number(d.pickobj)); S.selected = selected()[0]?.object === o.id ? [] : o.instances.filter((i) => i.plate === S.plate).map((i) => ({ object: o.id, instance: i.id })); stage.select(S.selected, true); return render(); }
  if (d.obj) return objectAction(d.obj);
  if (d.delpart) { const [object, volume] = d.delpart.split(':').map(Number); return change(() => engine.call('remove', { object, volume }), { config: false }); }
  if (d.shape) { const was = hasModel(); let left = 0; await change(async () => { const { object } = await engine.call('add_shape', { kind: d.shape, name: t(d.shape) }); if (was) left = await place([object]); }, { config: false }); if (left) toast(t('leftAside', { n: left })); if (!S.fileName) S.fileName = t(d.shape); return render(); }
  if (has('addplate')) return change(() => engine.call('add_plate'), { config: false });
  if (has('delplate')) { S.result = null; stage.clearPaths(); return change(() => engine.call('remove_plate', { plate: S.plate }), { config: false }); }
  if (d.plate) { S.selected = []; if (S.phase === 'error') { S.phase = 'idle'; S.error = null; } await queued(() => engine.call('set_plate', { plate: Number(d.plate) })); await readObjects(); lookForSpots(); return render(); }
  if (d.aimode) { S.aiMode = d.aimode; if (d.aimode === 'tell') S.proposal = null; return render(); }
  if (has('try')) return say(b.textContent);
  if (has('askq')) return say(S.query);
  if (has('discard')) { S.proposal = null; return render(); }
  if (has('apply')) return applyProposal();
  if (has('slice')) return slice();
  if (has('cancel')) return queued(cancelSlice);
  if (d.errfix) { S.phase = 'idle'; S.error = null; if (d.errfix !== 'simplify') S.selected = []; await actions[d.errfix](); return d.errfix === 'simplify' ? undefined : slice(); }
  if (has('export')) return exportDialog();
  if (d.save) return saveFile(d.save);
  if (has('pickfile')) return $('#file').click();
  if (has('sample')) return useSample();
  if (has('recent')) return openRecent();
  if (d.fb) return feedback(d.fb);
  if (has('mic')) return speak($('input', b.closest('form')));
  if (has('undo') || b.id === 'undo') { $('#toast').hidden = true; return undo(); }
  if (b.id === 'redo') return undo(true);
  if (has('retry')) { S.engineError = ''; return S.printerReady ? queued(() => revive()).then(render) : startEngine(); }
  if (has('closeinfo')) return $('#infoDialog').close();
  if (b.id === 'connect') { if (!ai.connected()) return connectDialog(); ai.disconnect(); return render(); }
  if (b.id === 'theme') { S.theme = S.theme === 'dark' ? 'light' : 'dark'; prefs.set('theme', S.theme); view.labels(); stageTheme(); return render(); }
  if (b.id === 'lang') { lang.index ^= 1; prefs.set('lang', lang.index); if (S.layout && S.engineReady) indexSettings(); view.labels(); return render(); }
  if (b.id === 'help') return $('#keysDialog').showModal();
});

/** Another spool in the filament list. The engine holds unsaved changes for one filament at a time. */
async function pickSlot(slot) {
  const name = S.es.filaments[slot], leaves = name !== S.es.filament && S.es.dirty.filament.changed.length > 0;
  closePop(false);
  if (leaves && !await askYesNo(tr(S.es.filament).replace(/ @.*$/, ''), t('slotAsk', { n: S.es.dirty.filament.changed.length }), t('slotStay'), t('slotDrop'))) return reopen('filament');
  const select = async () => { await engine.call('select_filament', { slot }); S.slot = slot; };
  await (leaves ? change(select, { objects: false }) : queued(async () => { await select(); await readConfig(); render(); }));
  return reopen('filament');
}

async function objectAction(what) {
  const object = selected()[0]?.object, item = selected()[0];
  if (!object) return;
  if (what === 'copy') return actions.copies({ add: 1 });
  if (what === 'split' || what === 'parts') { let r; await change(async () => { r = await engine.call('split', { object, into: what === 'parts' ? 'parts' : 'objects' }); if (what === 'split' && r.count > 1) await engine.call('arrange', {}); }, { config: false }); if (r?.count < 2) toast(t('splitOne')); return; }
  if (what === 'repair') return actions.repair({ object });
  if (what === 'simplify') return actions.simplify({ object });
  if (what === 'stl') return download(await engine.send('exportFile', { command: 'export_stl', path: '/work/out.stl', args: { object } }), `${S.objects.find((o) => o.id === object).name}.stl`, 'model/stl');
  if (what === 'settings') { S.scope = 'object'; S.cat = 'Strength'; return open('settings'); }
  void item;
}

document.addEventListener('submit', (e) => { if (!e.target.matches('[data-ask]')) return; e.preventDefault(); const i = $('input', e.target), v = i.value; i.value = ''; say(v); });
document.addEventListener('input', (e) => {
  const x = e.target;
  if (x.id === 'q') { S.query = x.value; S.showAll = false; view.render({ box: boxOf(selected().length ? selected() : everything()) }); }
  if (x.id === 'layer') { S.layer = Number(x.value) - 1; S.move = 1000; layerInput(); }
  if (x.id === 'move') { S.move = Number(x.value); layerInput(); }
  if (x.id === 'cutAt') { S.cut = Number(x.value); $('#cutOut').textContent = `${(stage.setCut(S.cut / 100) ?? 0).toFixed(1)} mm`; }
  if (x.id === 'brush') S.paint.radius = Number(x.value);
});
document.addEventListener('change', async (e) => {
  if ('value' in e.target) e.target.dataset.sent = e.target.value; // see patch()
  const x = e.target, d = x.dataset, n = Number(String(x.value).replace(',', '.'));
  if (S.phase === 'slicing' && ONE_MODEL.some((k) => k in d)) { toast(t('whileSlicing')); return render(); }
  if (x.id === 'file') { const files = [...x.files]; x.value = ''; return addFiles(files); }
  if (x.id === 'onlyChanged') { S.onlyChanged = x.checked; return render(); }
  if (x.id === 'singleKeys') return prefs.set('singleKeys', x.checked);
  if (x.id === 'colorBy') { S.colorBy = x.value; S.range = stage.paths?.paint(S.colorBy) ?? null; return render(); }
  if (x.id === 'travel') { S.travel = x.checked; if (stage.paths) stage.paths.travel.visible = S.travel; return stage.draw(); }
  if (x.id === 'keepRatio') { S.keepRatio = x.checked; return; }
  if (x.id === 'cutBoth') { S.cutBoth = x.checked; return; }
  if (x.id === 'brushFill') { S.paint.shape = x.checked ? 'fill' : 'circle'; return; }
  if (x.id === 'bedType') { prefs.set(`bed.${S.printer.model}`, x.value); await change(() => engine.call('set_options', { scope: 'project', values: { curr_bed_type: x.value } }), { objects: false }); return reopen('printer'); }
  if (x.id === 'filamentColor') { const slot = S.slot; await change(() => engine.call('set_color', { slot, color: x.value.toUpperCase() })); return reopen('filament'); }
  if (d.role) { const r = Number(d.role); x.checked ? S.hidden.delete(r) : S.hidden.add(r); stage.paths?.setRole(r, x.checked); return stage.draw(); }
  if (d.row) { S.proposal.rows[d.row].on = x.checked; render(); return $(`[data-row="${d.row}"]`)?.focus(); }
  if (d.pos && Number.isFinite(n)) { const b = boxOf(targets()), i = Number(d.pos); if (b) return change(() => transformItems(targets(), (c) => { const v = [0, 0, 0]; v[i] = n - [c.x, c.y, c.z][i]; return new THREE.Matrix4().makeTranslation(...v); }), { config: false }); }
  if (d.rot && Number.isFinite(n) && n) return rotateBy(Number(d.rot), n);
  if (d.size && n > 0) { const b = boxOf(targets()), i = Number(d.size); if (!b) return; const f = n / (b.max[i] - b.min[i]), v = S.keepRatio ? [f, f, f] : [1, 1, 1].map((o, k) => (k === i ? f : o)); return scaleBy(...v); }
  if ('percent' in d && n > 0) return scaleBy(n / 100);
  if (d.rename) return change(() => engine.call('rename', { object: Number(d.rename), name: x.value }), { config: false });
  if (d.parttype) { const [object, volume] = d.parttype.split(':').map(Number); return change(() => engine.call('set_part_type', { object, volume, type: x.value }), { config: false }); }
  if (d.objslot) return change(() => engine.call('set_object_options', { object: Number(d.objslot), values: { extruder: n } }), { config: false });
  if (d.partslot) { const [object, volume] = d.partslot.split(':').map(Number); return change(() => engine.call('set_object_options', { object, volume, values: { extruder: n || null } }), { config: false }); }
  if (d.addpart && x.value) { const o = boxOf(selected()); return change(() => engine.call('add_shape', { kind: 'cube', object: Number(d.addpart), type: x.value, name: t({ modifier: 'pModifier', negative: 'pNegative', support_blocker: 'pBlocker', support_enforcer: 'pEnforcer' }[x.value]), size: Math.max(5, Math.min(40, Math.min(...o.max.map((m, i) => m - o.min[i])) / 2)) }), { config: false }); }
  if (d.toplate) { const object = Number(d.toplate), o = S.objects.find((v) => v.id === object); S.selected = []; let left = 0; await change(async () => { const here = S.plate, moved = o.instances.filter((i) => i.plate === here).map((i) => i.id); for (const instance of moved) await engine.call('transform', { object, instance, plate: n }); await engine.call('set_plate', { plate: n }); left = await place(moved); await engine.call('set_plate', { plate: here }); }, { config: false }); if (left) toast(t('leftAside', { n: left })); return; }
  if (d.key) return settingInput(x);
});
async function settingInput(x) {
  const { key, scope } = x.dataset, def = S.defs[key];
  let v = x.type === 'checkbox' ? x.checked : x.value.trim();
  if (v === '' && def.nullable) v = 'nil';
  if (typeof v === 'string' && /^(float|int|percent)/.test(def.type)) {
    v = v.replace(',', '.');
    if (v !== 'nil' && !/^-?\d*\.?\d+%?$/.test(v)) return render();
    const n = Number.parseFloat(v);
    if (def.min !== undefined && n < def.min) v = String(def.min);
    if (def.max !== undefined && n > def.max && !v.endsWith('%')) v = String(def.max);
  }
  if (S.scope === 'object') {
    if (/^percent/.test(def.type) && !String(v).endsWith('%')) v += '%';
    await change(() => engine.call('set_object_options', { object: selected()[0].object, values: { [key]: v } }), { config: false });
  } else if ('whole' in x.dataset) await change(() => engine.call('set_options', { scope, values: { [key]: v.replace(/\s/g, '') } }), {});
  else await change(() => setOptions([{ scope, key, to: v }]), { objects: false });
  if (document.activeElement === document.body) $(`#o-${key}`)?.focus();
}

document.addEventListener('keydown', (e) => {
  const typing = e.target.matches('input:not([type=checkbox]):not([type=range]), select, textarea'), mod = e.metaKey || e.ctrlKey;
  let k = e.key.toLowerCase();
  if ($('dialog[open]')) return;
  if (e.key === 'Escape') { if (!$('#menuList').hidden) return menu(false); if (!$('#pop').hidden) return closePop(); if (S.tool !== 'none') { setTool('none'); return render(); } if (S.panel) return close(); if (selected().length) { S.selected = []; stage.select([], true); render(); } return; }
  const hit = (f) => { e.preventDefault(); f(); };
  if (mod && k === 'k') return hit(() => open('settings'));
  if (mod && k === 'o') return hit(() => $('#file').click());
  if (mod && k === 's' && hasModel()) return hit(() => saveFile('project'));
  if (mod && k === 'z' && !typing) return hit(() => undo(e.shiftKey));
  if (mod && k === 'y' && !typing && !isMac) return hit(() => undo(true));
  if (mod && k === 'enter') return hit(slice);
  if (mod && k === 'e' && view.hasResult() && !S.stale) return hit(exportDialog);
  if (mod && k === 'd' && targets().length && S.phase !== 'slicing') return hit(() => actions.copies({ add: 1 }));
  const list = !$('#pop').hidden ? $$('#pop li button') : !$('#menuList').hidden ? $$('#menuList button') : null;
  if (list && /^arrow(up|down)$/.test(k)) return hit(() => { const i = list.indexOf(document.activeElement); list[(i + (k === 'arrowdown' ? 1 : -1) + list.length) % list.length]?.focus(); });
  if (typing || mod || e.altKey || S.phase === 'slicing') return;
  if (/[^\x00-\x7f]/.test(k) && /^Key[A-Z]$/.test(e.code)) k = e.code[3].toLowerCase(); // the Korean input source sends ㅡ for M
  if ((k === 'delete' || k === 'backspace') && selected().length && S.view === 'prepare') return hit(() => actions.delete());
  if (S.view === 'preview' && /^arrow(up|down)$/.test(k) && e.target.id !== 'layer' && e.target.id !== 'move') return hit(() => { S.layer = Math.max(0, Math.min(S.layers - 1, S.layer + (k === 'arrowup' ? 1 : -1) * (e.shiftKey ? 10 : 1))); S.move = 1000; layerInput(); });
  if (!prefs.get('singleKeys', true)) return;
  if (k === '/') return hit(() => open('settings'));
  if (k === 't') return hit(() => open('assistant'));
  if (k === '0') return stage.fit();
  if (k === '1' || k === '2') { setView(k === '1' ? 'prepare' : 'preview'); return render(); }
  if (S.view !== 'prepare' || !hasModel()) return;
  const tool = { m: 'move', r: 'rotate', s: 'scale', f: 'flat', c: 'cut', p: 'paint' }[k];
  if (tool) { setTool(tool); return render(); }
  if (k === 'a') return actions.arrange();
  if (k === 'o') return S.panel === 'objects' ? close() : open('objects');
});
for (const type of ['dragover', 'dragleave', 'drop']) document.addEventListener(type, (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  $('#stage').classList.toggle('is-over', type === 'dragover');
  if (type === 'drop') addFiles(e.dataTransfer.files);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); else document.title = 'VerSlicer'; });

// ---- start --------------------------------------------------------------------------------------

/** The page without WebGL: same calls, nothing drawn. */
function blindStage() {
  const target = new EventTarget(), quiet = () => undefined;
  return new Proxy(target, { get: (o, k) => (k === 'thumbnail' ? () => null : k === 'hasMesh' ? () => true : k === 'setPaths' ? (m) => { const z = new Set(); for (let i = 1; i < m.type.length; i++) if (m.type[i] === 10) z.add(m.pos[3 * i + 2].toFixed(3)); return { layerCount: z.size, paint: quiet, travel: {}, heightOf: () => 0 }; } : ['paths', 'box', 'geometry'].includes(k) ? undefined : k in o ? (typeof o[k] === 'function' ? o[k].bind(o) : o[k]) : quiet), set: () => true });
}
function placePins() {
  const list = view.pinnedSpots();
  for (const p of $$('.pin')) {
    const s = list[p.dataset.pin];
    if (!s?.anchor) continue;
    const [x, y, front] = stage.project(s.anchor);
    p.style.left = `${x}px`; p.style.top = `${y}px`; p.hidden = !front;
  }
}

async function startEngine() {
  S.download = null; S.compiling = false;
  render();
  try {
    if (!engine) await loadData();
    S.version = await engine.start();
    const files = await store.get('presets');
    if (files) await engine.send('restoreUserFiles', { files });
    const defs = await engine.call('definitions');
    S.defs = defs;
    S.purposes = Object.fromEntries((await engine.call('purposes')).map((p) => [p.id, p]));
    indexSettings();
    S.engineReady = true; S.compiling = false;
  } catch (e) {
    console.error(e);
    S.engineError = typeof WebAssembly !== 'object' || /validat|CompileError|unsupported|Invalid opcode/i.test(String(e.message)) ? t('oldBrowser') : navigator.onLine && engine?.started ? t('pageChanged') : t('engineFail');
    render();
    return;
  }
  render();
  if (S.printer) await choosePrinter(S.printer.vendor, S.printer.model, S.printer.preset);
  if (S.wantRecent) { S.wantRecent = false; await openRecent(); }
  if (S.wantSlice) slice();
}

async function loadData() {
  const [printers, layout, ko, size] = await Promise.all([fetchJson('data/printers.json'), fetchJson('data/layout.json'), fetchJson('data/ko.json').catch(() => ({})), fetchJson('engine/size.json').catch(() => ({ wasm: 0 }))]);
  S.printers = printers; S.layout = layout; lang.engine = ko;
  if (S.printer && !printers.some((p) => p.vendor === S.printer.vendor && p.model === S.printer.model)) S.printer = null;
  engine = new Engine(BASE, size.wasm, VERSION);
  engine.addEventListener('download', ({ detail }) => { S.download = detail; view.render({ box: null }); });
  engine.addEventListener('compiling', () => { S.compiling = true; render(); });
  engine.addEventListener('progress', ({ detail }) => { if (S.phase !== 'slicing') return; S.progress = { percent: Math.max(S.progress.percent, Math.min(100, detail.percent)), text: detail.text }; view.footer(); });
  readLink();
  render();
}

async function main() {
  const saved = prefs.get('lang', null), wanted = new URLSearchParams(location.search).get('lang');
  lang.index = wanted === 'en' ? 1 : wanted === 'ko' ? 0 : saved ?? (/^ko\b/i.test(navigator.language) ? 0 : 1);
  view.labels();
  $('#singleKeys').checked = prefs.get('singleKeys', true);
  try { stage = new Stage($('#view')); } catch (e) { console.warn(e); stage = blindStage(); S.noWebgl = true; }
  stageTheme();
  stage.setPlate({ area: [[0, 0], [256, 0], [256, 256], [0, 256]], excluded: [], name: '', height: 256 }); // until a printer is chosen
  stage.framed = false;
  stage.addEventListener('drawn', placePins);
  stage.addEventListener('select', () => { S.selected = stage.selected(); if (S.scope === 'object' && S.selected.length !== 1) S.scope = 'all'; render(); });
  stage.addEventListener('transformed', ({ detail }) => change(async () => { for (const i of detail) await engine.call('transform', { object: i.object, instance: i.instance, matrix: i.matrix }); }, { config: false }));
  stage.addEventListener('face', ({ detail }) => change(async () => { await engine.call('lay_flat', detail); setTool('none'); }, { config: false }));
  paintEvents();
  matchMedia('(max-width: 720px)').addEventListener('change', render); // a phone turned sideways
  const last = prefs.get('lastPrint', null);
  if (last && Date.now() - last.at > 45 * 60_000) S.feedback = last;
  store.get('session').then((s) => { if (s) { S.recent = { name: s.name, date: s.date }; render(); } });
  render();

  await startEngine();
  if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(`${BASE}sw.js`).then(() => navigator.serviceWorker.ready).then(keepFiles).catch(() => {});
}
/** On the first visit everything was loaded before the service worker was there. Pass it the files once more (from the
 *  browser's own cache), so that the page works offline and an open tab survives a new release. */
async function keepFiles() {
  if (!navigator.serviceWorker.controller) await new Promise((r) => { navigator.serviceWorker.addEventListener('controllerchange', r, { once: true }); });
  const loaded = performance.getEntriesByType('resource').map((r) => r.name).filter((u) => u.startsWith(BASE) && !u.startsWith('blob:'));
  for (const url of new Set([BASE, ...loaded, BASE + 'engine/verslicer.js?v=' + VERSION, BASE + 'engine/verslicer.wasm?v=' + VERSION])) await fetch(url, { cache: 'force-cache' }).then((r) => r.arrayBuffer()).catch(() => {});
  S.offline = true;
}
window.verslicer = { state: S, get engine() { return engine; }, get stage() { return stage; } }; // for support and tests
main().catch((e) => { console.error(e); S.engineError = t('engineFail'); render(); });
