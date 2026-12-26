// The parts of canvas/ and core/plates.js that need no picture.
import assert from 'node:assert/strict';
import test from 'node:test';
import * as THREE from 'three';
import { ready } from './fake-engine.mjs';

const plates = await import('../../src/core/plates.js'), { change } = await import('../../src/core/queue.js'), { on } = await import('../../src/core/bus.js');
const { Camera, VIEWS } = await import('../../src/canvas/camera.js'), { FACES, upFor, zoneAt } = await import('../../src/canvas/navcube.js');
const beds = await import('../../src/canvas/plates.js'), { brighten, lookOf } = await import('../../src/canvas/materials.js'), { iconSize } = await import('../../src/canvas/toolbar.js');
const { manyPieces } = await import('../../src/canvas/meshes.js'), { infoOf } = await import('../../src/canvas/notify.js'), { pickItem, wholeOf } = await import('../../src/canvas/input.js'), { digit } = await import('../../src/canvas/keys.js');
const { apart } = await import('../../src/canvas/assembly.js'), { undo } = await import('../../src/core/history.js'), clear = await import('../../src/core/clearance.js'), { crossing } = await import('../../src/canvas/ground.js'), { sortRows, typeLayer } = await import('../../src/dialogs/plate-settings.js');
const { labelsOf } = await import('../../src/canvas/overlays.js'), { corners } = await import('../../src/canvas/viewport.js');
const near = (a, b, e = 1e-6) => a.forEach((v, i) => assert.ok(Math.abs(v - b[i]) < e, `${a} is not ${b}`));
const add = (engine, more = {}) => change('Add', () => engine.call('add', more), { config: false });

const P1S = { area: [[0, 0], [256, 0], [256, 256], [0, 256]], excluded: [[0, 0], [18, 0], [18, 28], [0, 28]], height: 250, model: 'Bambu Lab P1S', nozzles: [0.4], bbl: true };

test('plates stand in columns, a fifth of a plate apart', () => {
  assert.deepEqual([1, 2, 4, 5, 9, 10, 36].map(beds.columns), [1, 2, 2, 3, 3, 4, 6]);
  const b = { w: 100, d: 50 };
  assert.deepEqual([0, 1, 2, 3].map((n) => beds.originOf(n, 4, b)), [[0, -0], [120, -0], [0, -60], [120, -60]]);
  assert.deepEqual([[256, 10], [599, 10], [600, 20], [1200, 50], [6000, 100]].map(([s]) => beds.gridStep(s)), [10, 10, 20, 50, 100]);
});
test('grid lines stay inside the outline, every fifth is bold', () => {
  const square = beds.gridLines({ shape: [[0, 0], [100, 0], [100, 100], [0, 100]], x: 0, y: 0, w: 100, d: 100 });
  assert.equal(square.bold.length / 6, 6, '0, 50 and 100 both ways');
  assert.equal(square.thin.length / 6, 16 + 4, 'and the outline');
  const round = Array.from({ length: 60 }, (_, i) => [50 * Math.cos(i * Math.PI / 30), 50 * Math.sin(i * Math.PI / 30)]), lines = beds.gridLines({ shape: round, x: -50, y: -50, w: 100, d: 100 });
  for (const list of [lines.thin, lines.bold]) for (let i = 0; i < list.length; i += 3) assert.ok(Math.hypot(list[i], list[i + 1]) < 50.01);
});
test('buttons, number and name lie where the desktop has them', () => {
  const p = beds.placesOf({ x: 0, y: 0, w: 200, d: 200, round: false }, 40, ['delete', 'orient', 'arrange', 'lock', 'settings', 'front']);
  assert.deepEqual([p.delete, p.orient, p.front], [[203, 181, 16, 16], [203, 160, 16, 16], [203, 76, 16, 16]]);
  assert.deepEqual([p.name, p.rename], [[0, 201, 40, 9], [40, 201, 9, 9]]);
});
test('the picture of the plate type follows the printer', () => {
  const b = { w: 256, d: 256 };
  assert.deepEqual(beds.bedPictures('Cool Plate', P1S, b), [['bbl_bed_pc_left', 10, 130, 10, 110], ['bbl_bed_pc_bottom', 74, -10, 148, 12]]);
  assert.deepEqual(beds.bedPictures('Textured PEI Plate', { ...P1S, model: 'Bambu Lab P2S' }, b)[1][0], 'bbl_bed_pte_bottom_n');
  assert.deepEqual(beds.bedPictures('High Temp Plate', { ...P1S, model: 'Bambu Lab H2D', nozzles: [0.4, 0.4] }, b).map((x) => x[0]), ['bbl_bed_pei_middle', 'bbl_bed_pei_left_bottom']);
  assert.deepEqual(beds.bedPictures('Something', P1S, b), []);
});

test('the camera: views, orbit, limits, zoom', () => {
  const cam = new Camera(), box = new THREE.Box3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(256, 256, 0));
  Object.assign(cam, { width: 1045, height: 830 });
  cam.face(...VIEWS.top); cam.show(box, 2);
  assert.ok(Math.abs(cam.zoom - 830 / 512) < 1e-9);
  near(cam.target.toArray(), [128, 128, 0]); near(cam.up.toArray(), [0, 1, 0]);
  cam.face(...VIEWS.front);
  near(cam.position.toArray(), [128, -872, 0]);
  cam.orbit(0, Math.PI / 4);
  assert.ok(Math.abs(cam.zenith - 45) < 1e-6, 'down: seen more from above');
  cam.orbit(0, Math.PI);
  assert.ok(Math.abs(cam.zenith - 90) < 1e-6, 'not over the top');
  cam.face(...VIEWS.front); cam.orbit(Math.PI / 2, 0);
  near(cam.back.toArray(), [-1, 0, 0]); // dragged to the right: its left side comes to the front
  const p = new THREE.Vector3(10, 20, 30), before = p.clone().sub(cam.position).applyQuaternion(cam.turn.clone().invert());
  cam.orbit(0.3, 0.2, p);
  near(p.clone().sub(cam.position).applyQuaternion(cam.turn.clone().invert()).toArray(), before.toArray(), 1e-6);
  const z = cam.zoom; cam.step(1, box); assert.ok(Math.abs(cam.zoom - z / 0.9) < 1e-9);
  for (let i = 0; i < 99; i++) cam.step(4, box);
  assert.equal(cam.zoom, 250);
  for (let i = 0; i < 99; i++) cam.step(-4, box);
  assert.ok(Math.abs(cam.zoom - 0.2 * cam.zoomFor(box)) < 1e-9);
});
test('perspective and parallel view show the target plane at the same size', () => {
  const cam = new Camera(), scene = new THREE.Box3(new THREE.Vector3(-50, -50, 0), new THREE.Vector3(50, 50, 50));
  Object.assign(cam, { width: 800, height: 600, zoom: 3 }); cam.face(...VIEWS.front);
  const at = () => { const v = new THREE.Vector3(40, 0, 20).project(cam.apply(scene)); return [v.x, v.y]; }, a = at();
  cam.perspective = false;
  near(at(), a, 1e-6); near(a, [0.3, 0.2], 1e-6);
});

test('the cube finds the zone under the pointer', () => {
  const cam = new Camera(), way = (x, y) => zoneAt(x, y, cam.turn)?.way.toArray();
  cam.face(...VIEWS.front);
  assert.deepEqual(way(0, 0), [0, -1, 0]);
  assert.deepEqual(way(0.45, 0), [1, -1, 0]);
  assert.deepEqual(way(-0.45, 0.45), [-1, -1, 1]);
  assert.equal(zoneAt(0.9, 0.9, cam.turn), null);
  cam.face(...VIEWS.top);
  assert.deepEqual(way(0, 0), [0, 0, 1]);
  assert.deepEqual([upFor(new THREE.Vector3(0, 0, 1)).toArray(), upFor(new THREE.Vector3(0, 0, -1)).toArray(), upFor(new THREE.Vector3(1, 1, 1)).toArray()], [[0, 1, 0], [0, -1, 0], [0, 0, 1]]);
  assert.equal(FACES.length, 6);
});

test('the strip shrinks as the desktop does', () => {
  assert.equal(iconSize(1045, 13), 36); // measured: program at 1440 x 900, Korean
  assert.equal(iconSize(1006, 13), 34); // English
  assert.equal(iconSize(1400, 14), 40);
  assert.ok(iconSize(500, 14) >= 16);
});
test('colours of models', () => {
  near(brighten([0.5, 0.5, 0.5]), [0.75, 0.75, 0.75]);
  near(brighten([1, 0, 0]), [1, 0.5, 0.5]);
  near(lookOf({ color: '#000000' }), [0.2, 0.2, 0.2, 1]);
  near(lookOf({ type: 'modifier' }), [1, 1, 0, 0.6]);
  near(lookOf({ printable: false }), [0, 0, 0, 0.5]);
  assert.equal(corners({ min: [0, 0, 0], max: [10, 10, 10] }).length, 8 * 3 * 6);
});
test('pieces of a mesh', () => {
  assert.equal(manyPieces([0, 1, 2, 2, 1, 3], 4), false);
  assert.equal(manyPieces([0, 1, 2, 3, 4, 5], 6), true);
  assert.equal(manyPieces([], 0), false);
});

test('what a press selects', () => {
  const hit = { object: 1, instance: 2, volume: 3 }, whole = { object: 1, instance: 2 }, other = { object: 5, instance: 6 };
  assert.deepEqual(pickItem([other], hit), [whole]);
  const both = [other, whole];
  assert.equal(pickItem(both, hit), both, 'one of several: a drag moves all');
  assert.deepEqual(pickItem([other], hit, { more: true }), [other, whole]);
  assert.deepEqual(pickItem(both, hit, { more: true }), [other]);
  assert.deepEqual(pickItem([whole], hit, { part: true }), [{ ...whole, volume: 3 }]);
  const parts = [{ ...whole, volume: 3 }, { ...whole, volume: 4 }], far = { ...other, volume: 9 };
  assert.deepEqual(pickItem(parts, hit, { part: true, more: true }), [parts[1]], 'the same part again takes it out');
  assert.deepEqual(pickItem([far], hit, { part: true, more: true }), [parts[0]], 'only parts of one copy');
  assert.deepEqual(pickItem([whole], hit, { modifier: true }), [parts[0]], 'a modifier is taken alone, also in a chosen object');
  assert.equal(pickItem(parts, hit, { modifier: true }), parts);
  assert.deepEqual([wholeOf([parts[0]], 1), wholeOf(parts, 2)], [[whole], [whole]], 'every part there is: the whole copy');
  assert.equal(wholeOf(parts, 3), parts);
});
test('digits: a 1 waits for a second one only when there are ten filaments', () => {
  assert.deepEqual([digit(2, false, 4), digit(1, false, 4), digit(1, false, 12), digit(2, true, 12), digit(6, true, 12)], [2, 1, null, 12, 6]);
});
test('the words about the selection', () => {
  const i = { id: 2, min: [0, 0, 0], max: [60.0010001, 31.004, 48] }, o = { id: 1, name: '3DBenchy', volume_mm3: 15551.7123, triangles: 225154, open_edges: 0, instances: [i], volumes: [{ id: 3, name: 'part', triangles: 12 }] };
  assert.equal(infoOf([{ object: 1, instance: 2 }], [o]).text, 'Object name: 3DBenchy\nSize: 60.001 x 31.004 x 48 mm\nVolume: 15551.7 mm³\nTriangles: 225154');
  assert.equal(infoOf([], [o]), null);
  const two = { ...o, instances: [i, { ...i, id: 4 }] };
  assert.equal(infoOf([{ object: 1, instance: 2 }, { object: 1, instance: 4 }], [two]), null, 'all copies of one object');
  assert.match(infoOf([{ object: 1, instance: 2 }, { object: 9, instance: 4 }], [o]).text, /objects: 2\n$/);
  const broken = infoOf([{ object: 1, instance: 2 }], [{ ...o, open_edges: 3 }]);
  assert.equal(broken.open, 3); assert.match(broken.alert, /3 non-manifold/);
});
test('labels name every copy on the plate', () => {
  const o = [{ id: 1, name: 'a', instances: [{ id: 2, plate: 0 }, { id: 3, plate: 1 }] }, { id: 4, name: 'b', instances: [{ id: 5, plate: 0 }] }];
  assert.deepEqual(labelsOf(o, 0, [{ object: 4, instance: 5 }], true).map((l) => [l.text, l.order, l.selected]), [['a (1)', 1, false], ['b', 2, true]]);
});

test('inside, across the edge, beside a plate', () => {
  const box = (x, y, z = 10) => ({ min: [x, y, 0], max: [x + 20, y + 20, z] });
  assert.deepEqual([box(100, 100), box(-10, 100), box(-30, 100), box(100, 100, 300)].map((b) => plates.placeOf(b, P1S)), ['in', 'partly', 'out', 'partly']);
  const round = { area: Array.from({ length: 36 }, (_, i) => [50 * Math.cos(i * Math.PI / 18), 50 * Math.sin(i * Math.PI / 18)]), height: 100, excluded: [] };
  assert.deepEqual([box(-10, -10), box(25, 25), box(60, 60)].map((b) => plates.placeOf(b, round)), ['in', 'partly', 'out']);
  const at = [[0, 0], [307.2, 0]];
  assert.deepEqual([box(100, 0), box(240, 0), box(320, 0), box(280, -200)].map((b) => plates.plateUnder(b, 0, at, P1S)), [0, 0, 1, 0]);
});
test('a plate to the front takes its models, name, lock and result along', async () => {
  const { S, engine } = await ready();
  engine.job.plates = ['one', 'two', 'three'];
  for (const plate of [0, 1, 2]) await add(engine, { plate });
  await plates.lockPlate(2);
  S.results = { 1: { summary: { plate: 1 } } };
  assert.equal(await plates.movePlateToFront(2), true);
  assert.deepEqual([S.plates, S.plate, plates.isLocked(0), plates.isLocked(2), Object.keys(S.results), S.results[2].summary.plate], [['three', 'one', 'two'], 0, true, false, ['2'], 2]);
  assert.deepEqual(S.objects.map((o) => o.instances[0].plate), [1, 2, 0]);
  await undo();
  assert.deepEqual([S.plates, plates.isLocked(2)], [['one', 'two', 'three'], true], 'the lock is part of a step, too');
});
test('a locked plate is left alone and says so', async () => {
  const { S, engine } = await ready(), told = [], off = on('notice', (n) => told.push(n.text));
  await add(engine);
  await plates.lockPlate(0);
  assert.equal(await plates.arrangePlate(0), false);
  assert.equal(await plates.arrangeAll(), false);
  assert.equal(await plates.orientAll({ plate: 0 }), false);
  assert.equal(engine.calls.includes('arrange'), false);
  assert.equal(told.length, 3);
  assert.match(told[0], /locked/);
  await plates.lockPlate(0);
  assert.equal(plates.isLocked(0), false);
  off(); void S;
});
test('a deleted plate leaves its models beside the plates, or takes them along', async () => {
  const { S, engine } = await ready();
  await add(engine); await plates.addPlate(); await add(engine);
  S.es.printer = P1S;
  S.results = { 1: { summary: { plate: 1 } } };
  await plates.removePlate(0);
  assert.deepEqual([S.plates.length, S.objects.map((o) => plates.placeOf(o.instances[0], P1S)), Object.keys(S.results)], [1, ['out', 'in'], ['0']]);
  await plates.addPlate();
  await plates.removePlate(0, { models: true });
  assert.deepEqual([S.plates.length, S.objects.length], [1, 0]);
});
test('a plate once more, with models of its own', async () => {
  const { S, engine } = await ready();
  await add(engine);
  assert.equal(await plates.duplicatePlate(), true);
  assert.deepEqual([S.plates.length, S.plate, S.objects.map((o) => o.instances[0].plate)], [2, 0, [0, 1]]);
  assert.notEqual(S.objects[0].id, S.objects[1].id);
});
test('settings of a plate: own ones count, null gives them back', async () => {
  const { S, engine } = await ready();
  await add(engine);
  await plates.setPlateValues(0, { print_sequence: 'by object', ...plates.orderValues([2, 1], [{ from: 2, to: 9, order: [1, 2] }, { from: 10, to: 99, order: [2, 1] }]) });
  assert.deepEqual([plates.printsByObject(0), plates.isCustomized(0), plates.firstOrder(0)], [true, true, [2, 1]]);
  assert.deepEqual(plates.otherOrders(0), [{ from: 2, to: 9, order: [1, 2] }, { from: 10, to: 99, order: [2, 1] }]);
  await plates.setPlateValues(0, { print_sequence: null, ...plates.orderValues(null, null) });
  assert.deepEqual([S.plateInfo[0].values, plates.isCustomized(0), plates.firstOrder(0), plates.otherOrders(0)], [{}, false, null, null]);
});
test('the layers of an order: typed numbers and their row', () => {
  const END = 2147483646, row = { from: 2, to: END };
  assert.deepEqual(typeLayer(row, 'from', 1), { from: 2, to: END }, 'the first layer has an order of its own');
  assert.deepEqual(typeLayer({ from: 2, to: 5 }, 'from', 8), { from: 8, to: 8 });
  assert.deepEqual(typeLayer({ from: 6, to: 9 }, 'to', 4), { from: 6, to: 9 }, 'an end before the beginning is not taken');
  assert.deepEqual(typeLayer({ from: 6, to: -1 }, 'to', 4), { from: 6, to: 6 });
  assert.deepEqual(typeLayer(row, 'to', Number.NaN), { from: 2, to: -1 });
  assert.deepEqual(sortRows([{ from: -1, to: 5 }, { from: 9, to: END }, { from: 2, to: 8 }]).map((r) => r.from), [2, 9, -1]);
});

test('printing by object: outlines, distances and heights', () => {
  const square = (x, y, a = 20) => [[x, y], [x + a, y], [x + a, y + a], [x, y + a]];
  assert.deepEqual(clear.hullOf([[0, 0], [5, 5], [10, 0], [10, 10], [0, 10], [5, 0]]), square(0, 0, 10));
  const round = clear.grow(square(0, 0), 5), far = Math.max(...round.map(([x, y]) => Math.hypot(x - 20, y - 20)).filter((_, i) => round[i][0] > 20 && round[i][1] > 20));
  assert.ok(Math.abs(far - 5) < 1e-9 && Math.min(...round.map((p) => p[0])) === -5, 'round corners');
  assert.deepEqual([clear.meet(square(0, 0), square(19, 19)), clear.meet(square(0, 0), square(20, 0)), clear.meet(square(0, 0), square(5, 5, 2))], [true, false, true]);
});
test('printing by object: who is too close, who is too tall', async () => {
  const { S } = await ready();
  S.es.printer = P1S;
  S.cfg.printer = { extruder_clearance_radius: '65', extruder_clearance_height_to_rod: '36', extruder_clearance_height_to_lid: '90', nozzle_height: '4.2' };
  const cube = (name, x, y, top) => ({ name, object: name, instance: 1, outline: [[x, y], [x + 20, y], [x + 20, y + 20], [x, y + 20]], top }), said = (...copies) => clear.check(copies).errors.map((e) => e.text);
  assert.deepEqual(said(cube('a', 50, 50, 20), cube('b', 140, 50, 20)), [], '70 mm between them, 64.8 are needed');
  assert.deepEqual(clear.check([cube('a', 50, 50, 20), cube('b', 110, 50, 20)]).close, [0, 1]);
  assert.match(said(cube('a', 50, 50, 20), cube('b', 110, 50, 20))[0], /^b is too close to others/);
  assert.match(said(cube('a', 5, 5, 20))[0], /^a is too close to exclusion area/);
  assert.match(said(cube('a', 40, 50, 40), cube('b', 150, 50, 20))[0], /^a is too tall/, 'the rod passes over it while b is printed');
  assert.deepEqual(said(cube('a', 40, 50, 20), cube('b', 150, 50, 200)), [], 'the last one may be as high as the printer');
  assert.deepEqual(said(cube('a', 40, 40, 80), cube('b', 40, 200, 20)), [], 'behind each other only the lid counts');
  assert.match(said(cube('a', 40, 40, 95), cube('b', 40, 200, 20))[0], /too tall/);
  assert.deepEqual(said(cube('a', 50, 50, 4), cube('b', 75, 50, 4)), [], 'lower than the nozzle: it passes over both');
});
test('where a model goes through the plate', () => {
  const p = new Float32Array([0, 0, -1, 10, 0, -1, 0, 0, 1, 10, 0, 1]), m = new THREE.Matrix4().makeTranslation(5, 0, 0), points = crossing(p, new Uint32Array([0, 1, 2, 1, 3, 2]), m);
  assert.deepEqual([points.length, Math.min(points[0], points[3], points[6], points[9]), Math.max(points[0], points[3], points[6], points[9])], [12, 5, 15]);
  assert.deepEqual(crossing(p, new Uint32Array([0, 1, 2]), new THREE.Matrix4().makeTranslation(0, 0, 9)), []);
});
test('one more copy stands a twentieth of the plate to the right and up', async () => {
  const { S, engine } = await ready(), call = engine.call.bind(engine), sent = [];
  await add(engine);
  S.objects[0].instances[0].matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 30, 40, 0, 1];
  engine.call = async (name, args) => { if (name === 'duplicate') return { added: [77] }; if (name === 'transform') { sent.push(args); return null; } return call(name, args); };
  const { id, instances: [i] } = S.objects[0];
  assert.deepEqual(await plates.addCopy({ object: id, instance: i.id }), { object: id, instance: 77 });
  assert.deepEqual([sent[0].instance, sent[0].matrix[12], sent[0].matrix[13]], [77, 35, 45]);
});
test('parts go apart by their place in the object', () => {
  const m = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, -2, 3, 1];
  assert.deepEqual([apart(m, 1).map((v) => v + 0), apart(m, 3)], [[0, 0, 0], [10, -4, 6]]);
});
