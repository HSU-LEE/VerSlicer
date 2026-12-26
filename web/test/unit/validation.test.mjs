import assert from 'node:assert/strict';
import test, { mock } from 'node:test';

const { ready } = await import('./fake-engine.mjs'), { on } = await import('../../src/core/bus.js'), { change } = await import('../../src/core/queue.js');
const { verdict } = await import('../../src/core/validation.js'), { canSlice } = await import('../../src/core/clearance.js');
const wait = async () => { mock.timers.tick(200); for (let k = 0; k < 5; k++) await new Promise((r) => { setImmediate(r); }); };

test('after a change the engine is asked whether the plate can be sliced, and what it said holds until the next one', async () => {
  const { engine } = await ready(), call = engine.call.bind(engine), asked = [];
  let answer = { error: null, warning: { text: 'close', key: '', objects: [] } };
  engine.call = async (name, args) => { if (name !== 'validate') return call(name, args); asked.push(args); return answer; };
  const add = () => change('Import Object', () => engine.call('add'), { config: false });
  await add();
  assert.equal(verdict(), null, 'not known yet');
  assert.equal(canSlice(), true);
  await wait();
  assert.deepEqual([asked, verdict().warning.text, canSlice()], [[{ plate: 0, mixed_temperatures: false }], 'close', true]);
  answer = { error: { text: 'too hot', key: '', objects: [] }, warning: null };
  await add(); await add();
  assert.equal(verdict(), null);
  await wait();
  assert.deepEqual([asked.length, verdict().error.text, canSlice()], [2, 'too hot', false], 'once for two quick changes');
});

test('what went with the change before is no error to tell', async () => {
  const { S, engine } = await ready(), said = [], off = on('notice', (n) => said.push(n.text)), { warn, error } = console;
  console.warn = console.error = () => {};
  assert.equal(await change('Delete', async () => { throw new Error('No such object'); }, { config: false }), false);
  assert.deepEqual(said, []);
  assert.equal(await change('Delete', async () => { throw new Error('No such preset: mine'); }, { config: false }), false);
  assert.equal(said.length, 1);
  Object.assign(console, { warn, error });
  off();
  assert.ok(S && engine);
});
