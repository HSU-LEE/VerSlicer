// Printing by object: how far apart the models have to stand and how high they may be, so that the print head passes
// (Print::sequential_print_clearance_valid, GLCanvas3D::update_sequential_clearance). Worked out here, not in the engine: it has
// to keep up with a drag. The engine looks again before it slices.
import * as THREE from 'three';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { placeOf, printsByObject, strays } from './plates.js';
import { scene } from './scene.js';
import { hasPrintable } from './slicing.js';
import { verdict } from './validation.js';

// ---- polygons: lists of [x, y], convex, counterclockwise --------------------------------------------

const turn = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
export function hullOf(points) {
  const all = [...points].sort((a, b) => a[0] - b[0] || a[1] - b[1]), half = (list) => { const out = []; for (const p of list) { while (out.length > 1 && turn(out.at(-2), out.at(-1), p) <= 0) out.pop(); out.push(p); } out.pop(); return out; };
  return all.length < 3 ? all : [...half(all), ...half(all.reverse())];
}
/** Larger by r on all sides, with round corners. */
export function grow(polygon, r) {
  const step = 2 * Math.acos(Math.max(0, 1 - 0.1 / r)), out = [];
  polygon.forEach((p, i) => {
    const before = polygon.at(i - 1), next = polygon[(i + 1) % polygon.length], side = (a, b) => Math.atan2(a[0] - b[0], b[1] - a[1]); // the way out of an edge
    const from = side(before, p);
    let by = side(p, next) - from;
    while (by < 0) by += 2 * Math.PI;
    const n = Math.max(1, Math.ceil(by / step));
    for (let k = 0; k <= n; k++) { const a = from + (by * k) / n; out.push([p[0] + r * Math.cos(a), p[1] + r * Math.sin(a)]); }
  });
  return out;
}
/** Whether two have a common area. */
export function meet(a, b) {
  for (const [one, two] of [[a, b], [b, a]]) for (let i = 0; i < one.length; i++) {
    const p = one[i], q = one[(i + 1) % one.length];
    if (Math.hypot(q[0] - p[0], q[1] - p[1]) > 1e-9 && two.every((t) => turn(p, q, t) <= 1e-9)) return false;
  }
  return a.length > 2 && b.length > 2;
}
const spanOf = (polygon) => ({ x0: Math.min(...polygon.map((p) => p[0])), x1: Math.max(...polygon.map((p) => p[0])), y0: Math.min(...polygon.map((p) => p[1])), y1: Math.max(...polygon.map((p) => p[1])) });

// ---- the shadow of a model ---------------------------------------------------------------------------

const known = new WeakMap(); // positions of a mesh → { key, hull }
/** The outline of a mesh seen from above, without its place. m: THREE.Matrix4 */
function shadow(positions, m) {
  const e = m.elements, turned = [e[0], e[4], e[8], e[1], e[5], e[9]], key = turned.map((v) => v.toFixed(6)).join(), old = known.get(positions);
  if (old?.key === key) return old.hull;
  const [a, b, c, d, f, g] = turned, n = positions.length, ends = Array.from({ length: 8 }, () => [-Infinity, 0, 0]), x = (i) => a * positions[i] + b * positions[i + 1] + c * positions[i + 2], y = (i) => d * positions[i] + f * positions[i + 1] + g * positions[i + 2];
  for (let i = 0; i < n; i += 3) { const u = x(i), v = y(i); [u, u + v, v, v - u, -u, -u - v, -v, u - v].forEach((far, k) => { if (far > ends[k][0]) ends[k] = [far, u, v]; }); }
  // Nothing inside these eight points can be on the outline.
  const core = hullOf(ends.map((p) => [p[1], p[2]])), points = [...core];
  for (let i = 0; i < n; i += 3) { const p = [x(i), y(i)]; if (core.length < 3 || core.some((q, k) => turn(q, core[(k + 1) % core.length], p) < 0)) points.push(p); }
  const hull = hullOf(points);
  known.set(positions, { key, hull });
  return hull;
}
/** place: THREE.Matrix4 of the copy. */
export function outlineOf(object, place) {
  const points = [];
  for (const v of object.volumes) if (v.type === 'part') {
    const g = scene.geometry(v.id), m = new THREE.Matrix4().multiplyMatrices(place, new THREE.Matrix4().fromArray(v.matrix));
    if (g) for (const [x, y] of shadow(g.positions, m)) points.push([x + m.elements[12], y + m.elements[13]]);
  }
  return hullOf(points);
}

// ---- the rules ---------------------------------------------------------------------------------------

const one = (scope, key) => { const v = Number.parseFloat([S.cfg[scope]?.[key]].flat()[0]); return Number.isFinite(v) ? v : 0; };
/** Heights a finished model may have: rod where another one is printed beside it later, lid elsewhere. */
export const limits = () => ({ rod: one('printer', 'extruder_clearance_height_to_rod'), lid: one('printer', 'extruder_clearance_height_to_lid') });
/** Room for a skirt of its own around every model (Print::object_skirt_offset). */
function skirtRoom(short, radius) {
  const loops = one('print', 'skirt_loops');
  if (!loops || [S.cfg.print.skirt_type].flat()[0] !== 'perobject') return 0;
  const nozzle = Math.max(...S.es.printer.nozzles), layer = one('print', 'initial_layer_print_height'), line = String([S.cfg.print.initial_layer_line_width].flat()[0]), width = (line.endsWith('%') ? nozzle * Number.parseFloat(line) / 100 : Number(line)) || 1.125 * nozzle;
  const wide = width + (loops - 1) * (width - layer * (1 - Math.PI / 4)), far = one('print', 'skirt_distance');
  if (short) return far + wide;
  if ([S.cfg.print.draft_shield].flat()[0] === 'enabled' || one('print', 'skirt_height') * one('printer', 'max_layer_height') > one('printer', 'nozzle_height')) return far + width;
  return Math.max(0, far + wide - radius / 2);
}
/** copies: [{ name, object, instance, outline, top }] in the order of printing. byPlace: in the order of their places instead, as while dragging.
 *  { areas: [polygon] around each copy, close: [numbers of those that come too near to each other], tall: [{ area, height }], errors: [{ text, name, object, instance }] } */
export function check(copies, { byPlace = false } = {}) {
  const { rod, lid } = limits(), radius = one('printer', 'extruder_clearance_radius'), short = copies.every((c) => c.top < one('printer', 'nozzle_height')), skirt = skirtRoom(short, radius), far = (short ? Math.max(2, skirt) : 0.5 * radius + skirt) - 0.1; // MAX_OUTER_NOZZLE_DIAMETER is 4
  const areas = copies.map((c) => grow(c.outline, far)), boxes = areas.map(spanOf), close = new Set(), errors = [], tall = [], no = S.es?.printer.excluded ?? [], kept = no.length > 2 ? hullOf(no) : null;
  const apart = (a, b) => a.x1 <= b.x0 || b.x1 <= a.x0 || a.y1 <= b.y0 || b.y1 <= a.y0; // most are: no need to look closer
  const say = (text, { name, object, instance }) => errors.push({ text: tr(text).replace('%1%', name), name, object, instance });
  copies.forEach((c, n) => {
    if (kept && meet(kept, c.outline)) say('%1% is too close to exclusion area, there may be collisions when printing.', c);
    const other = areas.findIndex((a, k) => k < n && !apart(boxes[k], boxes[n]) && meet(a, areas[n]));
    if (other >= 0) { close.add(other).add(n); say('%1% is too close to others, and collisions may be caused.', c); }
  });
  const order = copies.map((_, n) => n), beside = (a, b) => Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 0;
  if (byPlace) order.sort((m, n) => { const a = boxes[m], b = boxes[n]; return (beside(a, b) && (a.x0 - b.x0)) || a.y0 - b.y0; });
  order.forEach((n, at) => {
    const box = byPlace ? boxes[n] : { y0: boxes[n].y0 + 0.5 * radius + skirt, y1: boxes[n].y1 - 0.5 * radius - skirt };
    const height = order.slice(at + 1).some((k) => beside(box, boxes[k])) ? rod : at === order.length - 1 ? S.es.printer.height : lid;
    if (height >= copies[n].top) return;
    tall.push({ area: areas[n], height });
    say('%1% is too tall, and collisions will be caused.', copies[n]);
  });
  return { areas, close: [...close], tall, errors };
}
/** The copies on a plate that are printed. placeOfCopy(object, copy): THREE.Matrix4 relative to the plate, while they are being moved */
export function copiesOn(plate, placeOfCopy = (o, i) => new THREE.Matrix4().fromArray(i.matrix)) {
  return S.objects.flatMap((o) => o.instances.filter((i) => i.plate === plate && i.printable !== false && placeOf(i) !== 'out').map((i) => { const m = placeOfCopy(o, i); return { name: o.name, object: o.id, instance: i.id, outline: outlineOf(o, m), top: i.max[2] + m.elements[14] - i.matrix[14] }; }));
}
let last = { objects: null, cfg: null, plates: null, found: [] };
/** check() for a plate as the job has it; null where all is printed layer by layer. */
export function clearance(plate = S.plate) {
  if (!S.es || !printsByObject(plate)) return null;
  if (last.objects !== S.objects || last.cfg !== S.cfg || last.info !== S.plateInfo) last = { objects: S.objects, cfg: S.cfg, info: S.plateInfo, found: [] };
  return (last.found[plate] ??= check(copiesOn(plate)));
}
/** Whether a plate has something to print and nothing on it is known to stop a slice (PartPlate::can_slice). */
export const canSlice = (plate = S.plate) => hasPrintable(plate) && !strays(plate).length && !clearance(plate)?.errors.length && !verdict(plate)?.error;
