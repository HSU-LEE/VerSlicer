// Plates: choosing, adding, deleting, naming, locking, order; arranging and orienting over several of them.
// Own settings of a plate need engine commands of stage 3 (E4). The lock lives in the page: the engine does not know it.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { emit, on } from './bus.js';
import { engine } from './engine.js';
import { touched } from './history.js';
import { afterOthers, change, queued, readObjects } from './queue.js';
import { saveSoon } from './session.js';
import { dropResult } from './slicing.js';

export const MAX_PLATES = 36;

/** Makes a plate the current one; not a step of undo. Not while it slices. */
export function selectPlate(plate) {
  return queued(async () => {
    if (plate === S.plate && S.phase !== 'error') return true;
    if (S.phase === 'error') { S.phase = 'idle'; S.error = null; }
    await engine.call('set_plate', { plate });
    await readObjects();
    emit('job', { what: ['plates'], plates: [] });
    return true;
  });
}
export const addPlate = () => change('add partplate', () => engine.call('add_plate').then(() => true), { config: false, plates: [] });
/** Deletes a plate and, until the engine can keep them (E4), its models. */
export async function removePlate(plate = S.plate) {
  const ok = await change('delete partplate', async () => {
    const next = plate < S.plate ? S.plate - 1 : Math.min(S.plate, S.plates.length - 2);
    await engine.call('remove_plate', { plate });
    await engine.call('set_plate', { plate: next }); // the engine leaves the number alone when an earlier plate goes
    dropResult(plate);
    locked = new Set([...locked].filter((n) => n !== plate).map((n) => (n > plate ? n - 1 : n)));
  }, { config: false, plates: [] });
  return ok;
}
export const renamePlate = (plate, name) => queued(async () => { await engine.call('rename_plate', { plate, name }); await readObjects(); touched(); saveSoon(); emit('job', { what: ['plates'], plates: [] }); return true; });

// ---- lock ---------------------------------------------------------------------------------------

let locked = new Set();
export const isLocked = (plate = S.plate) => locked.has(plate);
/** A locked plate is left alone by arranging and orienting. */
export function lockPlate(plate = S.plate, lock = !isLocked(plate)) {
  if (lock) locked.add(plate); else locked.delete(plate);
  saveSoon();
  emit('job', { what: ['plates'], plates: [] });
}
export const lockedPlates = () => [...locked];
export const lockPlates = (plates) => { locked = new Set(plates); };
on('opened', ({ project }) => { if (project) locked = new Set(); }); // another job

// ---- order --------------------------------------------------------------------------------------

/** The new number of each plate when one goes to the front: [1, 2, 0] for the third of three. */
export const toFront = (plate, count) => Array.from({ length: count }, (_, n) => (n === plate ? 0 : n < plate ? n + 1 : n));
/** Makes a plate number 1 and the current one; its models, name, lock and result go with it. */
export async function movePlateToFront(plate) {
  if (!(plate > 0)) return false;
  const next = toFront(plate, S.plates.length), names = [...S.plates], items = S.objects.flatMap((o) => o.instances.map((i) => ({ object: o.id, instance: i.id, plate: i.plate })));
  return change('move plate to the front', async () => {
    for (const i of items) if (next[i.plate] !== undefined && next[i.plate] !== i.plate) await engine.call('transform', { object: i.object, instance: i.instance, plate: next[i.plate], drop: false });
    for (const [n, name] of names.entries()) await engine.call('rename_plate', { plate: next[n], name });
    await engine.call('set_plate', { plate: 0 });
    S.results = Object.fromEntries(Object.entries(S.results).map(([n, r]) => { r.summary.plate = next[n]; return [next[n], r]; }));
    locked = new Set([...locked].map((n) => next[n]));
  }, { config: false, plates: [] });
}

// ---- where a copy stands --------------------------------------------------------------------------

const span = (points) => ({ x0: Math.min(...points.map((p) => p[0])), x1: Math.max(...points.map((p) => p[0])), y0: Math.min(...points.map((p) => p[1])), y1: Math.max(...points.map((p) => p[1])) });
/** 'in', 'partly' or 'out' of the space above a plate. box: { min, max } relative to it, printer: S.es.printer */
export function placeOf({ min, max }, printer = S.es?.printer, slack = 0.01) {
  if (!(printer?.area?.length > 2)) return 'in';
  const b = span(printer.area);
  if (printer.area.length > 8) { // round
    const r = (b.x1 - b.x0) / 2, cx = (b.x0 + b.x1) / 2, cy = (b.y0 + b.y1) / 2, far = Math.hypot(Math.max(max[0] - cx, cx - min[0]), Math.max(max[1] - cy, cy - min[1])), near = Math.hypot(Math.max(min[0] - cx, cx - max[0], 0), Math.max(min[1] - cy, cy - max[1], 0));
    return near >= r ? 'out' : far <= r + slack && max[2] <= printer.height + slack ? 'in' : 'partly';
  }
  if (max[0] <= b.x0 || min[0] >= b.x1 || max[1] <= b.y0 || min[1] >= b.y1) return 'out';
  return min[0] >= b.x0 - slack && max[0] <= b.x1 + slack && min[1] >= b.y0 - slack && max[1] <= b.y1 + slack && max[2] <= printer.height + slack ? 'in' : 'partly';
}
/** Inside the space of its plate, or standing completely beside it: the desktop darkens only what crosses the edge. */
export const isPlaced = (i) => i.printable === false || placeOf(i) !== 'partly';
/** Names of the models that cross the edge of a plate, its height or the strip the printer keeps for itself; core/actions.js asks nothing of it. */
export function strays(plate = S.plate) {
  const no = S.es?.printer.excluded ?? [], e = no.length > 2 ? span(no) : null, out = new Set();
  for (const o of S.objects) for (const i of o.instances) if (i.plate === plate && i.printable !== false) {
    if (placeOf(i) === 'partly' || (e && i.max[0] > e.x0 && i.min[0] < e.x1 && i.max[1] > e.y0 && i.min[1] < e.y1)) out.add(o.name);
  }
  return [...out];
}

// ---- moving over plates ----------------------------------------------------------------------------

/** The plate a box in the scene belongs to: its own as long as it touches it, else another one it touches, else its own.
 *  origins: [[x, y]] of all plates */
export function plateUnder({ min, max }, own, origins, printer = S.es.printer) {
  const touches = (n) => origins[n] && placeOf({ min: [min[0] - origins[n][0], min[1] - origins[n][1], 0], max: [max[0] - origins[n][0], max[1] - origins[n][1], 0] }, printer) !== 'out';
  if (touches(own)) return own;
  const other = origins.findIndex((_, n) => touches(n));
  return other < 0 ? own : other;
}
/** End of a drag. items: [{ object, instance, plate, matrix }], matrix relative to that plate. */
export function dropCopies(name, items) {
  const was = new Map(S.objects.flatMap((o) => o.instances.map((i) => [i.id, i.plate]))), plates = [...new Set(items.flatMap((i) => [i.plate, was.get(i.instance)]))];
  return change(name, async () => { for (const { object, instance, plate, matrix } of items) await engine.call('transform', { object, instance, matrix, ...(plate !== was.get(instance) && { plate }) }); }, { config: false, plates });
}

/** One more copy beside a copy: a twentieth of the plate to the right and up (04 §3.2). Answers its place, { object, instance }, or false. */
export const addCopy = ({ object, instance }) => afterOthers(async () => {
  const b = span(S.es.printer.area), step = 0.05 * Math.max(b.x1 - b.x0, b.y1 - b.y0), all = S.objects.find((o) => o.id === object)?.instances ?? [], from = all.find((i) => i.id === instance);
  if (!from) return false;
  let by = step; // further, where the copy of the click before stands already
  while (all.some((i) => i.plate === from.plate && Math.hypot(i.matrix[12] - from.matrix[12] - by, i.matrix[13] - from.matrix[13] - by) < 0.01)) by += step;
  let made = 0;
  const ok = await change('Increase Instances', async () => {
    [made] = (await engine.call('duplicate', { object, instance, count: 1 })).added;
    const matrix = [...from.matrix]; matrix[12] += by; matrix[13] += by;
    await engine.call('transform', { object, instance: made, matrix, drop: false });
  }, { config: false, plates: [from.plate] });
  return ok && { object, instance: made };
});

// ---- arrange, orient -------------------------------------------------------------------------------

const warn = (text) => { emit('notice', { level: 'warning', text, id: 'plate-info' }); return false; };
const on1 = (plate) => S.objects.flatMap((o) => o.instances.filter((i) => i.plate === plate).map((i) => ({ object: o.id, instance: i.id, name: o.name, printable: i.printable !== false })));

/** The models of one plate. options: { gap, rotate } */
export async function arrangePlate(plate = S.plate, options = {}) {
  if (isLocked(plate)) return warn(tr('This plate is locked.\nCannot auto-arrange on this plate.'));
  if (!on1(plate).some((i) => i.printable)) return warn(tr('No arrangeable objects are selected.'));
  let left = 0;
  const ok = await change('Arrange', async () => {
    await engine.call('set_plate', { plate });
    left = (await engine.call('arrange', options)).left_out;
  }, { config: false, plates: [plate] });
  if (ok && left) emit('notice', { level: 'warning', text: tr('Arrangement ignored the following objects which can\'t fit into a single bed:\n%s').replace('%s', strays(plate).join('\n')).trim() });
  return ok;
}
/** Everything on all plates that are not locked: filled one after the other from the first, new ones added when they are needed,
 *  empty ones at the end taken away. The engine arranges one plate at a time; what it puts beside a plate goes on to the next. */
export async function arrangeAll(options = {}) {
  const free = S.plates.map((_, n) => n).filter((n) => !isLocked(n)), items = free.flatMap(on1).filter((i) => i.printable);
  if (!items.length) return warn(S.objects.length && free.length < S.plates.length ? tr('All the selected objects are on a locked plate.\nCannot auto-arrange these objects.') : tr('No arrangeable objects are selected.'));
  const here = S.plate, edge = Math.max(...S.es.printer.area.map((p) => p[0])), never = [];
  const beside = (o, i) => o.objects.find((x) => x.id === i.object)?.instances.find((x) => x.id === i.instance)?.min[0] >= edge;
  const ok = await change('Arrange', async () => {
    const plates = [...free];
    for (const i of items) await engine.call('transform', { object: i.object, instance: i.instance, plate: plates[0], drop: false });
    for (let k = 0, left = items; left.length; k++) {
      if (plates[k] === undefined) { if (S.plates.length + plates.length - free.length >= MAX_PLATES) break; plates.push((await engine.call('add_plate')).plate); }
      if (k) for (const i of left) await engine.call('transform', { object: i.object, instance: i.instance, plate: plates[k], drop: false });
      await engine.call('set_plate', { plate: plates[k] });
      const { left_out } = await engine.call('arrange', { ...options, only: left.map((i) => i.instance) });
      if (!left_out) break;
      const now = await engine.call('objects'), rest = left.filter((i) => beside(now, i));
      if (rest.length === left.length) { never.push(...rest.map((i) => i.name)); break; } // too big for any plate
      left = rest;
    }
    const now = await engine.call('objects'), used = new Set(now.objects.flatMap((o) => o.instances.map((i) => i.plate)));
    let last = now.plates.length - 1;
    for (; last > 0 && !used.has(last) && !isLocked(last); last--) { await engine.call('remove_plate', { plate: last }); dropResult(last); }
    await engine.call('set_plate', { plate: Math.min(here, last) });
  }, { config: false, plates: Array.from({ length: MAX_PLATES }, (_, n) => n).filter((n) => !isLocked(n)) });
  if (ok && never.length) emit('notice', { level: 'warning', text: tr('Arrangement ignored the following objects which can\'t fit into a single bed:\n%s').replace('%s', [...new Set(never)].join('\n')) });
  return ok;
}
/** Best side down. objects: ids; plate: all of that plate; locked plates are left alone. */
export async function orientAll({ objects, plate } = {}) {
  if (plate !== undefined && isLocked(plate)) return warn(tr('This plate is locked.\nCannot auto-orient on this plate.'));
  const wanted = (S.objects ?? []).filter((o) => (plate === undefined ? !objects || objects.includes(o.id) : o.instances.some((i) => i.plate === plate))), can = wanted.filter((o) => o.instances.some((i) => !isLocked(i.plate)));
  if (!can.length) return wanted.length ? warn(tr('All the selected objects are on a locked plate.\nCannot auto-orient these objects.')) : false;
  return change('Orient', async () => { if (plate !== undefined) await engine.call('set_plate', { plate }); for (const o of can) await engine.call('orient', { object: o.id }); }, { config: false, plates: [...new Set(can.flatMap((o) => o.instances.map((i) => i.plate)))] });
}
