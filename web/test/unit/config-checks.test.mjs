import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { S } from '../../src/state.js';
import { question, readTyped, reservedTags, temperaturePairs } from '../../src/core/config-checks.js';

const options = S.options = JSON.parse(fs.readFileSync(new URL('../../spec/03-options.json', import.meta.url), 'utf8'));
S.defs = Object.fromEntries(Object.entries(options).map(([k, o]) => [k, { type: o.type, min: o.min, max: o.max, unit: o.unit, label: o.label, values: o.values, labels: o.labels }]));
const cfg = { ...Object.fromEntries(Object.entries(options).filter(([, o]) => o.default !== undefined).map(([k, o]) => [k, o.default === 'on' ? '1' : o.default === 'off' ? '0' : o.default])),
  layer_height: '0.2', wall_loops: '2', alternate_extra_wall: '0', spiral_mode: '0', enable_prime_tower: '0', precise_z_height: '0', timelapse_type: '0', enable_wrapping_detection: '0', wall_generator: 'classic', fuzzy_skin_mode: 'displacement', seam_slope_type: 'none', infill_lock_depth: '1', skin_infill_depth: '2', enforce_support_layers: '0' };
const more = { printer: { nozzle_diameter: ['0.4'], printer_structure: 'corexy', max_layer_height: ['0.28'], min_layer_height: ['0.08'] }, bbl: true };
S.cfg.printer = more.printer;
S.es = { filaments: ['Generic PVA'], filament: 'Generic PVA', printer: { bbl: true }, dirty: {} };
S.cfg.filament = { filament_type: ['PVA'], filament_soluble: ['1'], filament_is_support: ['1'] };
const ask = (key, to, extra = {}, was = cfg[key]) => question(key, { ...cfg, ...extra, [key]: to }, was, new Set(), more);

test('nothing is asked about ordinary changes', () => {
  assert.equal(ask('wall_loops', '3'), null);
  assert.equal(ask('layer_height', '0.16'), null);
});
test('the questions of a process', () => {
  const spiral = ask('spiral_mode', '1');
  assert.equal(spiral.id, 'spiral');
  assert.deepEqual(spiral.no, [{ scope: 'print', key: 'spiral_mode', to: '0' }]);
  assert.ok(spiral.yes.some((c) => c.key === 'wall_loops' && c.to === '1'));
  assert.equal(question('spiral_mode', { ...cfg, spiral_mode: '1' }, '0', new Set(), { ...more, tab: 'object' }).buttons.length, 1, 'an object gets only OK');
  assert.equal(ask('layer_height', '0.4').id, 'layer_limits');
  assert.equal(ask('layer_height', '0.4').yes[0].to, '0.28');
  assert.equal(ask('layer_height', '0').ok[0].to, '0.08');
  assert.equal(ask('enable_prime_tower', '0', { timelapse_type: '1' }, '1').id, 'tower_smooth');
  assert.equal(ask('timelapse_type', '1').yes[0].key, 'enable_prime_tower');
  assert.equal(ask('precise_z_height', '1', { enable_prime_tower: '1' }).id, 'z_tower');
  assert.equal(ask('fuzzy_skin_mode', 'extrusion').id, 'fuzzy');
  assert.equal(ask('sparse_infill_rotate_template', '45', { sparse_infill_pattern: 'gyroid' }, '').id, 'rotate');
  assert.equal(ask('sparse_infill_rotate_template', '90', { sparse_infill_pattern: 'gyroid' }, '45'), null, 'asked once');
  assert.equal(ask('xy_hole_compensation', '3').ok[0].to, '0');
  assert.equal(ask('support_interface_filament', '1').yes.find((c) => c.key === 'support_filament').to, '1', 'soluble material for both');
});
test('a question is asked once', () => {
  const asked = new Set(), bad = { ...cfg, layer_height: '0.4' };
  assert.ok(question('layer_height', bad, '0.2', asked, more));
  assert.equal(question('layer_height', bad, '0.2', asked, more)?.id, 'layer_large');
  assert.equal(question('layer_height', bad, '0.2', asked, more), null);
});
test('the questions of a filament', () => {
  const pla = { filament_type: ['PLA'], nozzle_temperature_range_low: ['190'], nozzle_temperature_range_high: ['240'], nozzle_temperature: ['300'], nozzle_temperature_initial_layer: ['220'] };
  assert.match(question('nozzle_temperature', pla, '220', new Set(), more).text, /\[190, 240\]/);
  assert.match(question('nozzle_temperature_range_high', { ...pla, nozzle_temperature_range_high: ['260'] }, '240', new Set(), more).text, /240.*PLA/s);
  assert.match(temperaturePairs({ nozzle_temperature: ['200'], nozzle_temperature_initial_layer: ['240'], hot_plate_temp: ['55'], hot_plate_temp_initial_layer: ['60'] }), /max delta 30/);
  assert.equal(temperaturePairs({ nozzle_temperature: ['220'], nozzle_temperature_initial_layer: ['0'] }), null);
});
test('typed text', () => {
  const v = (key, text) => readTyped(key, text);
  assert.deepEqual(v('layer_height', '0,16'), { value: '0.16' });
  assert.equal(v('layer_height', 'abc').value, undefined);
  assert.ok(v('layer_height', 'abc').error);
  assert.deepEqual(v('sparse_infill_density', '20'), { value: '20%' });
  assert.equal(v('sparse_infill_density', '250').value, '100%');
  assert.ok(v('sparse_infill_density', '250').error);
  assert.equal(v('layer_height', '10%').value, '0');
  assert.deepEqual(v('line_width', '110%'), { value: '110%' });
  assert.deepEqual(v('line_width', '0.42 mm'), { value: '0.42' });
  assert.equal(v('line_width', '120').yes, '120%');
  assert.deepEqual(v('line_width', ''), { keep: true });
  assert.equal(v('thumbnails', '48X48, 300x300/png').value, '48x48/PNG, 300x300/PNG');
  assert.ok(v('extra_solid_infills', '5;7').error);
  assert.deepEqual(v('extra_solid_infills', '5#2, 9'), { value: '5#2, 9' });
  assert.deepEqual(v('bed_exclude_area', '0x0, 18x0, 18x28'), { value: '0x0,18x0,18x28' });
});
test('reserved words in G-code', () => {
  assert.deepEqual(reservedTags('G1 X1\n; FEATURE: Wall\n;LAYER_CHANGE', true), [' FEATURE: Wall']);
  assert.deepEqual(reservedTags('G1 X1\n; FEATURE: Wall\n;LAYER_CHANGE', false), ['LAYER_CHANGE']);
});

// The i18n test sees only plain texts in tr('…'); here they are put together. The Korean catalogue has each of them.
test('the texts put together are in the catalogue', () => {
  const root = new URL('../../../', import.meta.url), po = fs.readFileSync(new URL('localization/i18n/ko/OrcaSlicer_ko.po', root), 'utf8'), known = new Set();
  for (const m of po.matchAll(/^msgid ((?:"(?:[^"\\]|\\.)*"\s*)+)/gm)) known.add([...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).join('').replace(/\\n/g, '\n').replace(/\\"/g, '"'));
  const code = fs.readFileSync(new URL('../../src/core/config-checks.js', import.meta.url), 'utf8'), names = Object.fromEntries([...code.matchAll(/\b([A-Z_]+) = '((?:[^'\\]|\\.)*)'/g)].map((m) => [m[1], m[2]]));
  const texts = [...code.matchAll(/tr\(`([^`]*)`\)/g)].map((m) => m[1].replace(/\$\{(\w+)\}/g, (_, n) => names[n]).replaceAll('\\n', '\n'));
  assert.ok(texts.length >= 7, texts.length);
  assert.deepEqual(texts.filter((s) => !known.has(s)), []);
});

test('several changes of a preset arrive together, and only the entries they name change', async () => {
  const { ready } = await import('./fake-engine.mjs'), { applyChanges, setExtruders } = await import('../../src/core/config-checks.js'), was = { ...S.defs };
  const { engine } = await ready(), sent = [], call = engine.call.bind(engine);
  Object.assign(S.defs, was);
  engine.call = async (name, args) => { if (name === 'set_extruders') sent.push(args); if (name === 'set_options') { sent.push(args.values); return { printer: { max_filaments: 16 }, filaments: ['a', 'b'] }; } return call(name, args); };
  const printer = () => { S.cfg.printer = { nozzle_diameter: ['0.4', '0.4'], wipe: ['1', '1'], use_firmware_retraction: '0', retract_before_wipe: ['70%', '80%'], single_extruder_multi_material: '0', deretraction_speed: ['30', '40'] }; };
  const { yes } = question('use_firmware_retraction', { ...S.cfg.printer, use_firmware_retraction: '1', wipe: ['1', '1'] }, '0', new Set(), { ...more, tab: 'printer' });
  printer();
  await applyChanges([{ scope: 'printer', key: 'use_firmware_retraction', to: '1' }, ...yes]);
  printer();
  await applyChanges([{ scope: 'printer', key: 'retract_before_wipe', to: 60, index: 1 }]);
  printer();
  await setExtruders(3);
  assert.deepEqual(sent.slice(0, 2), [{ use_firmware_retraction: '1', wipe: ['0', '0'] }, { retract_before_wipe: ['70%', '60%'] }]);
  assert.deepEqual(sent.slice(2), [{ count: 3 }]);
  printer(); sent.length = 0;
  await setExtruders(1, [{ key: 'single_extruder_multi_material', to: '1' }]);
  assert.deepEqual(sent, [{ count: 1 }, { single_extruder_multi_material: '1' }], 'one extruder first, then one for all materials');
});
test('a rotation template keeps what belongs to its language', () => {
  const read = (key, text) => readTyped(key, text, {}).value;
  assert.equal(read('sparse_infill_rotate_template', '0,45,90'), '0,45,90');
  assert.equal(read('sparse_infill_rotate_template', '+30/50% x B!, #2'), '+30/50%, B!, #2');
  assert.equal(read('solid_infill_rotate_template', 'abc'), '');
});
