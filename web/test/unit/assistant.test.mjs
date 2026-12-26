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

// ---- applying and taking back ----
await import('../../src/assistant/texts.js');
const begin = async (yes = async () => true) => {
  const { S, engine } = await ready(), chat = await import('../../src/assistant/chat.js'), { change } = await import('../../src/core/queue.js');
  const add = () => change('Import Object', async () => { await engine.call('add'); for (const o of engine.job.objects) o.instances[0].matrix = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]; }, { config: false });
  await add();
  Object.assign(S, { aiMode: 'change', plates: [''], purpose: 'plain', purposeKeys: [] });
  chat.reviewWith(yes);
  chat.reset();
  return { S, engine, chat, add };
};
test('five words with a number are a request in Explain, six are not, as in the program', () => {
  assert.equal(turnFor('bed around here 60 please', false).offer, true);
  assert.equal(turnFor('the bed around here 60 please', false).offer, false);
});
test('effects and summary say only what is so', () => {
  assert.deepEqual(expectedEffects([{ key: 'support_type', from: 'normal(auto)', to: 'tree(auto)' }]), []);
  assert.equal(summary([{ key: 'wall_loops', from: '2', to: 1 }]), 'Print settings updated.');
  assert.equal(summary([{ key: 'enable_support', to: true }, { key: 'support_type', to: 'normal(auto)' }]), 'Print settings updated.');
});
test('"1 copy" does nothing, so Undo cannot take away what the visitor did', async () => {
  const { S, chat } = await begin();
  await chat.send('print 1 copy');
  assert.equal(S.objects.length, 1);
  assert.ok(!chat.chat.quick.some((q) => q.text === 'Undo'));
});
test('when the second part fails, the first is told and can be undone', async () => {
  const { S, engine, chat } = await begin();
  await chat.send('5 walls and 90mm smaller');
  assert.equal(engine.job.walls, '5');
  assert.match(S.chat.at(-1).text, /The rest did not work/);
  assert.deepEqual(chat.chat.quick.map((q) => q.text), ['Undo']);
  await chat.chat.quick[0].run();
  assert.equal(engine.job.walls, '2');
});
test('Undo goes when there is nothing left to undo, and says so when the setting was changed again', async () => {
  const { S, engine, chat, add } = await begin();
  await chat.send('rotate it 45 degrees');
  assert.equal(chat.chat.quick.length, 1);
  await add();
  assert.equal(chat.chat.quick.length, 0);
  await chat.send('4 walls');
  await (await import('../../src/core/options.js')).applyOptions([{ scope: 'print', key: 'wall_loops', to: 6 }]);
  assert.equal(await chat.undoLast(), false);
  assert.equal(engine.job.walls, '6');
  assert.match(S.chat.at(-1).text, /changed again/);
});
test('Undo works while the plate is sliced', async () => {
  const { S, engine, chat } = await begin();
  await chat.send('4 walls');
  S.phase = 'slicing';
  assert.equal(chat.canUndoLast(), true);
  S.phase = 'idle';
  await chat.undoLast();
  assert.equal(engine.job.walls, '2');
});
test('"undo" takes all of a request back, settings too, Redo makes it all again', async () => {
  const { S, engine, chat } = await begin(), steps = S.es.undo;
  await chat.send('rotate it 90 degrees and 4 walls');
  assert.deepEqual([S.es.undo, engine.job.walls], [steps + 1, '4'], 'only the model has a step of undo');
  await chat.send('undo');
  assert.deepEqual([S.es.undo, engine.job.walls], [steps, '2']);
  await chat.chat.quick[0].run();
  assert.deepEqual([S.es.undo, engine.job.walls], [steps + 1, '4']);
});
test('values stay inside the limits of the printer, and the review says so', async () => {
  let asked;
  const { S, engine, chat } = await begin(async (what) => { asked = what; return true; });
  S.defs.wall_loops.max = 9;
  await chat.send('벽 20개로');
  assert.equal(engine.job.walls, '20', 'the program allows 20 walls');
  assert.deepEqual(asked.important, []);
  const { within, mayChange } = await import('../../src/assistant/limits.js');
  Object.assign(S.defs, { layer_height: { type: 'float', scope: 'print' }, initial_layer_print_height: { type: 'float', scope: 'print' }, nozzle_temperature: { type: 'ints', scope: 'filament', max: 1500 }, sparse_infill_density: { type: 'percent', scope: 'print', min: 0, max: 100 }, outer_wall_speed: { type: 'float', scope: 'print' }, post_process: { type: 'strings', scope: 'print' } });
  S.cfg.printer = { nozzle_diameter: ['0.4'], max_layer_height: ['0.28'] };
  assert.deepEqual([within('layer_height', 0.6), within('layer_height', 0.2), within('initial_layer_print_height', 0.6)], [0.28, 0.2, 0.4]);
  assert.deepEqual([within('nozzle_temperature', 900), within('sparse_infill_density', '400%'), within('outer_wall_speed', 99999)], [300, '100%', 500]);
  S.cfg.printer = {};
  assert.equal(within('layer_height', 0.6), 0.3, 'three quarters of the nozzle when the printer does not say');
  assert.deepEqual([mayChange('layer_height'), mayChange('post_process'), mayChange('toString')], [true, false, false]);
});
test('a print that failed: the usual problems, each with its remedy', async () => {
  const { S, chat } = await begin();
  await chat.send('My print failed');
  assert.equal(S.chat.at(-1).text, 'How did the print come out?');
  assert.equal(chat.chat.quick.length, 5);
});
test('a broken address is no error', async () => {
  const { S, chat } = await begin();
  await chat.send('https://%zz/a.stl');
  assert.ok(!S.chat.some((m) => m.kind === 'error'));
});
test('silence is told, and voice that comes after sending is dropped', async () => {
  const { hush, listen, listening } = await import('../../src/assistant/voice.js');
  let rec, heard = [], errors = [];
  globalThis.SpeechRecognition = class { constructor() { rec = this; } start() {} stop() { this.onend(); } abort() { this.gone = true; } };
  const go = () => listen({ onText: (text) => heard.push(text), onError: (text) => errors.push(text) });
  go(); go();
  assert.match(errors[0], /No speech was heard/);
  go(); hush();
  assert.deepEqual([rec.gone, rec.onresult, listening(), errors.length], [true, null, false, 1]);
  go(); rec.onerror({ error: 'network' }); rec.onend();
  assert.match(errors[1], /could not be reached/);
  delete globalThis.SpeechRecognition;
});
test('a number that was said goes before that of the purpose', async () => {
  const { S, engine, chat } = await begin();
  S.purposes = { functional: { options: { wall_loops: 4 } } };
  await chat.send('make it stronger with 6 walls');
  assert.equal(engine.job.walls, '6');
  await chat.send('make it stronger with 6 walls');
  assert.equal(engine.job.walls, '6', 'also when it is so already');
});
