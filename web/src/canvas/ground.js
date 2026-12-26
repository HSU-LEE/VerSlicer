// What is drawn on the plate around the models: the white line around a model that is sunk into it (GLVolume::SinkingContours),
// and for printing by object the room every model needs and the heights the print head allows (GLCanvas3D::SequentialPrintClearance,
// PartPlate::render_height_limit). While something is moved the lines go along.
import * as THREE from 'three';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { check, clearance, copiesOn, limits } from '../core/clearance.js';
import { printsByObject } from '../core/plates.js';
import { meshes } from './meshes.js';
import { bed } from './plates.js';
import { view } from './viewport.js';

const SUNK = -0.001, HALF = 0.25; // SINKING_Z_THRESHOLD; mm on each side of the edge
const PAINTING = ['support', 'seam', 'fuzzy', 'color'], hidden = () => S.tab !== 'prepare' || PAINTING.includes(S.tool) || Boolean(view.assembly) || !S.es;
const group = new THREE.Group(), stuff = [], free = (thing) => { stuff.push(thing); return thing; };
let drawn = '';

/** Where triangles cross the height 0: a flat list of x, y, z, x, y, z. m: THREE.Matrix4 into the scene */
export function crossing(positions, indices, m) {
  const e = m.elements, out = [], at = (i) => { const x = positions[3 * i], y = positions[3 * i + 1], z = positions[3 * i + 2]; return [e[0] * x + e[4] * y + e[8] * z + e[12], e[1] * x + e[5] * y + e[9] * z + e[13], e[2] * x + e[6] * y + e[10] * z + e[14]]; };
  const height = new Float64Array(positions.length / 3);
  for (let i = 0; i < height.length; i++) height[i] = e[2] * positions[3 * i] + e[6] * positions[3 * i + 1] + e[10] * positions[3 * i + 2] + e[14];
  for (let t = 0; t < indices.length; t += 3) {
    const under = [0, 1, 2].filter((k) => height[indices[t + k]] < 0);
    if (!under.length || under.length === 3) continue;
    const alone = under.length === 1 ? under[0] : [0, 1, 2].find((k) => !under.includes(k)), p = at(indices[t + alone]);
    for (const k of [1, 2]) { const q = at(indices[t + ((alone + k) % 3)]), f = p[2] / (p[2] - q[2]); out.push(p[0] + (q[0] - p[0]) * f, p[1] + (q[1] - p[1]) * f, 0); }
  }
  return out;
}
/** The parts of a copy with their matrices in the scene as they are drawn now: [{ geometry, matrix }] */
function partsOf(object, instance) {
  const g = view.instance(object, instance);
  return g ? g.children.filter((m) => m.userData.volume && m.userData.type === 'part').map((m) => ({ geometry: meshes.get(m.userData.volume)?.geometry, matrix: new THREE.Matrix4().multiplyMatrices(g.matrix, m.matrix) })).filter((p) => p.geometry) : [];
}
function lines(points, options, z) {
  const m = new LineSegments2(free(new LineSegmentsGeometry().setPositions(points)), free(new LineMaterial({ transparent: true, depthWrite: false, ...options })));
  m.position.z = z; m.renderOrder = -20;
  group.add(m);
  return m;
}
const edges = (polygon, z = 0) => polygon.flatMap((p, i) => { const q = polygon[(i + 1) % polygon.length]; return [p[0], p[1], z, q[0], q[1], z]; });
/** Filled areas. nth: each lies a hair under the one before, which keeps it away where both are: there it is not brighter. */
function fill(polygon, z, color, opacity, nth = 0) {
  const m = new THREE.Mesh(free(new THREE.ShapeGeometry(new THREE.Shape(polygon.map(([x, y]) => new THREE.Vector2(x, y))))), free(new THREE.MeshBasicMaterial({ color, transparent: true, opacity, side: THREE.DoubleSide, depthFunc: THREE.LessDepth })));
  m.position.z = z - 0.03 * nth; m.renderOrder = -21 + 0.001 * nth;
  group.add(m);
}

function sunk() {
  for (const o of S.objects) for (const i of o.instances) {
    const node = view.instance(o.id, i.id), low = node ? i.min[2] + node.matrix.elements[14] - i.matrix[14] : 0;
    if (!node || low >= SUNK || i.max[2] + low - i.min[2] < SUNK) continue; // turned while it is dragged: right again when it is let go
    const points = partsOf(o.id, i.id).flatMap(({ geometry, matrix }) => crossing(geometry.attributes.position.array, geometry.index.array, matrix));
    if (points.length) lines(points, { color: '#FFFFFF', worldUnits: true, linewidth: 2 * HALF }, 0.015).userData.sunk = i.id;
  }
}
function byObject(moving) {
  const [ox, oy] = view.plateOrigin(S.plate), b = bed(), { rod, lid } = limits(), at = (list) => list.map(([x, y]) => [x + ox, y + oy]), shape = at(b.shape), up = (p, from, to) => [p[0], p[1], from, p[0], p[1], to];
  if (lid > 0) {
    lines([...shape.flatMap((p) => up(p, 0.02, rod)), ...edges(shape, rod)], { color: '#6666FF', linewidth: 1 }, 0);
    lines([...shape.flatMap((p) => up(p, rod, lid)), ...edges(shape, lid)], { color: '#9999FF', linewidth: 1 }, 0);
  }
  const off = new THREE.Matrix4().makeTranslation(-ox, -oy, 0), found = moving ? check(copiesOn(S.plate, (o, i) => { const g = view.instance(o.id, i.id); return g ? off.clone().multiply(g.matrix) : new THREE.Matrix4().fromArray(i.matrix); }), { byPlace: true }) : clearance();
  if (moving) { for (const a of found.areas) lines(edges(at(a)), { color: '#BFBFBF', opacity: 0.75, linewidth: 1 }, 0.025); } else for (const [nth, n] of found.close.entries()) { const a = at(found.areas[n]); fill(a, 0.0125 + 0.03 * (found.close.length - 1), '#CCCCFF', 0.5, nth); lines(edges(a), { color: '#B3B3FF', opacity: 0.5, linewidth: 1 }, 0.025 + 0.03 * found.close.length); }
  for (const { area, height } of found.tall) fill(at(area), height, moving ? '#BFBFBF' : '#B3B3FF', moving ? 0.75 : 0.5);
}
let known = { objects: null, copies: new Map() };
/** The copies of the job by their number. */
function job() { if (known.objects !== S.objects) known = { objects: S.objects, copies: new Map(S.objects.flatMap((o) => o.instances.map((i) => [i.id, i]))) }; return known.copies; }
/** Whether the drawing shows a copy at another place than the job, as while dragging; and all places in one text. */
function places() {
  const all = job();
  let moving = false;
  const text = view.copies.map((g) => {
    const i = all.get(g.userData.instance), [x, y] = view.plateOrigin(Math.max(0, i?.plate ?? 0));
    if (i && g.matrix.elements.some((v, k) => Math.abs(v - i.matrix[k] - (k === 12 ? x : k === 13 ? y : 0)) > 1e-4)) moving = true;
    return `${g.matrix.elements.map((v) => v.toFixed(3)).join()}${g.children.map((m) => m.matrix.elements.slice(12, 15).map((v) => v.toFixed(3)).join()).join('/')}`;
  }).join('|');
  return { moving, text };
}
/** Whether something is below the plate, also while it is being pushed there. Asked for every picture. */
function deep() { const all = job(); return view.copies.some((g) => { const i = all.get(g.userData.instance); return i && (i.min[2] < SUNK || g.matrix.elements[14] < i.matrix[14] - 1e-4); }); }
function draw() {
  const rows = !hidden() && printsByObject(), low = !hidden() && deep();
  if (!rows && !low) { if (group.children.length) { clear(); view.request(); } drawn = ''; return; }
  const { moving, text } = places(), key = `${rows}${low}${moving}${S.plate}/${S.plates.length}/${text}/${JSON.stringify(limits())}`;
  if (key === drawn) return;
  drawn = key;
  clear();
  if (low) sunk();
  if (rows) byObject(moving);
  group.updateMatrixWorld(true);
  view.request();
}
function clear() { for (const s of stuff.splice(0)) s.dispose(); group.clear(); }

export function mount() {
  view.layer('ground').add(group);
  on('view', draw); // after every picture: whoever moves a model asks for one
  for (const name of ['job', 'plate', 'tab', 'tool', 'printer', 'assembly']) on(name, () => { drawn = ''; draw(); });
}
