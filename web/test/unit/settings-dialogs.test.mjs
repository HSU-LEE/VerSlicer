import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { S } from '../../src/state.js';
import { fuzzy } from '../../src/settings/fuzzy.js';
import { entries, find, textOf } from '../../src/settings/search.js';
import { checkName, suggested } from '../../src/dialogs/save-preset.js';
import { curve, format, parse, volume } from '../../src/dialogs/ramming.js';
import { circle, outline, readArea, rectangle, shapeOf, writeArea } from '../../src/dialogs/bed-shape.js';
import { insertAt, placeholderTree, typeOf } from '../../src/dialogs/gcode-editor.js';
import { differences, fitted } from '../../src/dialogs/compare.js';
import { arrange } from '../../src/dialogs/unsaved.js';
import { pagesOf } from '../../src/settings/pages.js';

const spec = (name) => JSON.parse(fs.readFileSync(new URL(`../../spec/${name}`, import.meta.url), 'utf8'));
S.pages = spec('03-settings.json'); S.options = spec('03-options.json');
S.defs = Object.fromEntries(Object.entries(S.options).map(([k, o]) => [k, { type: o.type, label: o.label ?? '', full_label: o.full_label ?? '', tooltip: o.tooltip }]));

test('fuzzy search scores as the desktop does', () => {
  assert.equal(fuzzy('xyz', 'Walls : Wall loops'), null);
  const whole = fuzzy('wall', 'Walls : Wall loops'), apart = fuzzy('wlps', 'Walls : Wall loops');
  assert.ok(whole.score > 90 && whole.score > apart.score);
  assert.equal(whole.at.length, 4);
  assert.ok(fuzzy('벽', '벽 : 벽 루프'));
});
test('the list of Search in preset', () => {
  S.mode = 'advanced';
  const list = entries('print');
  assert.equal(list[0].english, '10%');
  assert.ok(!list.some((e) => e.key === 'zaa_enabled'), 'an expert setting');
  assert.ok(list.some((e) => e.key === 'line_width'));
  assert.equal(textOf({ group: '벽', label: '대체 추가 벽' }, true), '벽대체 추가 벽');
  assert.equal(textOf({ group: '고급', label: '이름' }, true), '고급 : 이름');
  assert.equal(textOf({ group: '고급', label: '이름' }, false), '고급이름');
  assert.ok(find(list, 'wall loops').slice(0, 5).some((r) => r.entry.key === 'wall_loops'));
  assert.equal(find(list, '').length, list.length);
});
test('names of presets', () => {
  const list = [{ name: '0.20mm Standard', alias: '0.20mm Standard', user: false }, { name: 'Mine', alias: 'Mine', user: true }, { name: 'PLA @BBL X1C', alias: 'PLA', user: false }];
  const ok = (name, now = '0.20mm Standard') => checkName(name, list, now).ok;
  assert.ok(ok('New one')); assert.ok(ok('Mine')); assert.ok(checkName('Mine', list, '').text, 'a warning');
  assert.equal(checkName('Mine', list, 'Mine').text, '');
  for (const bad of ['', ' a', 'a ', 'a/b', 'Default Setting', '0.20mm Standard', 'PLA']) assert.equal(ok(bad), false, bad);
  assert.equal(suggested(list[0]), '0.20mm Standard - Copy'); assert.equal(suggested(list[1]), 'Mine');
});
test('ramming keeps its numbers', () => {
  const text = '120 100 6.6 6.8 7.2 7.6 7.9 8.2 8.7 9.4 9.9 10.0| 0.05 6.6 0.45 6.8 0.95 7.8 1.45 8.3 1.95 9.7 2.45 10 2.95 7.6 3.45 7.6', r = parse(text);
  assert.equal(r.time, 2.5); assert.equal(r.points.length, 8);
  const f = curve(r.points, r.time);
  assert.ok(Math.abs(f(0.95) - 7.8) < 1e-6);
  assert.equal(Math.round(volume(f, r.time)), 21);
  const again = parse(format(r));
  assert.deepEqual(again.points, r.points); assert.equal(again.time, 2.5);
  format(r).split('|')[0].split(' ').slice(2).forEach((v, i) => assert.ok(Math.abs(Number(v) - Number(text.split(' ')[i + 2].replace('|', ''))) < 0.25, `${i}: ${v}`));
});
test('bed shapes', () => {
  assert.deepEqual(shapeOf(readArea(['0x0', '256x0', '256x256', '0x256'])), { kind: 'rectangle', size: [256, 256], origin: [0, 0] });
  assert.deepEqual(writeArea(rectangle([200, 100], [10, 0])), ['-10x0', '190x0', '190x100', '-10x100']);
  assert.equal(shapeOf(circle(200)).diameter, 200); assert.equal(circle(200).length, 72);
  const stl = (squares) => { const f = squares.flatMap(([x, y]) => [[[x, y, 0], [x + 10, y + 10, 0], [x + 10, y, 0]], [[x, y, 0], [x, y + 10, 0], [x + 10, y + 10, 0]]]); return new TextEncoder().encode(f.map((t) => t.map((p) => `vertex ${p.join(' ')}`).join('\n')).join('\n')).buffer; };
  assert.equal(outline(stl([[0, 0]])).length, 4);
  assert.throws(() => outline(stl([[0, 0], [50, 50]])), /disjoint/);
  assert.throws(() => outline(new ArrayBuffer(10)), /no geometry/);
});
test('placeholders of the G-code editor', () => {
  assert.deepEqual([typeOf('coFloats'), typeOf('coFloatOrPercent'), typeOf('floats_or_percents'), typeOf('enum'), typeOf('coBools')], [['float', true], ['float or percent', false], ['float or percent', true], ['enum', false], ['bool', true]]);
  const tree = placeholderTree(spec('03-placeholders.json'), 'filament_start_gcode', { scopes: { print: { layer_height: '0.2' }, filament: {}, printer: {} } });
  assert.deepEqual(tree.map((g) => g.id), ['global', 'state', 'stats', 'objects', 'dimensions', 'temperatures', 'timestamps', 'specific', 'presets']);
  assert.equal(tree.find((g) => g.id === 'specific').items[0].key, 'filament_extruder_id');
  assert.ok(!placeholderTree(spec('03-placeholders.json'), 'time_lapse_gcode', { scopes: {} }).some((g) => g.id === 'specific'));
  assert.deepEqual(insertAt('G1', 2, 2, 'x[]'), { code: 'G1\nx[]', start: 5, end: 5 });
  assert.deepEqual(insertAt('G1 X', 0, 0, 'y'), { code: 'yG1 X', start: 1, end: 1 });
});
test('pages: one for each extruder', () => {
  S.cfg.printer = { nozzle_diameter: ['0.4'] };
  assert.deepEqual(pagesOf('printer').map((p) => p.id), ['Basic information', 'Machine G-code', 'Multimaterial', 'Extruder', 'Motion ability', 'Notes']);
  S.cfg.printer = { nozzle_diameter: ['0.4', '0.4'] };
  assert.deepEqual(pagesOf('printer').slice(3, 5).map((p) => p.title), ['Extruder 1', 'Extruder 2']);
  assert.deepEqual(pagesOf('print').map((p) => p.id), ['Quality', 'Strength', 'Speed', 'Support', 'Multimaterial', 'Others']);
});
test('changed settings are sorted by page and group', () => {
  const where = { a: { page: 'Strength', group: 'Walls' }, b: { page: 'Quality', group: 'Seam' }, c: { page: 'Quality', group: 'Layer height' } };
  assert.deepEqual(arrange([{ key: 'a' }, { key: 'b' }, { key: 'c' }], where).map((p) => [p.title, p.groups.map((g) => g.title)]), [['Quality', ['Layer height', 'Seam']], ['Strength', ['Walls']]]);
});
test('two presets compared: what is on a page and differs, lists entry by entry', () => {
  const left = { wall_loops: '2', layer_height: '0.2', compatible_printers: ['a'] }, right = { wall_loops: '3', layer_height: '0.20', compatible_printers: ['b'] };
  assert.deepEqual(differences('print', left, right).map((d) => [d.key, d.left, d.right, d.value]), [['wall_loops', '2', '3', '2']]);
  assert.deepEqual(fitted('nozzle_temperature', ['210', '220'], ['1']), ['210']);
});
test('the build finds the pictures of the patterns', () => {
  const code = fs.readFileSync(new URL('../../src/settings/field.js', import.meta.url), 'utf8');
  assert.deepEqual(Object.values(S.options).flatMap((o) => o.value_icons ?? []).filter((name) => name && !code.includes(`'${name}'`)), []);
});
