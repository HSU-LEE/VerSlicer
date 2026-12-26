// What of a STEP file becomes a part, and its name. Pure.

/** All parts as one: solids of one compound. */
export function joined(meshes) {
  if (meshes.length === 1) return meshes[0];
  const positions = new Float32Array(meshes.reduce((n, m) => n + m.positions.length, 0)), indices = new Uint32Array(meshes.reduce((n, m) => n + m.indices.length, 0));
  let p = 0, i = 0;
  for (const m of meshes) { positions.set(m.positions, p); indices.set(m.indices.map((k) => k + p / 3), i); p += m.positions.length; i += m.indices.length; }
  return { positions, indices };
}
/** The parts as the program names and joins them (getNamedSolids of STEP.cpp). root: { name, meshes: [number], children } */
export function partsOf({ root, meshes }, split) {
  const parts = [];
  let id = 1;
  (function visit(node) {
    const list = (node.meshes ?? []).map((n) => meshes[n]), name = node.name || (list.length && String(id++)) || '';
    if (list.length > 1 && split) list.forEach((m, n) => parts.push({ name: `${name}-SOLID-${n + 1}`, ...m })); else if (list.length) parts.push({ name, ...joined(list) });
    for (const child of node.children ?? []) visit(child);
  })(root ?? { name: '', meshes: meshes.map((_, n) => n) });
  return parts;
}
