import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { S } = await ready();
const reg = await import('../../src/core/actions-registry.js'), { on } = await import('../../src/core/bus.js'), { DEFAULTS } = await import('../../src/core/prefs.js');
await import('../../src/core/commands.js');
const key = (k, code, more = {}) => ({ key: k, code, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, preventDefault() { this.stopped = true; }, ...more });

test('later fields of an action replace earlier ones; without a run it is greyed', () => {
  reg.define({ id: 't.one', label: 'Undo', keys: '', when: '' });
  assert.deepEqual([reg.isEnabled('t.one'), reg.isShown('t.one'), reg.run('t.one')], [false, true, false]);
  let got = null;
  reg.define({ id: 't.one', run: (ctx) => { got = ctx; return 'done'; }, enabled: (ctx) => ctx?.ok !== false, checked: () => true });
  assert.equal(reg.run('t.one', { ok: false }), false);
  assert.equal(reg.run('t.one', { plate: 2 }), 'done');
  assert.deepEqual([got, reg.isChecked('t.one'), reg.labelOf('t.one')], [{ plate: 2 }, true, 'Undo']);
  assert.throws(() => reg.define({ label: 'x' }));
});

test('what a browser cannot do is there and opens its explanation', () => {
  const seen = [], off = on('limit', (e) => seen.push(e));
  assert.equal(reg.isEnabled('print.plate'), true);
  reg.run('print.plate');
  off();
  assert.deepEqual(seen, [{ limit: 'N2', id: 'print.plate' }]);
});

test('labels lose the marks of the menus and get the three dots', () => {
  assert.equal(reg.labelOf('view.gcode_window'), 'Show G-code Window');
  assert.equal(reg.labelOf('file.open'), 'Open Project...');
  assert.equal(reg.labelOf('view.left'), 'Left');
  assert.equal(reg.labelOf('help.about'), 'About VerSlicer');
});

test('keys are written as each system writes them', () => {
  const text = (id) => [reg.keyText(reg.get(id), true), reg.keyText(reg.get(id), false)];
  assert.deepEqual(text('file.save_as'), ['⇧⌘S', 'Ctrl+Shift+S']);
  assert.deepEqual(text('app.preferences'), ['⌘,', 'Ctrl+P']);
  assert.deepEqual(text('object.add_instance'), ['+', '+']);
  assert.deepEqual(text('tool.move'), ['M', 'M']);
  assert.deepEqual(text('file.new_window'), ['', '']);
});

test('keys are found by place, system and position on the keyboard', () => {
  const id = (e, places, mac = false) => reg.find(e, places, mac)?.id;
  assert.equal(id(key('s', 'KeyS', { ctrlKey: true }), ['frame']), 'file.save');
  assert.equal(id(key('S', 'KeyS', { ctrlKey: true, shiftKey: true }), ['frame']), 'file.save_as');
  assert.equal(id(key('s', 'KeyS', { metaKey: true }), ['frame'], true), 'file.save');
  assert.equal(id(key('s', 'KeyS', { ctrlKey: true }), ['frame'], true), undefined, 'Ctrl is not Cmd');
  assert.equal(id(key('ㅡ', 'KeyM'), ['canvas']), 'tool.move', 'Korean input source');
  assert.equal(id(key('m', 'KeyM'), ['frame']), undefined, 'only while the canvas has the focus');
  assert.equal(id(key('?', 'Slash', { shiftKey: true }), ['frame']), 'help.shortcuts');
  assert.equal(id(key('+', 'Equal', { shiftKey: true }), ['canvas']), 'object.add_instance');
  assert.equal(id(key('Backspace', 'Backspace'), ['canvas']), 'edit.delete');
  assert.equal(id(key('Tab', 'Tab', { shiftKey: true }), ['canvas']), 'view.sidebar');
  assert.equal(id(key('3', 'Digit3', { ctrlKey: true }), ['preview']), 'view.front');
  assert.equal(id(key('l', 'KeyL'), ['preview']), 'preview.one_layer');
});

test('a key that is ours never reaches the browser, also when it can do nothing now', () => {
  S.project.dirty = false;
  const e = key('s', 'KeyS', { ctrlKey: true, metaKey: false });
  const mac = /Mac/.test(globalThis.navigator?.platform ?? '');
  if (mac) Object.assign(e, { ctrlKey: false, metaKey: true });
  assert.equal(reg.pressed(e, ['frame']), true);
  assert.equal(e.stopped, true);
  assert.equal(reg.pressed(key('j', 'KeyJ'), ['frame', 'canvas']), false);
});

test('no two actions share a key in one place', () => {
  // C cuts with a selection and shows the G-code window without one: find() takes the one that is possible.
  const meant = new Set(['view.gcode_window tool.cut']);
  for (const mac of [true, false]) for (const place of ['frame', 'canvas', 'preview', 'list']) {
    const seen = new Map();
    for (const a of reg.all()) if ([a.when].flat().includes(place)) for (const k of reg.keysOf(a, mac)) {
      const name = [...k.mods].sort().join('+') + k.key, other = seen.get(name);
      assert.ok(!other || meant.has(`${other} ${a.id}`), `${name} in ${place}: ${other}, ${a.id}`);
      seen.set(name, a.id);
    }
  }
});

test('every action a file names is declared, and its icon exists', () => {
  const src = new URL('../../src/', import.meta.url), images = new Set(fs.readdirSync(new URL('../../../resources/images/', import.meta.url)));
  const groups = new Set(reg.all().map((a) => a.id.split('.')[0])), unknown = [];
  for (const f of fs.readdirSync(src, { recursive: true })) if (f.endsWith('.js'))
    for (const m of fs.readFileSync(new URL(f, src), 'utf8').matchAll(/'([a-z]+)\.([a-z0-9_]+)'/g)) if (groups.has(m[1]) && !reg.get(`${m[1]}.${m[2]}`) && !(`${m[1]}.${m[2]}` in DEFAULTS)) unknown.push(`${f}: ${m[0]}`);
  assert.deepEqual(unknown, []);
  assert.deepEqual(reg.all().filter((a) => a.icon && !images.has(`${a.icon}.svg`)).map((a) => `${a.id}: ${a.icon}`), []);
});

test('model actions: the only model is meant, several need a choice', async () => {
  const { S, engine } = await ready(), act = await import('../../src/core/actions.js'), { change } = await import('../../src/core/queue.js');
  await change('Add', () => engine.call('add'));
  assert.equal(act.targets().length, 1);
  await change('Add', () => engine.call('add'));
  assert.equal(act.targets().length, 0);
  act.select([{ object: S.objects[1].id, instance: S.objects[1].instances[0].id }]);
  assert.deepEqual([act.targets()[0].object, S.selKind], [S.objects[1].id, 'object']);
  assert.deepEqual(act.boxOf(act.everything()), { min: [0, 0, 0], max: [10, 10, 10] });
  assert.equal(await act.remove([]), undefined);
});

test('a change of an object makes the results of all plates with a copy of it old, a move only that of its own', async () => {
  const { S, engine } = await ready(), act = await import('../../src/core/actions.js'), { readObjects } = await import('../../src/core/queue.js'), I = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 5, 5, 1];
  await engine.call('add'); await engine.call('add', { plate: 1 }); engine.job.plates = ['', '', ''];
  const [a, b] = engine.job.objects;
  a.instances[0].matrix = I; a.instances.push({ ...a.instances[0], id: 3000, plate: 2 }); b.instances[0].matrix = I;
  await readObjects();
  const old = async (run) => { S.results = Object.fromEntries([0, 1, 2].map((n) => [n, { summary: { plate: n }, stale: false }])); await run(); return Object.keys(S.results).filter((n) => S.results[n].stale); };
  assert.deepEqual(await old(() => act.setFilament([{ object: a.id }], 2)), ['0', '2']);
  assert.deepEqual(await old(() => act.scaleBy(2, 2, 2, [{ object: a.id, instance: 3000 }])), ['0', '2']);
  assert.deepEqual(await old(() => act.moveBy(5, 0, 0, [{ object: a.id, instance: 3000 }])), ['2']);
  assert.deepEqual(await old(() => act.remove([{ object: b.id, instance: b.instances[0].id }])), ['1'], 'not the plate on show');
});
