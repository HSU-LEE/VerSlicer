// Reads model files into the engine, with the questions of Plater::load_files in their order. Everything here runs inside an action only.
import * as THREE from 'three';
import { S } from '../state.js';
import { place } from './actions.js';
import { question } from './bus.js';
import { EngineError, engine } from './engine.js';
import { pref } from './prefs.js';
import { nextColour } from './presets.js';
import { GIVE_UP } from './queue.js';
import { readStep, stopStep } from '../step.js';

const STEP = /\.(step|stp)$/i;
/** An AMF can say where its models stand; the others never do. */
async function isPlaced(file) {
  if (!/\.amf$/i.test(file.name)) return false;
  const head = new Uint8Array(await file.slice(0, 2).arrayBuffer());
  return (head[0] === 0x50 && head[1] === 0x4b) || /<instance\b/.test(await file.text()); // a packed one was written by a slicer
}
const stem = (name) => name.replace(/\.[^.]*$/, '');
const objects = async (ids) => (await engine.call('objects')).objects.filter((o) => ids.includes(o.id));
const removeAll = async (ids) => { for (const object of ids) await engine.call('remove', { object }); };

/** All solids of a STEP file, or the mesh of a PLY file: [{ name, positions, indices }]; null for a file the engine reads itself. */
async function meshesOf(file) {
  if (/\.ply$/i.test(file.name)) {
    const { PLYLoader } = await import('three/examples/jsm/loaders/PLYLoader.js').catch(offline), mesh = new PLYLoader().parse(await file.arrayBuffer()), at = mesh.getAttribute('position');
    if (!at?.count) throw new EngineError('no_model_in_file');
    return [{ name: file.name, positions: Float32Array.from(at.array), indices: mesh.index ? Uint32Array.from(mesh.index.array) : Uint32Array.from({ length: at.count }, (_, i) => i) }];
  }
  if (!STEP.test(file.name)) return null;
  const bytes = await file.arrayBuffer();
  let how = { linear: Number(pref('linear_defletion')) || 0.003, angle: Number(pref('angle_defletion')) || 0.5, split: pref('is_split_compound') };
  if (pref('enable_step_mesh_setting')) how = await question('step', { name: file.name, bytes, ...how }, how);
  if (how === 'cancel') throw GIVE_UP;
  return readStep(bytes, how);
}
/** Ends the reading of a STEP file at once; the engine finishes a file it has begun. */
export const stopReading = stopStep;
const offline = () => { throw new EngineError(navigator.onLine ? 'page_changed' : 'offline'); };

async function load(file, args = {}) {
  const meshes = await meshesOf(file);
  if (!meshes) { const bytes = await file.arrayBuffer(); return engine.send('load', { name: file.name, bytes, args }, [bytes]); }
  let into = 0;
  for (const [k, part] of meshes.entries()) into = await engine.send('addMesh', { ...part, into, last: k === meshes.length - 1 });
  if (!into) throw new EngineError('no_model_in_file');
  return { ids: [into], plates: 1 };
}
/** The program keeps the ending of the file in the names of its models. nameless: only those the file gives no name. */
async function nameAfter(name, ids, nameless = false) {
  for (const o of await objects(ids)) if (!nameless || o.name === stem(name)) for (const volume of [undefined, ...(o.volumes.length === 1 ? [o.volumes[0].id] : [])]) await engine.call('rename', { object: o.id, name, ...(volume && { volume }) });
}

/** One file. The answer: { ids, placed: they stand where the file says, factor: how much its small models were enlarged }. */
export async function readModel(file) {
  const placed = await isPlaced(file), amf = /\.amf$/i.test(file.name);
  let info = await load(file), { ids } = info, factor = 1;
  if (info.zero_volume) await question('zeroVolume');
  // Metres or inches?
  const small = (await objects(ids)).filter((o) => o.volume_mm3 < 8);
  if (small.length && await question('tooSmall', { name: file.name }) === 'yes') {
    factor = small.some((o) => o.volume_mm3 < 0.008) ? 1000 : 25.4;
    for (const o of small) await enlarge(o, factor);
  }
  if (info.multipart && placed && await question('multipart', { name: file.name }) === 'yes') {
    await removeAll(ids);
    ({ ids } = info = await load(file, { single_object: true, scale: factor }));
    for (const o of await objects(ids)) for (const v of [null, ...o.volumes]) if (!v || v.name === 'in') await engine.call('rename', { object: o.id, name: v ? file.name : stem(file.name), ...(v && { volume: v.id }) }); // "in": the name the worker gives a file
    return { ids, placed, factor };
  }
  await nameAfter(file.name, ids, amf);
  if (amf && !placed) for (const o of await objects(ids)) for (const i of o.instances) await engine.call('transform', { object: o.id, instance: i.id, matrix: toMiddle(i) });
  return { ids, placed, factor };
}
/** The place of a copy whose box is in the middle of the plate then. */
function toMiddle(i) {
  const area = S.es.printer.area, to = [...i.matrix];
  for (const k of [0, 1]) to[12 + k] += (Math.min(...area.map((p) => p[k])) + Math.max(...area.map((p) => p[k])) - i.min[k] - i.max[k]) / 2;
  return to;
}
const enlarge = async (o, factor) => { for (const i of o.instances) await engine.call('transform', { object: o.id, instance: i.id, scale: i.scale.map((s) => s * factor) }); };

/** What the program does with models that have no place yet: turned as the printer wants them, made to fit, each on a free place.
 *  empty: nothing stands on the plate. The answer: how many found none. */
export async function settle(ids, name, { empty, free = ids }) {
  const turn = Number(S.cfg.printer.preferred_orientation) || 0;
  if (turn) for (const o of await objects(free)) for (const i of o.instances) await engine.call('transform', { object: o.id, instance: i.id, rotation: [0, 0, turn * Math.PI / 180] });
  await fitSize(ids, name);
  return place(empty ? free.slice(1) : free);
}
/** Far too large for the plate. */
export async function fitSize(ids, name) {
  const area = S.es.printer.area, bed = [0, 1].map((k) => Math.max(...area.map((p) => p[k])) - Math.min(...area.map((p) => p[k])) - 2);
  for (const o of await objects(ids)) {
    const i = o.instances[0], ratio = Math.max(...bed.map((size, k) => (i.max[k] - i.min[k]) / size)), must = ratio > 10_000;
    if (ratio > 10 && (await question('tooLarge', { name, must }) === 'yes' || must)) await enlarge(o, 1 / ratio);
  }
}

// ---- several files as they lie to each other ----------------------------------------------------------

/** A cube of 1 mm at the origin: it tells where the origin of the files is once the engine has moved everything. */
function originCube() {
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0.5, 0.5, 0.5).toNonIndexed().getAttribute('position'), row = (i) => `vertex ${box.getX(i)} ${box.getY(i)} ${box.getZ(i)}`;
  return `solid o\n${Array.from({ length: box.count / 3 }, (_, t) => `facet normal 0 0 0\nouter loop\n${row(3 * t)}\n${row(3 * t + 1)}\n${row(3 * t + 2)}\nendloop\nendfacet`).join('\n')}\nendsolid o\n`;
}
/** Reads the files once more, as parts of one object that keep their places to each other (Model::convert_multipart_object).
 *  files: [{ file, factor }]; one: they stay one object, else each file is an object again; drop: "Auto-Drop", without it they keep their heights. */
export async function readTogether(files, { one, drop }) {
  const { ids: [object] } = await engine.send('load', { name: 'origin.stl', bytes: new TextEncoder().encode(originCube()).buffer });
  const [{ volumes: [cube], instances: [{ id: instance }] }] = await objects([object]), M = (m) => new THREE.Matrix4().fromArray(m);
  await engine.call('transform', { object, instance, auto_drop: false, drop: false });
  const origin = new THREE.Vector3().setFromMatrixPosition(M(cube.matrix)).subScalar(0.5), known = new Set([cube.id]);
  for (const { file, factor } of files) {
    const meshes = await meshesOf(file), centers = new Map();
    if (meshes) for (const m of meshes) {
      await engine.send('addMesh', { ...m, positions: m.positions.slice(), into: object, last: false });
      const [o] = await objects([object]), v = o.volumes.find((x) => !known.has(x.id) && !centers.has(x.id));
      centers.set(v.id, new THREE.Box3().setFromArray(m.positions).getCenter(new THREE.Vector3()));
    } else {
      const bytes = await file.arrayBuffer(), path = `/work/part${/\.[a-z0-9]+$/i.exec(file.name)[0].toLowerCase()}`;
      await engine.send('write', { path, bytes }, [bytes]);
      await engine.call('add_part_file', { object, type: 'part', path, name: file.name });
      await engine.send('remove', { paths: [path] });
    }
    for (const v of (await objects([object]))[0].volumes) if (!known.has(v.id)) {
      known.add(v.id);
      const at = centers.get(v.id), now = at ? new THREE.Matrix4().makeTranslation(origin.clone().add(at)) : M(v.matrix);
      const size = new THREE.Matrix4().makeTranslation(origin).multiply(new THREE.Matrix4().makeScale(factor, factor, factor)).multiply(new THREE.Matrix4().makeTranslation(origin.clone().negate()));
      if (at || factor !== 1) await engine.call('transform', { object, volume: v.id, matrix: size.multiply(now).elements, drop: false });
    }
  }
  await engine.call('remove', { object, volume: cube.id });
  await engine.call('rename', { object, name: stem(files[0].file.name) });
  // In the middle of the plate; not under it, and above it only as high as in the files.
  const [{ instances: [i] }] = await objects([object]), low = i.min[2] - i.matrix[14] - origin.z, to = toMiddle(i);
  to[14] = i.matrix[14] - i.min[2] + (drop ? 0 : Math.max(0, low));
  await engine.call('transform', { object, instance: i.id, matrix: to, auto_drop: Boolean(drop), drop: false });
  return object;
}
/** Each part an object of its own, where it is. */
export async function apart(object) {
  const before = new Set((await engine.call('objects')).objects.map((o) => o.id));
  await engine.call('split', { object, into: 'objects' });
  return (await engine.call('objects')).objects.filter((o) => !before.has(o.id) || o.id === object).map((o) => o.id);
}

// ---- a 3MF for its models alone -------------------------------------------------------------------------

/** Own settings of objects and parts go, only their filaments stay; filaments that are missing are added (Plater.cpp, "add extruder"). */
export async function geometryOnly(ids, keepSettings) {
  let most = 0;
  for (const o of await objects(ids)) for (const v of [null, ...o.volumes]) {
    const own = (v ?? o).config, keys = Object.keys(own).filter((k) => k !== 'extruder');
    if (!keepSettings && keys.length) await engine.call('set_object_options', { object: o.id, ...(v && { volume: v.id }), values: Object.fromEntries(keys.map((k) => [k, null])) });
    most = Math.max(most, Number(own.extruder) || 0);
    if (v?.painted.color) for (let state = 16; state > Math.max(most, S.es.filaments.length); state--) if ((await engine.send('painted', { object: o.id, volume: v.id, kind: 'color', state })).positions?.length) most = state;
  }
  const have = S.es.filaments.length, count = Math.min(most, S.es.printer.max_filaments ?? 16);
  if (count <= have) return;
  await engine.call('set_filament_count', { count });
  for (let slot = have; slot < count; slot++) await engine.call('set_color', { slot, color: nextColour() });
}
