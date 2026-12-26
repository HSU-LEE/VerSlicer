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

// ---- what went wrong before, by kind ----
const changesOf = (s, now = {}) => Object.fromEntries((understand(s).changes ?? []).map((c) => [c.key, typeof c.to === 'function' ? c.to(now[c.key]) : c.to])), actsOf = (s) => (understand(s).actions ?? []).map(({ type, ...rest }) => [type, ...Object.values(rest)].join(' '));
test('a number belongs to the setting it stands with, and is taken whole', () => {
  assert.deepEqual(changesOf('외벽 속도를 100mm/s로'), { outer_wall_speed: 100 });
  assert.deepEqual(changesOf('inner wall speed 15'), { inner_wall_speed: 15 });
  assert.deepEqual(changesOf('벽 두께 12mm'), {});
  assert.deepEqual(changesOf('walls and 20% infill'), { sparse_infill_density: '20%' });
  assert.deepEqual(changesOf('브림 0mm'), { brim_width: 0, brim_type: 'no_brim' });
  assert.deepEqual(changesOf('첫 층 속도 20'), { initial_layer_speed: 20 });
  assert.deepEqual(changesOf('첫 층 온도 230도'), { nozzle_temperature_initial_layer: 230 });
  assert.deepEqual(changesOf('support angle 45'), { support_threshold_angle: 45 });
  assert.deepEqual([changesOf('베드에 붙게 90도 돌려줘'), actsOf('베드에 붙게 90도 돌려줘')], [{}, ['rotate z 90']]);
  assert.deepEqual([changesOf('브림 켜고 30도 돌려줘'), actsOf('브림 켜고 30도 돌려줘')], [{ brim_type: 'outer_only', brim_width: 5 }, ['rotate z 30']]);
  assert.deepEqual([changesOf('채우기 그대로 두고 3개 복사해줘'), actsOf('채우기 그대로 두고 3개 복사해줘')], [{}, ['copies 3']]);
});
test('more of something adds to what is there', () => {
  assert.deepEqual([changesOf('벽 2개 더 추가해줘', { wall_loops: '3' }), actsOf('벽 2개 더 추가해줘')], [{ wall_loops: 5 }, []]);
  for (const s of ['벽 하나 더', 'one more wall']) assert.deepEqual([changesOf(s, { wall_loops: '2' }), actsOf(s)], [{ wall_loops: 3 }, []], s);
  assert.deepEqual(changesOf('노즐 온도 5도 올려줘', { nozzle_temperature: '220' }), { nozzle_temperature: 225 });
  for (const s of ['베드 온도 10도 올려줘', '베드 10도 더 높여줘', 'bed 10 degrees warmer', 'raise the bed temperature by 10 degrees']) assert.deepEqual(changesOf(s, { bed: '55' }), { bed: 65 }, s);
  assert.deepEqual([changesOf('베드 5도 낮춰줘', { bed: '55' }), changesOf('베드 60도로 올려줘'), changesOf('bed 60')], [{ bed: 50 }, { bed: 60 }, { bed: 60 }]);
  assert.deepEqual(changesOf('lower the nozzle temperature by 10 degrees', { nozzle_temperature: '220' }), { nozzle_temperature: 210 });
});
test('a refusal goes for each thing of a list', () => {
  for (const s of ['remove supports and brim', '서포트하고 브림 꺼줘', '서포트, 브림 꺼줘', 'without brim and supports']) assert.deepEqual(changesOf(s), { enable_support: false, brim_type: 'no_brim' }, s);
  for (const s of ['브림은 필요 없고 서포트만', 'supports instead of brim', '브림 대신 서포트 넣어줘', 'no brim, tree supports', 'turn off the brim and add supports']) assert.deepEqual([changesOf(s).enable_support, changesOf(s).brim_type], [true, 'no_brim'], s);
});
test('naming the model is no purpose, and part of a word is no problem', () => {
  for (const [s, act] of [['꽃병을 가운데로 옮겨줘', 'center'], ['rotate the vase 90 degrees', 'rotate z 90'], ['부품 90도 돌려줘', 'rotate z 90'], ['delete the bracket', 'delete']]) assert.deepEqual([understand(s).purpose, actsOf(s)], [undefined, [act]], s);
  assert.equal(understand("it's a toy, rotate it 45 degrees").purpose, 'toy');
  assert.equal(understand('make the chair stronger').purpose, 'functional');
  assert.equal(understand('선물 말고 시제품이야').purpose, 'prototype');
  for (const s of ['load the model', 'Nice, thanks', 'hair clip model', '첫 층 높이 올려줘']) assert.equal(understand(s).kind, 'none', s);
  for (const s of ['꽃병 모드 꺼줘', 'turn off vase mode']) assert.deepEqual([understand(s).purpose, changesOf(s)], ['plain', { spiral_mode: false }], s);
  for (const s of ['서포트가 잘 안 떨어져요', 'supports are hard to remove']) assert.deepEqual([understand(s).symptom, changesOf(s, { support_top_z_distance: '0.2' })], ['stuck', { support_top_z_distance: 0.25 }], s);
});
test('directions, sizes and counts', () => {
  for (const s of ['시계방향으로 90도 돌려줘', '오른쪽으로 90도 돌려줘', 'turn it 90 degrees clockwise']) assert.deepEqual(actsOf(s), ['rotate z -90'], s);
  for (const s of ['반시계 방향으로 90도 돌려줘', 'rotate 90 degrees counterclockwise', '왼쪽으로 90도 돌려줘', 'rotate it 90']) assert.deepEqual(actsOf(s), ['rotate z 90'], s);
  assert.deepEqual(actsOf('rotate 90 degrees around x'), ['rotate x 90']);
  assert.deepEqual(actsOf('뒤집어줘'), ['rotate x 180']);
  assert.deepEqual(actsOf('resize to 30 mm wide'), ['height 30 x']);
  assert.deepEqual(actsOf('높이 50mm'), ['height 50 z']);
  assert.deepEqual(actsOf('scale by 2'), ['scale 2']);
  assert.deepEqual([actsOf('크기 두 배, 서포트 켜줘'), changesOf('크기 두 배, 서포트 켜줘').enable_support], [['scale 2'], true]);
  assert.deepEqual(actsOf('1개만 출력'), []);
  assert.deepEqual(actsOf('10개로 복사'), ['copies 9']);
  assert.deepEqual(actsOf('필라멘트 2개로 출력해줘'), []);
  assert.deepEqual(actsOf('모두 삭제해줘'), ['delete true']);
  assert.deepEqual(actsOf('슬라이스했는데 거미줄이 생겨요'), []);
});
test('the first example of the assistant is a check in both languages', () => {
  for (const s of ['Will this print well?', '이거 잘 뽑힐까?', '이거 괜찮을까?']) assert.deepEqual(understand(s).actions, [{ type: 'check' }], s);
  assert.equal(understand('서포트 필요한가요').kind, 'question');
});
test('a remedy never makes it worse, however often it is asked for', () => {
  const to = (id, key) => SYMPTOMS.find((s) => s.id === id).changes.find((c) => c.key === key).to;
  for (const [id, key, least] of [['shift', 'travel_speed', 100], ['shift', 'default_acceleration', 1000], ['rough', 'outer_wall_speed', 30], ['rough', 'outer_wall_acceleration', 1000], ['lift', 'initial_layer_speed', 15]]) {
    let v = '500'; for (let i = 0; i < 20; i++) v = to(id, key)(v);
    assert.ok(v >= Math.min(500, least), `${key} ${v}`);
    assert.equal(Number(to(id, key)('10')), 10, `${key}: slow already`);
    assert.equal(to(id, key)('50%'), '50%', `${key}: a share of another speed`);
  }
});
