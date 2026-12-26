// The engine's list of moves as segments and layers; preview/beads.js draws them.
export const MOVE = { retract: 1, unretract: 2, seam: 3, travel: 8, wipe: 9, extrude: 10 };

/**
 * Splits the engine's move list into segments and layers. Pure, so it can be tested without WebGL.
 * Layers are the ones the engine marked in the G-code, as in the desktop preview (src/libvgcode/src/Layers.cpp):
 * heights do not tell them apart when a purge line is as high as the first layer, or in a vase that rises all the time.
 */
export function buildSegments(moves) {
  const n = moves.type.length;
  let count = 0, travels = 0;
  for (let i = 1; i < n; i++) {
    if (moves.type[i] === MOVE.extrude) count++;
    else if (moves.type[i] === MOVE.travel || moves.type[i] === MOVE.wipe) travels++;
  }
  const seg = {
    count, a: new Float32Array(count * 3), b: new Float32Array(count * 3), size: new Float32Array(count * 2),
    move: new Uint32Array(count), layer: new Uint32Array(count),
    travel: new Float32Array(travels * 6), travelLayer: new Uint32Array(travels), travelMove: new Uint32Array(travels), travels,
  };
  const zs = [];          // print height of each layer, in print order
  const firstOf = [];     // first segment of each layer
  const firstTravel = [];
  let k = 0, t = 0;
  for (let i = 1; i < n; i++) {
    const p = moves.pos, type = moves.type[i];
    while (count && zs.length <= moves.layer[i]) { zs.push(0); firstOf.push(k); firstTravel.push(t); }
    const layer = Math.max(0, zs.length - 1);
    if (type === MOVE.extrude) {
      const top = p[3 * i + 2];
      if (moves.role[i] !== 18) zs[layer] = top; // start-up lines (custom G-code) do not say how high a layer is
      seg.a.set([p[3 * i - 3], p[3 * i - 2], p[3 * i - 1]], 3 * k);
      seg.b.set([p[3 * i], p[3 * i + 1], top], 3 * k);
      seg.size[2 * k] = moves.width[i] || 0.4;
      seg.size[2 * k + 1] = moves.height[i] || 0.2;
      seg.move[k] = i;
      seg.layer[k++] = layer;
    } else if (type === MOVE.travel || type === MOVE.wipe) {
      seg.travel.set([p[3 * i - 3], p[3 * i - 2], p[3 * i - 1], p[3 * i], p[3 * i + 1], p[3 * i + 2]], 6 * t);
      seg.travelMove[t] = i;
      seg.travelLayer[t++] = layer;
    }
  }
  return { ...seg, zs: Float32Array.from(zs), firstOf: Uint32Array.from([...firstOf, count]), firstTravel: Uint32Array.from([...firstTravel, travels]) };
}
