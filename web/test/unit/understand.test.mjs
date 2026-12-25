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

test('percentages: "20% bigger" adds, "to 50%" names the new size', () => {
  const scale = (s) => understand(s).actions?.find((a) => a.type === 'scale')?.factor;
  for (const [say, factor] of [['make it 20% bigger', 1.2], ['20% 줄여줘', 0.8], ['10% 키워줘', 1.1], ['scale down by 10%', 0.9], ['30% 작게', 0.7],
    ['50%로 줄여줘', 0.5], ['scale to 50%', 0.5], ['scale 50%', 0.5], ['120% 키워줘', 1.2], ['크기 80%', 0.8]]) assert.equal(scale(say), factor, say);
});

test('what is refused is not done', () => {
  const plan = (s) => { const p = understand(s); return { acts: (p.actions ?? []).map((a) => a.type), set: Object.fromEntries((p.changes ?? []).map((c) => [c.key, c.to])) }; };
  for (const s of ["don't delete the model", '자르지 마', '이 모델 삭제하지 마', 'do not rotate it 90 degrees', '슬라이스하지 마', "don't slice yet", 'never cut it', '배치하지 말고']) assert.deepEqual(plan(s).acts, [], s);
  assert.deepEqual(plan("set infill to 40% but don't slice yet"), { acts: [], set: { sparse_infill_density: '40%' } });
  const both = plan('슬라이스 하지 말고 서포트만 켜줘');
  assert.deepEqual(both.acts, []);
  assert.equal(both.set.enable_support, true);
  const mixed = plan("don't add supports, rotate 90 degrees");
  assert.deepEqual(mixed.acts, ['rotate']);
  assert.equal(mixed.set.enable_support, false);
});

test('on and off belong to the word they stand with', () => {
  const set = (s) => Object.fromEntries((understand(s).changes ?? []).map((c) => [c.key, c.to]));
  for (const s of ['서포트를 지워줘', '서포트 필요 없어', 'delete support', '서포트 하지 마', 'no supports']) assert.equal(set(s).enable_support, false, s);
  assert.deepEqual([set('서포트 끄고 브림 켜줘').enable_support, set('서포트 끄고 브림 켜줘').brim_type], [false, 'outer_only']);
  const en = set('print with no brim but tree supports');
  assert.deepEqual([en.enable_support, en.brim_type], [true, 'no_brim']);
  for (const s of ['첫 층 0.3mm로', 'first layer 0.3']) assert.deepEqual(set(s), { initial_layer_print_height: 0.3 }, s);
});

test('a sentence about a setting never resizes the model', () => {
  const acts = (s) => (understand(s).actions ?? []).map((a) => a.type);
  for (const s of ['출력 속도를 50%로 줄여줘', '팬 속도 30%로 줄여줘', '온도를 10% 줄여줘', '출력 시간을 절반으로 줄여줘', '벽 두께를 2mm로 줄여줘', 'reduce the print speed by 50%', 'half the infill, smaller layer height', '재료를 20% 줄여줘'])
    assert.ok(!acts(s).some((a) => a === 'scale' || a === 'height'), `${s}: ${acts(s)}`);
  const one = (s) => { const { type, ...rest } = understand(s).actions[0]; return rest; };
  assert.deepEqual(one('100% bigger'), { factor: 2 });
  assert.deepEqual(one('150% bigger'), { factor: 2.5 });
  assert.deepEqual(one('10mm 더 크게 해줘'), { mm: 10, by: 1, axis: 'z' });
  assert.deepEqual(one('5mm smaller'), { mm: 5, by: -1, axis: 'z' });
  assert.deepEqual(one('높이를 50mm로 줄여줘'), { mm: 50, axis: 'z' });
});

test('refusals and double refusals', () => {
  const plan = (s) => { const p = understand(s); return { acts: (p.actions ?? []).map((a) => a.type), set: Object.fromEntries((p.changes ?? []).map((c) => [c.key, c.to])) }; };
  assert.ok(!plan('자르지 않고 출력해줘').acts.includes('cut'));
  const support = (s) => plan(s).set.enable_support, brim = (s) => plan(s).set.brim_type;
  assert.deepEqual([support('서포트 말고 브림 넣어줘'), brim('서포트 말고 브림 넣어줘')], [false, 'outer_only']);
  assert.deepEqual([support('브림 말고 서포트 넣어줘'), brim('브림 말고 서포트 넣어줘')], [true, 'no_brim']);
  assert.deepEqual([support('서포트 없이 브림만 넣어줘'), brim('서포트 없이 브림만 넣어줘')], [false, 'outer_only']);
  assert.equal(support('크기 바꾸지 말고 서포트만 넣어줘'), true);
  for (const s of ['서포트 취소해줘', '서포트 넣지 마', '서포트 쓰지 말아줘']) assert.equal(support(s), false, s);
  for (const s of ['서포트 빼지 마', "don't turn off supports", "don't forget to add supports", '서포트 끄지 말고 그대로']) assert.notEqual(support(s), false, s);
  assert.equal(plan("don't disable ironing").set.ironing_type, 'top');
});
