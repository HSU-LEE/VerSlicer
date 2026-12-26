import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { follow } from '../../src/core/actions.js';
import { M, RINGS, V, alongAxis, around, ball, euler, extent, ringAngle, section, step } from '../../src/gizmos/math.js';
import { standingPlanes } from '../../src/gizmos/planes.js';
import { surface } from '../../src/gizmos/surface.js';

const rad = THREE.MathUtils.degToRad, near = (a, b, by = 1e-6) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
/** A box with its corner in the origin: 8 points, 12 triangles, as the engine sends them. */
function box(x, y, z) {
  const positions = new Float32Array([0, 0, 0, x, 0, 0, x, y, 0, 0, y, 0, 0, 0, z, x, 0, z, x, y, z, 0, y, z]);
  return { positions, indices: new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]), matrix: M() };
}

test('angles are shown as the program shows them', () => {
  assert.deepEqual(euler(M()), [0, 0, 0]);
  near(euler(M().makeRotationZ(rad(30)))[2], 30);
  assert.deepEqual(euler(M().makeRotationZ(rad(-49.71))).map((v) => Number(v.toFixed(2))), [180, 180, 130.29]); // its first angle is never negative
  near(euler(M().makeRotationX(rad(90)).multiply(M().makeScale(2, 3, 4)))[0], 90);
});
test('a drag along an axis follows the pointer, with Shift in steps', () => {
  const ray = { origin: V(10, -100, 5), direction: V(0, 1, 0) };
  near(alongAxis(ray, V(2, 0, 5), V(1, 0, 0)), 8);
  assert.equal(step(7.6, 1), 8);
});
test('a ring snaps to 45 degrees inside and to 5 on its scale', () => {
  const at = (deg, far) => ringAngle({ origin: V(Math.cos(rad(deg)) * far, Math.sin(rad(deg)) * far, 50), direction: V(0, 0, -1) }, V(), ...RINGS[2], { coarse: 10, fine: [30, 33] }), deg = (a) => THREE.MathUtils.radToDeg(a);
  near(deg(at(37, 15)), 45); near(deg(at(37, 31)), 35); near(deg(at(37, 40)), 37); near(deg(at(359.9, 15)), 0);
  for (const [u, v] of RINGS) near(u.dot(v), 0);
  RINGS.forEach(([u, v], axis) => assert.deepEqual(u.clone().cross(v).toArray().map((c) => Math.round(c)), V().setComponent(axis, 1).toArray())); // turning on from u to v is turning around the axis
});
test('box, ball and section of a model', () => {
  const b = box(30, 40, 120), { min, max } = extent([b]);
  assert.deepEqual([min, max], [[0, 0, 0], [30, 40, 120]]);
  const turned = extent([{ ...b, matrix: M().makeRotationZ(rad(90)) }]);
  near(turned.min[0], -40, 1e-4); near(turned.max[1], 30, 1e-4);
  const round = ball([b]);
  near(round.radius, 65, 0.05); near(round.center.distanceTo(V(15, 20, 60)), 0, 0.1);
  const cut = section([b], V(0, 0, 1), -50), length = Array.from({ length: cut.length / 6 }, (_, i) => V(...cut.slice(6 * i, 6 * i + 3)).distanceTo(V(...cut.slice(6 * i + 3, 6 * i + 6)))).reduce((a, c) => a + c, 0);
  near(length, 140, 1e-3);
  assert.ok(cut.every((v, i) => i % 3 !== 2 || Math.abs(v - 50) < 1e-4));
  assert.equal(section([b], V(0, 0, 1), -200).length, 0);
});
test('other copies follow in turn and size but keep their place and their own turn', () => {
  const one = M().makeTranslation(10, 0, 0), other = M().makeTranslation(50, 60, 0).multiply(M().makeRotationZ(rad(90))), after = around(V(10, 0, 0), M().makeRotationX(rad(90)).multiply(M().makeScale(2, 2, 2))).multiply(one);
  const got = follow(one, after, other), at = V().setFromMatrixPosition(got), up = V(0, 0, 1).applyMatrix4(got.clone().setPosition(0, 0, 0));
  assert.deepEqual(at.toArray(), [50, 60, 0]);
  near(up.x, 2); near(up.y, 0); near(up.z, 0); // z was laid over to -y, then turned by the 90 degrees the copy has itself
});
test('a box can stand on its six sides', () => {
  const planes = standingPlanes([box(30, 20, 10)]);
  assert.deepEqual(planes.map((p) => Math.round(p.area)), [600, 600, 300, 300, 200, 200]);
  for (const p of planes) for (const q of p.points) assert.ok(q.toArray().every((v, k) => v > -0.11 && v < [30, 20, 10][k] + 0.11));
  assert.equal(standingPlanes([box(30, 20, 10)], { most: 4 }).length, 6);
  assert.equal(standingPlanes([box(1, 1, 1)]).length, 0); // smaller than 5 mm²
});
test('the surface answers as three.js does, and knows flat regions', () => {
  const knot = new THREE.TorusKnotGeometry(10, 3, 60, 10), p = knot.attributes.position.array, t = new Uint32Array(knot.index.array), s = surface(p, t), mesh = new THREE.Mesh(knot, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide })), caster = new THREE.Raycaster();
  for (let i = 0; i < 40; i++) {
    const from = V(Math.cos(i) * 40, Math.sin(i) * 40, (i % 7) * 5 - 15), to = V(Math.sin(3 * i) * 8, Math.cos(5 * i) * 8, 0), d = to.sub(from).normalize();
    caster.set(from, d);
    const theirs = caster.intersectObject(mesh)[0], mine = s.first(from.toArray(), d.toArray());
    assert.equal(Boolean(mine), Boolean(theirs));
    if (theirs) near(mine.far, theirs.distance, 1e-3);
  }
  const b = box(30, 20, 10), side = surface(b.positions, b.indices), top = side.first([5, 5, 100], [0, 0, -1]);
  near(top.far, 90, 1e-4);
  near(side.first([5, 5, 100], [0, 0, -1], 95).far, 100, 1e-4); // the section view starts behind the top
  assert.equal(side.first([5, 5, 100], [0, 0, -1], 0, 50), null);
  assert.equal(side.region(top.face, 30).size, 2);
  assert.equal(side.region(top.face, 30).rim.length, 4 * 6);
  assert.equal(side.region(top.face, 90).size, 12);
  assert.equal(side.region(top.face, 30, (x, y, z) => z < 0).size, 0);
});
