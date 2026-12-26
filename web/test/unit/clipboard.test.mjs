import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const act = await import('../../src/core/actions.js'), clip = await import('../../src/core/clipboard.js'), { emit } = await import('../../src/core/bus.js');
const part = (id) => ({ id, type: 'part', triangles: 0, painted: {}, config: {} }), object = (id, volumes = [part(id + 1)]) => ({ id, name: `o${id}`, config: {}, volumes, ranges: [], instances: [{ id: id + 5, plate: 0 }] });

test('what can be copied, and where it can go', async () => {
  const { S, engine } = await ready();
  S.objects = [object(10, [part(11), part(12)]), object(20)];
  const [a, b] = [{ object: 10, instance: 15 }, { object: 20, instance: 25 }];
  act.select([]); assert.equal(clip.canCopy(), false);
  act.select([{ ...a, volume: 11 }, { ...b, volume: 21 }]); assert.equal(clip.canCopy(), false, 'parts of two models');
  act.select([a, b]); assert.equal(await clip.copy(), true);
  assert.ok(engine.calls.includes('copy'));
  act.select([]); assert.equal(clip.canPaste(), true, 'models need no choice');
  act.select([{ ...a, volume: 11 }]); assert.equal(clip.canPaste(), false, 'and do not go among parts');
  await clip.copy(); assert.equal(clip.canPaste(), true);
  act.select([a, b]); assert.equal(clip.canPaste(), false, 'parts go into one model');
});
test('height ranges are copied without the engine', async () => {
  const { S, engine } = await ready();
  S.objects = [{ ...object(10), ranges: [{ from: 0, to: 2, config: { layer_height: '0.1' } }, { from: 3, to: 4, config: {} }] }, { ...object(20), ranges: [{ from: 0, to: 2, config: { layer_height: '0.2' } }] }];
  act.selectLayers(10); assert.deepEqual([act.chosenLayers().root, S.selected], [true, [{ object: 10, instance: 15 }]]);
  await clip.copy(); assert.ok(!engine.calls.includes('copy'));
  const sent = []; engine.call = async (name, args) => { if (name === 'height_ranges' && args.ranges) sent.push(args); return name === 'objects' ? { objects: S.objects, plate: 0, plates: [''] } : null; };
  act.select([{ object: 20, instance: 25 }]); assert.equal(await clip.paste(), true);
  assert.deepEqual(sent[0], { object: 20, ranges: [{ from: 0, to: 2, config: { layer_height: '0.2' } }, { from: 3, to: 4, config: {} }] }, 'what is there already stays');
  act.selectLayers(10, [[3, 4]]); S.objects[0].ranges.pop(); assert.equal(act.chosenLayers(), null, 'a range that is gone is not chosen any more');
});
test('after another engine took over, the same models are meant by their new numbers', async () => {
  const { S, engine } = await ready();
  S.objects = [object(10)]; emit('job', { what: ['objects'], plates: [] });
  act.select([{ object: 10, instance: 15 }]); await clip.copy();
  S.objects = [{ ...object(70), name: 'o10' }]; emit('job', { what: ['objects'], plates: [] });
  act.select([]);
  const seen = []; let empty = true; engine.call = async (name, args) => { if (name === 'copy') { seen.push(args.items); empty = false; } if (name === 'paste') { if (empty) throw Object.assign(new Error('clipboard_empty'), { code: 'clipboard_empty' }); return { made: [{ object: 80, instances: [85] }] }; } return name === 'objects' ? { objects: S.objects, plate: 0, plates: [''] } : null; };
  assert.equal(await clip.paste(), true);
  assert.deepEqual(seen, [[{ object: 70, instance: 75 }]]);
});
