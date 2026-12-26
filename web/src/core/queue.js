// Every change to the job goes through change(): one after the other, undoable, rolled back when it fails.
// Reading commands go through ask(). Never wait for one of them from inside an action: it would wait for itself.
import { S } from '../state.js';
import { t, trMessage } from '../i18n.js';
import { emit } from './bus.js';
import { EngineError, engine } from './engine.js';
import { scene } from './scene.js';
import { recorded } from './history.js';
import { lastSession, putBack, restoreSession, saveSoon, unsaved } from './session.js';
import { cancel, markStale, rescue } from './slicing.js';
import { restoreOwn, switchPrinter, syncPrinter, syncSlot } from './presets.js';

let working = Promise.resolve(), reviving = false;
export const isReviving = () => reviving;
/** Resolves when everything that was asked for until now is done. */
export const settled = () => working;
let counting = Promise.resolve();
/** For functions that count from what is there and then call change(): of two fast clicks the second has to see what the
 *  first did. Runs when nothing waits any more. Never from inside an action. */
export function afterOthers(run) {
  S.working++;
  const answer = counting.then(async () => {
    try { for (let last = null; last !== working;) await (last = working); return await run(); } finally { S.working--; emit('state'); }
  });
  counting = answer.catch(() => {});
  return answer;
}

/** The engine answers nothing while it slices. Whoever waited for it here would keep everybody behind it waiting too, Cancel included. */
const free = () => { if (S.phase === 'slicing') throw new EngineError('busy', 'busy'); };

/** Runs an action when its turn comes. It never rejects: errors are shown, and the answer is false.
 *  stops: the action ends a running slice by itself; all others are refused while it slices. */
export function queued(action, { stops = false } = {}) {
  S.working++;
  return (working = working.then(async () => {
    try { if (!stops) free(); return await action(); } catch (e) {
      if (e.code === 'canceled') return false;
      if (e.code !== 'busy') console.error(e);
      await failed(e);
      return false;
    } finally { S.working--; emit('state'); }
  }));
}

const FRIENDLY = { 'Loading of a model file failed.': 'badModel', page_changed: 'pageChanged', offline: 'offline', no_profiles: 'noProfiles', 'The supplied file couldn\'t be read because it\'s empty': 'badModel', already_has_parts: 'splitOne', no_model_in_file: 'badModel', last_part: 'lastPart', system_name: 'sysName', out_of_memory: 'errMemory', crashed: 'errCrash', not_sliced: 'stale', filament_missing: 'filamentMissing', bad_name: 'badName', empty_name: 'badName', busy: 'whileSlicing' };
export const friendly = (e) => (FRIENDLY[e.code] ? t(FRIENDLY[e.code]) : trMessage(e.message));
export const isDead = (e) => e.code === 'crashed' || e.code === 'out_of_memory';

/** Tells what went wrong; a dead engine is replaced by a new one with the job as last kept. */
export async function failed(e) {
  emit('notice', { level: e.code === 'busy' ? 'info' : 'error', text: friendly(e), code: e.code });
  if (isDead(e)) await revive();
}

/** Runs one change. name: the desktop's name of the undo step. plates: whose slicing result is no longer true.
 *  risky: it often fails, and what was sliced must outlive that. The action gets a function (id) → id of now: a slice that
 *  had to be stopped leaves a new engine, in which objects, copies and parts have other numbers.
 *  The answer is what the action returns, true when that is nothing (undefined, or the null of most engine commands); false: it failed and nothing was changed. */
export function change(name, action, { objects = true, config = true, undo = true, risky = false, plates = config ? 'all' : 'current' } = {}) {
  return queued(async () => {
    let taken = false, lost = [], ids = null;
    try {
      if (S.phase === 'slicing') ids = await cancel();
      const old = plates === 'all' ? S.plates.map((_, i) => i) : plates === 'current' ? [S.plate] : plates;
      lost = await rescue(risky ? [] : old);
      if (undo) { await engine.call('snapshot', { name }); taken = true; }
      const result = await action((id) => ids?.get(id) ?? id);
      if (config) { await readConfig(); syncSlot(); }
      if (objects) await readObjects();
      else if (undo && !config) { S.es.undo++; S.es.redo = 0; }
      markStale(old);
      if (S.phase === 'error') { S.phase = 'idle'; S.error = null; }
      if (undo) recorded();
      emit('job', { what: [objects && 'objects', config && 'config'].filter(Boolean), plates: old });
      saveSoon();
      return result ?? true;
    } catch (e) {
      if (e.code === 'canceled') return false;
      console.warn(e);
      if (!isDead(e)) {
        if (taken) await engine.call('undo').then(() => engine.call('drop_redo')).catch(() => {});
        if (config) { await readConfig().catch(() => {}); syncPrinter(); syncSlot(); }
        if (objects) await readObjects().catch(() => {});
        markStale(lost);
      }
      await failed(e);
      return false;
    }
  }, { stops: true });
}

/** Runs something in its turn that is no step of undo, and leaves its errors to the caller; 'busy' while it slices. */
export function inTurn(action) {
  S.working++;
  const answer = working.then(async () => {
    try { free(); return await action(); } catch (e) { if (isDead(e)) await revive(); throw e; } finally { S.working--; emit('state'); }
  });
  working = answer.catch(() => {});
  return answer;
}
/** A command that only reads. Rejects with 'busy' while it slices: the engine answers nothing then. */
export const ask = (name, args) => inTurn(() => engine.call(name, args));

// ---- the page's copy of the job -----------------------------------------------------------------

export async function readConfig() {
  const scopes = ['print', 'filament', 'printer'];
  const [es, project, ...both] = await Promise.all([engine.call('state'), engine.call('config', { scope: 'project' }),
    ...scopes.map((scope) => engine.call('config', { scope })), ...scopes.map((scope) => engine.call('base_config', { scope }))]);
  for (const d of Object.values(es.dirty)) d.changed = d.changed.filter((key) => !/_settings_id$/.test(key)); // names, no settings (skipped_in_dirty of Preset.cpp)
  S.es = es;
  S.cfg = { print: both[0], filament: both[1], printer: both[2], project };
  S.base = { print: both[3], filament: both[4], printer: both[5] };
}
export async function readPresets() { S.presets = await engine.call('presets'); }

const stamps = new Map(), stalePaint = new Set(); // volume -> what the view shows of it
/** Paint of these volumes changed in a way the numbers do not tell; without any: of all. */
export const repaint = (volumes = stamps.keys()) => { for (const v of volumes) stalePaint.add(v); };
export function forgetMeshes() { stamps.clear(); scene.forgetMeshes(); }

/** Reads the objects, and of the meshes and paint only what is new. Tells when that made another plate the current one,
 *  or took something out of the selection: undo, deleting and projects do both. */
export async function readObjects() {
  const o = await engine.call('objects'), ids = new Set(), { plate, selected } = S;
  S.objects = o.objects; S.plate = o.plate; S.plates = o.plates;
  if (S.es) { S.es.undo = o.undo; S.es.redo = o.redo; }
  for (const obj of S.objects) for (const v of obj.volumes) {
    ids.add(v.id);
    const p = v.painted, stamp = `${v.triangles}:${p.support}${p.seam}${p.color}${p.fuzzy}`;
    if (!scene.hasMesh(v.id) || stamps.get(v.id)?.split(':')[0] !== String(v.triangles)) scene.setMesh(v.id, await engine.send('mesh', { object: obj.id, volume: v.id }));
    if (stamps.get(v.id) !== stamp || stalePaint.has(v.id)) await readPaint(obj.id, v);
    stamps.set(v.id, stamp);
  }
  scene.dropMeshes(ids);
  for (const id of [...stamps.keys()]) if (!ids.has(id)) stamps.delete(id);
  S.selected = S.selected.filter((s) => S.objects.some((x) => x.id === s.object && x.instances.some((i) => i.id === s.instance) && (!s.volume || x.volumes.some((v) => v.id === s.volume))));
  if (!S.selected.length) S.selKind = 'plate';
  scene.update();
  if (S.plate !== plate) emit('plate', { plate: S.plate });
  if (S.selected.length !== selected.length) emit('selection');
}
async function readPaint(object, v) {
  const layers = [];
  for (const [kind, on] of Object.entries(v.painted)) if (on)
    for (const state of kind === 'color' ? S.es.colors.map((_, i) => i + 1) : [1, 2])
      layers.push({ kind, state, arrays: await engine.send('painted', { object, volume: v.id, kind, state }) });
  scene.setPaint(v.id, layers);
  stalePaint.delete(v.id);
}

// ---- a new engine -------------------------------------------------------------------------------

/** A fresh engine with the same job; null: without one. exact: the job is the one on the page, its results stay true. */
export async function revive(session, exact = false) {
  reviving = true;
  S.busy = t('compiling');
  emit('state');
  try {
    const s = session === undefined ? lastSession() : session, changed = unsaved();
    await engine.restart();
    await restoreOwn();
    await engine.call('load_profiles');
    if (s) await restoreSession(s, exact); else { await switchPrinter(S.printer, false); if (session === undefined) await putBack(changed); }
    if (!exact) markStale('all');
  } catch (e) {
    console.error(e);
    if (session === undefined && e.code === 'crashed') return await revive(null); // the kept job itself stops the engine
    S.engineError = t(navigator.onLine ? 'pageChanged' : 'engineFail'); // it ran before: a release can have replaced its files
  } finally { reviving = false; S.busy = ''; emit('state'); }
}
