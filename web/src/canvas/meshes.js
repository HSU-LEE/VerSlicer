// Geometry and paint per volume, as core/scene.js hands them over. canvas/viewport.js fills it.
/** volume → { geometry: THREE.BufferGeometry, paint: [{ kind, state, arrays: { positions, indices } }] } */
export const meshes = new Map();

/** Whether the triangles are more than one piece: everything that hangs together by a common corner is one. */
export function manyPieces(indices, corners) {
  const up = new Uint32Array(corners).map((_, i) => i), root = (i) => { while (up[i] !== i) i = up[i] = up[up[i]]; return i; };
  for (let i = 0; i < indices.length; i += 3) { const a = root(indices[i]); up[root(indices[i + 1])] = a; up[root(indices[i + 2])] = a; }
  const first = indices.length ? root(indices[0]) : 0;
  for (let i = 3; i < indices.length; i += 3) if (root(indices[i]) !== first) return true;
  return false;
}
/** The same for a volume, worked out once: what "Split to objects" and "Split to parts" ask. */
export function canSplit(volume) {
  const m = meshes.get(volume);
  if (!m) return false;
  return (m.pieces ??= { many: manyPieces(m.geometry.index.array, m.geometry.attributes.position.count) }).many;
}
