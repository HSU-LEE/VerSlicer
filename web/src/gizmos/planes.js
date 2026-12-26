// The flat sides a model can stand on: the faces of its convex hull, made a little smaller and round (GLGizmoFlatten::update_planes).
import * as THREE from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';

const AREA = 5, SIDE = 1, SHARP = Math.cos(Math.PI / 180), ROUNDS = 10, PULL = 0.2;

function outline(points) { // 2D convex hull, counterclockwise
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y), side = (o, a, b) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list) => { const out = []; for (const q of list) { while (out.length > 1 && side(out.at(-2), out.at(-1), q) <= 1e-9) out.pop(); out.push(q); } out.pop(); return out; };
  return [...half(p), ...half(p.reverse())];
}
/** Moves every corner towards the middle of its neighbours, ten times: a polygon with soft corners. */
function soften(corners) {
  const n = corners.length, k = ROUNDS, all = Array(2 * k * n), near = corners.map((_, j) => [(j * 2 * k - k + all.length) % all.length, j * 2 * k + k]);
  const mix = (a, b, t) => a.clone().multiplyScalar(t).addScaledVector(b, 1 - t);
  corners.forEach((c, j) => { all[j * 2 * k] = c; });
  for (let i = 0; i < k; i++) {
    for (let j = 0; j < n; j++) if (!i) all[j * 2 * k + k] = mix(all[j * 2 * k], all[((j + 1) % n) * 2 * k], 0.5); else {
      const r = 0.2 + (0.3 / (k - 1)) * i;
      all[near[j][0]] = mix(all[j * 2 * k], all[near[j][0] - 1], r);
      all[near[j][1]] = mix(all[j * 2 * k], all[near[j][1] + 1], r);
    }
    for (let j = 0; j < n; j++) all[j * 2 * k] = mix(all[j * 2 * k], mix(all[near[j][0]], all[near[j][1]], 0.5), 1 - PULL);
    for (const pair of near) { pair[0]++; pair[1]--; }
  }
  return all.filter(Boolean);
}
/** Only points that can be corners of the hull: the farthest ones in each small direction, for models with very many. */
function thin(points) {
  const c = new THREE.Box3().setFromPoints(points).getCenter(new THREE.Vector3()), best = new Map(), N = 90, d = new THREE.Vector3();
  for (const p of points) {
    d.subVectors(p, c);
    const far = d.length(), a = Math.round((Math.atan2(d.y, d.x) / Math.PI) * N), b = Math.round((d.z / (far || 1)) * N), key = a * 1000 + b, was = best.get(key);
    if (!was) best.set(key, [p, far]); else if (far > was[1]) best.set(key, [p, far]);
  }
  return [...best.values()].map(([p]) => p);
}

/** parts: [{ positions, matrix }], matrix into the scene → [{ normal: Vector3, area, points: [Vector3] }], the largest first, at most 254 */
export function standingPlanes(parts, { most = 400_000 } = {}) {
  let points = [];
  const seen = new Set();
  for (const { positions: p, matrix } of parts) for (let i = 0; i < p.length; i += 3) {
    const v = new THREE.Vector3(p[i], p[i + 1], p[i + 2]).applyMatrix4(matrix), key = `${v.x.toFixed(4)},${v.y.toFixed(4)},${v.z.toFixed(4)}`;
    if (!seen.has(key)) { seen.add(key); points.push(v); }
  }
  if (points.length > most) points = thin(points);
  if (points.length < 4) return [];
  const hull = new ConvexHull().setFromPoints(points), visited = new Set(), planes = [];
  for (const face of hull.faces) {
    if (visited.has(face)) continue;
    const n = face.normal.clone(), queue = [face], corners = new Set();
    visited.add(face);
    while (queue.length) {
      let e = queue.pop().edge; const first = e;
      do {
        corners.add(e.vertex.point);
        const other = e.twin?.face;
        if (other && !visited.has(other) && Math.abs(other.normal.x - n.x) < 0.001 && Math.abs(other.normal.y - n.y) < 0.001 && Math.abs(other.normal.z - n.z) < 0.001) { visited.add(other); queue.push(other); }
        e = e.next;
      } while (e !== first);
    }
    const own = [...corners];
    if (own.length === 3 && own.some((a, i) => a.distanceTo(own[(i + 1) % 3]) < SIDE)) continue;
    const flat = new THREE.Quaternion().setFromUnitVectors(n, new THREE.Vector3(0, 0, 1)), z = own[0].clone().applyQuaternion(flat).z;
    let ring = outline(own.map((v) => { const q = v.clone().applyQuaternion(flat); return new THREE.Vector2(q.x, q.y); }));
    const area = Math.abs(ring.reduce((sum, a, i) => { const b = ring[(i + 1) % ring.length]; return sum + a.x * b.y - b.x * a.y; }, 0)) / 2;
    if (area < AREA || ring.some((c, i) => ring.at(i - 1).clone().sub(c).normalize().dot(ring[(i + 1) % ring.length].clone().sub(c).normalize()) > SHARP)) continue;
    const middle = ring.reduce((sum, a) => sum.add(a), new THREE.Vector2()).divideScalar(ring.length);
    ring = soften(ring.map((v) => v.clone().multiplyScalar(0.9).addScaledVector(middle, 0.1)));
    flat.invert();
    planes.push({ normal: n, area, points: ring.map((v) => new THREE.Vector3(v.x, v.y, z + 0.1).applyQuaternion(flat)) });
  }
  return planes.sort((a, b) => b.area - a.area).slice(0, 254);
}
