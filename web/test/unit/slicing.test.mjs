import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { answer, on } = await import('../../src/core/bus.js'), { change } = await import('../../src/core/queue.js'), { clean, undo } = await import('../../src/core/history.js');
const slicing = await import('../../src/core/slicing.js'), plates = await import('../../src/core/plates.js'), presets = await import('../../src/core/presets.js'), files = await import('../../src/core/files.js');
const add = (engine) => change('Import Object', () => engine.call('add'), { config: false });
/** An engine whose slice lasts until it is replaced, like the real one. */
function endless(engine) {
  const call = engine.call.bind(engine), restart = engine.restart.bind(engine);
  let stop;
  engine.call = (name, args) => (name === 'slice' ? new Promise((_, reject) => { stop = () => reject(Object.assign(new Error('canceled'), { code: 'canceled' })); }) : call(name, args));
  engine.restart = () => { stop?.(); return restart(); };
}
const begun = async (S) => { while (S.phase !== 'slicing') await null; for (let i = 0; i < 200; i++) await null; };

test('while it slices nothing can wait for the engine in the queue, so Cancel comes through', async () => {
  const { S, engine } = await ready(), said = [], off = on('notice', (n) => said.push(n.code));
  await add(engine); await plates.addPlate(); await add(engine);
  endless(engine);
  const slice = slicing.slicePlate();
  await begun(S);
  const other = plates.selectPlate(0), name = plates.renamePlate(0, 'x'), stop = slicing.cancelSlice();
  assert.deepEqual([await other, await name], [false, false]);
  await stop;
  off();
  assert.equal(await slice, false);
  assert.deepEqual([S.phase, S.plate, engine.restarts, said], ['idle', 1, 1, ['busy', 'busy']]);
});

test('a change during a slice ends it and is made', async () => {
  const { S, engine } = await ready();
  await add(engine);
  endless(engine);
  const slice = slicing.slicePlate();
  await begun(S);
  assert.equal(await change('Change settings', () => engine.call('set_options', { scope: 'print', values: { wall_loops: '5' } })), true);
  assert.equal(await slice, false);
  assert.deepEqual([S.phase, S.cfg.print.wall_loops, engine.restarts], ['idle', '5', 1]);
});

test('the file of a result is still found after an earlier plate went', async () => {
  const { S, engine } = await ready();
  await add(engine); await plates.addPlate(); await add(engine);
  await slicing.slicePlate(1);
  await plates.removePlate(0);
  assert.equal(slicing.result(0).summary.plate, 0);
  assert.equal(new TextDecoder().decode(await slicing.result(0).sliced3mf()), '3mf of plate 1');
  assert.equal(S.plate, 0);
});

test('exporting without a result says so', async () => {
  const { engine } = await ready(), said = [], off = on('notice', (n) => said.push(n.level));
  await add(engine);
  assert.deepEqual([await files.exportGcode(), await files.exportSliced()], [false, false]);
  off();
  assert.deepEqual(said, ['error', 'error']);
});

test('undo tells that another plate is the current one, and what left the selection', async () => {
  const { S, engine } = await ready(), heard = [];
  await add(engine); await plates.addPlate(); await add(engine);
  S.selected = [{ object: S.objects[1].id, instance: S.objects[1].instances[0].id }];
  const offs = [on('plate', (e) => heard.push(e)), on('selection', () => heard.push('selection'))];
  await undo(); await undo();
  for (const off of offs) off();
  assert.deepEqual(heard, ['selection', { plate: 0 }]);
});

test('changed settings make the project another one until they are back, and undo is not for them', async () => {
  const { S, engine } = await ready(), walls = (n) => change('Change settings', () => engine.call('set_options', { scope: 'print', values: { wall_loops: n } })), state = engine.call.bind(engine);
  engine.call = async (name, args) => { const r = await state(name, args); if (name === 'state' && engine.job.walls !== '2') r.dirty.print.changed = ['wall_loops']; return r; };
  await add(engine);
  clean();
  await walls('5');
  assert.deepEqual([S.project.dirty, S.es.undo], [true, 1]);
  await walls('2');
  assert.equal(S.project.dirty, false);
  await walls('5');
  assert.equal(await undo(), true);
  assert.deepEqual([S.objects.length, S.cfg.print.wall_loops], [0, '5'], 'the model goes, the setting stays');
  await walls('2');
});

test('another printer is no step of undo either', async () => {
  const { S } = await ready();
  await presets.choosePrinter('V', 'P');
  assert.deepEqual([S.es.undo, await undo()], [0, false]);
});

test('a changed preset is left only after the question; what is taken along is set in the new one', async () => {
  const { S, engine } = await ready(), asked = [], set = [];
  const call = engine.call.bind(engine);
  engine.call = async (name, args) => { if (name === 'set_options') set.push(args); const r = await call(name, args); if (name === 'state') r.dirty.print.changed = ['wall_loops']; return r; };
  await change('Change settings', () => engine.call('set_options', { scope: 'print', values: { wall_loops: '4' } }));
  set.length = 0;
  let say = 'cancel';
  const off = answer('unsaved', (q) => { asked.push(q); return say; });
  assert.equal(await presets.chooseProcess('Fine'), false);
  assert.deepEqual(asked, [{ scope: 'print', preset: 'Standard', next: 'Fine', changed: ['wall_loops'], transfer: true }]);
  say = 'transfer';
  assert.equal(await presets.chooseProcess('Fine'), true);
  assert.deepEqual(set, [{ scope: 'print', values: { wall_loops: '4' }, force: true }]);
  say = 'discard'; set.length = 0;
  assert.equal(await presets.chooseProcess('Fine'), true);
  assert.deepEqual(set, []);
  off();
});

test('the filament that was chosen is the one being edited', async () => {
  const { S, engine } = await ready(), spools = { filaments: ['PLA', 'PETG'], filament: 'PLA' }, call = engine.call.bind(engine);
  engine.call = async (name, args) => { if (name === 'select_filament') { spools.filaments[args.slot] = args.name; spools.filament = args.name; } const r = await call(name, args); return name === 'state' ? { ...r, ...spools } : r; };
  await change('x', async () => {});
  assert.equal(S.slot, 0);
  assert.equal(await presets.chooseFilament(1, 'ABS'), true);
  assert.deepEqual([S.slot, S.es.filaments], [1, ['PLA', 'ABS']]);
});

test('before the project goes: saved, thrown away or kept', async () => {
  const { S, engine } = await ready();
  clean();
  await add(engine);
  const asked = [], off = answer('saveProject', (q) => { asked.push(q); return 'cancel'; });
  assert.equal(await files.mayLeaveProject(), false);
  answer('saveProject', () => 'no');
  assert.equal(await files.mayLeaveProject(), true);
  clean();
  answer('saveProject', () => assert.fail('nothing to save'));
  assert.equal(await files.mayLeaveProject(), true);
  off();
  assert.equal(asked.length, 1);
  assert.equal(S.project.dirty, false);
});

test('after a cancelled slice the selection and a change under way mean the same objects in the new engine', async () => {
  const { S, engine } = await ready(), { applyToObject } = await import('../../src/core/options.js'), { applyToTargets } = await import('../../src/core/config-checks.js');
  const named = () => engine.job.objects.forEach((o, i) => { o.name = `cube ${i}`; });
  await add(engine); await add(engine);
  named();
  await change('x', async () => {});
  endless(engine);
  const send = engine.send.bind(engine), call = engine.call.bind(engine), set = [];
  engine.send = async (op, args) => { if (op === 'load') { for (let n = 0; n < 3; n++) await engine.call('add'); engine.job.objects.shift(); named(); } return send(op, args); }; // the new numbers are others
  engine.call = async (name, args) => { if (name === 'set_object_options') { set.push(args.object); return null; } return call(name, args); };
  for (const apply of [(id) => applyToObject(id, { wall_loops: '4' }), (id) => applyToTargets([{ object: id }], { wall_loops: '4' })]) {
    const { id, instances: [{ id: instance }] } = S.objects[1];
    S.selected = [{ object: id, instance }];
    slicing.slicePlate();
    await begun(S);
    assert.equal(await apply(id), true);
    assert.notEqual(S.objects[1].id, id);
    assert.deepEqual([set.pop(), S.selected], [S.objects[1].id, [{ object: S.objects[1].id, instance: S.objects[1].instances[0].id }]]);
  }
});

test('an engine that can be stopped keeps its steps of undo when a slice is cancelled', async () => {
  const { S, engine } = await ready();
  await add(engine); await add(engine);
  endless(engine);
  let stop;
  engine.slice = () => new Promise((_, reject) => { stop = () => reject(Object.assign(new Error('canceled'), { code: 'canceled' })); });
  engine.stopSlice = async () => { stop(); return true; };
  const ids = S.objects.map((o) => o.id), slice = slicing.slicePlate();
  await begun(S);
  await slicing.cancelSlice();
  assert.equal(await slice, false);
  assert.deepEqual([S.phase, engine.restarts, S.es.undo, S.objects.map((o) => o.id)], ['idle', 0, 2, ids]);
  assert.equal(await undo(), true);
  assert.equal(S.objects.length, 1);
});
