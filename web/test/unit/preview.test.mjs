import assert from 'node:assert/strict';
import test from 'node:test';
import { PALETTE, Paths, Range, layerOf, layerTime, longTime, lineWindow, readGcode, round, shortTime, splitLine, sumByFilament, usageOf } from '../../src/preview/data.js';
import { lang, tr } from '../../src/i18n.js';
import { readWords } from '../../scripts/build-data.mjs';

const { S } = await import('../../src/state.js'), { ready } = await import('./fake-engine.mjs'), { layerOn, wordsOf, unreachable } = await import('../../src/preview/warnings.js'), { toObj } = await import('../../src/preview/export-obj.js');
const gcodes = await import('../../src/core/plate-gcode.js'), { cells, colorOf, heightAt } = await import('../../src/gizmos/layer-height.js');

const T = 8, E = 10, W = 9, SEAM = 3;
/** [type, role, layer, line, x, y, z, more] */
function moves(list) {
  const n = list.length, all = (key, otherwise) => Float32Array.from(list, (m) => m[7]?.[key] ?? otherwise);
  return { type: Uint8Array.from(list, (m) => m[0]), role: Uint8Array.from(list, (m) => m[1]), layer: Uint32Array.from(list, (m) => m[2]), line: Uint32Array.from(list, (m) => m[3]), pos: Float32Array.from(list.flatMap((m) => m.slice(4, 7))),
    width: all('width', 0.42), height: all('height', 0.2), feed: all('feed', 100), flow: all('flow', 8), feedrate: all('feedrate', 100), acceleration: all('acceleration', 5000), jerk: all('jerk', 9), pressure_advance: all('advance', 0.02), fan: all('fan', 0), temp: all('temp', 220), time: all('time', 1), extruder: Uint8Array.from(list, (m) => m[7]?.extruder ?? 0) };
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
  p.moves.feedrate.fill(500); p.ranges.clear(); // it stood still: the engine sent the speed asked for
  assert.equal(p.range('ActualSpeed', shown()).max, 100);
  assert.equal(p.range('ActualSpeed', shown([], ['travel'])).max, 500);
});
test('speed asked for, acceleration, jerk and pressure advance are what the engine tells about each move', () => {
  const p = paths([...LIST.slice(0, 2), [E, 2, 0, 3, 10, 0, 0.2, { feed: 50, flow: 4, feedrate: 200, acceleration: 700, jerk: 8, advance: 0.03 }]]);
  assert.deepEqual(['Speed', 'ActualSpeed', 'Acceleration', 'Jerk', 'Flow', 'ActualFlow', 'Advance'].map((type) => Number(p.value(type, 2).toFixed(3))), [200, 50, 700, 8, 16, 4, 0.03]);
  assert.equal(p.range('Speed', shown()).max, 200);
});
test('the lines of the G-code window', async () => {
  const g = await readGcode(new TextEncoder().encode(['; x', 'M900 K0.02 ; set', 'G1 X10 Y10 E1 F1200 ; F9', 'G1 X0'].join('\n')));
  assert.equal(g.lines.length, 4);
  assert.deepEqual(lineWindow(g, 3, 3).map(([k, l]) => [k, l.command, l.parameters, l.comment]), [[2, 'M900', ' K0.02 ', '; set'], [3, 'G1', ' X10 Y10 E1 F1200 ', '; F9'], [4, 'G1', ' X0', '']]);
  assert.equal(splitLine('x'.repeat(60)).command.length, 55);
  assert.equal((await readGcode(new TextEncoder().encode('a\nb\n'))).lines.length, 2);
});
test('a height belongs to the layer that reaches it', () => {
  const zs = Float32Array.from([0.2, 0.4, 0.6]);
  assert.deepEqual([0.2, 0.4, 0.45, 0.6, 0.61].map((z) => layerOf(zs, z)), [0, 1, 2, 2, -1]);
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

// ---- what the engine complains about --------------------------------------------------------------

test('warnings say what the program says, with names, and lead to the model', async () => {
  await ready();
  S.objects = [{ id: 7, name: 'a' }, { id: 8, name: 'b' }];
  const [clash] = wordsOf({ text: 'x', critical: true, kind: 'conflict', layer: 12, height: 2.4, objects: [{ name: 'a', object: 7, instance: 70 }, { name: 'b', object: 8, instance: 80 }] });
  assert.deepEqual([clash.level, clash.text, clash.link.text], ['serious', 'Conflicts of G-code paths have been found at layer 12, Z = 2.40mm. Please separate the conflicted objects farther (a <-> b).', 'Jump to [b]']);
  assert.deepEqual([0, 0.2].map((z) => layerOn(moves(LIST), z)), [1, 2]);
  const reach = wordsOf({ text: 'nozzle_cannot_reach', nozzles: [{ nozzle: 0, filaments: [0, 2], objects: [{ object: 7 }], too_high: false }, { nozzle: 1, filaments: [1], objects: [{ object: 8 }], too_high: true }] });
  assert.deepEqual(reach.map((w) => w.text), ['Filaments 1, 3 are placed in the left nozzle, but the generated G-code path exceeds the printable range of the left nozzle.', 'Filament 2 is placed in the right nozzle, but the generated G-code path exceeds the printable height of the right nozzle.\nOpen wiki for more information.']);
  assert.deepEqual([...unreachable({ warnings: [{ nozzles: [{ objects: [{ object: 7 }] }] }] })], [7]);
  assert.match(wordsOf({ text: 'filament_not_for_plate', filaments: [0, 1] })[0].text, /^Filaments 1 2 cannot be printed directly/);
  assert.match(wordsOf({ text: 'toolpath_outside' }, { tall: true })[0].text, /max print height/);
  assert.deepEqual(wordsOf({ text: 'not_generate_timelapse' }), []);
});

// ---- pauses and filament changes ------------------------------------------------------------------

test('a filament is changed only where one filament prints everything, layer by layer', async () => {
  await ready();
  const part = (extruder, more = {}) => ({ id: extruder, type: 'part', extruder, painted: {}, ...more }), plate = (volumes) => { S.objects = [{ id: 1, extruder: 2, instances: [{ id: 2, plate: 0 }], volumes }, { id: 3, extruder: 1, instances: [{ id: 4, plate: 1 }], volumes: [part(1)] }]; };
  S.es.filaments = ['A', 'B', 'C']; S.cfg.print = {}; S.plateInfo = [{ values: {}, gcodes: 0 }];
  plate([part(0), part(2)]);
  assert.deepEqual([gcodes.canChangeFilament(0), gcodes.firstFilament(0)], [true, 2]);
  plate([part(2), part(3)]); assert.equal(gcodes.canChangeFilament(0), false);
  plate([part(2, { painted: { color: true } })]); assert.equal(gcodes.canChangeFilament(0), false);
  plate([part(2), { ...part(3), type: 'support_blocker' }]); assert.equal(gcodes.canChangeFilament(0), true);
  S.cfg.print = { print_sequence: 'by object' }; assert.equal(gcodes.canChangeFilament(0), false);
  S.plateInfo[0].values.print_sequence = 'by layer'; assert.equal(gcodes.canChangeFilament(0), true, 'the plate has its own order');
  S.cfg.print = { spiral_mode: '1' }; assert.equal(gcodes.canChangeFilament(0), false);
});

// ---- toolpaths as OBJ -----------------------------------------------------------------------------

test('toolpaths as OBJ are closed beads in their colours', async () => {
  const p = paths([[0, 0, 0, 1, 0, 0, 0], [T, 0, 0, 2, 0, 0, 0.2], [E, 2, 0, 3, 10, 0, 0.2], [E, 2, 0, 4, 10, 10, 0.2], [E, 2, 0, 5, 0, 10, 0.2], [E, 2, 0, 6, 0, 20, 0.2], [T, 0, 1, 7, 0, 0, 0.4], [E, 1, 1, 8, 5, 0, 0.4]]);
  const n = p.segments.count, colorB = new Uint8Array(4 * n).fill(200), lines = { colorA: colorB, colorB };
  const { obj, mtl } = await toObj(p, lines, { first: 1, last: 7, top: 7 }, 'x'), text = obj.join('');
  const v = [...text.matchAll(/^v (\S+) (\S+) (\S+)$/gm)].map((m) => m.slice(1).map(Number)), faces = [...text.matchAll(/^f (\d+)\S* (\d+)\S* (\d+)\S*$/gm)].map((m) => m.slice(1).map(Number));
  assert.equal(v.length, 5 + 6 + 6 + 6 + 5 + 5 + 5); // a cap, three corners, a cap; a bead alone
  const edges = new Map();
  for (const f of faces) for (let k = 0; k < 3; k++) { const e = [f[k], f[(k + 1) % 3]]; edges.set(e.join(), 1); }
  assert.ok([...edges.keys()].every((e) => edges.has(e.split(',').reverse().join())), 'every edge has its other side');
  assert.match(text, /mtllib \.\/x\.mtl/);
  assert.equal(mtl.match(/newmtl/g).length, 2); // the lower layer is grey while the slider is not at its end
  assert.match(mtl, /Kd 0\.25098 0\.25098 0\.25098/);
});

// ---- layers of different height -------------------------------------------------------------------

test('the bar of the layer heights', () => {
  const p = { height: 1, min: 0.08, max: 0.28, layer_height: 0.2, layers: [0.2, 0.4, 0.5, 0.78, 1.0] };
  assert.deepEqual(colorOf(0.08, p).map(Math.round), [0x1A, 0x98, 0x50]); // thin is green, thick red
  const { data, count } = cells(p), at = (z) => [...data.subarray(4 * Math.round(z * (count - 1)), 4 * Math.round(z * (count - 1)) + 4)];
  assert.equal(count, 200);
  assert.deepEqual(at(0.1).slice(0, 3), at(0.3).slice(0, 3));
  assert.ok(at(0.64)[0] > at(0.3)[0] - 5 && at(0.45)[1] > at(0.45)[0], 'the thin layer is greener');
  assert.ok(Array.from({ length: count }, (_, c) => data[4 * c + 1]).every((v) => v > 0) && cells({ ...p, height: 1.003 }).data.at(-3) > 0, 'no gap between two layers, none at the top');
  assert.ok(at(0.1)[3] > 250 && at(0.01)[3] < 150, 'a layer is brightest in its middle');
  assert.deepEqual([0, 0.1, 0.5, 2].map((z) => heightAt(z, [0, 0.2, 0.2, 0.2, 1, 0.1]).toFixed(4)), ['0.2000', '0.2000', '0.1625', '0.0000']);
});
