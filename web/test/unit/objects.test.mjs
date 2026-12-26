import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.localStorage ??= { getItem: () => null, setItem() {} };
const { fits, read, rows } = await import('../../src/objects/tree.js'), { matches, paths } = await import('../../src/objects/search.js'), { TABS } = await import('../../src/pages/preferences.js'), { DEFAULTS } = await import('../../src/core/prefs.js');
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
test('what can be chosen together', () => {
  assert.deepEqual(fits(['o:1', 'o:2', 'v:2:21']), ['o:1', 'o:2'], 'no part among objects');
  assert.deepEqual(fits(['v:2:21', 'v:2:22', 'v:3:30', 'o:1']), ['v:2:21', 'v:2:22'], 'parts of one object only');
  assert.deepEqual(fits(['o:2', 'i:2:200']), ['i:2:200'], 'of a row and its parent the row stays');
  assert.deepEqual(fits(['p:0', 'p:1']), ['p:1']);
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
