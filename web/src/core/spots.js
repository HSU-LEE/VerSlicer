// Weak spots of what stands on the plate: found by the engine, sorted and placed here. The assistant uses them.
import * as THREE from 'three';
import { S, first, hasModel, nozzle } from '../state.js';
import { brimWord, num } from '../words.js';
import { fitsPlate, freePlate } from './actions.js';
import { emit } from './bus.js';
import { engine } from './engine.js';
import { scene } from './scene.js';

const tree = ['트리 서포트 세우기', 'Add tree supports'];
/** text: what is wrong; fix, set or act: the button that helps; handled: a setting takes care of it. */
export const SPOT = {
  too_big: { text: ['플레이트보다 커서 이대로는 출력할 수 없습니다.', 'It is larger than the plate and cannot print as it is.'], fix: ['플레이트에 맞게 줄이기', 'Scale it to fit'], act: { type: 'fit' }, at: 'top' },
  steep_overhangs: { text: ['아래가 비어 있는 면이 있습니다. 받쳐 주지 않으면 처지거나 실패합니다.', 'Some surfaces hang over empty space. Without support they sag or fail.'], fix: tree, set: { enable_support: true, support_type: 'tree(auto)' }, alt: { fix: ['다르게 눕히기', 'Turn it over'], act: { type: 'orient' } }, done: ['떠 있는 면은 서포트가 받칩니다.', 'Supports will hold the overhangs.'], handled: (c) => String(c.enable_support) === '1', at: 'overhang' },
  small_base: { text: ['바닥에 닿는 부분이 좁아 출력 중에 떨어질 수 있습니다.', 'Only a small part touches the plate, so it can come loose.'], fix: ['5 mm 브림 두르기', 'Add a 5 mm brim'], set: { brim_type: 'outer_only', brim_width: 5 }, done: ['브림이 바닥을 잡아 줍니다.', 'A brim will hold the base down.'], handled: (c) => !['none', 'auto'].includes(brimWord(c).id), at: 'base' },
  may_tip_over: { text: ['키가 크고 바닥이 좁아 출력 중에 흔들릴 수 있습니다.', 'It is tall on a narrow base and may wobble while printing.'], fix: ['5 mm 브림 두르기', 'Add a 5 mm brim'], set: { brim_type: 'outer_only', brim_width: 5 }, done: ['브림이 흔들림을 줄여 줍니다.', 'A brim steadies it.'], handled: (c) => !['none', 'auto'].includes(brimWord(c).id), at: 'base' },
  thin_parts: { text: ['얇은 부분이 있어 부러지기 쉽습니다.', 'It has thin parts that can snap.'], fix: ['벽을 4겹으로', 'Use 4 walls'], set: { wall_loops: 4 }, done: ['벽을 늘려 얇은 곳을 보강했습니다.', 'More walls strengthen the thin parts.'], handled: (c) => num(c.wall_loops) >= 4, at: 'top' },
  tiny_details: { text: ['작은 모델이라 세부가 뭉개질 수 있습니다.', 'It is small, so fine details can blur.'], fix: ['층을 더 얇게', 'Use finer layers'], set: () => ({ layer_height: Number((nozzle() * 0.3).toFixed(2)) }), done: ['얇은 층으로 세부를 살립니다.', 'Finer layers keep the details.'], handled: (c) => num(c.layer_height) <= nozzle() * 0.35, at: 'top' },
  open_mesh: { text: ['모델 표면에 구멍이 있습니다. 속이 비거나 벽이 빠질 수 있습니다.', 'The surface has holes. Walls or infill may go missing.'], fix: ['구멍 메우기', 'Repair it'], act: { type: 'repair' }, at: 'top' },
  outside: { text: ['플레이트 밖으로 나간 모델이 있습니다.', 'A model is partly off the plate.'], fix: ['플레이트 안에 다시 배치', 'Arrange on the plate'], act: { type: 'arrange' }, at: 'top' },
};

/** One entry per kind, worst first; done: a setting already takes care of it. */
export const openSpots = () => (S.spots ?? []).filter((s) => SPOT[s.id]).map((s) => ({ ...s, done: SPOT[s.id].handled?.(S.cfg.print) ?? false }));
export const overhangAngle = () => { const a = Number(first(S.cfg.print.support_threshold_angle)); return a > 0 && a < 89 ? a : 30; };

let timer;
/** Looks again a moment later; S.spots is null meanwhile only when there is no model. */
export function lookForSpots() {
  clearTimeout(timer);
  if (!hasModel()) { S.spots = null; return; }
  timer = setTimeout(async () => {
    if (S.phase === 'slicing') return;
    try {
      const list = [];
      for (const o of await engine.call('weak_spots')) list.push(...spotsOf(o));
      S.spots = sorted(list);
    } catch (e) { if (e.code !== 'canceled') { console.warn('weak spots', e); S.spots = []; } }
    emit('spots');
  }, 60);
}
function spotsOf(o) {
  const obj = S.objects.find((x) => x.id === o.object), here = obj?.instances.filter((i) => i.plate === S.plate) ?? [], inst = here[0], list = [];
  if (!inst) return list;
  const mid = [(inst.min[0] + inst.max[0]) / 2, (inst.min[1] + inst.max[1]) / 2], top = [mid[0], mid[1], inst.max[2]];
  const largest = Math.max(...inst.max.map((m, k) => m - inst.min[k]));
  for (const s of o.spots) {
    if (s.id === 'too_big' && fitsPlate(inst)) continue; // the engine keeps a margin, the printer does not need it
    if (s.id === 'tiny_details' && (largest > 15 || obj.triangles < 200)) continue; // a plain or palm-sized part has no detail to lose
    const at = SPOT[s.id]?.at;
    const anchor = at === 'base' ? [mid[0], inst.min[1], inst.min[2] + 1] : at === 'overhang' ? overhangOf(obj, inst) ?? [mid[0], inst.min[1], (inst.min[2] + inst.max[2]) / 2] : top;
    list.push({ ...s, object: o.object, name: o.name, anchor, scale: o.scale_to_fit });
  }
  const { all: b } = freePlate(), e = 0.01;
  if (o.fits && here.some((i) => i.printable && (i.min[0] < b.x0 - e || i.min[1] < b.y0 - e || i.max[0] > b.x1 + e || i.max[1] > b.y1 + e))) list.push({ id: 'outside', severity: 'high', object: o.object, name: o.name, anchor: top });
  return list;
}
/** One card per kind: the fix is a setting for the whole job, or acts on that object. */
function sorted(list) {
  const rank = { high: 0, medium: 1, low: 2 }, seen = new Set();
  const kind = (s) => (SPOT[s.id]?.act ? `${s.id}${s.object}` : s.id === 'may_tip_over' || s.id === 'small_base' ? 'base' : s.id);
  return list.sort((a, b) => rank[a.severity] - rank[b.severity]).filter((s) => !seen.has(kind(s)) && seen.add(kind(s)));
}
function overhangOf(obj, inst) {
  let best = null;
  for (const v of obj.volumes) {
    const g = v.type === 'part' && scene.geometry(v.id);
    if (!g || g.indices.length > 3_000_000) continue;
    const m = new THREE.Matrix4().fromArray(inst.matrix).multiply(new THREE.Matrix4().fromArray(v.matrix));
    best ??= overhangAnchor(g.positions, g.indices, m.elements, Math.cos(THREE.MathUtils.degToRad(overhangAngle())));
  }
  return best;
}

/** Where a weak spot should be marked: the widest group of faces hanging over nothing. */
export function overhangAnchor(positions, indices, matrix, cos) {
  const m = new THREE.Matrix4().fromArray(matrix), a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3(), e = new THREE.Vector3();
  const cells = new Map();
  for (let i = 0; i < indices.length; i += 3) {
    a.fromArray(positions, 3 * indices[i]).applyMatrix4(m); b.fromArray(positions, 3 * indices[i + 1]).applyMatrix4(m); c.fromArray(positions, 3 * indices[i + 2]).applyMatrix4(m);
    n.subVectors(b, a).cross(e.subVectors(c, a));
    const area = n.length() / 2;
    if (area < 1e-6 || n.z / (2 * area) > -cos || Math.max(a.z, b.z, c.z) < 0.4) continue;
    const x = (a.x + b.x + c.x) / 3, y = (a.y + b.y + c.y) / 3, z = (a.z + b.z + c.z) / 3;
    const key = `${Math.round(x / 12)},${Math.round(y / 12)},${Math.round(z / 12)}`, cell = cells.get(key) ?? [0, 0, 0, 0];
    cell[0] += area; cell[1] += x * area; cell[2] += y * area; cell[3] += z * area;
    cells.set(key, cell);
  }
  const best = [...cells.values()].sort((p, q) => q[0] - p[0])[0];
  return best ? [best[1] / best[0], best[2] / best[0], best[3] / best[0]] : null;
}
