// What can be done to objects, parts and copies. Matrices are column-major, in mm, relative to the plate (three.js order).
import * as THREE from 'three';
import { S } from '../state.js';
import { t } from '../i18n.js';
import { emit } from './bus.js';
import { engine } from './engine.js';
import { afterOthers, change, repaint } from './queue.js';
import { scene } from './scene.js';

// ---- selection ----------------------------------------------------------------------------------

/** items: [{ object, instance, volume? }] */
export function select(items) {
  S.selected = items;
  S.selKind = items[0]?.volume ? 'part' : items.length ? 'object' : 'plate'; // nothing chosen: the plate, as in the program's list
  emit('selection');
  emit('state');
}
export const everything = () => S.objects.flatMap((o) => o.instances.filter((i) => i.plate === S.plate).map((i) => ({ object: o.id, instance: i.id })));
/** What a tool acts on: the selection, or the only model. */
export const targets = () => { if (S.selected.length) return S.selected; const all = everything(); return all.length === 1 ? all : []; };
/** The copies of an object that stand on the plate on show. */
export const copiesOf = (object) => everything().filter((i) => i.object === object);
export const objectOf = (id) => S.objects.find((o) => o.id === id);
export const instanceOf = ({ object, instance }) => objectOf(object)?.instances.find((i) => i.id === instance);

/** { min, max } around some copies, or null. */
export function boxOf(items) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const item of items) {
    const i = instanceOf(item);
    if (i) for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], i.min[k]); max[k] = Math.max(max[k], i.max[k]); }
  }
  return max[0] > min[0] ? { min, max } : null;
}

// ---- the plate ----------------------------------------------------------------------------------

/** The part of the plate a model can use, without the strip the printer keeps for itself. */
export function freePlate() {
  const xs = S.es.printer.area.map((p) => p[0]), ys = S.es.printer.area.map((p) => p[1]), ex = S.es.printer.excluded;
  const all = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  if (S.es.printer.area.length > 8) { const r = (all.x1 - all.x0) / 2 / Math.SQRT2, x = (all.x0 + all.x1) / 2, y = (all.y0 + all.y1) / 2; return { all, round: true, options: [{ x0: x - r, y0: y - r, x1: x + r, y1: y + r }] }; }
  if (ex.length < 3) return { all, options: [all] };
  const e = { x0: Math.min(...ex.map((p) => p[0])), y0: Math.min(...ex.map((p) => p[1])), x1: Math.max(...ex.map((p) => p[0])), y1: Math.max(...ex.map((p) => p[1])) };
  const options = [{ ...all, x0: Math.max(all.x0, e.x1) }, { ...all, x1: Math.min(all.x1, e.x0) }, { ...all, y0: Math.max(all.y0, e.y1) }, { ...all, y1: Math.min(all.y1, e.y0) }].filter((o) => o.x1 - o.x0 > 20 && o.y1 - o.y0 > 20);
  return { all, options: options.length ? options : [all] };
}
export function fitsPlate(i) {
  const [w, d, h] = i.max.map((m, k) => m - i.min[k]), { all, round } = freePlate();
  return h <= S.es.printer.height && (round ? Math.hypot(w, d) <= all.x1 - all.x0 : w <= all.x1 - all.x0 && d <= all.y1 - all.y0);
}

// ---- moving -------------------------------------------------------------------------------------

const only = { config: false };
/** The plates whose result is no longer true. whole: the objects change with all their copies, as they do with a part. */
const stale = (items, whole = false) => ({ config: false, plates: [...new Set(items.flatMap((i) => (whole || i.volume ? objectOf(i.object)?.instances ?? [] : [instanceOf(i)])).map((i) => i?.plate))].filter((n) => n >= 0) });
export const staleAll = (objects) => stale(objects.map((object) => ({ object })), true);
const M = () => new THREE.Matrix4();
export const about = (c, m) => M().makeTranslation(c.x, c.y, c.z).multiply(m).multiply(M().makeTranslation(-c.x, -c.y, -c.z));
/** Other copies of an object turn and grow with the one that was changed, each keeping its own place and its own turn on the plate
 *  (Selection::synchronize_unselected_instances). before, after: matrices of the changed copy; other: matrix of another one. */
export function follow(before, after, other) {
  const bare = (m) => m.clone().setPosition(0, 0, 0), at = new THREE.Vector3().setFromMatrixPosition(other);
  return bare(other).multiply(bare(before).invert()).multiply(bare(after)).setPosition(at.x, at.y, at.z);
}
/** Applies a plate-space matrix around the centre of some copies. together: the other copies of their objects follow. Inside an action only. */
export async function transformItems(items, make, together = false) {
  const box = boxOf(items);
  if (!box) return;
  const c = new THREE.Vector3(...box.max.map((m, i) => (m + box.min[i]) / 2)), D = make(c, box), done = new Set(items.map((i) => i.instance));
  const put = (object, instance, matrix) => engine.call('transform', { object, instance, matrix: matrix.elements });
  for (const item of items) {
    const before = M().fromArray(instanceOf(item).matrix), after = M().multiplyMatrices(D, before);
    await put(item.object, item.instance, after);
    if (together) for (const i of objectOf(item.object).instances) if (!done.has(i.id)) { done.add(i.id); await put(item.object, i.id, follow(before, after, M().fromArray(i.matrix))); }
  }
}
/** items: [{ object, instance, matrix }] as the handles leave them. */
export const setMatrices = (name, items) => change(name, async () => { for (const { object, instance, matrix } of items) await engine.call('transform', { object, instance, matrix }); }, stale(items));
export const moveBy = (x, y, z = 0, items = targets()) => change('Move Object', () => transformItems(items, () => M().makeTranslation(x, y, z)), stale(items));
/** Moves the middle of the selection to a place on one axis (0, 1, 2). */
export const moveTo = (axis, value, items = targets()) => change('Set Position', () => transformItems(items, (c) => { const v = [0, 0, 0]; v[axis] = value - c.getComponent(axis); return M().makeTranslation(...v); }), stale(items));
export const rotateBy = (axis, degrees, items = targets()) => change('Rotate Object', () => transformItems(items, (c) => about(c, M().makeRotationAxis(new THREE.Vector3(axis === 0, axis === 1, axis === 2).multiplyScalar(1), THREE.MathUtils.degToRad(degrees))), axis !== 2), stale(items, axis !== 2));
export async function scaleBy(x, y = x, z = x, items = targets()) {
  const ok = await change('Scale Object', () => transformItems(items, (c) => about(c, M().makeScale(x, y, z)), true), stale(items, true));
  if (ok && (Math.max(x, y, z) > 1.5 || Math.min(x, y, z) < 0.6)) scene.fit();
  return ok;
}
/** Another size on one axis; the others follow unless keep is false. */
export function resize(axis, mm, keep = true, items = targets()) {
  const b = boxOf(items);
  if (!b || !(mm > 0)) return Promise.resolve(false);
  const f = mm / (b.max[axis] - b.min[axis]);
  return scaleBy(...[0, 1, 2].map((k) => (keep || k === axis ? f : 1)), items);
}
export async function scaleToFit(items = targets().length ? targets() : everything()) {
  const b = boxOf(items);
  if (!b) return false;
  const [w, d, h] = b.max.map((m, k) => m - b.min[k]);
  const { s, o } = freePlate().options.map((o) => ({ o, s: 0.98 * Math.min((o.x1 - o.x0) / w, (o.y1 - o.y0) / d, S.es.printer.height / h) })).sort((x, y) => y.s - x.s)[0];
  const ok = await change('Scale To Fit', () => transformItems(items, (c) => M().makeTranslation((o.x0 + o.x1) / 2 - c.x, (o.y0 + o.y1) / 2 - c.y, 0).multiply(about(c, M().makeScale(s, s, s))), true), stale(items, true));
  scene.fit();
  return ok;
}
export function center(items = targets().length ? targets() : everything()) {
  const { all: p } = freePlate();
  return change('Move Object', () => transformItems(items, (c) => M().makeTranslation((p.x0 + p.x1) / 2 - c.x, (p.y0 + p.y1) / 2 - c.y, 0)), stale(items));
}
export const mirror = (axis = 0, items = targets()) => change('Mirror Object', () => transformItems(items, (c) => about(c, M().makeScale(...[0, 1, 2].map((k) => (k === axis ? -1 : 1)))), true), stale(items, true));
/** Finds the best side down by itself. */
export const orient = (objects = [...new Set((targets().length ? targets() : everything()).map((i) => i.object))]) => change('Orient', async () => { for (const object of objects) await engine.call('orient', { object }); }, staleAll(objects));

// ---- places -------------------------------------------------------------------------------------

/** Finds room for what was just added. The other models stay; what does not fit is put beside the plate. Returns how many. */
export const place = async (ids) => (ids.length ? (await engine.call('arrange', { only: ids })).left_out : 0);
const tellLeft = (left, key) => { if (left) emit('notice', { level: 'warning', text: t(key, { n: left }) }); };
/** Arranges the plate on show; options: { gap, rotate }. */
export async function arrange(options = {}) {
  let left = 0;
  const ok = await change('Arrange', async () => { left = (await engine.call('arrange', options)).left_out; }, only);
  if (ok) tellLeft(left, 'leftOut');
  return ok;
}
/** Runs an action that answers with the ids of what it added, and finds room for them; the first model stays in the middle. */
async function adding(name, action) {
  let left = 0;
  const ok = await change(name, async () => { const ids = await action(); if (everything().length) left = await place(ids); }, only);
  if (ok) tellLeft(left, 'leftAside');
  return ok;
}

// ---- adding, removing ---------------------------------------------------------------------------

/** More copies (instances) of the selected object. */
export function addInstances(count = 1, item = targets()[0] ?? everything()[0]) {
  if (!item || !(count > 0)) return Promise.resolve(undefined);
  return adding('Increase Instances', async () => (await engine.call('duplicate', { object: item.object, instance: item.instance, count })).added);
}
export const removeInstance = (item = targets()[0]) => afterOthers(() => {
  const o = item && objectOf(item.object);
  if (!o || o.instances.length < 2) return false;
  return change('Decrease Instances', () => engine.call('remove', { object: o.id, instance: o.instances.at(-1).id }).then(() => true), stale([{ object: o.id, instance: o.instances.at(-1).id }]));
});
export function remove(items = targets()) {
  if (!items.length) return Promise.resolve(undefined);
  select([]);
  return change('Delete Selected Objects', async () => {
    const gone = new Set(items.map((i) => i.volume));
    for (const id of new Set(items.filter((i) => i.volume).map((i) => i.object))) await handOver(id, objectOf(id).volumes.filter((v) => !gone.has(v.id)));
    for (const i of items) await engine.call('remove', i.volume ? { object: i.object, volume: i.volume } : i);
  }, stale(items));
}
/** The settings of the last part that stays become those of its object: it has no row of its own any more (ObjectList::del_subobject_from_object). */
async function handOver(object, left) {
  const own = left.length === 1 ? Object.entries(left[0].config).filter(([k, v]) => k !== 'extruder' || Number(v) > 0) : [];
  if (!own.length) return;
  await engine.call('set_object_options', { object, volume: left[0].id, values: Object.fromEntries(own.map(([k]) => [k, null])) });
  await engine.call('set_object_options', { object, values: Object.fromEntries(own) });
}
/** Of all plates. */
export function removeEverything() {
  select([]);
  return S.objects.length ? change('Delete All Objects', async () => { for (const o of S.objects) await engine.call('remove', { object: o.id }); }, { config: false, plates: 'all' }) : Promise.resolve(false);
}
/** Of the plate on show. */
export function removeAll() {
  const items = everything();
  select([]);
  return items.length ? change('Delete All Objects', async () => { for (const i of items) await engine.call('remove', i); }, only) : Promise.resolve(false);
}
/** Exactly so many copies of an object: "Set number of instances". New ones stand beside the last, each a twentieth of the plate further. */
export function setInstances(object, count) {
  const o = objectOf(object), have = o?.instances.length ?? 0;
  if (!o || !(count >= 1) || count === have) return Promise.resolve(false);
  select([]);
  return change(`Set numbers of copies to ${count}`, async () => {
    for (const i of o.instances.slice(count)) await engine.call('remove', { object, instance: i.id });
    if (count <= have) return;
    const last = o.instances.at(-1), { all } = freePlate(), by = 0.05 * Math.max(all.x1 - all.x0, all.y1 - all.y0), { added } = await engine.call('duplicate', { object, instance: last.id, count: count - have });
    for (const [k, instance] of added.entries()) { const matrix = [...last.matrix]; matrix[12] += by * (k + 1); matrix[13] += by * (k + 1); await engine.call('transform', { object, instance, matrix, drop: false }); }
  }, staleAll([object]));
}
/** Prints these copies or leaves them out. */
export const setPrintable = (items, on) => change(items.length > 1 ? `Set Selection ${on ? 'Printable' : 'Unprintable'}` : `Set ${on ? 'Printable' : 'Unprintable'}`, async () => { for (const { object, instance } of items) await engine.call('transform', { object, instance, printable: on, drop: false }); }, stale(items));
/** Puts the selection on the plate. The engine does it after every change; this one changes nothing else. */
export const drop = (items = targets()) => change('Move Object', async () => { for (const { object, instance } of items) await engine.call('transform', { object, instance }); }, stale(items));
/** rows: [{ object, volume? }]; slot: 1…, 0 for "Default". A filament of the object goes for all its parts. */
export const setFilament = (rows, slot) => change(rows.length > 1 ? 'Change Filaments' : 'Change Filament', async () => {
  for (const { object, volume } of rows) {
    const o = objectOf(object), v = volume && o.volumes.find((x) => x.id === volume);
    if (v && !/^(part|modifier)$/.test(v.type)) continue;
    await engine.call('set_object_options', { object, ...(volume && { volume }), values: { extruder: volume ? slot || null : slot || 1 } });
    if (!volume) for (const p of o.volumes) if (p.type === 'part' && p.extruder) await engine.call('set_object_options', { object, volume: p.id, values: { extruder: null } });
  }
}, stale(rows, true));
/** Own settings of objects and parts as they are now; the filament is no such setting. */
export const ownSettings = ({ object, volume }) => { const o = objectOf(object), { extruder, ...own } = (volume ? o?.volumes.find((v) => v.id === volume)?.config : o?.config) ?? {}; return own; };
/** Puts these in the place of the own settings of each row; {} takes all away ("Reset Options"). */
export const setOwnSettings = (rows, values, name = 'Paste settings') => change(name, async () => { for (const row of rows) await engine.call('set_object_options', { object: row.object, ...(row.volume && { volume: row.volume }), values: { ...Object.fromEntries(Object.keys(ownSettings(row)).map((k) => [k, null])), ...values } }); }, stale(rows, true));

/** Shapes are a tenth of the plate wide (GLCanvas3D::get_size_proportional_to_max_bed_size). */
const tenth = () => { const { all } = freePlate(); return 0.1 * Math.max(all.x1 - all.x0, all.y1 - all.y0); };
/** A cube, cylinder, sphere, cone, disc or torus as a new object. */
export async function addShape(kind, name, size = tenth()) {
  const ok = await adding('Add Primitive', async () => [(await engine.call('add_shape', { kind, name, size })).object]);
  if (ok && !S.project.name) S.project.name = name;
  return ok;
}
/** The same as a part of an object, at its right front corner on the plate, a tenth of the plate wide (ObjectList::load_generic_subobject).
 *  type: part, negative, modifier, support_blocker, support_enforcer. The answer is the new part, { object, instance, volume }, or false. */
export async function addPart(object, type, name, kind = 'cube') {
  const o = objectOf(object), inst = (S.selected.length && instanceOf(S.selected.find((s) => s.object === object) ?? {})) || o.instances[0];
  let volume = 0;
  const ok = await change('Add primitive', async () => {
    const size = tenth();
    ({ volume } = await engine.call('add_shape', { kind, object, type, name, size }));
    const v = (await engine.call('objects')).objects.find((x) => x.id === object).volumes.find((x) => x.id === volume), up = kind === 'disc' ? 0.1 : kind === 'torus' ? size / 8 : size / 2;
    // The shape is turned like the plate, whatever the copy is; cube, cylinder and cone stand on their origin or around it, so its own box decides.
    const own = M().fromArray(inst.matrix), wanted = new THREE.Vector3(inst.max[0] + size / 2, inst.min[1] - size / 2, inst.min[2] + up), mesh = await engine.send('mesh', { object, volume }), box = new THREE.Box3().setFromArray(mesh.positions);
    const matrix = own.clone().invert().multiply(M().makeTranslation(...wanted.sub(box.getCenter(new THREE.Vector3())).toArray()));
    await engine.call('transform', { object, volume: v.id, matrix: matrix.elements });
    if (type === 'part' && o.extruder > 1) await engine.call('set_object_options', { object, volume, values: { extruder: o.extruder } });
  }, staleAll([object]));
  return ok && { object, instance: inst.id, volume };
}

// ---- one object ---------------------------------------------------------------------------------

/** into: 'objects' or 'parts'. The answer is the number of pieces; under 2 nothing was split. */
export async function split(object, into = 'objects') {
  let count = 0;
  const ok = await change(into === 'parts' ? 'Split to parts' : 'Split to Objects', async () => {
    ({ count } = await engine.call('split', { object, into }));
    if (into === 'objects' && count > 1) await engine.call('arrange', {});
  }, staleAll([object]));
  if (count < 2) emit('notice', { level: 'warning', text: t('splitOne') });
  return ok ? count : 0;
}
/** The only part of an object has its name (ObjectList::rename_item). */
export const rename = (object, name, volume) => change(volume ? 'Rename Part' : 'Rename Object', async () => {
  const o = objectOf(object), alone = o.volumes.length === 1 ? o.volumes[0].id : 0;
  if (!volume || alone) await engine.call('rename', { object, name });
  if (volume || alone) await engine.call('rename', { object, name, volume: volume || alone });
}, { config: false, plates: [] });
/** volumes: one id or several of the same object. */
export const setPartType = (object, volumes, type) => change('Change part type', async () => { for (const volume of [volumes].flat()) await engine.call('set_part_type', { object, volume, type }); }, staleAll([object]));
export const repair = (objects = S.objects.filter((o) => o.open_edges).map((o) => o.id)) => change('Repairing model object', async () => { for (const object of objects) await engine.call('repair', { object }); }, staleAll(objects));
export const simplify = (objects = S.objects.map((o) => o.id), ratio = 0.5) => change('Simplify Model', async () => { for (const object of objects) await engine.call('simplify', { object, ratio }); }, staleAll(objects));
/** matrix: the cutting plane is its XY plane. */
export async function cut(item, matrix, { upper = true, lower = true } = {}) {
  select([]);
  return change('Cut by Plane', () => engine.call('cut', { object: item.object, instance: item.instance, matrix, upper, lower }).then(() => true), staleAll([item.object]));
}

// ---- painting -----------------------------------------------------------------------------------

/** strokes: Map of "object:instance:volume" to [{ face, point, eye }]; brush: { kind, state, radius, shape, angle?, overhang? } */
export const paint = (strokes, brush) => change(`Paint ${brush.kind}`, async () => {
  for (const [key, list] of strokes) {
    const [object, instance, volume] = key.split(':').map(Number);
    await engine.call('paint', { object, instance, volume, ...brush, strokes: brush.shape === 'fill' ? list.slice(0, 1) : list });
    repaint([volume]);
  }
}, staleAll([...strokes.keys()].map((key) => Number(key.split(':')[0]))));
export const clearPaint = (kind, objects = S.objects) => change(`Remove ${kind} painting`, async () => {
  for (const o of objects) for (const v of o.volumes) if (v.painted[kind]) { repaint([v.id]); await engine.call('paint', { object: o.id, volume: v.id, instance: o.instances[0].id, kind, clear: true }); }
}, staleAll(objects.map((o) => o.id)));
