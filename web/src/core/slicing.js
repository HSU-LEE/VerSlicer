// Slicing, one plate at a time, and the results of all plates. The engine keeps one result and forgets it at the next
// change; the page therefore holds everything a result needs, and only a change that names a plate makes it stale.
import { S, hasModel } from '../state.js';
import { emit, on } from './bus.js';
import { EngineError, engine } from './engine.js';
import { inTurn, isDead, isReviving, queued, revive, settled } from './queue.js';
import { tidyGcodes } from './plate-gcode.js';
import { placeOf, selectPlate } from './plates.js';
import { scene } from './scene.js';
import { pref } from './prefs.js';
import { keep, saveSession } from './session.js';

const MEMORY = 700e6; // bytes of toolpaths kept for plates that are not on show
let run = 0, sent = false, taking = null, holds = null, slicingAll = false; // holds: the plate whose sliced file the engine still has

/** The last result of a plate, or null: { summary, moves, tower (as prime_tower of the engine tells it, or null), stale, seconds, previous, gcode(), sliced3mf() }.
 *  A new slice makes a new object, so a drawing can compare it with the one it shows. */
export const result = (plate = S.plate) => S.results[plate] ?? null;
/** The result as long as it is true. */
export const fresh = (plate = S.plate) => { const r = result(plate); return r && !r.stale ? r : null; };
export function markStale(plates) {
  if (S.project.only) return; // a file that is only looked at stays as it is
  for (const n of plates === 'all' ? Object.keys(S.results) : plates) if (S.results[n]) S.results[n].stale = true;
}
/** The plates have other numbers now: order[n] is the new one of plate n, -1 when it is gone. */
export function moveResults(order) {
  S.results = Object.fromEntries(Object.entries(S.results).filter(([n]) => order[n] >= 0).map(([n, r]) => { r.summary.plate = order[n]; return [order[n], r]; }));
}
/** After plate n was removed the others move up. */
export const dropResult = (n) => moveResults(S.plates.map((_, p) => (p === n ? -1 : p > n ? p - 1 : p)));
/** Whether there is something to print; what stands completely beside the plate is not. */
export const hasPrintable = (plate = S.plate) => S.objects.some((o) => o.instances.some((i) => i.plate === plate && i.printable !== false && placeOf(i) !== 'out'));
/** The plates that have something to print. */
export const filledPlates = () => S.plates.map((_, n) => n).filter((n) => hasPrintable(n));

/** The toolpaths of the last slice, or of a G-code file that was read, with all that Preview colours by. */
export const readMoves = async () => ({ ...await engine.send('toolpaths'), ...await engine.send('toolpathValues', { names: 'feedrate,acceleration,jerk,pressure_advance' }) });

/** Slices a plate. The answer is true when there is a new result; what went wrong is in S.error. */
export async function slicePlate(plate = S.plate) {
  const can = () => S.phase !== 'slicing' && (plate === S.plate ? hasModel() : hasPrintable(plate));
  if (!can()) return false;
  if (!S.engineReady || !S.printerReady) { S.wantSlice = true; emit('state'); return false; }
  if (plate !== S.plate) await selectPlate(plate);
  await settled();
  try { await tidyGcodes(plate); } catch (e) { if (e.code === 'busy') return false; throw e; } // pressed twice: the other one has begun
  if (!can() || plate !== S.plate) return false; // pressed twice, or the model went meanwhile
  Object.assign(S, { wantSlice: false, proposal: null, phase: 'slicing', error: null, progress: { percent: 0, text: '' } });
  const mine = ++run, began = performance.now();
  emit('slicing', { plate });
  emit('state');
  try {
    sent = false;
    await (taking = rescue([plate]));
    if (mine !== run) return false;
    const session = await saveSession();
    if (mine !== run) return false;
    keep(session); // a slice that takes the tab down must not take the job with it
    await sendThumbnail();
    if (mine !== run) return false;
    sent = true;
    const r = await engine.slice({ mixed_temperatures: pref('enable_high_low_temp_mixed_printing') });
    if (mine !== run) return false;
    if (!r.done) throw Object.assign(new Error(r.error), { code: r.error, key: r.key, objects: r.objects?.map((o) => o.object ?? o) });
    const tower = r.wipe_tower ? await engine.call('prime_tower', { plate }) : null, moves = await readMoves(), code = new Blob([await engine.send('read', { path: r.gcode })]);
    if (mine !== run) return false;
    holds = plate;
    const made = S.results[plate] = {
      summary: { ...r, plate }, tower, moves, stale: false, seconds: (performance.now() - began) / 1000, at: Date.now(), previous: S.results[plate]?.summary ?? null,
      gcode: async () => new Uint8Array(await code.arrayBuffer()), sliced3mf: () => sliced3mf(made),
    };
    tooMuch(S.results, plate);
    S.phase = 'idle';
    emit('result', { plate });
    emit('state');
    return true;
  } catch (e) {
    if (mine !== run || e.code === 'canceled') return false;
    markStale([plate]);
    S.phase = 'error';
    S.error = { message: e.message, code: e.code, key: e.key, objects: e.objects, plate };
    emit('state');
    if (isDead(e)) await queued(() => revive());
    return false;
  }
}

/** One plate after the other; plates with a true result are left alone. Stops at the first error and at Cancel. */
export async function sliceAll() {
  const from = run;
  let done = 0;
  slicingAll = true;
  try {
    for (let n = 0; n < S.plates.length; n++) {
      if (!hasPrintable(n) || fresh(n)) continue;
      if (!await slicePlate(n) || run !== from + ++done) return false;
    }
    return true;
  } finally { slicingAll = false; }
}

/** Slices what Preview shows, when nothing else does (Plater.cpp:9234). */
export function slicePreview() {
  if (S.tab === 'preview' && !slicingAll && S.engineReady && S.printerReady && !S.busy && S.phase !== 'slicing' && hasPrintable() && !fresh()) slicePlate();
}
let timer = 0;
// Opening the tab slices by itself. A command that opens it and slices has its turn first, hence the timeout.
on('tab', ({ to }) => { if (to === 'preview') setTimeout(slicePreview); });
/** "Auto slice after changes". */
on('job', ({ what }) => {
  if (S.tab !== 'preview' || !pref('auto_slice_after_change') || !what.some((w) => w === 'objects' || w === 'config')) return;
  clearTimeout(timer);
  timer = setTimeout(slicePreview, 1000 * Math.max(0, Number(pref('auto_slice_change_delay_seconds')) || 0));
});

/** Stops a slice. An engine that does not hear is replaced by a new one that gets the job back, without its steps of undo.
 *  The answer is then a Map of the numbers of objects, copies and parts: before → now. */
export async function cancel() {
  if (S.phase !== 'slicing') return;
  run++;
  S.phase = 'idle';
  let ids = null;
  if (sent) { // before that nothing runs that would have to be stopped
    const old = S.objects;
    holds = null;
    markStale([S.plate]);
    emit('state');
    if (!await engine.stopSlice()) { await revive(undefined, true); ids = renumbered(old, S.objects); }
  } else await taking; // it may be on another plate
  emit('state');
  return ids;
}
/** The same objects in a new engine. An empty Map when they are not the same. */
export function renumbered(old, now) {
  const all = (list) => list.flatMap((o) => [o.id, ...o.instances.map((i) => i.id), ...o.volumes.map((v) => v.id)]), shape = (list) => list.map((o) => `${o.name}/${o.instances.length}/${o.volumes.length}`).join('|'), a = all(old), b = all(now);
  return new Map(shape(old) === shape(now) ? a.map((id, i) => [id, b[i]]) : []);
}
/** The same for a button: waits its turn. */
export const cancelSlice = () => queued(cancel, { stops: true });

export async function sendThumbnail(plate = S.plate) {
  const picture = scene.thumbnail(plate, 512);
  if (picture) await engine.send('thumbnail', picture);
}
export function progress({ percent, text }) {
  if (S.phase !== 'slicing') return;
  S.progress = { percent: Math.max(S.progress.percent, Math.min(100, percent)), text };
  emit('progress', { plate: S.plate, ...S.progress });
}

// ---- the sliced file ----------------------------------------------------------------------------

const exportSliced = () => engine.send('exportFile', { command: 'export_3mf', path: '/work/out.gcode.3mf', args: { gcode: true } });
/** Takes the sliced file out of the engine before a change that leaves this result true. stale: the plates it does not.
 *  The answer: the plates whose file is gone now, also when the change does not happen. */
export async function rescue(stale = []) {
  const plate = holds, r = fresh(plate);
  holds = null;
  if (!r || r.file || isReviving()) return [];
  if (stale.includes(plate)) return [plate];
  const now = S.plate;
  try {
    if (plate !== now) await engine.call('set_plate', { plate });
    r.file = new Blob([await exportSliced()]);
    if (plate !== now) await engine.call('set_plate', { plate: now });
    return [];
  } catch (e) { console.warn('sliced file', e); return [plate]; }
}
/** The .gcode.3mf of a result as bytes. Plates can have moved up since it was made. */
async function sliced3mf(r) {
  if (!r.file) await inTurn(async () => {
    if (S.results[holds] === r) await rescue();
    if (!r.file) { r.stale = true; throw new EngineError('not_sliced', 'not_sliced'); }
  });
  return new Uint8Array(await r.file.arrayBuffer());
}
/** "Export all plate sliced file": the .gcode.3mf of all plates with something to print, as bytes. All have to be sliced. */
export async function allSliced() {
  const plates = filledPlates(), pack = () => inTurn(async () => {
    const files = [];
    try {
      for (const plate of plates) {
        const r = fresh(plate), path = `/work/all_${plate + 1}.gcode`;
        if (!r) throw new EngineError('not_sliced', 'not_sliced');
        const bytes = (await r.gcode()).buffer;
        await engine.send('write', { path, bytes }, [bytes]);
        files.push({ plate, gcode: path });
      }
      return await engine.send('exportFile', { command: 'export_3mf', path: '/work/all.gcode.3mf', args: { plates: files } });
    } finally { if (files.length) await engine.send('remove', { paths: files.map((f) => f.gcode) }).catch(() => {}); }
  });
  try { return await pack(); } catch (e) { if (e.code !== 'not_sliced') throw e; }
  // A new engine, after a slice was stopped or the job was opened again, does not know what the others have sliced.
  const here = S.plate;
  for (const plate of plates) if (!await slicePlate(plate)) throw new EngineError('not_sliced', 'not_sliced');
  await selectPlate(here);
  return pack();
}
/** Many big plates: the toolpaths of the oldest ones go, and those plates have to be sliced again, or read again from their file. */
export function tooMuch(results, shown) {
  const size = (r) => Object.values(r.moves).reduce((n, a) => n + (a.byteLength ?? 0), 0);
  const others = Object.entries(results).filter(([n]) => Number(n) !== shown).map(([, r]) => r).sort((a, b) => b.at - a.at);
  let total = 0;
  for (const r of others) if ((total += size(r)) > MEMORY) { r.moves = {}; r.stale = !r.again; }
}
