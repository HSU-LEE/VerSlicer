import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';
import { turnFor } from '../../src/assistant/judge.js';
import { lang } from '../../src/i18n.js';

lang.index = 1;
const { expectedEffects, summary } = await import('../../src/assistant/effects.js');

test('a request is told from a question, as the desktop does it', () => {
  for (const s of ['make it stronger', 'Rotate it 45 degrees', 'can you turn on supports', '45도 돌려줘', '더 튼튼하게 해줘', 'infill 30%', '브림 8mm로', 'Will this print well?', '이거 잘 뽑힐까?', '어떻게 좀 고쳐줘']) assert.equal(turnFor(s, true).apply, true, s);
  for (const s of ['What is a brim?', '브림이 뭐야?', '서포트는 언제 필요해?', 'When do I need supports?', '리트랙션 설명해줘', 'Why do corners lift?']) assert.equal(turnFor(s, true).apply, false, s);
});
test('with Explain nothing changes, but the change is offered', () => {
  assert.deepEqual(turnFor('make it stronger', false), { apply: false, offer: true });
  assert.deepEqual(turnFor('브림 켜줘', false), { apply: false, offer: true });
  assert.deepEqual(turnFor('What is a brim?', false), { apply: false, offer: false });
});
test('effects follow the direction of a change', () => {
  assert.deepEqual(expectedEffects([{ key: 'wall_loops', from: '2', to: 4 }]), ['The part should be stronger and less brittle.', 'Print time may be slightly longer.', 'Filament use may increase slightly.']);
  assert.deepEqual(expectedEffects([{ key: 'wall_loops', from: '4', to: 2 }]), []);
  assert.deepEqual(expectedEffects([{ key: 'layer_height', from: '0.2', to: 0.28 }]), ['Print time may be slightly shorter.']);
  assert.deepEqual(expectedEffects([{ key: 'enable_support', from: '1', to: false }]), []);
});
test('what was done is summed up once per kind', () => {
  assert.equal(summary([{ key: 'brim_type', to: 'outer_only' }, { key: 'brim_width', to: 5 }]), 'Enabled brim — extra plastic around the bottom for better adhesion.');
  assert.equal(summary([{ key: 'brim_type', to: 'no_brim' }]), 'Turned brim off.');
  assert.equal(summary([{ key: 'wall_loops', to: 4 }], ['rotate']), '1. Adjusted infill and walls to make the part stronger.\n2. Rotated the selected model.');
});

test('settings are reviewed, applied and taken back; declining changes nothing', async () => {
  const { S, engine } = await ready(), chat = await import('../../src/assistant/chat.js');
  Object.assign(S, { aiMode: 'change', plates: [''] });
  await (await import('../../src/core/queue.js')).change('Import Object', () => engine.call('add'), { config: false });
  let asked = null, yes = false;
  chat.reviewWith(async (what) => { asked = what; return yes; });
  chat.reset();
  assert.equal(chat.chat.quick.length, 3, 'three examples to begin with');
  await chat.send('4 walls');
  assert.match(asked.settings[0], /2 → 4$/);
  assert.equal(engine.job.walls, '2');
  assert.match(S.chat.at(-1).text, /nothing was changed/);
  yes = true;
  await chat.send('4 walls');
  assert.equal(engine.job.walls, '4');
  assert.deepEqual(chat.chat.quick.map((q) => q.text), ['Undo']);
  assert.equal(chat.canUndoLast(), true);
  await chat.chat.quick[0].run();
  assert.equal(engine.job.walls, '2');
  assert.equal(chat.canUndoLast(), false);
});
test('after other changes only the settings the assistant left are put back', async () => {
  const { S, engine } = await ready(), chat = await import('../../src/assistant/chat.js'), { change } = await import('../../src/core/queue.js');
  const add = () => change('Import Object', () => engine.call('add'), { config: false });
  await add();
  chat.reviewWith(async () => true);
  chat.reset();
  await chat.send('4 walls');
  await add();
  assert.equal(await chat.undoLast(), true);
  assert.deepEqual([engine.job.walls, S.objects.length], ['2', 2]);
});
test('Explain offers to do it after all', async () => {
  const { engine, S } = await ready(), chat = await import('../../src/assistant/chat.js');
  await (await import('../../src/core/queue.js')).change('Import Object', () => engine.call('add'), { config: false });
  chat.reviewWith(async () => true);
  chat.setMode('tell');
  await chat.send('4 walls');
  assert.equal(engine.job.walls, '2');
  assert.deepEqual(chat.chat.quick.map((q) => q.text), ['Make this change']);
  await chat.chat.quick[0].run();
  assert.deepEqual([engine.job.walls, S.aiMode], ['4', 'change']);
});
