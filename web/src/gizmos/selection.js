// The selection as the tools need it: which triangles, what box in which axes, and how a change reaches the engine.
// A change is always one matrix of the scene that is put in front of what is selected.
import { S } from '../state.js';
import { meshes } from '../canvas/meshes.js';
import { pickedTower, towerBox, towerShift } from '../canvas/tower.js';
import { view } from '../canvas/viewport.js';
import { follow, instanceOf, objectOf } from '../core/actions.js';
import { engine } from '../core/engine.js';
import { change } from '../core/queue.js';
import { AXES, M, V, ball, extent, shift, turnOf } from './math.js';

const origin = (instance) => { const [x, y] = view.plateOrigin(Math.max(0, instance.plate)); return V(x, y, 0); };
/** What is selected: { kind: 'none' | 'tower' (the prime tower, tower: its box) | 'instance' | 'part' | 'many', items: [{ object, instance, volume, o, i, v, place, parts: [{ id, type, positions, indices, matrix }] }] }
 *  place: matrix of the instance in the scene; matrix: of the volume in the scene. */
export function chosen(selection = S.selected) {
  const items = [];
  for (const s of selection) {
    const o = objectOf(s.object), i = instanceOf(s), v = s.volume ? o?.volumes.find((x) => x.id === s.volume) : null;
    if (!i || (s.volume && !v)) continue;
    const place = shift(origin(i)).multiply(M().fromArray(i.matrix));
    items.push({ ...s, o, i, v, place, parts: (v ? [v] : o.volumes).filter((x) => meshes.has(x.id)).map((x) => ({ id: x.id, type: x.type, positions: meshes.get(x.id).geometry.attributes.position.array, indices: meshes.get(x.id).geometry.index.array, matrix: place.clone().multiply(M().fromArray(x.matrix)) })) });
  }
  if (!items.length && pickedTower() !== null) return { kind: 'tower', items, tower: towerBox() };
  return { kind: !items.length ? 'none' : items.length > 1 ? 'many' : items[0].v ? 'part' : 'instance', items };
}
/** One object as a whole, on one place: what Lay on face, Cut and the brushes work on. */
export const oneWhole = (selection) => selection.length === 1 && !selection[0].volume;
const partsOf = (now) => now.items.flatMap((i) => i.parts);

/** The box of the selection in the chosen axes: { center, axes, size, matrix }. coords: 'world' | 'object' | 'part' */
export function boxIn(now, coords = 'world') {
  if (now.tower) { const min = V(...now.tower.min), max = V(...now.tower.max), center = min.clone().add(max).multiplyScalar(0.5); return { center, axes: AXES.map((a) => a.clone()), size: max.sub(min).toArray(), matrix: M().setPosition(center) }; }
  const first = now.items[0], turn = coords === 'world' ? M() : turnOf(coords === 'part' && first.v ? first.parts[0]?.matrix ?? first.place : first.place);
  const axes = AXES.map((a) => a.clone().transformDirection(turn)), { min, max } = extent(partsOf(now), axes);
  const center = V();
  axes.forEach((a, k) => center.addScaledVector(a, (min[k] + max[k]) / 2));
  return { center, axes, size: min.map((v, k) => Math.max(0, max[k] - v)), matrix: M().makeBasis(...axes).setPosition(center) };
}
export const ballAround = (now) => ball(partsOf(now));
/** What the size would be at 100 % (one instance only), in the axes of the plate or its own. */
export function plainSize(now, coords) {
  const { i, parts, place } = now.items[0], bare = turnOf(place), own = place.clone().invert(), t = coords === 'world' ? bare : M();
  if (V(...i.scale).distanceTo(V(1, 1, 1)) < 1e-6 && coords === 'world') return boxIn(now).size;
  const { min, max } = extent(parts.map((p) => ({ positions: p.positions, matrix: t.clone().multiply(own).multiply(p.matrix) })));
  return min.map((v, k) => max[k] - v);
}

/** How far the view has moved the selection since it was read: canvas/input.js drags models also while a tool is open. */
export function drift(now) {
  if (now?.tower) return V(...towerShift(), 0);
  const item = now?.items[0], g = item && !moving && view.instance(item.object, item.instance), node = g && item.v ? view.part(item.object, item.instance, item.volume) : g;
  if (!node) return V();
  const at = (place, own) => V().setFromMatrixPosition(own ? M().multiplyMatrices(place, own) : place);
  return at(g.matrix, item.v && node.matrix).sub(at(item.place, item.v && M().fromArray(item.v.matrix)));
}

// ---- while dragging --------------------------------------------------------------------------------

let moving = null;
/** Shows the selection as if by(item) → matrix had been put in front; nothing reaches the engine. */
export function preview(now, by) {
  moving ??= now.items.flatMap((item) => {
    const g = view.instance(item.object, item.instance);
    if (!g) return [];
    return item.v ? g.children.filter((m) => m.userData.volume === item.volume || m.userData.paint === item.volume).map((node) => ({ node, item, was: node.matrix.clone(), up: g.matrix.clone() })) : [{ node: g, item, was: g.matrix.clone(), up: null }];
  });
  for (const { node, item, was, up } of moving) {
    if (up) node.matrix.copy(up).invert().multiply(by(item)).multiply(up).multiply(was); else node.matrix.multiplyMatrices(by(item), was);
    node.updateMatrixWorld(true);
  }
  view.request();
}
/** The view draws the new places itself after a change; back: nothing was changed. */
export function endPreview(back) { if (back) for (const { node, was } of moving ?? []) { node.matrix.copy(was); node.updateMatrixWorld(true); } moving = null; view.request(); }

// ---- to the engine ---------------------------------------------------------------------------------

/** Puts by(item) in front of every selected thing. together: the other copies of the object follow (turning around X or Y, and size). reset: they get the same turn. */
export async function apply(name, now, by, { together = false } = {}) {
  const jobs = [], done = new Set(), key = (o, i) => `${o}:${i}`, plates = new Set();
  for (const item of now.items) {
    const D = by(item), { o, i, v, place } = item;
    plates.add(Math.max(0, i.plate));
    if (v) { jobs.push({ object: o.id, volume: v.id, matrix: place.clone().invert().multiply(D).multiply(place).multiply(M().fromArray(v.matrix)) }); for (const c of o.instances) plates.add(Math.max(0, c.plate)); continue; }
    const before = M().fromArray(i.matrix), after = shift(origin(i).negate()).multiply(D).multiply(place);
    jobs.push({ object: o.id, instance: i.id, matrix: after });
    done.add(key(o.id, i.id));
    if (together) for (const c of o.instances) if (!done.has(key(o.id, c.id)) && !now.items.some((s) => !s.v && s.o === o && s.i === c)) { done.add(key(o.id, c.id)); plates.add(Math.max(0, c.plate)); jobs.push({ object: o.id, instance: c.id, matrix: follow(before, after, M().fromArray(c.matrix)) }); }
  }
  if (jobs.some((j) => !j.matrix.elements.every(Number.isFinite))) { endPreview(true); return false; }
  const ok = await change(name, async () => { for (const { matrix, ...job } of jobs) await engine.call('transform', { ...job, matrix: [...matrix.elements] }); }, { config: false, plates: [...plates] });
  endPreview(!ok);
  return ok;
}
/** The end of a drag of parts in the view. parts: [{ object, volume, matrix }], matrix relative to the object. As after every change each copy
 *  is put on the plate by the engine; one that a project has sunk into the plate stays sunk. */
export const placeParts = (name, parts) => change(name, async () => {
  for (const { object, volume, matrix } of parts) await engine.call('transform', { object, volume, matrix: [...matrix.elements] });
}, { config: false, plates: [...new Set(parts.flatMap((p) => objectOf(p.object)?.instances.map((i) => Math.max(0, i.plate)) ?? []))] });
/** Cuts one copy with the plane (its z is the normal). What today's engine leaves out is done here: turning a half over, the lower half on its cut. */
export function cutBy(item, plane, { upper, lower }) {
  return change('Cut by Plane', async () => {
    const matrix = shift(origin(item.i).negate()).multiply(plane), { ids } = await engine.call('cut', { object: item.object, instance: item.instance, matrix: [...matrix.elements], upper: upper.keep, lower: lower.keep, place_on_cut: upper.place });
    const over = M().makeRotationX(Math.PI), jobs = [];
    if (upper.keep && upper.flip) jobs.push([ids[0], over]);
    if (lower.keep && (lower.flip || lower.place)) jobs.push([ids[upper.keep ? 1 : 0], lower.place ? over.clone().multiply(turnOf(plane).invert()) : over]);
    if (jobs.length) {
      let { objects } = await engine.call('objects');
      const find = (id) => objects.find((o) => o.id === id);
      for (const [id, turn] of jobs) if (find(id)) for (const i of find(id).instances) await engine.call('transform', { object: id, instance: i.id, matrix: [...M().makeRotationZ(i.rotation[2]).multiply(turn).setPosition(...i.offset).elements] }); // other copies keep their own turn
      if (upper.keep && lower.keep) { // still side by side
        ({ objects } = await engine.call('objects'));
        const [a, b] = ids.map((id) => find(id)?.instances ?? []);
        for (const [n, i] of b.entries()) { const by = (a[n]?.max[0] ?? -Infinity) + 5 - i.min[0]; if (by > 0) await engine.call('transform', { object: ids[1], instance: i.id, offset: [i.offset[0] + by, i.offset[1], i.offset[2]] }); }
      }
    }
    return { ids };
  }, { config: false, plates: [...new Set(item.o.instances.map((i) => Math.max(0, i.plate)))] });
}
