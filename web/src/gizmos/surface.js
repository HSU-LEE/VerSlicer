// Fast questions about the triangles of a part: what a ray meets first, and which flat region a triangle belongs to.
// A brush asks many times for every stroke; three.js alone would look at each triangle each time. No DOM.
const LEAF = 8, known = new WeakMap();

/** The surface of a part, kept for as long as its positions live. */
export function surface(positions, indices) {
  if (!known.has(positions)) known.set(positions, new Surface(positions, indices));
  return known.get(positions);
}
class Surface {
  constructor(positions, indices) {
    this.p = positions; this.t = indices; this.count = indices.length / 3;
    this.order = Uint32Array.from({ length: this.count }, (_, i) => i);
    const middle = this.middle = new Float32Array(indices.length), nodes = Math.max(1, 2 * Math.ceil(this.count / LEAF) * 2);
    for (let f = 0; f < this.count; f++) for (let k = 0; k < 3; k++) middle[3 * f + k] = (positions[3 * indices[3 * f] + k] + positions[3 * indices[3 * f + 1] + k] + positions[3 * indices[3 * f + 2] + k]) / 3;
    this.box = new Float32Array(6 * nodes); this.link = new Int32Array(2 * nodes); this.used = 0; // link: first child or -1 - start; count of a leaf
    if (this.count) this.split(0, this.count);
    this.middle = null;
  }
  /** Boxes in boxes: halves along the longest side until few triangles are left. */
  split(from, to) {
    const n = this.used++, b = this.box, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity], { p, t, order, middle } = this;
    for (let i = from; i < to; i++) for (let c = 0; c < 3; c++) for (let k = 0; k < 3; k++) { const v = p[3 * t[3 * order[i] + c] + k]; if (v < lo[k]) lo[k] = v; if (v > hi[k]) hi[k] = v; }
    for (let k = 0; k < 3; k++) { b[6 * n + k] = lo[k]; b[6 * n + 3 + k] = hi[k]; }
    const size = hi.map((v, k) => v - lo[k]), axis = size.indexOf(Math.max(...size)), at = (lo[axis] + hi[axis]) / 2;
    let mid = from;
    if (to - from > LEAF) {
      for (let i = from; i < to; i++) if (middle[3 * order[i] + axis] < at) { const s = order[i]; order[i] = order[mid]; order[mid++] = s; }
      if (mid === from || mid === to) mid = to - from > 64 ? (from + to) >> 1 : from;
    }
    if (mid === from) { this.link[2 * n] = -1 - from; this.link[2 * n + 1] = to - from; return n; }
    if (this.used + 2 > this.link.length / 2) { for (const key of ['box', 'link']) { const more = new this[key].constructor(this[key].length * 2); more.set(this[key]); this[key] = more; } }
    this.split(from, mid);
    this.link[2 * n] = this.split(mid, to); this.link[2 * n + 1] = 0; // the left child is the next one
    return n;
  }
  /** { face, far } of the first triangle a ray meets between near and most, or null. o, d: [x, y, z] in the part. */
  first([ox, oy, oz], [dx, dy, dz], near = 0, most = Infinity) {
    const { p, t, box, link, order } = this, ix = 1 / dx, iy = 1 / dy, iz = 1 / dz, stack = [0];
    let best = most, face = -1;
    if (!this.count) return null;
    while (stack.length) {
      const n = stack.pop(), b = 6 * n;
      const x0 = (box[b] - ox) * ix, x1 = (box[b + 3] - ox) * ix, y0 = (box[b + 1] - oy) * iy, y1 = (box[b + 4] - oy) * iy, z0 = (box[b + 2] - oz) * iz, z1 = (box[b + 5] - oz) * iz;
      const a = Math.max(Math.min(x0, x1), Math.min(y0, y1), Math.min(z0, z1), near), c = Math.min(Math.max(x0, x1), Math.max(y0, y1), Math.max(z0, z1), best);
      if (a > c * 1.0000001 + 1e-6) continue; // NaN (a ray along a side) goes on
      if (link[2 * n] >= 0) { stack.push(link[2 * n], n + 1); continue; }
      for (let i = -1 - link[2 * n], end = i + link[2 * n + 1]; i < end; i++) {
        const f = order[i], A = 3 * t[3 * f], B = 3 * t[3 * f + 1], C = 3 * t[3 * f + 2];
        const ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
        const px = dy * vz - dz * vy, py = dz * vx - dx * vz, pz = dx * vy - dy * vx, det = ux * px + uy * py + uz * pz;
        if (Math.abs(det) < 1e-12) continue;
        const sx = ox - p[A], sy = oy - p[A + 1], sz = oz - p[A + 2], u = (sx * px + sy * py + sz * pz) / det;
        if (u < -1e-6 || u > 1.000001) continue;
        const qx = sy * uz - sz * uy, qy = sz * ux - sx * uz, qz = sx * uy - sy * ux, v = (dx * qx + dy * qy + dz * qz) / det;
        if (v < -1e-6 || u + v > 1.000001) continue;
        const far = (vx * qx + vy * qy + vz * qz) / det;
        if (far > near && far < best) { best = far; face = f; }
      }
    }
    return face < 0 ? null : { face, far: best };
  }
  normal(f) {
    const { p, t } = this, A = 3 * t[3 * f], B = 3 * t[3 * f + 1], C = 3 * t[3 * f + 2], ux = p[B] - p[A], uy = p[B + 1] - p[A + 1], uz = p[B + 2] - p[A + 2], vx = p[C] - p[A], vy = p[C + 1] - p[A + 1], vz = p[C + 2] - p[A + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx], l = Math.hypot(...n) || 1;
    return [n[0] / l, n[1] / l, n[2] / l];
  }
  /** Three neighbours for each triangle, -1 where there is none. */
  get around() {
    if (this.near) return this.near;
    const { t, p } = this, first = new Int32Array(p.length / 3).fill(-1), next = new Int32Array(t.length), near = new Int32Array(t.length).fill(-1), end = (e) => t[e % 3 === 2 ? e - 2 : e + 1];
    for (let e = 0; e < t.length; e++) { next[e] = first[t[e]]; first[t[e]] = e; }
    for (let e = 0; e < t.length; e++) for (let o = first[end(e)]; o >= 0; o = next[o]) if (end(o) === t[e]) { near[e] = (o / 3) | 0; break; }
    return (this.near = near);
  }
  get normals() {
    if (this.all) return this.all;
    const all = new Float32Array(this.t.length);
    for (let f = 0; f < this.count; f++) all.set(this.normal(f), 3 * f);
    return (this.all = all);
  }
  /** What "Smart fill" would take: { has(face), size, rim: [x, y, z, x, y, z, …] in the part }. allowed(nx, ny, nz): only faces that look that way */
  region(from, angle, allowed = null) {
    const { around, normals: n, t, p } = this, mark = new Uint8Array(this.count), queue = new Int32Array(this.count + 1), limit = Math.cos((angle * Math.PI) / 180) - 1e-4, rim = []; // mark: 1 seen, 2 taken
    let end = 1, size = 0;
    queue[0] = from; mark[from] = 1;
    for (let i = 0; i < end; i++) {
      const f = queue[i], a = 3 * f;
      if (allowed && !allowed(n[a], n[a + 1], n[a + 2])) continue;
      mark[f] = 2; size++;
      for (let k = 0; k < 3; k++) { const o = around[a + k], b = 3 * o; if (o >= 0 && !mark[o] && Math.max(0, n[a] * n[b] + n[a + 1] * n[b + 1] + n[a + 2] * n[b + 2]) >= limit) { mark[o] = 1; queue[end++] = o; } }
    }
    for (let i = 0; i < end; i++) { const f = queue[i]; if (mark[f] === 2) for (let k = 0; k < 3; k++) { const o = around[3 * f + k]; if (o < 0 || mark[o] !== 2) for (const c of [t[3 * f + k], t[3 * f + ((k + 1) % 3)]]) rim.push(p[3 * c], p[3 * c + 1], p[3 * c + 2]); } }
    return { has: (f) => mark[f] === 2, size, rim };
  }
}
