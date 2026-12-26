import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { fits, homeOf, read, rows } = await import('../../src/objects/tree.js'), { forPart } = await import('../../src/objects/menus.js'), { S } = await import('../../src/state.js'), { matches, paths } = await import('../../src/objects/search.js'), { TABS } = await import('../../src/pages/preferences.js'), { DEFAULTS } = await import('../../src/core/prefs.js');
const { binaryStl, rangeAfter } = await import('../../src/core/actions.js'), { canDrop, placeFor } = await import('../../src/objects/order.js'), { readHeight, withEnd } = await import('../../src/objects/ranges.js'), { groupsFor, rowsOf, shortFilament, sorted } = await import('../../src/objects/table.js');
const volume = (id, type = 'part') => ({ id, name: `v${id}`, type, extruder: 0, painted: {}, config: {} }), copy = (id, plate = 0) => ({ id, plate, printable: true });

test('the list: plates, objects, parts in the order of their kind, instances, what stands outside', () => {
  const list = rows([{ id: 1, name: 'one.stl', volumes: [volume(10)], instances: [copy(100)] }, { id: 2, name: 'two', volumes: [volume(20, 'support_blocker'), volume(21), volume(22, 'modifier')], instances: [copy(200, 1), copy(201, 1)] }, { id: 3, name: 'lost', volumes: [volume(30)], instances: [copy(300, -1)] }], ['', 'Lid']);
  assert.deepEqual(list.map((n) => [n.id, n.label, n.children.length]), [['p:0', 'Plate 1', 1], ['p:1', 'Plate 2 (Lid)', 1], ['out', 'Outside', 1]]);
  assert.deepEqual(list[0].children[0].children, [], 'one part, one copy: a single row');
  assert.deepEqual(list[1].children[0].children.map((n) => n.id), ['v:2:21', 'v:2:22', 'v:2:20', 'g:2']);
  assert.deepEqual(list[1].children[0].children[3].children.map((n) => n.label), ['Instance 1', 'Instance 2']);
  assert.deepEqual([read('p:1').plate, read('v:2:21').volume, read('i:2:201').instance, read('o:3').object], [1, 21, 201, 3]);
  assert.deepEqual(paths(list).map((r) => r.text).slice(0, 4), ['Plate 1', 'Plate 1:one.stl', 'Plate 2 (Lid)', 'Plate 2 (Lid):two']);
});
test('a model that does not stand on its plate completely is listed outside', () => {
  const at = (x, y, z = 10) => ({ id: 1, plate: 0, min: [x, y, 0], max: [x + 20, y + 20, z] }), es = S.es;
  S.es = { printer: { area: [[0, 0], [256, 0], [256, 256], [0, 256]], excluded: [[0, 0], [18, 0], [18, 28], [0, 28]], height: 250 } };
  assert.deepEqual([at(100, 100), at(300, 100), at(250, 100), at(10, 10), at(18, 10), at(100, 100, 251)].map(homeOf), [0, -1, -1, -1, 0, -1]);
  const list = rows([{ id: 1, name: 'a', volumes: [volume(10)], instances: [at(300, 0)] }], ['']);
  assert.deepEqual(list.map((n) => n.children.length), [0, 1]);
  S.es = es;
});
test('the list: height ranges, a cut piece with its connectors, signs of errors, text and SVG', () => {
  const ranges = [{ from: 0, to: 2, config: {} }, { from: 2, to: 4.25, config: {} }], cut = { id: 5, name: 'half', is_cut: true, has_connectors: true, volumes: [volume(50), { ...volume(51, 'negative'), is_connector: true }], instances: [copy(500)] };
  const [plate] = rows([{ id: 4, name: 'one', repaired: 2, volumes: [{ ...volume(40), repaired: 2 }, { ...volume(41, 'negative'), is_text: true }, { ...volume(42, 'modifier'), is_svg: true }], ranges, instances: [copy(400), copy(401)] }, cut], ['']), [one, half] = plate.children;
  assert.deepEqual(one.children.map((n) => n.id), ['v:4:40', 'v:4:41', 'v:4:42', 'h:4', 'g:4']);
  assert.deepEqual(one.children[3].children.map((n) => [n.id, n.label]), [['l:4:0:2', 'Range 0.00-2.00 (mm)'], ['l:4:2:4.25', 'Range 2.00-4.25 (mm)']]);
  assert.deepEqual([one.icons.length, one.children[0].icons.length, one.children[1].icons, one.children[2].icons], [1, 2, ['add_text_negative'], ['svg_modifier']], 'a warning at the object and its part');
  assert.deepEqual([half.icons, half.children.map((n) => n.id)], [['cut_'], ['c:5']], 'the connectors are one row');
  assert.deepEqual([read('l:4:2:4.25').range, read('h:4').object], [[2, 4.25], 4]);
});
test('one more height range: behind the last, in a gap, out of the next one', () => {
  const min = (filament) => (filament === 2 ? 0.2 : 0.08), at = (list) => list?.map((r) => [r.from, r.to]) ?? null, own = { layer_height: '0.1', extruder: '2' };
  assert.deepEqual(at(rangeAfter([{ from: 0, to: 2 }], 0, min)), [[0, 2], [2, 4]]);
  assert.deepEqual(at(rangeAfter([{ from: 0, to: 2 }, { from: 5, to: 6 }], 0, min)), [[0, 2], [2, 5], [5, 6]]);
  assert.equal(rangeAfter([{ from: 0, to: 2 }, { from: 2.05, to: 6 }], 0, min), null, 'too small a gap');
  const split = rangeAfter([{ from: 0, to: 2 }, { from: 2, to: 4, config: own }], 0, min);
  assert.deepEqual([at(split), split[1].config, split[2].config], [[[0, 2], [2, 3], [3, 4]], undefined, own], 'the upper half keeps the settings');
  assert.equal(rangeAfter([{ from: 0, to: 2 }, { from: 2, to: 2.2, config: own }], 0, min), null, 'no room for two layers');
});
test('typed heights', () => {
  const said = [], tell = (text) => said.push(text);
  assert.deepEqual(['1,5', ' 2 ', '.', '-1', 'x', ''].map((text) => readHeight(text, tell)), [1.5, 2, 0, undefined, undefined, undefined]);
  assert.equal(said.length, 3);
  assert.deepEqual([withEnd([1, 2], 'from', 0.5), withEnd([1, 2], 'from', 3), withEnd([1, 2], 'to', 5), withEnd([1, 2], 'to', 0.5)], [[0.5, 2], [3, 3.5], [1, 5], null]);
});
test('rows are dragged within their plate, their object and their kind', () => {
  const list = [{ id: 1, volumes: [volume(10)], instances: [copy(100)] }, { id: 2, volumes: [volume(20), volume(21), volume(22, 'modifier')], instances: [copy(200)] }, { id: 3, volumes: [volume(30)], instances: [copy(300, 1)] }], can = (a, b) => canDrop(list, read(a), read(b));
  assert.deepEqual([can('o:1', 'o:2'), can('o:1', 'o:3'), can('o:1', 'o:1'), can('o:1', 'v:2:20'), can('v:2:20', 'v:2:21'), can('v:2:20', 'v:2:22'), can('v:2:20', 'v:1:10')], [true, false, false, false, true, false, false]);
  assert.deepEqual([placeFor(list, read('o:2'), read('o:1')), placeFor(list, read('v:2:21'), read('v:2:20')), placeFor(list, read('o:1'), read('o:3'))], [0, 0, -1]);
});
test('the parameter table: rows, order, what stands beside a cell', () => {
  const list = rowsOf([{ id: 1, name: 'b', extruder: 2, volumes: [volume(10), { ...volume(11, 'modifier'), extruder: 3 }], instances: [copy(100)] }, { id: 2, name: 'a', volumes: [volume(20)], instances: [copy(200, 1)] }, { id: 3, name: 'z', volumes: [volume(30)], instances: [copy(300, -1)] }, { id: 4, name: 'c', volumes: [volume(40)], instances: [copy(400)] }]), names = (sort) => sorted(list, sort).map((r) => r.name).join(' ');
  assert.deepEqual(list.map((r) => [r.id, r.plate, r.filament]), [['o:1', 1, 2], ['v:1:10', 1, 2], ['v:1:11', 1, 3], ['o:2', 2, 1], ['o:3', 0, 1], ['o:4', 1, 1]]);
  assert.deepEqual([names({ id: 'plate' }), names({ id: 'name' }), names({ id: 'name', down: true })], ['b v10 v11 c a z', 'a b v10 v11 c z', 'z c b v10 v11 a'], 'parts stay behind their object, Outside comes last');
  const beside = (row, column, own = []) => groupsFor(row, column, (k) => own.includes(k)).map(([group, keys]) => [group, keys.length]);
  assert.deepEqual([beside(list[0], 'filament'), beside(list[0], 'name'), beside(list[0], 'name', ['wall_loops', 'brim_type'])], [[], [], [['Strength', 1], ['Support', 1]]]);
  assert.equal(groupsFor(list[2], 'wall_loops', () => false)[0][0], 'Strength'); assert.ok(!groupsFor(list[2], 'layer_height', () => false)[0][1].includes('layer_height'), 'a part has no layer height');
  assert.deepEqual([shortFilament('Bambu PLA Basic', 0), shortFilament('My TPU', 2), shortFilament('PVA', 1)], ['1: PLA', '3: TPU', 'PVA']);
});
test('several meshes as one STL', () => {
  const view = new DataView(binaryStl([{ positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], indices: [0, 1, 2] }, { positions: [5, 5, 5, 6, 5, 5, 5, 6, 7], indices: [2, 1, 0] }]));
  assert.deepEqual([view.byteLength, view.getUint32(80, true), view.getFloat32(84 + 12 + 12, true), view.getFloat32(134 + 12 + 8, true)], [184, 2, 1, 7]);
});
test('settings pasted on a part make it print as the copied one', () => {
  const keys = new Set(['wall_loops', 'sparse_infill_density', 'ironing_type']), preset = { wall_loops: '2', sparse_infill_density: '15%', ironing_type: 'no ironing', enable_support: '0' };
  assert.deepEqual(forPart({ enable_support: '1', wall_loops: '3' }, {}, preset, keys), { wall_loops: '3' }, 'nothing that only an object can have');
  assert.deepEqual(forPart({ wall_loops: '3', sparse_infill_density: '15%' }, { wall_loops: '3', ironing_type: 'top' }, preset, keys), { ironing_type: 'no ironing' }, 'what holds already is not repeated, what the other object had not goes back');
});
test('what can be chosen together', () => {
  assert.deepEqual(fits(['o:1', 'o:2', 'v:2:21']), ['o:1', 'o:2'], 'no part among objects');
  assert.deepEqual(fits(['v:2:21', 'v:2:22', 'v:3:30', 'o:1']), ['v:2:21', 'v:2:22'], 'parts of one object only');
  assert.deepEqual(fits(['o:2', 'i:2:200']), ['i:2:200'], 'of a row and its parent the row stays');
  assert.deepEqual(fits(['p:0', 'p:1']), ['p:1']);
  assert.deepEqual(fits(['l:1:0:2', 'l:1:2:4', 'l:2:0:2', 'o:1']), ['l:1:0:2', 'l:1:2:4'], 'height ranges of one object only');
});
test('object search finds every place of the words', () => {
  const list = [{ id: 'a', text: 'Plate 1:Benchy' }, { id: 'b', text: 'Plate 1:Cube' }];
  assert.deepEqual(matches(list, 'BEN'), [{ id: 'a', text: 'Plate 1:Benchy', hits: [[8, 11]] }]);
  assert.equal(matches(list, '').length, 2);
  assert.deepEqual(matches([{ id: 'c', text: 'abab' }], 'ab')[0].hits, [[0, 2], [2, 4]]);
});
test('every row of Preferences has its key and a value the row can show', () => {
  const all = TABS.flatMap(([, sections]) => sections.flatMap(([, list]) => list));
  assert.ok(all.length > 40);
  for (const row of all) if (row.key) { assert.ok(row.key in DEFAULTS, row.key); if (row.items && !row.off) assert.ok(row.items.some(([v]) => v === DEFAULTS[row.key]), row.key); }
  for (const row of all) if (!row.off && row.kind === 'button') assert.equal(typeof row.run, 'function', row.label);
});
