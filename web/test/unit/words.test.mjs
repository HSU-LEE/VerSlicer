import assert from 'node:assert/strict';
import test from 'node:test';
import { brimWord, purposeOptions, ro, sameValue, supportWord } from '../../src/words.js';

test('Korean particle follows the last sound', () => {
  for (const [w, p] of [['PLA', '로'], ['PETG', '로'], ['ABS', '로'], ['TPU', '로'], ['나일론', '으로'], ['PLA-CF', '로'], ['폴리', '로'], ['메탈', '로'], ['PPS-CF10', '으로'], ['Bambu PLA Basic', '로'], ['PC Transparent', '로'], ['Trim', '으로']]) assert.equal(ro(w), p, w);
});
test('sentence words read the settings', () => {
  assert.equal(supportWord({ enable_support: '0' }).id, 'none');
  assert.equal(supportWord({ enable_support: '1', support_type: 'tree(auto)' }).id, 'tree');
  assert.equal(supportWord({ enable_support: '1', support_type: 'normal(manual)' }).id, 'normal');
  assert.equal(brimWord({ brim_type: 'auto_brim', brim_width: '5' }).id, 'auto');
  assert.equal(brimWord({ brim_type: 'outer_only', brim_width: '0' }).id, 'none');
  assert.equal(brimWord({ brim_type: 'outer_only', brim_width: '8' }).id, '8');
});
test('purposes follow the nozzle', () => {
  assert.equal(purposeOptions('gift', { layer_height: 0.12 }, 0.4).layer_height, 0.12);
  assert.equal(purposeOptions('gift', { layer_height: 0.12 }, 0.2).layer_height, 0.06);
  assert.ok(purposeOptions('prototype', { layer_height: 0.28 }, 0.8).layer_height <= 0.6);
  assert.equal(purposeOptions('vase', { spiral_mode: true }, 0.4).enable_support, false);
});
test('equal values are not changes', () => {
  assert.ok(sameValue('0.2', 0.2)); assert.ok(sameValue('1', true)); assert.ok(sameValue(['1', '2'], '1,2')); assert.ok(sameValue('15%', '15%'));
  assert.ok(!sameValue('15%', '15')); assert.ok(!sameValue('', '0')); assert.ok(!sameValue('grid', 'gyroid'));
});

test('a purpose setting changed afterwards is the user’s own', async () => {
  const { ownKeys } = await import('../../src/words.js');
  const options = { wall_loops: 4, layer_height: 0.2, ironing_type: 'top' }, keys = Object.keys(options);
  assert.deepEqual(ownKeys(['wall_loops', 'brim_width'], { wall_loops: '4', brim_width: '5' }, keys, options), ['brim_width']);
  assert.deepEqual(ownKeys(['wall_loops', 'ironing_type'], { wall_loops: '8', ironing_type: 'topmost' }, keys, options), ['wall_loops']);
});
