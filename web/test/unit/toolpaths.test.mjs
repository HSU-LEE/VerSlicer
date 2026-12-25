import assert from 'node:assert/strict';
import test from 'node:test';
import { buildSegments } from '../../src/toolpaths.js';

const E = 10, T = 8;
function moves(list) { // [type, role, x, y, z]
  const n = list.length, f = () => new Float32Array(n).fill(0.4);
  return { type: Uint8Array.from(list, (m) => m[0]), role: Uint8Array.from(list, (m) => m[1]), pos: Float32Array.from(list.flatMap((m) => m.slice(2))), width: f(), height: f() };
}
test('layers follow the print height; travel is kept apart', () => {
  const s = buildSegments(moves([[T, 0, 0, 0, 0.2], [E, 2, 10, 0, 0.2], [E, 2, 10, 10, 0.2], [T, 0, 0, 0, 0.4], [E, 2, 10, 0, 0.4], [E, 4, 0, 5, 0.4]]));
  assert.equal(s.count, 4); assert.equal(s.travels, 1);
  assert.deepEqual([...s.zs].map((z) => z.toFixed(1)), ['0.2', '0.4']);
  assert.deepEqual([...s.firstOf], [0, 2, 4]);
});
test('a purge line does not make a layer of its own', () => {
  const s = buildSegments(moves([[T, 0, 0, 0, 0.8], [E, 18, 50, 0, 0.8], [T, 0, 0, 0, 0.2], [E, 2, 10, 0, 0.2], [T, 0, 0, 0, 0.4], [E, 2, 10, 0, 0.4]]));
  assert.equal(s.zs.length, 2);
  assert.equal(s.zs[0].toFixed(1), '0.2');
});
