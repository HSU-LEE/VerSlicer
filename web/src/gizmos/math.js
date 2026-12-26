// Arithmetic of the tools, without DOM and without the 3D view, so that it can be tested. Scene coordinates, mm, z up.
import * as THREE from 'three';

export const AXES = [[1, 0, 0], [0, 1, 0], [0, 0, 1]].map((a) => new THREE.Vector3(...a));
export const M = () => new THREE.Matrix4();
export const V = (...a) => new THREE.Vector3(...a);
export const shift = (v) => M().makeTranslation(v.x, v.y, v.z);
/** m applied around a point instead of the origin. */
export const around = (point, m) => shift(point).multiply(m).multiply(shift(point.clone().negate()));
/** Only the turning of a matrix, without place and size. */
export function turnOf(m) { const q = new THREE.Quaternion(); m.decompose(V(), q, V()); return M().makeRotationFromQuaternion(q); }

/** Degrees as "Rotate (absolute)" shows them: Eigen's eulerAngles(2, 1, 0), whose first angle is never negative. */
export function euler(m) {
  const e = turnOf(m).elements, at = (r, c) => e[c * 4 + r], c2 = Math.hypot(at(2, 2), at(2, 1));
  let z = Math.atan2(at(1, 0), at(0, 0)), y;
  if (z < -1e-9) { z += Math.PI; y = Math.atan2(-at(2, 0), -c2); } else { z = Math.max(0, z); y = Math.atan2(-at(2, 0), c2); }
  const s = Math.sin(z), c = Math.cos(z), x = Math.atan2(s * at(0, 2) - c * at(1, 2), c * at(1, 1) - s * at(0, 1));
  return [x, y, z].map((a) => { const d = THREE.MathUtils.radToDeg(a); return Math.abs(d) < 0.001 ? 0 : d < -179.999 ? 180 : d; });
}

/** How far along an axis the pointer is: on the plane through `from` that looks at the viewer (GLGizmoMove3D::calc_projection). ray: { origin, direction } */
export function alongAxis(ray, from, axis) {
  const at = ray.origin.clone().addScaledVector(ray.direction, from.clone().sub(ray.origin).dot(ray.direction));
  return at.sub(from).dot(axis);
}
export const step = (value, size) => size * Math.round(value / size);
/** Where a ray meets a plane, or null when it runs along it. */
export function meet(ray, point, normal) {
  const d = ray.direction.dot(normal);
  return Math.abs(d) < 1e-6 ? null : ray.origin.clone().addScaledVector(ray.direction, point.clone().sub(ray.origin).dot(normal) / d);
}

/** For the ring of each axis: where its angle 0 and 90 degrees lie. */
export const RINGS = [[V(0, -1, 0), V(0, 0, -1)], [V(0, 0, 1), V(1, 0, 0)], [V(1, 0, 0), V(0, 1, 0)]];
const TURN = 2 * Math.PI;
/** The angle of the pointer on a ring, 0 to 2 pi. Between a third and two thirds of the radius it snaps to 45 degrees, on the scale (fine: from, to) to 5. */
export function ringAngle(ray, center, u, v, { coarse, fine }) {
  const n = u.clone().cross(v), at = meet(ray, center, n);
  if (!at) return 0;
  at.sub(center);
  const x = at.dot(u), y = at.dot(v), far = Math.hypot(x, y);
  let angle = (Math.atan2(y, x) + TURN) % TURN;
  if (far >= coarse && far <= 2 * coarse) angle = step(angle, TURN / 8); else if (far >= fine[0] && far <= fine[1]) angle = step(angle, TURN / 72);
  return angle > TURN - 1e-9 ? 0 : angle;
}

/** { min, max } of points along three directions. parts: [{ positions, matrix }] */
export function extent(parts, axes = AXES) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const { positions: p, matrix } of parts) {
    const e = matrix.elements;
    for (let k = 0; k < 3; k++) {
      const { x, y, z } = axes[k], a = x * e[0] + y * e[1] + z * e[2], b = x * e[4] + y * e[5] + z * e[6], c = x * e[8] + y * e[9] + z * e[10], d = x * e[12] + y * e[13] + z * e[14];
      let lo = min[k], hi = max[k];
      for (let i = 0; i < p.length; i += 3) { const v = a * p[i] + b * p[i + 1] + c * p[i + 2] + d; if (v < lo) lo = v; if (v > hi) hi = v; }
      min[k] = lo; max[k] = hi;
    }
  }
  return { min, max };
}

function ballOf(points) { // smallest ball around a handful of points, by trying the ones that can hold it
  const inside = (b) => b && points.every((p) => p.distanceTo(b.center) <= b.radius * (1 + 1e-7) + 1e-7);
  let best = null;
  const take = (center, on) => { const b = center && { center, radius: center.distanceTo(on) }; if (b && (!best || b.radius < best.radius) && inside(b)) best = b; };
  const n = points.length;
  if (n === 1) return { center: points[0].clone(), radius: 0 };
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = points[i], b = points[j];
    take(a.clone().add(b).multiplyScalar(0.5), a);
    for (let k = j + 1; k < n; k++) {
      const u = b.clone().sub(a), v = points[k].clone().sub(a), w = u.clone().cross(v), l = w.lengthSq();
      if (l > 1e-12) take(a.clone().add(w.clone().cross(u).multiplyScalar(v.lengthSq()).add(v.clone().cross(w).multiplyScalar(u.lengthSq())).multiplyScalar(1 / (2 * l))), a);
      for (let m = k + 1; m < n; m++) {
        const t = points[m].clone().sub(a), det = u.dot(v.clone().cross(t));
        if (Math.abs(det) > 1e-9) take(a.clone().add(v.clone().cross(t).multiplyScalar(u.lengthSq()).add(t.clone().cross(u).multiplyScalar(v.lengthSq())).add(u.clone().cross(v).multiplyScalar(t.lengthSq())).multiplyScalar(1 / (2 * det))), a);
      }
    }
  }
  return best;
}
/** The smallest ball around all points: { center, radius }. */
export function ball(parts) {
  const far = (c) => { // the point farthest from c
    let best = -1, at = null;
    for (const { positions: p, matrix } of parts) {
      const e = matrix.elements;
      let index = -1;
      for (let i = 0; i < p.length; i += 3) {
        const x = e[0] * p[i] + e[4] * p[i + 1] + e[8] * p[i + 2] + e[12] - c.x, y = e[1] * p[i] + e[5] * p[i + 1] + e[9] * p[i + 2] + e[13] - c.y, z = e[2] * p[i] + e[6] * p[i + 1] + e[10] * p[i + 2] + e[14] - c.z, d = x * x + y * y + z * z;
        if (d > best) { best = d; index = i; }
      }
      if (index >= 0) at = V(p[index], p[index + 1], p[index + 2]).applyMatrix4(matrix);
    }
    return at;
  };
  let held = [far(V())];
  if (!held[0]) return { center: V(), radius: 0 };
  held.push(far(held[0]));
  let b = ballOf(held);
  for (let i = 0; i < 40; i++) {
    const p = far(b.center);
    if (p.distanceTo(b.center) <= b.radius * 1.0005 + 1e-4) break;
    held.push(p);
    const next = ballOf(held);
    if (!next) break;
    b = next;
    held = held.filter((q) => q.distanceTo(b.center) > b.radius * (1 - 1e-6) - 1e-6); // only those that hold it
  }
  return b;
}

/** Other copies of an object turn and grow with the one that was changed, each keeping its own place and its own turn on the plate.
 *  before, after: matrices of the changed copy; other: matrix of another one. */
export function follow(before, after, other) {
  const bare = (m) => m.clone().setPosition(0, 0, 0), at = V().setFromMatrixPosition(other);
  return bare(other).multiply(bare(before).invert()).multiply(bare(after)).setPosition(at.x, at.y, at.z);
}

/** Where a plane goes through triangles: [x, y, z, x, y, z, …], two points of the scene each. parts: [{ positions, indices, matrix }] */
export function section(parts, normal, constant) {
  const out = [];
  for (const { positions: p, indices: t, matrix } of parts) {
    const e = matrix.elements, { x, y, z } = normal, a = x * e[0] + y * e[1] + z * e[2], b = x * e[4] + y * e[5] + z * e[6], c = x * e[8] + y * e[9] + z * e[10], d = x * e[12] + y * e[13] + z * e[14] + constant;
    const far = new Float32Array(p.length / 3);
    for (let i = 0, k = 0; k < p.length; i++, k += 3) far[i] = a * p[k] + b * p[k + 1] + c * p[k + 2] + d || 1e-9; // a corner on the plane belongs to the upper side
    const put = (i, j) => { const s = far[i] / (far[i] - far[j]), q = [0, 1, 2].map((k) => p[3 * i + k] + (p[3 * j + k] - p[3 * i + k]) * s); out.push(...V(...q).applyMatrix4(matrix).toArray()); };
    for (let k = 0; k < t.length; k += 3) {
      const i = t[k], j = t[k + 1], l = t[k + 2], u = far[i] > 0, v = far[j] > 0, w = far[l] > 0;
      if (u === v && v === w) continue;
      if (u !== v) put(i, j);
      if (v !== w) put(j, l);
      if (w !== u) put(l, i);
    }
  }
  return out;
}
