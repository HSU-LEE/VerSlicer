import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { on } = await import('../../src/core/bus.js'), { ask, change, inTurn, queued } = await import('../../src/core/queue.js'), { setOptions, applyOptions } = await import('../../src/core/options.js');
const walls = (to) => setOptions([{ scope: 'print', key: 'wall_loops', to }]);
const quiet = async (run) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await run(); } finally { Object.assign(console, { error, warn }); } };

test('a change of models is one step of undo, one of settings is none; both reread the job and tell what changed', async () => {
  const { S, engine } = await ready(), heard = [], off = on('job', (e) => heard.push(e));
  assert.equal(await change('Change settings', () => walls(4)), true, 'an action without an answer is a success');
  assert.deepEqual([S.cfg.print.wall_loops, engine.undo.length, S.es.undo], ['4', 0, 0]);
  assert.equal(await change('Move Object', async () => {}, { config: false }), true);
  off();
  assert.deepEqual([engine.undo.map((s) => [s.name, s.scope]), S.es.undo, engine.tool], [[['Move Object', 'model']], 1, null]);
  assert.deepEqual(heard, [{ what: ['objects', 'config'], plates: [0] }, { what: ['objects'], plates: [0] }]);
  assert.equal(await change('Add', async () => 'cube'), 'cube');
});

test('a change of settings leaves what can be done again', async () => {
  const { S, engine } = await ready(), { redo, undo } = await import('../../src/core/history.js');
  await change('Add', () => engine.call('add'), { config: false });
  await undo();
  await change('Change settings', () => walls(4));
  await quiet(() => change('Change settings', async () => { await walls(9); throw new Error('no'); }));
  assert.deepEqual([S.es.redo, S.cfg.print.wall_loops], [1, '4']);
  assert.equal(await redo(), true);
  assert.deepEqual([S.objects.length, S.cfg.print.wall_loops], [1, '4']);
});

test('a failed change is rolled back, tells why and leaves nothing to redo', async () => {
  const { S, engine } = await ready(), said = [], off = on('notice', (n) => said.push(n));
  const answer = await quiet(() => change('Add', async () => { await engine.call('add'); await walls(7); throw Object.assign(new Error('x'), { code: 'bad_name' }); }));
  off();
  assert.equal(answer, false);
  assert.deepEqual([S.cfg.print.wall_loops, S.objects.length, S.es.undo, S.es.redo], ['2', 0, 0, 0]);
  assert.equal(said.length, 1);
  assert.equal(said[0].level, 'error');
});

test('changes run one after the other, also after one that failed', async () => {
  const { S } = await ready(), order = [];
  const first = queued(async () => { await null; await null; order.push(1); }), second = quiet(() => queued(async () => { order.push(2); throw new Error('no'); })), third = queued(async () => order.push(3));
  assert.equal(S.idle, false);
  await Promise.all([first, second, third]);
  assert.deepEqual(order, [1, 2, 3]);
  assert.equal(S.idle, true);
});

test('questions to the engine keep their turn, reject, and are refused while it slices', async () => {
  const { S, engine } = await ready();
  const later = applyOptions([{ scope: 'print', key: 'wall_loops', to: 5 }]), now = ask('config', { scope: 'print' });
  await later;
  assert.equal((await now).wall_loops, '5');
  engine.fail.presets = 'nope';
  await assert.rejects(ask('presets'), /nope/);
  await assert.rejects(inTurn(async () => { throw new Error('mine'); }), /mine/);
  S.phase = 'slicing';
  await assert.rejects(ask('presets'), { code: 'busy' });
  S.phase = 'idle';
  assert.equal(S.idle, true);
});

test('a dead engine is replaced and the page goes on', async () => {
  const { S, engine } = await ready(), said = [], off = on('notice', (n) => said.push(n.code));
  await quiet(() => change('Add', async () => { throw Object.assign(new Error('unreachable'), { code: 'crashed' }); }));
  off();
  assert.deepEqual([engine.restarts, said, S.busy, S.engineError], [1, ['crashed'], '', '']);
  assert.equal(await change('Change settings', () => walls(3)), true);
});

test('typed values: commas, limits, nothing', async () => {
  const { readValue } = await import('../../src/core/options.js'), def = { type: 'float', min: 0, max: 5 };
  assert.deepEqual([readValue(def, ' 1,5 '), readValue(def, '9'), readValue(def, '-1'), readValue(def, 'abc'), readValue({ ...def, nullable: true }, ''), readValue({ type: 'string' }, ' a ')], ['1.5', '5', '0', null, 'nil', 'a']);
  assert.equal(readValue({ type: 'float_or_percent', max: 5 }, '50%'), '50%');
});

test('two fast clicks count as two: the second sees what the first did', async () => {
  const { S, engine } = await ready(), actions = await import('../../src/core/actions.js'), plates = await import('../../src/core/plates.js'), presets = await import('../../src/core/presets.js');
  const call = engine.call.bind(engine), spools = ['PLA'], colors = ['#FFFFFF'], arranged = [];
  const matrix = () => [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
  let id = 100;
  engine.call = async (name, args) => {
    const o = engine.job.objects[0];
    if (name === 'set_filament_count') { spools.length = args.count; spools.fill('PLA'); colors.length = args.count; }
    if (name === 'remove_filament') { spools.splice(args.slot, 1); colors.splice(args.slot, 1); return null; }
    if (name === 'config' && args.scope === 'project') return { flush_volumes_matrix: [] };
    if (name === 'set_color') colors[args.slot] = args.color;
    if (name === 'add_shape') return call('add');
    if (name === 'arrange') { arranged.push(...args.only); return { left_out: 0 }; }
    if (name === 'duplicate') { o.instances.push({ ...o.instances[0], id: ++id, matrix: matrix() }); return { added: [id] }; }
    if (name === 'transform') { o.instances.find((i) => i.id === args.instance).matrix = args.matrix; return null; }
    if (name === 'remove') { const at = o.instances.findIndex((i) => i.id === args.instance); if (at < 0) throw new Error('No such copy'); o.instances.splice(at, 1); return null; }
    const r = await call(name, args);
    if (name === 'objects') for (const x of r.objects) for (const y of [x, ...x.volumes]) y.config = {};
    return name === 'state' ? { ...r, filaments: [...spools], colors: [...colors] } : r;
  };
  await Promise.all([actions.addShape('cube', 'Cube', 10), actions.addShape('cube', 'Cube', 10)]);
  assert.deepEqual(arranged, [S.objects[1].id], 'the second one finds itself a place');
  engine.job.objects.pop(); engine.job.objects[0].instances[0].matrix = matrix();
  await change('x', async () => {});
  const [{ id: object, instances: [{ id: instance }] }] = S.objects;
  await Promise.all([plates.addCopy({ object, instance }), plates.addCopy({ object, instance })]);
  assert.deepEqual(S.objects[0].instances.map((i) => i.matrix[12]), [0, 5, 10], 'no copy inside another');
  assert.ok((await Promise.all([actions.removeInstance({ object, instance }), actions.removeInstance({ object, instance })])).every(Boolean));
  assert.equal(S.objects[0].instances.length, 1);
  const both = [presets.addFilament(), presets.addFilament()];
  assert.equal(S.idle, false, 'waiting clicks count as work');
  await Promise.all(both);
  assert.deepEqual([S.es.filaments.length, new Set(S.es.colors).size], [3, 3]);
  await Promise.all([presets.removeFilament(), presets.removeFilament()]);
  assert.equal(S.es.filaments.length, 1);
});

test('names of presets are no changed settings', async () => {
  const { S, engine } = await ready(), call = engine.call.bind(engine);
  engine.call = async (name, args) => { const r = await call(name, args); if (name === 'state') r.dirty.print.changed = ['print_settings_id', 'wall_loops']; return r; };
  await change('x', async () => {});
  assert.deepEqual(S.es.dirty.print.changed, ['wall_loops']);
});

test('files that come while another is read are opened after it, and find room beside it', async () => {
  const { S, engine } = await ready(), { addFiles } = await import('../../src/core/files.js'), send = engine.send.bind(engine), call = engine.call.bind(engine), arranged = [];
  engine.send = async (op, args) => (op === 'load' ? { ids: [(await engine.call('add')).object], plates: 1 } : send(op, args));
  engine.call = async (name, args) => (name === 'arrange' ? (arranged.push(args.only), { left_out: 0 }) : call(name, args));
  await addFiles([]);
  await Promise.all([addFiles([new File(['x'], 'a.amf')]), addFiles([new File(['x'], 'b.amf')])]);
  assert.deepEqual([S.objects.length, arranged.length, S.project.name], [2, 1, 'a.amf']);
});

test('a file that does not open leaves the name, the result and its sliced file', async () => {
  const { S, engine } = await ready(), { addFiles } = await import('../../src/core/files.js'), { slicePlate, fresh } = await import('../../src/core/slicing.js'), { addPlate, selectPlate } = await import('../../src/core/plates.js'), { answer } = await import('../../src/core/bus.js');
  const send = engine.send.bind(engine), off = answer('importFailed', () => true);
  engine.send = async (op, args) => { if (op === 'load') { await engine.call('set_options', { values: { wall_loops: '2' } }); throw new Error('Loading of a model file failed.'); } return send(op, args); };
  await change('Add', () => engine.call('add'));
  S.project.name = 'mine.3mf';
  assert.equal(await slicePlate(), true);
  await addFiles([new File(['x'], 'bad.stl')]);
  assert.equal(new TextDecoder().decode(await fresh().sliced3mf()), '3mf of plate 0');
  await addPlate(); await selectPlate(1);
  await addFiles([new File(['x'], 'bad.stl')]);
  assert.equal(S.project.name, 'mine.3mf', 'also on an empty plate');
  off();
});

test('a change that fails does not leave a result whose sliced file is gone', async () => {
  const { S, engine } = await ready(), { slicePlate, fresh } = await import('../../src/core/slicing.js');
  await change('Add', () => engine.call('add'));
  await slicePlate();
  await quiet(() => change('x', async () => { throw new Error('no'); }));
  assert.equal(fresh(), null);
  assert.equal(S.objects.length, 1);
});

test('a 3MF that broke off never reaches the engine; before a big file the job is kept', async () => {
  const { S, engine } = await ready(), { addFiles } = await import('../../src/core/files.js'), { answer } = await import('../../src/core/bus.js'), session = await import('../../src/core/session.js');
  const send = engine.send.bind(engine), said = [], loads = [], off = answer('importFailed', ({ empty }) => { said.push(empty); return true; });
  engine.send = async (op, args) => { if (op === 'load') { loads.push(session.lastSession()?.date > 0); throw Object.assign(new Error('memory'), { code: 'crashed' }); } return send(op, args); };
  await session.forgetSession();
  await change('Add', () => engine.call('add'));
  await addFiles([new File([new Uint8Array(500)], 'half.3mf')]);
  assert.deepEqual([said, loads, S.objects.length], [[true], [], 1]);
  await quiet(() => addFiles([new File([new Uint8Array(21e6)], 'big.stl')]));
  assert.equal(loads[0], true);
  off();
});
