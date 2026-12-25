import assert from 'node:assert/strict';
import test from 'node:test';
import { SYMPTOMS, understand } from '../../src/understand.js';

const keys = (s) => Object.fromEntries((understand(s).changes ?? []).map((c) => [c.key, c.to]));

test('purposes in Korean and English', () => {
  for (const [text, id] of [['가방을 걸 거라 튼튼하게', 'functional'], ['make it stronger', 'functional'], ['장난감이라 튼튼해야 해', 'toy'], ['용 피규어 출력할 거야', 'decorative'], ['print it faster', 'prototype'], ['더 빨리 뽑고 싶어', 'prototype'], ['선물할 거야', 'gift'], ['smoother surface', 'gift'], ['꽃병이야', 'vase']])
    assert.equal(understand(text).purpose, id, text);
});
test('numbers become settings', () => {
  assert.deepEqual(keys('채우기 30%로 해줘'), { sparse_infill_density: '30%' });
  assert.deepEqual(keys('increase infill to 30%'), { sparse_infill_density: '30%' });
  assert.deepEqual(keys('벽 4개로 해줘'), { wall_loops: 4 });
  assert.deepEqual(keys('레이어 높이 0.16'), { layer_height: 0.16 });
  assert.deepEqual(keys('노즐 온도 215도로'), { nozzle_temperature: 215 });
  assert.deepEqual(keys('베드 60도'), { bed: 60 });
  assert.deepEqual(keys('브림 8mm 둘러줘'), { brim_width: 8, brim_type: 'outer_only' });
});
test('impossible values are not applied', () => {
  assert.deepEqual(keys('노즐 온도 900도로'), {});
  assert.deepEqual(keys('infill 300%'), {});
  assert.equal(understand('벽을 0.8mm로').kind, 'none');
  assert.equal(understand('scale to 0%').kind, 'none');
});
test('switches respect "off"', () => {
  assert.equal(keys('서포트 켜줘').enable_support, true);
  assert.equal(keys('서포트 빼줘').enable_support, false);
  assert.equal(keys('remove supports').enable_support, false);
  assert.equal(keys('no brim').brim_type, 'no_brim');
});
test('model actions', () => {
  const act = (s) => understand(s).actions;
  assert.deepEqual(act('45도 돌려줘'), [{ type: 'rotate', axis: 'z', degrees: 45 }]);
  assert.deepEqual(act('rotate it 45 degrees'), [{ type: 'rotate', axis: 'z', degrees: 45 }]);
  assert.deepEqual(act('50%로 줄여줘'), [{ type: 'scale', factor: 0.5 }]);
  assert.deepEqual(act('높이 100mm로 키워줘'), [{ type: 'height', mm: 100, axis: 'z' }]);
  assert.deepEqual(act('print 4 copies'), [{ type: 'copies', add: 3 }]);
  assert.deepEqual(act('반으로 잘라줘'), [{ type: 'cut' }]);
  assert.deepEqual(act('delete it'), [{ type: 'delete' }]);
  assert.deepEqual(act('서포트 지워줘'), []);
});
test('questions change nothing', () => {
  for (const s of ['브림이 뭐야?', 'what is brim?', '리트랙션이 뭐야?']) assert.equal(understand(s).kind, 'question', s);
  assert.equal(understand('리트랙션이 뭐야?').about, '리트랙션');
});
test('problems lead to their remedy', () => {
  assert.equal(understand('거미줄이 생겨요').symptom, 'string');
  assert.equal(understand('첫 층이 자꾸 떨어져').symptom, 'lift');
  assert.equal(understand('corners lift and warp').symptom, 'warp');
  for (const s of SYMPTOMS) for (const c of s.changes) if (typeof c.to === 'function') assert.ok(Number.isFinite(c.to('100')), `${s.id} ${c.key}`);
});
test('small talk is not guessed at', () => { for (const s of ['안녕', 'hello', 'ㅋㅋㅋ', '']) assert.equal(understand(s).kind, 'none', s); });
