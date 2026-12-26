import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { on } = await import('../../src/core/bus.js'), { ask, change, inTurn, queued } = await import('../../src/core/queue.js'), { setOptions, applyOptions } = await import('../../src/core/options.js');
const walls = (to) => setOptions([{ scope: 'print', key: 'wall_loops', to }]);
const quiet = async (run) => { const { error, warn } = console; console.error = console.warn = () => {}; try { return await run(); } finally { Object.assign(console, { error, warn }); } };

test('a change is one step of undo, rereads the job and tells what changed', async () => {
  const { S, engine } = await ready(), heard = [], off = on('job', (e) => heard.push(e));
  assert.equal(await change('Change settings', () => walls(4)), true, 'an action without an answer is a success');
  off();
  assert.equal(S.cfg.print.wall_loops, '4');
  assert.equal(engine.undo.length, 1);
  assert.equal(S.es.undo, 1);
  assert.deepEqual(heard, [{ what: ['objects', 'config'], plates: [0] }]);
  assert.equal(await change('Add', async () => 'cube'), 'cube');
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
