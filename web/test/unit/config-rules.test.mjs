import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { S } from '../../src/state.js';
import { choices, compile, context, corrections, isEnabled, isShown } from '../../src/core/config-rules.js';

const options = JSON.parse(fs.readFileSync(new URL('../../spec/03-options.json', import.meta.url), 'utf8'));
S.options = options;
const defaults = Object.fromEntries(Object.entries(options).filter(([, o]) => o.default !== undefined).map(([k, o]) => [k, o.default === 'on' ? '1' : o.default === 'off' ? '0' : o.default]));
const printer = { gcode_flavor: 'marlin', nozzle_diameter: ['0.4'], printer_model: 'Bambu Lab P1S', single_extruder_multi_material: '1', retraction_length: ['0.8'] };
const more = { printer, bbl: true, bed: 'High Temp Plate' };

test('every rule of the specification can be read', () => {
  const c = context(defaults, more);
  for (const [key, o] of Object.entries(options)) for (const rule of [o.show_when, o.enabled_when]) if (rule) assert.equal(typeof compile(rule)(c, key), 'boolean', `${key}: ${rule}`);
});

test('rules follow the values', () => {
  const cfg = { ...defaults, enable_support: '0', raft_layers: '0', support_type: 'tree(auto)', support_style: 'default', sparse_infill_density: '15%', wall_loops: '2' };
  assert.equal(isEnabled('support_type', cfg, more), false);
  assert.equal(isEnabled('support_type', { ...cfg, enable_support: '1' }, more), true);
  assert.equal(isShown('tree_support_tip_diameter', { ...cfg, enable_support: '1' }, more), true);
  assert.equal(isShown('tree_support_branch_angle', { ...cfg, enable_support: '1' }, more), false);
  assert.equal(isShown('tree_support_branch_angle', { ...cfg, enable_support: '1', support_style: 'tree_slim' }, more), true);
  assert.equal(isShown('sparse_infill_pattern', cfg, more), true);
  assert.equal(isShown('sparse_infill_pattern', { ...cfg, sparse_infill_density: '0%' }, more), false);
  assert.equal(isEnabled('print_order', { ...cfg, print_sequence: 'by object' }, more), false);
  assert.equal(isEnabled('infill_direction', { ...cfg, sparse_infill_pattern: 'grid', sparse_infill_rotate_template: '' }, more), true);
  assert.equal(isEnabled('infill_direction', { ...cfg, sparse_infill_pattern: 'grid', sparse_infill_rotate_template: '45' }, more), false);
  assert.equal(isShown('print_flow_ratio', cfg, more), false);
  assert.equal(isShown('print_flow_ratio', cfg, { ...more, tab: 'object' }), true);
});

test('pages of filament and printer', () => {
  assert.equal(isEnabled('filament_z_hop', { filament_z_hop: ['nil'], filament_retraction_length: ['nil'] }, more), false);
  assert.equal(isEnabled('filament_z_hop', { filament_z_hop: ['0.4'], filament_retraction_length: ['nil'] }, more), true);
  assert.equal(isEnabled('filament_z_hop', { filament_z_hop: ['0.4'], filament_retraction_length: ['0'] }, more), false);
  assert.equal(isShown('cool_plate_temp', {}, { ...more, bbl: false }), false);
  assert.equal(isShown('hot_plate_temp', {}, { ...more, bbl: false }), true);
  assert.equal(isShown('machine_max_acceleration_travel', printer, more), true, 'greyed, as in the program');
  assert.equal(isEnabled('machine_max_acceleration_travel', printer, more), false);
  assert.equal(isEnabled('compatible_printers_condition', { compatible_printers: [] }, more), true);
  assert.equal(isEnabled('compatible_printers_condition', { compatible_printers: ['P1S'] }, more), true, 'open, as in the program');
});

test('choices and corrections', () => {
  assert.deepEqual(choices('support_style', { support_type: 'normal(auto)' }, more), ['default', 'grid', 'snug']);
  assert.deepEqual(choices('input_shaping_type', {}, { ...more, printer: { ...printer, gcode_flavor: 'marlin2' } }), ['ZV', 'Disable']);
  assert.equal(choices('seam_position', {}, more), null);
  const cfg = { ...defaults, enable_support: '1', support_type: 'normal(auto)', support_style: 'organic', detect_overhang_wall: '0', enable_wrapping_detection: '0', enable_prime_tower: '0', max_volumetric_extrusion_rate_slope: '0', overhang_reverse_internal_only: '0', sparse_infill_pattern: 'zigzag', fill_multiline: '3', support_filament: '3' };
  const found = Object.fromEntries(corrections('enable_support', cfg, more).filter((c) => c.scope === 'print').map((c) => [c.key, c.to]));
  assert.deepEqual(found, { support_style: 'default', detect_overhang_wall: '1', fill_multiline: '1', support_filament: '0' });
  const shaper = { gcode_flavor: 'marlin2', input_shaping_type: 'Default', thumbnails: '' }, change = (key) => corrections(key, shaper, { ...more, printer: shaper }).map((c) => c.key);
  assert.deepEqual([change('gcode_flavor'), change('printable_height')], [['input_shaping_type'], []], 'only the firmware changes it');
  assert.deepEqual(corrections('filament_diameter', { filament_diameter: ['1.75'] }, more), [{ scope: 'filament', key: 'pellet_flow_coefficient', to: '0.415752' }]);
});
