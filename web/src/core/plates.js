// Plates: choosing, adding, deleting, naming, locking, order, settings of their own, the prime tower; arranging and orienting.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { emit } from './bus.js';
import { engine } from './engine.js';
import { touched } from './history.js';
import { pref } from './prefs.js';
import { afterOthers, change, inTurn, queued, readObjects } from './queue.js';
import { saveSoon } from './session.js';
import { dropResult, moveResults } from './slicing.js';

export const MAX_PLATES = 36;
const only = { config: false, plates: [] }; // no result becomes stale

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
/** A new one at the end, the current one from now on. Models that stand where it comes belong to it. */
export const addPlate = () => change('add partplate', () => engine.call('add_plate', { adopt: true }).then(() => true), only);
/** Deletes a plate. Its models stay and stand beside the plates, as in the program; models: they go, too. */
export const removePlate = (plate = S.plate, { models = false } = {}) => change('delete partplate', async () => {
  await engine.call('remove_plate', { plate, keep_objects: !models });
  dropResult(plate);
}, only);
export const renamePlate = (plate, name) => queued(async () => { await engine.call('rename_plate', { plate, name }); await readObjects(); touched(); saveSoon(); emit('job', { what: ['plates'], plates: [] }); return true; });
/** "Duplicate Current Plate": its models once more on a new plate at the end. */
export const duplicatePlate = (plate = S.plate) => change('duplicate partplate', () => engine.call('duplicate_plate', { plate }).then(() => true), only);
/** Makes a plate number 1 and the current one; everything it has goes with it. */
export const movePlateToFront = (plate) => (plate > 0 ? change('move plate to the front', async () => { moveResults((await engine.call('move_plate', { plate, to: 0 })).order); }, only) : Promise.resolve(false));

// ---- what a plate has of its own -------------------------------------------------------------------

const own = (plate) => S.plateInfo[plate]?.values ?? {};
export const isLocked = (plate = S.plate) => Boolean(S.plateInfo[plate]?.locked);
/** A locked plate is left alone by arranging and orienting. */
export const lockPlate = (plate = S.plate, locked = !isLocked(plate)) => change('lock partplate', () => engine.call('lock_plate', { plate, locked }).then(() => true), only);
/** A setting of a plate, or undefined: as in the job. */
export const plateValue = (key, plate = S.plate) => { const v = own(plate)[key]; return Array.isArray(v) ? v.map(Number) : v; };
/** Whether its button lights up (PartPlate::render_icons). */
export const isCustomized = (plate) => Object.keys(own(plate)).some((key) => key !== 'skirt_start_angle');
/** values: null gives a setting back to the job. */
export const setPlateValues = (plate, values, name = 'Plate Settings') => change(name, () => engine.call('plate_config', { plate, values }).then(() => true), { config: false, plates: [plate] });
export const printsByObject = (plate = S.plate) => (own(plate).print_sequence ?? [S.cfg.print.print_sequence].flat()[0]) === 'by object';
/** Only some printers have a choice of plates. */
export const hasPlateTypes = () => Boolean(S.es?.printer.bbl) || ['1', true].includes([S.cfg.printer.support_multi_bed_types].flat()[0]);

/** Order of the filaments on the first layer: [2, 1], or null for automatic. */
export const firstOrder = (plate = S.plate) => { const list = plateValue('first_layer_print_sequence', plate); return list?.[0] ? list : null; };
/** The orders of the other layers, [{ from, to, order }], or null for automatic. */
export function otherOrders(plate = S.plate) {
  const list = plateValue('other_layers_print_sequence', plate), count = Number([plateValue('other_layers_print_sequence_nums', plate)].flat()[0]) || 0, long = list?.length / count;
  return count && long > 2 ? Array.from({ length: count }, (_, n) => { const [from, to, ...order] = list.slice(n * long, (n + 1) * long); return { from, to, order }; }) : null;
}
/** Both as the engine wants them; null: automatic. */
export const orderValues = (first, others) => ({
  first_layer_print_sequence: first, other_layers_print_sequence: others?.length ? others.flatMap(({ from, to, order }) => [from, to, ...order]) : null, other_layers_print_sequence_nums: others?.length ? String(others.length) : null,
});

/** The prime towers as they will be printed: [{ plate, x, y, width, depth, height, brim, sliced, filaments }], only of plates that have one. */
export async function primeTowers(plates = S.plates.map((_, n) => n)) {
  const on = (key) => [S.cfg.print[key]].flat()[0], out = [];
  if (!['1', true].includes(on('enable_prime_tower')) || (S.es.filaments.length < 2 && String(on('timelapse_type')) !== '1')) return out;
  for (const plate of plates) {
    // By the time it is its turn the plate can be gone.
    const tower = await inTurn(async () => { const t = plate < S.plates.length ? await engine.call('prime_tower', { plate }) : {}; return t.shown && { ...t, filaments: (await engine.call('plate_config', { plate })).filaments }; });
    if (tower) out.push(tower);
  }
  return out;
}
/** The front left corner, in mm of the plate; the engine keeps it on the plate. */
export const moveTower = (plate, x, y, name = 'Move Object') => change(name, () => engine.call('prime_tower', { plate, x, y }).then(() => true), { config: false, plates: [plate] });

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
/** End of a drag. items: [{ object, instance, plate, matrix, sunk }], matrix relative to that plate; sunk: it was pushed into the plate and stays there. */
export function dropCopies(name, items) {
  const was = new Map(S.objects.flatMap((o) => o.instances.map((i) => [i.id, i.plate]))), plates = [...new Set(items.flatMap((i) => [i.plate, was.get(i.instance)]))];
  return change(name, async () => { for (const { object, instance, plate, matrix, sunk } of items) await engine.call('transform', { object, instance, matrix, ...(plate !== was.get(instance) && { plate }), ...(sunk && { drop: false }) }); }, { config: false, plates });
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
const on1 = (plate) => S.objects.flatMap((o) => o.instances.filter((i) => i.plate === plate).map((i) => ({ object: o.id, instance: i.id, printable: i.printable !== false })));
const NO_ROOM = 'Arrangement ignored the following objects which can\'t fit into a single bed:\n%s';
const tellLeft = (names) => { if (names.length) emit('notice', { level: 'warning', text: tr(NO_ROOM).replace('%s', [...new Set(names)].join('\n')) }); };
/** The preferences of the arrange panel; printing by object has its own spacing and turning (GLCanvas3D::get_arrange_settings). */
export const arrangeKeys = () => {
  const more = [S.cfg.print?.print_sequence].flat()[0] === 'by object' ? '_seq_print' : '';
  return { gap: `arrange.min_object_distance_fff${more}`, rotate: `arrange.enable_rotation_fff${more}`, multi: 'arrange.allow_multi_materials_on_same_plate', avoid: 'arrange.avoid_extrusion_cali_region', align: 'arrange.align_to_y_axis' };
};
/** Printers with a lidar keep a place on the plate for it. */
export const scansFirstLayer = () => Boolean(S.es?.printer.bbl) && ['1', true].includes([S.cfg.printer.scan_first_layer].flat()[0]);
export function arrangeOptions() {
  const keys = arrangeKeys(), rotate = Boolean(pref(keys.rotate));
  return { gap: Number(pref(keys.gap)) || 0, rotate, multi_material: Boolean(pref(keys.multi)), align_y: !rotate && Boolean(pref(keys.align)), avoid_region: scansFirstLayer() && Boolean(pref(keys.avoid)) };
}

/** The models that stand on one plate; what waits beside it stays there. */
export async function arrangePlate(plate = S.plate, options = arrangeOptions()) {
  if (isLocked(plate)) return warn(tr('This plate is locked.\nCannot auto-arrange on this plate.'));
  if (!on1(plate).some((i) => i.printable)) return warn(tr('No arrangeable objects are selected.'));
  const got = await change('Arrange', async () => { await engine.call('set_plate', { plate }); return engine.call('arrange', { ...options, all_plates: false }); }, { config: false, plates: [plate] });
  if (got) tellLeft(got.names ?? []);
  return Boolean(got);
}
/** Everything on all plates that are not locked and print in the order of the job: new plates are made when they are needed,
 *  empty ones at the end taken away. */
export async function arrangeAll(options = arrangeOptions()) {
  const all = S.plates.map((_, n) => n), free = all.filter((n) => !isLocked(n));
  if (!free.flatMap(on1).some((i) => i.printable)) return warn(S.objects.length && free.length < all.length ? tr('All the selected objects are on a locked plate.\nCannot auto-arrange these objects.') : tr('No arrangeable objects are selected.'));
  const got = await change('Arrange', async () => {
    const kept = all.filter(isLocked).map((n) => [n, on1(n)[0]?.instance]).filter(([, id]) => id), answer = await engine.call('arrange', { ...options, all_plates: true });
    if (kept.length && answer.plates < all.length) { // a locked plate moves up when an empty one before it goes
      const { objects } = await engine.call('objects'), order = all.map(() => -1);
      for (const [n, id] of kept) order[n] = objects.flatMap((o) => o.instances).find((i) => i.id === id)?.plate ?? -1;
      moveResults(order);
    }
    return answer;
  }, { config: false, plates: free });
  if (got) tellLeft(got.names ?? []);
  return Boolean(got);
}
/** Best side down. objects: ids; plate: all of that plate; locked plates are left alone. */
export async function orientAll({ objects, plate } = {}) {
  if (plate !== undefined && isLocked(plate)) return warn(tr('This plate is locked.\nCannot auto-orient on this plate.'));
  const wanted = (S.objects ?? []).filter((o) => (plate === undefined ? !objects || objects.includes(o.id) : o.instances.some((i) => i.plate === plate))), can = wanted.filter((o) => o.instances.some((i) => !isLocked(i.plate)));
  if (!can.length) return wanted.length ? warn(tr('All the selected objects are on a locked plate.\nCannot auto-orient these objects.')) : false;
  return change('Orient', async () => { if (plate !== undefined) await engine.call('set_plate', { plate }); for (const o of can) await engine.call('orient', { object: o.id }); }, { config: false, plates: [...new Set(can.flatMap((o) => o.instances.map((i) => i.plate)))] });
}
