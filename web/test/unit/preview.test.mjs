import assert from 'node:assert/strict';
import test from 'node:test';
import { PALETTE, Paths, Range, layerTime, longTime, lineWindow, readGcode, round, shortTime, splitLine, sumByFilament, usageOf } from '../../src/preview/data.js';
import { lang, tr } from '../../src/i18n.js';
import { readWords } from '../../scripts/build-data.mjs';

const T = 8, E = 10, W = 9, SEAM = 3;
/** [type, role, layer, line, x, y, z, more] */
function moves(list) {
  const n = list.length, all = (key, otherwise) => Float32Array.from(list, (m) => m[7]?.[key] ?? otherwise);
  return { type: Uint8Array.from(list, (m) => m[0]), role: Uint8Array.from(list, (m) => m[1]), layer: Uint32Array.from(list, (m) => m[2]), line: Uint32Array.from(list, (m) => m[3]), pos: Float32Array.from(list.flatMap((m) => m.slice(4, 7))),
    width: all('width', 0.42), height: all('height', 0.2), feed: all('feed', 100), flow: all('flow', 8), fan: all('fan', 0), temp: all('temp', 220), time: all('time', 1), extruder: Uint8Array.from(list, (m) => m[7]?.extruder ?? 0) };
}
const LIST = [[0, 0, 0, 1, 0, 0, 0], [T, 0, 0, 2, 0, 0, 0.2], [E, 2, 0, 3, 10, 0, 0.2], [E, 1, 0, 4, 10, 10, 0.2], [T, 0, 1, 6, 0, 0, 0.4], [SEAM, 2, 1, 7, 0, 0, 0.4], [E, 2, 1, 7, 5, 0, 0.4], [E, 2, 1, 7, 10, 0, 0.4], [E, 1, 1, 8, 10, 10, 0.4], [T, 0, 1, 9, 0, 0, 0.4], [W, 0, 1, 10, 1, 0, 0.4]];
const summary = { time: 10, prepare_time: 0, cost: 0, filaments: [{ extruder: 0, m: 1, g: 3 }], roles: [{ role: 1, time: 2, m: 0.5, g: 1.5 }, { role: 2, time: 3, m: 0.5, g: 1.5 }], types: {} };
const paths = (list = LIST, more = {}) => new Paths({ moves: moves(list), summary: { ...summary, ...more } }, ['#FF8F4A', '#000000']);
const shown = (hidden = [], options = ['seams']) => ({ hidden: new Set(hidden), options: new Set(options) });

test('steps are the lines of the top layer, from where the first one starts to the last one that is seen', () => {
  const p = paths();
  assert.deepEqual([...p.steps(0, 1, shown()).ends], [4, 7, 8]); // the seam and the arc of line 7 are one step
  assert.deepEqual([...p.steps(0, 0, shown()).ends], [1, 2, 3]);
  assert.deepEqual([...p.steps(0, 1, shown([1])).ends], [4, 7]); // hidden lines at the end do not count
  assert.deepEqual([...p.steps(0, 1, shown([], ['travel', 'wipe'])).ends], [3, 4, 7, 8, 9, 10]);
  assert.equal(p.steps(0, 1, shown([1, 2], [])).ends.length, 0);
});
test('what a result is made of', () => {
  const p = paths();
  assert.deepEqual(p.roles.map((r) => r[1]), ['Inner wall', 'Outer wall']);
  assert.deepEqual(p.options.map((o) => o.id), ['travel', 'wipe', 'seams']);
  assert.deepEqual([p.layerCount, [...p.ends], p.timeAt(4)], [2, [3, 10], 4]);
  assert.deepEqual(p.colors[1], [48, 48, 48]); // black filament stays visible
});
test('ranges: one, two or eleven rows, highest first', () => {
  const r = new Range();
  assert.deepEqual(r.rows(), []);
  r.add(5); assert.deepEqual(r.rows(), [[5, PALETTE[0]]]);
  r.add(5); r.add(10); assert.deepEqual(r.rows(), [[10, PALETTE[10]], [5, PALETTE[0]]]);
  r.add(7); assert.equal(r.rows().length, 11);
  const out = [0, 0, 0]; r.color(5.25, out); // half way between the first two
  assert.deepEqual(out.map(Math.round), [15, 67, 128]);
  const log = new Range(true); for (const v of [1, 10, 1024]) log.add(v);
  assert.equal(log.rows()[5][0].toFixed(3), '32.000');
  assert.deepEqual([round(0.4249), round(0.0123), round(10)], [0.42, 0.012, 10]);
});
test('travel counts for the speeds only while it is shown', async () => {
  const p = paths([...LIST.slice(0, 4), [T, 0, 1, 6, 0, 0, 0.4, { feed: 500 }], [E, 2, 1, 7, 5, 0, 0.4, { feed: 50 }]]);
  assert.equal(p.range('ActualSpeed', shown()).max >= 500, true); // a line begins with the speed the nozzle arrives at
  p.gcode = { speed: new Float32Array(6).fill(500) }; p.ranges.clear(); // it stood still: the engine sent the speed asked for
  assert.equal(p.range('ActualSpeed', shown()).max, 100);
  assert.equal(p.range('ActualSpeed', shown([], ['travel'])).max, 500);
});
test('speed, acceleration, jerk and pressure advance are read from the G-code', async () => {
  const text = ['; gcode_flavor = marlin', '; machine_max_acceleration_extruding = 5000,5000', '; machine_max_jerk_x = 9,9', '; machine_max_jerk_y = 8', 'G1 X1 F6000', 'M204 S10000', 'M205 X7 Y6', 'M900 K0.02 ; set', 'G1 X10 Y10 E1 F1200 ; F9', 'G1 X0'].join('\n');
  const m = moves([[0, 0, 0, 0, 0, 0, 0], [T, 0, 0, 5, 1, 0, 0], [E, 1, 0, 9, 10, 10, 0], [T, 0, 0, 10, 0, 10, 0]]), g = await readGcode(new TextEncoder().encode(text), m);
  assert.equal(g.lines.length, 10);
  assert.deepEqual([...g.speed].slice(1), [100, 20, 20]);
  assert.deepEqual([...g.acceleration].slice(1), [1250, 5000, 10000]); // never more than the machine can; Marlin has no limit for travels (GCodeProcessor.cpp apply_config)
  assert.deepEqual([...g.jerk].slice(1), [9, 6, 7]);
  assert.deepEqual([...g.advance].slice(1).map((v) => v.toFixed(2)), ['0.00', '0.02', '0.02']);
  assert.deepEqual(lineWindow(g, 9, 3).map(([k, l]) => [k, l.command, l.parameters, l.comment]), [[8, 'M900', ' K0.02 ', '; set'], [9, 'G1', ' X10 Y10 E1 F1200 ', '; F9'], [10, 'G1', ' X0', '']]);
  assert.equal(splitLine('x'.repeat(60)).command.length, 55);
});
test('the values follow every line the program reads: indented ones, ;VG1, M201, M566, and seams with the line after them', async () => {
  const read = async (text, list) => { const m = moves([[0, 0, 0, 0, 0, 0, 0], ...list]), g = await readGcode(new TextEncoder().encode(text.join('\n')), m); return Object.fromEntries(['speed', 'acceleration', 'jerk'].map((k) => [k, [...g[k]].slice(1).map((v) => Number(v.toFixed(2)))])); };
  const marlin = ['; gcode_flavor = marlin', '; machine_max_acceleration_extruding = 5000', '; machine_max_jerk_x = 9', '; machine_max_jerk_y = 8', '; machine_max_jerk_z = 3'];
  let r = await read([...marlin, '    G1 X5 F600', '\tM204 S400', ';VG1 E2 F1200', 'G1 X9 E1', 'M204 S700', 'G1 Z1 F3000'], [[T, 0, 0, 6, 5, 0, 0], [E, 2, 0, 9, 9, 0, 0], [SEAM, 2, 0, 9, 9, 0.1, 0], [T, 0, 0, 11, 9, 0, 0]]);
  assert.deepEqual(r, { speed: [10, 20, 50, 50], acceleration: [1250, 400, 700, 700], jerk: [9, 9, 8, 3] }); // the last one goes up, though the start code hides it
  r = await read(['; gcode_flavor = marlin2', '; machine_max_acceleration_extruding = 5000', '; machine_max_acceleration_x = 5000', '; machine_max_junction_deviation = 0.1', 'M201 X400', 'G1 X9 E1 F60'], [[E, 2, 0, 6, 9, 0, 0]]);
  assert.deepEqual(r.jerk, [10]); // sqrt(0.1 * 400 * 2.5)
  r = await read(['; gcode_flavor = reprapfirmware', 'M566 X600 Y900', 'G1 X9 E1 F60'], [[E, 2, 0, 3, 9, 0, 0]]);
  assert.deepEqual(r.jerk, [10]);
  r = await read(['; gcode_flavor = repetier', '; machine_max_acceleration_extruding = 9000', '; machine_max_jerk_x = 20', 'G1 X9 E1 F60'], [[E, 2, 0, 4, 9, 0, 0]]);
  assert.deepEqual([r.acceleration, r.jerk], [[1500], [10]]); // the program does not know the limits of this firmware
});
test('support, tower and flushing are told apart from the model', () => {
  const made = { filaments: [{ extruder: 0, m: 5, g: 15, model: [1, 3], support: [1, 3], flush: [1, 3], tower: [2, 6] }] }, { rows, sum } = usageOf(made);
  assert.deepEqual([rows[0].model[0], rows[0].tower[0], rows[0].support[0], rows[0].flush[0], sum.total[1]], [1, 2, 1, 1, 15]);
  assert.deepEqual(sumByFilament([usageOf(made), usageOf(made)]).map((r) => [r.extruder, r.total[0], r.flush[1]]), [[0, 10, 6]]);
});
test('times as the program writes them', () => {
  assert.deepEqual([0, 0.4, 4.6, 184, 3600 + 29, 3599.9, 7170, 86400 + 7200 + 180].map(shortTime), ['0s', '<1s', '4s', '3m4s', '1h0m', '59m59s', '2h0m', '1d2h3m']);
  assert.deepEqual([longTime(2228.4), longTime(0.5), layerTime(1515), layerTime(3661)], ['37m 8s', '0.500000s', '25m15s', '1h1m1s']);
});
test('the other English wording is the one of the program', async () => {
  lang.engine = await readWords('en');
  const words = {
    'Layer Height (mm)': 'Layer height (mm)', 'Line Width (mm)': 'Line width (mm)', 'Fan Speed (%)': 'Fan speed (%)', 'Filament Changes': 'Filament changes', 'Total Estimation': 'Total estimation',
    'Jump to Layer': 'Jump to layer', 'Please enter the layer number': 'Please enter the layer number.', 'A G-code path goes beyond the plate boundaries.': 'A G-code path goes beyond plate boundaries.', 'Slice ok.': 'Slice complete',
  };
  for (const [text, shown] of Object.entries(words)) assert.equal(tr(text), shown);
  lang.engine = {};
});
