// What can be done to objects, parts and copies. Matrices are column-major, in mm, relative to the plate (three.js order).
import * as THREE from 'three';
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { emit, question } from './bus.js';
import { engine } from './engine.js';
import { arrangeOptions } from './plates.js';
import { pref } from './prefs.js';
import { afterOthers, change, repaint } from './queue.js';
import { scene } from './scene.js';

// ---- selection ----------------------------------------------------------------------------------

/** items: [{ object, instance, volume? }]
 *  layers: { object, ranges: [[from, to]], root } when height ranges are chosen in the list (root: the row "Layers"); the items are then their object. */
export function select(items, layers = null) {
  S.selected = items;
  S.layers = layers;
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
/** Runs an action that answers with the ids of what it added, and finds room for them; the first model stays in the middle. */
async function adding(name, action) {
  let left = 0;
  const ok = await change(name, async () => { const ids = await action(); if (everything().length) left = await place(ids); }, only);
  if (ok && left) emit('notice', { level: 'warning', text: t('leftAside', { n: left }) });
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
export function remove(items = targets(), name = 'Delete Selected Objects') {
  if (!items.length) return Promise.resolve(undefined);
  select([]);
  return change(name, async () => {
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
export const setFilament = (rows, slot) => (rows[0]?.range ? setRangeOptions(rows.length > 1 ? 'Change Filaments' : 'Change Filament', rows, () => ({ extruder: String(slot) })) : change(rows.length > 1 ? 'Change Filaments' : 'Change Filament', async () => {
  for (const { object, volume } of rows) {
    const o = objectOf(object), v = volume && o.volumes.find((x) => x.id === volume);
    if (v && !/^(part|modifier)$/.test(v.type)) continue;
    await engine.call('set_object_options', { object, ...(volume && { volume }), values: { extruder: volume ? slot || null : slot || 1 } });
    if (!volume) for (const p of o.volumes) if (p.type === 'part' && p.extruder) await engine.call('set_object_options', { object, volume: p.id, values: { extruder: null } });
  }
}, stale(rows, true)));
/** Own settings of an object, a part or a height range as they are now. The filament is no such setting, and neither is the height
 *  of the layers of a range while it is that of its object. */
export function ownSettings({ object, volume, range }) {
  const o = objectOf(object), { extruder, ...own } = (volume ? o?.volumes.find((v) => v.id === volume)?.config : range ? rangesOf(object)[findRange(rangesOf(object), range)]?.config : o?.config) ?? {};
  if (range && near(Number(own.layer_height), Number(o.config.layer_height ?? S.cfg.print.layer_height))) delete own.layer_height;
  return own;
}
/** Puts these in the place of the own settings of each row; {} takes all away ("Reset Options"). */
export const setOwnSettings = (rows, values, name = 'Paste settings') => (rows[0]?.range ? setRangeOptions(name, rows, (now) => ({ ...Object.fromEntries(Object.keys(now).filter((k) => k !== 'extruder').map((k) => [k, null])), ...values }))
  : change(name, async () => { for (const row of rows) await engine.call('set_object_options', { object: row.object, ...(row.volume && { volume: row.volume }), values: { ...Object.fromEntries(Object.keys(ownSettings(row)).map((k) => [k, null])), ...values } }); }, stale(rows, true)));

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

const Z_FLOATS = 0.05; // SINKING_MIN_Z_THRESHOLD
/** into: 'objects' or 'parts'. The answer is the number of pieces; under 2 nothing was split. The pieces stay where they are and are
 *  selected; those that would fall down are asked about with 'floating' (Plater::priv::split_object). */
export async function split(object, into = 'objects') {
  const before = new Set(S.objects.map((o) => o.id)), loose = into === 'objects' && objectOf(object).instances[0].auto_drop !== false;
  let count = 0;
  const ok = await change(into === 'parts' ? 'Split to parts' : 'Split to Objects', async () => {
    if (loose) for (const i of objectOf(object).instances) await engine.call('transform', { object, instance: i.id, auto_drop: false, drop: false });
    ({ count } = await engine.call('split', { object, into }));
    if (!loose) return;
    const made = (await engine.call('objects')).objects.filter((o) => count < 2 ? o.id === object : !before.has(o.id));
    if (count > 1 && made.some((o) => o.instances[0].min[2] >= Z_FLOATS) && await question('floating', {}, 'no') === 'yes') return;
    for (const o of made) for (const i of o.instances) await engine.call('transform', { object: o.id, instance: i.id, auto_drop: true });
  }, staleAll([object]));
  if (ok && count < 2) emit('notice', { level: 'warning', text: tr(into === 'parts' ? 'The target object contains only one part and can not be split.' : "The selected object couldn't be split.") });
  if (ok && count > 1) select(S.objects.filter((o) => (into === 'parts' ? o.id === object : !before.has(o.id))).flatMap((o) => o.instances.map((i) => ({ object: o.id, instance: i.id }))));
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

/** One part or model of its own from each file, as a part of an object, where it lies in its file (ObjectList::load_subobject).
 *  files: [File]; answers the new parts, ready for select(), or false. */
export async function addPartFiles(object, type, files) {
  const o = objectOf(object), instance = (instanceOf(S.selected.find((s) => s.object === object) ?? {}) ?? o.instances[0]).id, made = [];
  const ok = await change(type === 'part' ? 'Load Part' : 'Load Modifier', async () => {
    for (const file of files) made.push({ object, instance, volume: await (/\.(step|stp)$/i.test(file.name) ? partFromStep(object, type, file) : partFromFile(object, type, file)) });
  }, { ...staleAll([object]), risky: true });
  return ok && made;
}
async function partFromFile(object, type, file) {
  const path = `/work/part${/\.[a-z0-9]+$/i.exec(file.name)?.[0].toLowerCase() ?? ''}`, bytes = await file.arrayBuffer();
  await engine.send('write', { path, bytes }, [bytes]);
  try { return (await engine.call('add_part_file', { object, type, path, name: file.name })).volume; } finally { await engine.send('remove', { paths: [path] }).catch(() => {}); }
}
/** The engine cannot read STEP: the page makes a mesh of it, all solids in one. */
async function partFromStep(object, type, file) {
  const { readStep } = await import('../step.js'), solids = await readStep(await file.arrayBuffer(), { linear: Number(pref('linear_defletion')), angle: Number(pref('angle_defletion')) }), text = binaryStl(solids);
  await engine.send('write', { path: '/work/part.stl', bytes: text }, [text]);
  try { return (await engine.call('add_part_file', { object, type, path: '/work/part.stl', name: file.name })).volume; } finally { await engine.send('remove', { paths: ['/work/part.stl'] }).catch(() => {}); }
}
/** Meshes [{ positions, indices }] as one STL: an ArrayBuffer. */
export function binaryStl(meshes) {
  const count = meshes.reduce((n, m) => n + m.indices.length / 3, 0), out = new ArrayBuffer(84 + 50 * count), view = new DataView(out);
  view.setUint32(80, count, true);
  let at = 84;
  for (const { positions, indices } of meshes) for (let i = 0; i < indices.length; i += 3, at += 50)
    for (let k = 0; k < 3; k++) for (let axis = 0; axis < 3; axis++) view.setFloat32(at + 12 + 12 * k + 4 * axis, positions[3 * indices[i + k] + axis], true);
  return out;
}

// ---- several objects, order ------------------------------------------------------------------------

/** Other places for an object, or for a part among those of its type: the order of printing by object. to: place in the whole list. */
export const reorder = (object, to, volume) => change('Object order changed', () => engine.call('reorder', { object, to, ...(volume && { volume }) }).then(() => true), volume ? staleAll([object]) : only);
/** Whole objects or copies become the parts of one, which stands where they stood ("Assemble"). */
export async function assemble(items) {
  const by = new Map(), touched = staleAll(items.map((i) => i.object));
  for (const { object, instance } of items) by.set(object, [...(by.get(object) ?? []), instance]);
  // An object with all its copies counts once, as in the program; of others the chosen copies.
  const from = [...by].flatMap(([object, list]) => (list.length === objectOf(object).instances.length && by.size > 1 ? [{ object }] : list.map((instance) => ({ object, instance }))));
  const made = await change('Assemble', () => engine.call('assemble', { items: from, name: tr('Assembly') }), touched);
  if (made) select([made]);
  return Boolean(made);
}
/** Copies become objects of their own; all of them when none stay. items: [{ object, instance }] of one object */
export async function separate(items) {
  const [{ object }] = items, made = await change('Instances to Separated Objects', () => engine.call('instances_to_objects', { object, instances: items.map((i) => i.instance) }), staleAll([object]));
  if (!made) return false;
  const all = items.length >= (objectOf(object)?.instances.length ?? 0) + made.made.length;
  select([...(all ? copiesOf(object) : []), ...made.made]);
  return true;
}
/** As many copies of a model as its plate takes ("Fill bed with instances"). It can take ten seconds. */
export async function fillBed({ object, instance }) {
  const plate = instanceOf({ object, instance }).plate, { gap, rotate } = arrangeOptions();
  if (S.plateInfo[plate]?.locked) return warn(tr('This plate is locked.\nCannot auto-arrange on this plate.'));
  S.busy = `${tr('Filling')}...`;
  emit('state');
  try {
    const got = await change('Arrange', () => engine.call('fill_bed', { object, instance, instances: true, gap, rotate }), { config: false, plates: [plate] });
    if (got) emit('notice', { level: 'regular', text: tr('Bed filling done.') });
    return got && got.added;
  } finally { S.busy = ''; emit('state'); }
}
const warn = (text) => { emit('notice', { level: 'warning', text }); return false; };
/** Whether copies fall on the plate after every change; switched on they do so at once. */
export const setAutoDrop = (items, on) => change('Auto Drop', async () => { for (const { object, instance } of items) await engine.call('transform', { object, instance, auto_drop: on, drop: on }); }, on ? stale(items) : { config: false, plates: [] });
/** What stands below the plate comes up ("Shift objects to bed"); all copies of an object. */
export const shiftToBed = (object) => change('Shift objects to bed', async () => { for (const i of objectOf(object).instances) await engine.call('transform', { object, instance: i.id }); }, staleAll([object]));

// ---- height ranges -----------------------------------------------------------------------------------

const EPS = 1e-4, near = (a, b) => Math.abs(a - b) < EPS, twoDigits = (v) => Math.round(v * 1e4) / 1e4;
export const rangesOf = (object) => objectOf(object)?.ranges ?? [];
export const findRange = (list, [from, to]) => list.findIndex((r) => near(r.from, from) && near(r.to, to));
/** The chosen height ranges that are still there: { object, ranges, root }, or null. */
export function chosenLayers() {
  const l = S.layers, list = l && rangesOf(l.object);
  if (!list?.length) return null;
  const ranges = l.ranges.filter((r) => findRange(list, r) >= 0);
  return l.root || ranges.length ? { ...l, ranges } : null;
}
/** The smallest height the filament's nozzle prints; 0: the filament of the object (get_min_layer_height). */
const lowest = (filament) => { const list = [S.cfg.printer.min_layer_height ?? 0].flat(); return Number(list[Math.max(0, filament - 1)] ?? list[0]) || 0; };
/** The list with one more range behind range n, or null when there is no room (ObjectList::add_layer_range_after_current). min(filament): the least height */
export function rangeAfter(list, n, min = lowest) {
  const now = list[n], next = list[n + 1], out = list.map((r) => ({ ...r }));
  if (!next) { out.push({ from: now.to, to: twoDigits(now.to + 2) }); return out; }
  if (next.from < now.to - EPS) return null; // they lie on one another
  if (next.from - now.to > EPS) { if (next.from - now.to < min(0) - EPS) return null; out.splice(n + 1, 0, { from: now.to, to: next.from }); return out; }
  const high = next.to - next.from, old = min(Number(next.config?.extruder) || 0), fresh = min(0);
  if (high < old + fresh - EPS) return null;
  const middle = twoDigits(fresh > 0.5 * high ? next.to - fresh : next.from + Math.max(old, 0.5 * high));
  out.splice(n + 1, 1, { from: now.to, to: middle }, { ...next, from: middle });
  return out;
}
const layered = (object) => staleAll([object]);
const putRanges = (object, ranges) => engine.call('height_ranges', { object, ranges: ranges.map(({ from, to, config }) => ({ from, to, config: config ?? {} })) });
export const setRanges = (name, object, ranges) => change(name, () => putRanges(object, ranges).then(() => true), layered(object));
const whole = (object) => (S.selected.some((s) => s.object === object && !s.volume) ? S.selected.filter((s) => s.object === object && !s.volume) : objectOf(object).instances.map((i) => ({ object, instance: i.id })));
/** Chooses the row "Layers" of an object, or some of its ranges. */
export const selectLayers = (object, ranges = null) => select(whole(object), { object, ranges: ranges ?? [], root: !ranges });
/** "Height range Modifier": the first range is from 0 to 2 mm; those that are there are only shown. */
export async function editLayers(object) {
  if (!rangesOf(object).length && !await setRanges('Add layers', object, [{ from: 0, to: 2 }])) return false;
  selectLayers(object);
  return true;
}
export const addRange = (object, range) => { const list = rangesOf(object), next = rangeAfter(list, findRange(list, range)); return next ? setRanges('Add Height Range', object, next) : Promise.resolve(false); };
/** Without ranges: all of them. */
export async function removeRanges(object, ranges) {
  const left = ranges ? rangesOf(object).filter((r) => !ranges.some((x) => findRange([r], x) >= 0)) : [], ok = await setRanges('Remove height range', object, left);
  if (ok && S.layers?.object === object) { if (left.length) selectLayers(object); else select(whole(object)); }
  return ok;
}
/** Other ends for a range; its settings stay. */
export async function moveRange(object, range, [from, to]) {
  const list = rangesOf(object), n = findRange(list, range), l = S.layers;
  if (n < 0 || findRange([list[n]], [from, to]) === 0) return false;
  const rest = list.filter((_, k) => k !== n), next = [...rest.filter((r) => findRange([r], [from, to]) < 0), { ...list[n], from, to }].sort((a, b) => a.from - b.from || a.to - b.to);
  const ok = await setRanges('Edit Height Range', object, next);
  if (ok && l && S.layers === l && !l.root) selectLayers(object, l.ranges.map((r) => (findRange([list[n]], r) === 0 ? [from, to] : r)));
  return ok;
}
/** Settings of ranges: rows [{ object, range }], values { key: text, or null: as in the object }. The height of the layers is always there. */
export const setRangeOptions = (name, rows, make) => change(name, async () => {
  for (const id of new Set(rows.map((r) => r.object))) {
    const { ranges, layer_height: usual } = await engine.call('height_ranges', { object: id });
    for (const { range } of rows.filter((r) => r.object === id)) {
      const r = ranges[findRange(ranges, range)], values = r && make(r.config);
      if (r) r.config = Object.fromEntries(Object.entries({ ...r.config, ...values }).filter(([, v]) => v !== null).concat(values.layer_height === null ? [['layer_height', String(usual)]] : [], values.extruder === null ? [['extruder', '0']] : []));
    }
    await putRanges(id, ranges);
  }
}, staleAll(rows.map((r) => r.object)));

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
