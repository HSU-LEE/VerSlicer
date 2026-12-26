import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSegments } from '../../src/toolpaths.js';

const E = 10, T = 8;
function moves(list) { // [type, role, layer, x, y, z]
  const n = list.length, f = () => new Float32Array(n).fill(0.4);
  return { type: Uint8Array.from(list, (m) => m[0]), role: Uint8Array.from(list, (m) => m[1]), layer: Uint32Array.from(list, (m) => m[2]), pos: Float32Array.from(list.flatMap((m) => m.slice(3))), width: f(), height: f() };
}
const heights = (s) => [...s.zs].map((z) => z.toFixed(1));
test('layers are the ones of the engine; travel is kept apart', () => {
  const s = buildSegments(moves([[T, 0, 0, 0, 0, 0.2], [E, 2, 0, 10, 0, 0.2], [E, 2, 0, 10, 10, 0.2], [T, 0, 1, 0, 0, 0.4], [E, 2, 1, 10, 0, 0.4], [E, 4, 1, 0, 5, 0.4]]));
  assert.equal(s.count, 4); assert.equal(s.travels, 1);
  assert.deepEqual(heights(s), ['0.2', '0.4']);
  assert.deepEqual([...s.firstOf], [0, 2, 4]);
  assert.deepEqual([...s.firstTravel], [0, 0, 1]);
});
test('a purge line does not make a layer of its own', () => {
  const s = buildSegments(moves([[T, 0, 0, 0, 0, 0.8], [E, 18, 0, 50, 0, 0.8], [T, 0, 0, 0, 0, 0.2], [E, 2, 0, 10, 0, 0.2], [T, 0, 1, 0, 0, 0.4], [E, 2, 1, 10, 0, 0.4]]));
  assert.deepEqual(heights(s), ['0.2', '0.4']);
});
test('a purge line as high as the first layer does not swallow the second one', () => {
  const s = buildSegments(moves([[T, 0, 0, 0, 0, 0.2], [E, 18, 0, 50, 0, 0.2], [T, 0, 0, 0, 0, 0.2], [E, 2, 0, 10, 0, 0.2], [T, 0, 1, 0, 0, 0.4], [E, 2, 1, 10, 0, 0.4], [E, 2, 2, 0, 0, 0.6]]));
  assert.deepEqual(heights(s), ['0.2', '0.4', '0.6']);
  assert.deepEqual([...s.firstOf], [0, 2, 3, 4]);
  assert.deepEqual([...s.layer], [0, 0, 1, 2]);
});
test('a vase that rises all the time has as many layers as rounds', () => {
  const s = buildSegments(moves([[T, 0, 0, 0, 0, 0.2], [E, 2, 0, 10, 0, 0.2], [E, 2, 1, 10, 9, 0.3], [E, 2, 1, 0, 0, 0.4], [E, 2, 2, 10, 0, 0.5], [E, 2, 2, 0, 0, 0.6]]));
  assert.deepEqual(heights(s), ['0.2', '0.4', '0.6']);
});
