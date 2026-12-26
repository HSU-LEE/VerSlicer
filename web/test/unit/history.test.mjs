import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { change } = await import('../../src/core/queue.js'), { canRedo, canUndo, clean, redo, undo } = await import('../../src/core/history.js'), { on } = await import('../../src/core/bus.js');
const slicing = await import('../../src/core/slicing.js'), plates = await import('../../src/core/plates.js');
const add = (engine) => change('Import Object', () => engine.call('add'), { config: false });

test('undo and redo bring the page along', async () => {
  const { S, engine } = await ready();
  await add(engine); await add(engine);
  assert.deepEqual([S.objects.length, canUndo(), canRedo()], [2, true, false]);
  assert.equal(await undo(), true);
  assert.deepEqual([S.objects.length, canRedo()], [1, true]);
  assert.equal(await redo(), true);
  assert.equal(S.objects.length, 2);
  assert.equal(await redo(), false, 'nothing left');
});

test('the project is dirty exactly when it differs from its file', async () => {
  const { S, engine } = await ready(), told = [];
  clean();
  const off = on('dirty', () => told.push(S.project.dirty));
  await add(engine);
  assert.equal(S.project.dirty, true);
  await undo();
  assert.equal(S.project.dirty, false, 'back where it was opened');
  await redo();
  clean(); // saved
  assert.equal(S.project.dirty, false);
  await undo();
  assert.equal(S.project.dirty, true, 'before the saved state');
  await add(engine); // the saved state cannot be reached any more
  await undo();
  assert.equal(S.project.dirty, true);
  off();
  assert.deepEqual(told, [true, false, true, false, true]);
});

test('each plate keeps its result until something about it changes', async () => {
  const { S, engine } = await ready();
  await add(engine);
  await plates.addPlate();
  await add(engine);
  await plates.selectPlate(0);
  assert.equal(await slicing.slicePlate(), true);
  assert.equal(await slicing.slicePlate(1), true);
  assert.deepEqual([S.plate, Boolean(slicing.fresh(0)), Boolean(slicing.fresh(1))], [1, true, true]);
  assert.equal(new TextDecoder().decode(await slicing.result(0).sliced3mf()), '3mf of plate 0', 'taken out before the engine forgot it');
  await add(engine);
  assert.deepEqual([Boolean(slicing.fresh(0)), Boolean(slicing.fresh(1)), slicing.result().stale], [true, false, true], 'only the plate that changed');
  await plates.selectPlate(0);
  assert.equal(slicing.result().summary.plate, 0);
  await change('Change settings', async () => {});
  assert.equal(slicing.fresh(0), null, 'settings are for all plates');
});

test('a plate goes: the page stays where it was, results move up', async () => {
  const { S, engine } = await ready();
  await add(engine);
  for (let i = 0; i < 2; i++) { await plates.addPlate(); await add(engine); }
  await slicing.slicePlate();
  assert.equal(S.plate, 2);
  await plates.removePlate(0);
  assert.deepEqual([S.plate, S.plates.length, Object.keys(S.results)], [1, 2, ['1']]);
  assert.ok(slicing.fresh(1));
  assert.equal(new TextDecoder().decode(await slicing.result(1).gcode()), '; walls 2');
});

test('what the engine refuses to slice is an error of that plate, and choosing another clears it', async () => {
  const { S, engine } = await ready();
  await add(engine);
  await plates.addPlate();
  await add(engine);
  const call = engine.call.bind(engine);
  engine.call = (name, args) => (name === 'slice' ? Promise.resolve({ done: false, error: 'outside_bed', objects: [2] }) : call(name, args));
  assert.equal(await slicing.slicePlate(), false);
  assert.deepEqual([S.phase, S.error.code, S.error.plate], ['error', 'outside_bed', 1]);
  await plates.selectPlate(0);
  assert.deepEqual([S.phase, S.error], ['idle', null]);
});

test('slice all: every plate with models, only those without a result', async () => {
  const { S, engine } = await ready();
  await add(engine);
  await plates.addPlate(); // stays empty
  await plates.addPlate();
  await add(engine);
  await slicing.slicePlate();
  engine.calls.length = 0;
  assert.equal(await slicing.sliceAll(), true);
  assert.equal(engine.calls.filter((c) => c === 'slice').length, 1);
  assert.deepEqual(Object.keys(S.results), ['0', '2']);
});

test('undo brings back what was selected, also when the command itself emptied the selection', async () => {
  const { S, engine } = await ready(), { select } = await import('../../src/core/actions.js');
  await add(engine);
  const chosen = [{ object: S.objects[0].id, instance: S.objects[0].instances[0].id }];
  select(chosen);
  select([]); // as remove() does before it calls change()
  await change('Delete Selected Objects', async () => { engine.job.objects = []; }, { config: false });
  assert.equal(S.objects.length, 0);
  await undo();
  assert.deepEqual([S.objects.length, S.selected, S.selKind], [1, chosen, 'object']);
  await redo();
  assert.deepEqual([S.objects.length, S.selected], [0, []]);
});

test('undo makes only the results of the plates old that it changes', async () => {
  const { S, engine } = await ready();
  await add(engine); await plates.addPlate(); await add(engine);
  await slicing.slicePlate(0); await slicing.slicePlate(1);
  await change('Rename Object', async () => {}, { config: false, plates: [] });
  await change('Move Object', async () => {}, { config: false, plates: [1] });
  assert.deepEqual([Boolean(slicing.fresh(0)), Boolean(slicing.fresh(1))], [true, false]);
  await undo();
  assert.deepEqual([Boolean(slicing.fresh(0)), Boolean(slicing.fresh(1))], [true, false]);
  assert.ok(await slicing.result(0).sliced3mf(), 'its file is still there');
  await undo();
  assert.ok(slicing.fresh(0), 'a name is not printed');
  assert.equal(S.plates.length, 2);
});

test('a tool has steps of its own; when it is left they are one, or none', async () => {
  const { S, engine } = await ready(), { emit } = await import('../../src/core/bus.js'), { settled } = await import('../../src/core/queue.js');
  const tool = async (id) => { S.tool = id; emit('tool', { id }); await settled(); await settled(); }, stroke = () => change('Paint support', async () => {}, { config: false });
  await add(engine);
  clean();
  await tool('support');
  assert.deepEqual([S.es.undo, canUndo()], [0, true], 'the steps before the tool can still be undone');
  await stroke(); await stroke();
  assert.equal(S.es.undo, 2);
  await undo();
  assert.deepEqual([S.es.undo, S.es.redo, S.project.dirty], [1, 1, true]);
  await tool('none');
  assert.deepEqual([(await engine.call('history')).undo, S.es.undo, S.es.redo], [['Paint-on supports editing', 'Import Object'], 2, 0]);
  await undo();
  assert.deepEqual([S.project.dirty, S.es.redo], [false, 1], 'as it was before the tool');
  await tool('seam');
  await stroke(); await undo();
  await tool('none');
  assert.deepEqual([S.es.undo, S.es.redo, S.project.dirty], [1, 1, false], 'nothing is left of them: what can be done again stays');
});

test('undo before the first step of a tool goes on with the steps before it', async () => {
  const { S, engine } = await ready(), { emit } = await import('../../src/core/bus.js'), { settled } = await import('../../src/core/queue.js'), { define } = await import('../../src/core/actions-registry.js');
  define({ id: 'tool.support', run: () => { S.tool = 'none'; emit('tool', { id: 'none' }); } });
  await add(engine);
  S.tool = 'support'; emit('tool', { id: 'support' }); await settled();
  assert.equal(await undo(), true);
  await settled();
  assert.deepEqual([S.objects.length, S.tool, engine.tool], [0, 'none', null], 'the tool is closed');
});

test('another project: nothing leads back to the one before', async () => {
  const { S, engine } = await ready(), files = await import('../../src/core/files.js');
  await add(engine); await add(engine);
  await undo();
  await files.newProject();
  assert.deepEqual([canUndo(), canRedo(), S.project.dirty, S.objects.length], [false, false, false, 0]);
});
