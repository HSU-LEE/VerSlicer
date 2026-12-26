// The questions the desktop asks when a value does not fit the others (03 §10; Tab.cpp on_value_change,
// ConfigManipulation.cpp), what is wrong with typed text (Field.cpp), and the change itself, one step for all that follows.
// Only words and values: settings/commit.js shows the dialogs.
import { S, first } from '../state.js';
import { tr } from '../i18n.js';
import { staleAll } from './actions.js';
import { engine } from './engine.js';
import { ask, change } from './queue.js';
import { PLATE_KEYS, context, isOn } from './config-rules.js';
import { pref } from './prefs.js';
import { autoFlush, profileValue } from './presets.js';

const num = (v) => { const n = Number.parseFloat(first(v)); return Number.isFinite(n) ? n : 0; };
const set = (key, to, scope = 'print') => ({ scope, key, to });
const lines = (...parts) => parts.filter(Boolean).map((p) => p.trim()).join('\n\n');
/** %d, %s and %1% in the order of the values. */
export const fill = (text, ...values) => { let n = 0; return text.replace(/%%|%(\d+)%|%[-0-9.]*[a-z]/g, (hole, at) => (hole === '%%' ? '%' : String(values[at ? at - 1 : n++] ?? ''))); };
const AUTO = 'Change these settings automatically?\n';

// ---- filaments in use ------------------------------------------------------------------------------

const slotName = (n) => S.es?.filaments?.[n - 1];
const slotValue = (n, key) => { const name = slotName(n); return !name ? null : name === S.es.filament ? first(S.cfg.filament[key]) : first(profileValue('filament', name, key)); };
export const slotType = (n) => slotValue(n, 'filament_type');
const loaded = (...types) => (S.es?.filaments ?? []).some((_, i) => types.includes(slotType(i + 1)));
const isSoluble = (n) => n > 0 && isOn(slotValue(n, 'filament_soluble'));
function isSupport(n) { // is_support_filament() without the strict check
  const type = n > 0 ? slotType(n) : '';
  return (type === 'PETG' && loaded('PLA')) || (type === 'PLA' && loaded('PETG', 'TPU', 'TPU-AMS')) || (n > 0 && isOn(slotValue(n, 'filament_is_support')));
}

/** Printing temperatures of the materials, MaterialType.cpp: type -> [lowest, highest, highest of the chamber] */
const MATERIALS = Object.fromEntries(`ABS 190 300 65|ABS-CF 220 300 65|ABS-GF 240 280 65|ASA 220 300 65|ASA-CF 230 300 65|ASA-GF 240 300 65|ASA-AERO 240 280 65|BVOH 190 240 70|CoPE 190 240 45|EVA 175 220 50|FLEX 210 230 50|HIPS 220 270 60|PA 235 280 60|PA-CF 240 315 60|PA-GF 240 290 60|PA6 260 300 60|PA6-CF 230 300 60|PA6-GF 260 300 60|PA11 275 295 60|PA11-CF 275 295 60|PA11-GF 275 295 60|PA12 250 270 60|PA12-CF 250 300 60|PA12-GF 255 270 60|PAHT 260 310 65|PAHT-CF 270 310 65|PAHT-GF 270 310 65|PC 240 300 70|PC-ABS 230 270 70|PC-CF 270 295 70|PC-PBT 260 300 70|PCL 130 170 45|PCTG 220 300 55|PE 175 260 60|PE-CF 175 260 60|PE-GF 230 270 60|PEI-1010 370 430 100|PEI-1010-CF 380 430 100|PEI-1010-GF 380 430 100|PEI-9085 350 390 100|PEI-9085-CF 365 390 100|PEI-9085-GF 370 390 100|PEEK 350 460 100|PEEK-CF 380 410 100|PEEK-GF 375 410 100|PEKK 325 400 100|PEKK-CF 360 400 100|PES 340 390 100|PET 200 290 55|PET-CF 240 320 55|PET-GF 280 320 55|PETG 190 260 55|PETG-CF 230 290 55|PETG-GF 210 270 55|PHA 190 250 55|PI 390 410 100|PLA 180 240 45|PLA-AERO 220 270 55|PLA-CF 190 250 50|POM 210 250 65|PP 200 240 60|PP-CF 210 250 60|PP-GF 220 260 60|PPA-CF 260 300 70|PPA-GF 260 290 70|PPS 300 345 100|PPS-CF 295 350 100|PPSU 360 420 100|PSU 350 380 100|PVA 185 250 60|PVB 190 250 55|PVDF 245 265 60|SBS 195 250 55|TPI 420 445 100|TPU 175 260 50`.split('|').map((row) => { const [type, ...n] = row.split(' '); return [type, n.map(Number)]; }));

// ---- questions --------------------------------------------------------------------------------------

/* Each: { id, on: keys that raise it (without: any), ask({ c, v, key, one }) → question or null }.
   v(key) is the text of a value, one: the page of an object. Those with "on" come first, as in the program. */
const yesNo = ['yes', 'no'], enable = () => [{ id: 'yes', label: tr('Enable'), style: 'confirm' }, { id: 'no', label: tr('Cancel') }], warning = () => tr('Warning');
const EXPERIMENT = 'Experimental feature: Retracting and cutting off the filament at a greater distance during filament changes to minimize flush. Although it can notably reduce flush, it may also elevate the risk of nozzle clogs or other printing complications.';
const TOWER_SMOOTH = 'A prime tower is required for smooth timelapse. There may be flaws on the model without prime tower. ', TOWER_CLUMP = 'A prime tower is required for clumping detection. There may be flaws on the model without prime tower. ';
const smooth = (v) => v('timelapse_type') === '1';
const outOfRange = (key) => ({ v }) => {
  const low = num(v('nozzle_temperature_range_low')), high = num(v('nozzle_temperature_range_high')), t = num(v(key));
  return (t < low || t > high) && { text: lines(tr('Nozzle may be blocked when the temperature is out of recommended range.\nPlease make sure whether to use the temperature to print.\n\n'), fill(tr('The recommended nozzle temperature for this filament type is [%d, %d] degrees Celsius.'), low, high)) };
};
const limits = () => { const all = (key, f, or) => { const list = [S.cfg.printer[key] ?? []].flat().map(Number).filter(Number.isFinite); return list.length ? f(...list) : or; }; return [all('min_layer_height', Math.min, 0), all('max_layer_height', Math.max, Infinity)]; };
const CHECKS = [
  { id: 'tower_smooth', on: ['enable_prime_tower'], ask: ({ v }) => !isOn(v('enable_prime_tower')) && smooth(v) && { title: warning(), text: tr(`${TOWER_SMOOTH}Are you sure you want to disable prime tower?`), buttons: yesNo, no: [set('enable_prime_tower', '1')] } },
  { id: 'tower_clump', on: ['enable_prime_tower'], ask: ({ v }) => !isOn(v('enable_prime_tower')) && smooth(v) && isOn(v('enable_wrapping_detection')) && { title: warning(), text: tr(`${TOWER_CLUMP}Are you sure you want to disable prime tower?`), buttons: yesNo, no: [set('enable_prime_tower', '1')] } },
  { id: 'tower_z', on: ['enable_prime_tower'], ask: ({ v, now }) => isOn(now) && isOn(v('enable_prime_tower')) && isOn(v('precise_z_height')) && { title: warning(), text: tr('Enabling both precise Z height and the prime tower may cause slicing errors. Do you still want to enable?'), buttons: yesNo, no: [set('enable_prime_tower', '0')] } },
  { id: 'z_tower', on: ['precise_z_height'], ask: ({ v }) => isOn(v('precise_z_height')) && isOn(v('enable_prime_tower')) && { title: warning(), text: tr('Enabling both precise Z height and the prime tower may cause slicing errors. Do you still want to enable precise Z height?'), buttons: yesNo, no: [set('precise_z_height', '0')] } },
  { id: 'clump_tower', on: ['enable_wrapping_detection'], ask: ({ v }) => isOn(v('enable_wrapping_detection')) && !isOn(v('enable_prime_tower')) && { title: warning(), text: tr(`${TOWER_CLUMP}Do you still want to enable clumping detection?`), buttons: yesNo, no: [set('enable_wrapping_detection', '0')] } },
  { id: 'smooth_tower', on: ['timelapse_type'], ask: ({ v }) => smooth(v) && !isOn(v('enable_prime_tower')) && { title: warning(), text: tr(`${TOWER_SMOOTH}Do you want to enable prime tower?`), buttons: yesNo, yes: [set('enable_prime_tower', '1')] } },
  { id: 'by_object_i3', on: ['print_sequence'], ask: ({ v, c }) => v('print_sequence') === 'by object' && c.P('printer_structure') === 'i3' && { text: lines(tr('The current printer does not support timelapse in Traditional Mode when printing By-Object.'), tr('Still print by object?')), buttons: yesNo, no: [set('print_sequence', 'by layer')] } },
  { id: 'support_base', on: ['support_filament'], ask: ({ v }) => { const n = num(v('support_filament')); return isSupport(n) && !isSoluble(n) && !loaded('TPU', 'TPU-AMS') && { text: tr('Non-soluble support materials are not recommended for support base.\nAre you sure to use them for support base?\n').trim(), buttons: yesNo, no: [set('support_filament', '0')] }; } },
  { id: 'interface', on: ['support_interface_filament'], ask: ({ v }) => {
    const base = num(v('support_filament')), face = num(v('support_interface_filament')), soluble = isSoluble(face), fits = !num(v('support_top_z_distance')) && !num(v('support_interface_spacing')) && v('support_interface_pattern') === 'rectilinear_interlaced';
    if (!(isSupport(face) && !fits) && !(soluble && !isSoluble(base))) return null;
    return { title: tr('Suggestion'), buttons: yesNo, text: lines(soluble ? tr('When using soluble material for the support interface, we recommend the following settings:\n0 top Z distance, 0 interface spacing, interlaced rectilinear pattern, disable independent support layer height\nand use soluble materials for both support interface and support base.')
      : tr('When using support material for the support interface, we recommend the following settings:\n0 top Z distance, 0 interface spacing, interlaced rectilinear pattern and disable independent support layer height.'), tr(`${AUTO}Yes - Change these settings automatically\nNo  - Do not change these settings for me`)),
    yes: [set('support_top_z_distance', '0'), set('support_interface_spacing', '0'), set('support_interface_pattern', 'rectilinear_interlaced'), set('independent_support_layer_height', '0'),
      ...((slotType(face) === 'PLA' && loaded('TPU', 'TPU-AMS')) || (soluble && !isSoluble(base)) ? [set('support_filament', String(face))] : [])] };
  } },
  { id: 'overhang_printable', on: ['make_overhang_printable'], ask: ({ v }) => isOn(v('make_overhang_printable')) && { text: lines(tr("Enabling this option will modify the model's shape. If your print requires precise dimensions or is part of an assembly, it's important to double-check whether this change in geometry impacts the functionality of your print."), tr('Are you sure you want to enable this option?')), buttons: enable(), no: [set('make_overhang_printable', '0')] } },
  { id: 'rotate', on: ['sparse_infill_rotate_template'], ask: ({ v, was }) => v('sparse_infill_rotate_template') && !was && !/^(rectilinear|line|zigzag|crosszag|lockedzag)$/.test(v('sparse_infill_pattern'))
    && { text: lines(tr('Infill patterns are typically designed to handle rotation automatically to ensure proper printing and achieve their intended effects (e.g., Gyroid, Cubic). Rotating the current sparse infill pattern may lead to insufficient support. Please proceed with caution and thoroughly check for any potential printing issues. Are you sure you want to enable this option?'), tr('Are you sure you want to enable this option?')), buttons: enable(), no: [set('sparse_infill_rotate_template', '')] } },
  { id: 'layer_limits', on: ['layer_height'], ask: ({ v }) => {
    const h = num(v('layer_height')), [low, high] = limits();
    if (h >= low && h <= high) return null;
    if (h < 1e-4) return { text: tr('Layer height is too small.\nIt will set to min_layer_height\n').trim(), ok: [set('layer_height', String(low || 0.2))] };
    return { text: lines(tr('Layer height exceeds the limit in Printer Settings -> Extruder -> Layer height limits, this may cause printing quality issues.'), tr('Adjust to the set range automatically?\n')), buttons: [{ id: 'yes', label: tr('Adjust'), style: 'confirm' }, { id: 'no', label: tr('Ignore') }], yes: [set('layer_height', String(h > high ? high : low))] };
  } },
  { id: 'cut_printer', on: ['long_retractions_when_cut'], ask: ({ v }) => isOn(v('long_retractions_when_cut')) && { text: tr(EXPERIMENT) } },
  { id: 'cut_filament', on: ['filament_long_retractions_when_cut'], ask: ({ v }) => isOn(v('filament_long_retractions_when_cut')) && { text: tr(`${EXPERIMENT} Please use with the latest printer firmware.`) } },
  { id: 'range', on: ['nozzle_temperature_range_low', 'nozzle_temperature_range_high'], ask: ({ v }) => {
    const known = MATERIALS[v('filament_type')], type = known ? v('filament_type') : 'Unknown', [min, max] = known ?? [190, 300], low = num(v('nozzle_temperature_range_low')), high = num(v('nozzle_temperature_range_high'));
    const said = [low < min && fill(tr('A minimum temperature above %d\u2103 is recommended for %s.\n'), min, type), high > max && fill(tr('A maximum temperature below %d\u2103 is recommended for %s.\n'), max, type), low > high && tr('The recommended minimum temperature cannot be higher than the recommended maximum temperature.\n')].filter(Boolean);
    return said.length > 0 && { text: [...said, tr('Please check.\n')].join('').trim() };
  } },
  { id: 'nozzle', on: ['nozzle_temperature'], ask: outOfRange('nozzle_temperature') },
  { id: 'nozzle_first', on: ['nozzle_temperature_initial_layer'], ask: outOfRange('nozzle_temperature_initial_layer') },
  { id: 'chamber', on: ['chamber_temperature', 'chamber_temperatures'], ask: ({ c, v, key }) => { const max = MATERIALS[v('filament_type')]?.[2]; return max && isOn(c.P('support_chamber_temp_control')) && num(v(key)) > max && { text: fill(tr("Current chamber temperature is higher than the material's safe temperature, this may result in material softening and clogging. The maximum safe temperature for the material is %d"), max) }; } },
  { id: 'flow', on: ['filament_max_volumetric_speed'], ask: ({ v }) => num(v('filament_max_volumetric_speed')) < 0.5 && { text: tr('Too small max volumetric speed.\nReset to 0.5.'), ok: [set('filament_max_volumetric_speed', '0.5', 'filament')] } },
  { id: 'firmware_wipe', on: ['use_firmware_retraction', 'wipe'], ask: ({ v }) => isOn(v('use_firmware_retraction')) && isOn(v('wipe')) && { title: tr('Firmware Retraction'), text: tr('The Wipe option is not available when using the Firmware Retraction mode.\n\nShall I disable it in order to enable Firmware Retraction?'), buttons: yesNo, yes: [{ ...set('wipe', '0', 'printer'), all: true }], no: [set('use_firmware_retraction', '0', 'printer')] } },
  { id: 'nozzles_equal', on: ['nozzle_diameter'], ask: ({ c, now }) => c.nozzles > 1 && isOn(c.P('single_extruder_multi_material')) && c.list('nozzle_diameter').some((d) => num(d) !== num(now)) && { title: tr('Nozzle diameter'), text: tr('This is a single extruder multi-material printer, diameters of all extruders will be set to the new value. Do you want to proceed?'), buttons: yesNo, yes: [{ ...set('nozzle_diameter', now, 'printer'), all: true }], no: [set('nozzle_diameter', String(c.list('nozzle_diameter').find((d) => num(d) !== num(now))), 'printer')] } },

  // update_print_fff_config(): looked at after every change of a process, object or part
  { id: 'layer_small', ask: ({ v }) => num(v('layer_height')) < 1e-4 && { text: tr('Too small layer height.\nReset to 0.2.'), ok: [set('layer_height', '0.2')] } },
  { id: 'layer_large', ask: ({ c, v }) => { const max = num(c.P('max_layer_height')); return max > 0.2 && num(v('layer_height')) > max + 1e-4 && { text: `Too large layer height.\nReset to ${max.toFixed(3)}.`, ok: [set('layer_height', String(max))] }; } }, // the program does not translate it
  ...['ironing_spacing', 'support_ironing_spacing'].map((key) => ({ id: key, ask: ({ v }) => v(key) !== '' && num(v(key)) < 0.05 && { text: tr('Too small ironing spacing.\nReset to 0.1.'), ok: [set(key, '0.1')] } })),
  { id: 'first_layer', ask: ({ v }) => v('initial_layer_print_height') !== '' && num(v('initial_layer_print_height')) < 1e-4 && { text: tr('Zero initial layer height is invalid.\n\nThe first layer height will be reset to 0.2.'), ok: [set('initial_layer_print_height', '0.2')] } },
  ...['xy_hole_compensation', 'xy_contour_compensation'].map((key) => ({ id: key, ask: ({ v }) => Math.abs(num(v(key))) > 2 && { text: tr('This setting is only used for model size tunning with small value in some cases.\nFor example, when model size has small error and hard to be assembled.\nFor large size tuning, please use model scale function.\n\nThe value will be reset to 0.'), ok: [set(key, '0')] } })),
  { id: 'elephant', ask: ({ v }) => num(v('elefant_foot_compensation')) > 1 && { text: tr('Too large elephant foot compensation is unreasonable.\nIf really have serious elephant foot effect, please check other settings.\nFor example, whether bed temperature is too high.\n\nThe value will be reset to 0.'), ok: [set('elefant_foot_compensation', '0')] } },
  { id: 'spiral', ask: ({ c, v, one }) => {
    const wanted = { wall_loops: '1', top_shell_layers: '0', sparse_infill_density: '0%', enable_support: '0', enforce_support_layers: '0', detect_thin_wall: '0', overhang_reverse: '0', timelapse_type: '0', enable_wrapping_detection: '0' };
    if (!isOn(v('spiral_mode')) || Object.entries(wanted).every(([k, to]) => v(k) === '' || num(v(k)) === num(to))) return null;
    const text = tr('Spiral mode only works when wall loops is 1, support is disabled, clumping detection by probing is disabled, top shell layers is 0, sparse infill density is 0 and timelapse type is traditional.') + (c.P('printer_structure') === 'i3' ? tr(' But machines with I3 structure will not generate timelapse videos.') : '');
    const all = Object.entries(wanted).filter(([k]) => v(k) !== '').map(([k, to]) => set(k, to));
    return one ? { text, ok: all } : { text: lines(text, tr(`${AUTO}Yes - Change these settings and enable spiral mode automatically\nNo  - Give up using spiral mode this time`)), buttons: yesNo, yes: all, no: [set('spiral_mode', '0')] };
  } },
  { id: 'extra_wall', ask: ({ v, one }) => {
    if (!isOn(v('alternate_extra_wall')) || v('ensure_vertical_shell_thickness') !== 'ensure_all') return null;
    const text = tr("Alternate extra wall does't work well when ensure vertical shell thickness is set to All."), yes = [set('ensure_vertical_shell_thickness', 'ensure_moderate'), set('alternate_extra_wall', '1')];
    return one ? { text, ok: yes } : { text: lines(text, tr(`${AUTO}Yes - Change ensure vertical shell thickness to Moderate and enable alternate extra wall\nNo  - Don't use alternate extra wall`)), buttons: yesNo, yes, no: [set('ensure_vertical_shell_thickness', 'ensure_all'), set('alternate_extra_wall', '0')] };
  } },
  { id: 'seam_height', ask: ({ v }) => { const h = v('seam_slope_start_height'), layer = num(v('layer_height')), mm = h.endsWith('%') ? (num(h) / 100) * layer : num(h); return v('seam_slope_type') !== 'none' && h !== '' && mm >= layer && { text: tr('seam_slope_start_height need to be smaller than layer_height.\nReset to 0.'), ok: [set('seam_slope_start_height', '0')] }; } },
  { id: 'lock_depth', ask: ({ v }) => num(v('infill_lock_depth')) > num(v('skin_infill_depth')) && { text: tr('Lock depth should smaller than skin depth.\nReset to 50% of skin depth.'), ok: [set('infill_lock_depth', String(num(v('skin_infill_depth')) / 2))] } },
  { id: 'fuzzy', ask: ({ v }) => v('fuzzy_skin_mode') !== '' && v('fuzzy_skin_mode') !== 'displacement' && v('wall_generator') !== 'arachne' && { text: lines(tr('Both [Extrusion] and [Combined] modes of Fuzzy Skin require the Arachne Wall Generator to be enabled.'), tr(`${AUTO}Yes - Enable Arachne Wall Generator\nNo  - Disable Arachne Wall Generator and set [Displacement] mode of the Fuzzy Skin`)), buttons: yesNo, yes: [set('wall_generator', 'arachne')], no: [set('fuzzy_skin_mode', 'displacement')] } },
];

/** The next question a change raises, or null. cfg: the values with the change in it; was: the value before.
 *  more: as in context() of config-rules.js; asked: a Set of ids that were answered, this adds to it.
 *  { id, title, text, buttons, ok, yes, no: [changes that follow from that answer] } */
export function question(key, cfg, was, asked = new Set(), more = {}) {
  const c = context(cfg, more), one = /^(object|part|layer)$/.test(c.tab), arg = { c, key, one, v: (k) => String(c.get(k)), now: String(c.get(key)), was: String(first(was) ?? '') };
  for (const { id, on, ask } of CHECKS) {
    if (asked.has(id) || (on ? !on.includes(key) : !('wall_loops' in cfg))) continue;
    const q = ask(arg);
    if (q) { asked.add(id); return { id, title: '', buttons: ['ok'], ...q }; }
  }
  return null;
}

/** First layer and other layers too far apart (validate_filament_temperature_pairs): the text to ask with, or null. */
export function temperaturePairs(cfg = S.cfg.filament) {
  const labels = S.defs.curr_bed_type, rules = [[tr('Nozzle'), 'nozzle_temperature', 30], ...Object.entries(PLATE_KEYS).map(([type, key]) => [tr(labels?.labels?.[labels.values.indexOf(type)] ?? type), key, 15])], bad = [];
  for (const [label, key, most] of rules) {
    const a = Math.round(num(cfg[`${key}_initial_layer`])), b = Math.round(num(cfg[key])), delta = Math.abs(a - b);
    if (a > 0 && b > 0 && delta > most) bad.push(fill(tr(' - %s:\n    %s first layer %d %s, other layers %d %s\n    %s max delta %d %s, current delta %d %s\n'), label, '•', a, '°C', b, '°C', '•', most, '°C', delta, '°C'));
  }
  return bad.length ? tr('Some first-layer and other-layer temperature pairs exceed safety limits.\n') + tr('\nInvalid pairs:\n') + bad.join('') + tr('\nYou can go back to edit values, or continue if this is intentional.') + tr('\n\nContinue anyway?') : null;
}

/** Comments the program keeps for itself in G-code: GCodeProcessor.cpp Reserved_Tags for Bambu printers, _compatible for others. */
const BOTH = '_GP_FIRST_LINE_M73_PLACEHOLDER|_GP_LAST_LINE_M73_PLACEHOLDER|_GP_ESTIMATED_PRINTING_TIME_PLACEHOLDER|_GP_TOTAL_LAYER_NUMBER_PLACEHOLDER| MANUAL_TOOL_CHANGE |_DURING_PRINT_EXHAUST_FAN| WIPE_TOWER_START| WIPE_TOWER_END| PA_CHANGE:|@PRINT_TIME_SEC@|@USED_FILAMENT_LENGTH@'.split('|');
const TAGS = { true: [' FEATURE: ', ' WIPE_START', ' WIPE_END', ' LAYER_HEIGHT: ', ' LINE_WIDTH: ', ' CHANGE_LAYER', ' COLOR_CHANGE', ' PAUSE_PRINTING', ' CUSTOM_GCODE', ...BOTH], false: ['TYPE:', 'WIPE_START', 'WIPE_END', 'HEIGHT:', 'WIDTH:', 'LAYER_CHANGE', 'COLOR_CHANGE', 'PAUSE_PRINT', 'CUSTOM_GCODE', ...BOTH] };
/** The first five comments of a G-code box that begin with a reserved word. */
export const reservedTags = (gcode, bbl = S.es?.printer.bbl ?? false) => gcode.split('\n').filter((l) => l.length > 2 && l[0] === ';').map((l) => l.slice(1)).filter((l) => TAGS[Boolean(bbl)].some((tag) => l.startsWith(tag))).slice(0, 5);

// ---- typed text (Field::get_value_by_opt_type) --------------------------------------------------------

/** max_literal of PrintConfig.cpp: a number of mm above it was probably meant as a percentage. 1 for the others. */
const LITERAL = { max_travel_detour_distance: 1000, min_width_top_surface: 15, overhang_reverse_threshold: 20, outer_wall_line_width: 10, line_width: 10, infill_anchor: 1000, infill_anchor_max: 1000, initial_layer_line_width: 10, sparse_infill_line_width: 10, inner_wall_line_width: 10, internal_solid_infill_line_width: 10, support_line_width: 10, support_threshold_overlap: 0.5, top_surface_line_width: 10, hole_to_polyhole_threshold: 10 };
const plain = (n) => String(Number(n.toFixed(4)));
/** Reads what was typed into a field.
 *  { value } to take; { value, error } to take after telling; { error } the old value returns; { ask, yes, no } two values to choose from. */
export function readTyped(key, text, def = S.defs[key] ?? {}) {
  let s = String(text).trim();
  const fits = (n) => { const v = Math.max(def.min ?? -Infinity, Math.min(def.max ?? Infinity, n)); return v === n ? { value: plain(n) } : { value: plain(v), error: tr('Value is out of range.') }; };
  if (/^(int|float|percent)s?$/.test(def.type)) {
    if (def.nullable && (s === '' || s === tr('N/A'))) return { value: 'nil' };
    if (s === '') return { keep: true };
    if (/^percent/.test(def.type)) s = s.replace(/%$/, '');
    else if (s.endsWith('%')) return { value: plain(def.min ?? 0), error: fill(tr("%s can't be a percentage"), tr(def.full_label || def.label)) };
    s = s.replace(',', '.');
    if (s === '.') return { value: '0' };
    if (!/^[+-]?(\d+\.?\d*|\.\d+)$/.test(s)) return { error: tr('Invalid numeric.') };
    const got = fits(/^int/.test(def.type) ? Math.trunc(Number(s)) : Number(s));
    return /^percent/.test(def.type) ? { ...got, value: `${got.value}%` } : got;
  }
  if (/^floats?_or_percents?$/.test(def.type)) {
    if (s === '') return { keep: true };
    s = s.replace(',', '.').replace(/[\sm]/g, '').replace(/\/s$/, '');
    if (!/^[+-]?(\d+\.?\d*|\.\d+)%?$/.test(s)) return { error: tr('Invalid numeric.') };
    if (s.endsWith('%')) return { value: `${plain(Number(s.slice(0, -1)))}%` };
    const n = Number(s), unit = /mm\/s/.test(def.unit) ? 'mm/s' : 'mm', most = unit === 'mm/s' ? def.max ?? Infinity : /^mm /.test(def.unit) ? LITERAL[key] ?? 1 : Infinity;
    if (n > most && n > 100) return { ask: fill(tr('Is it %s%% or %s %s?\nYES for %s%%, \nNO for %s %s.'), s, s, unit, s, s, unit), yes: `${plain(n)}%`, no: plain(n) };
    return { value: plain(n) };
  }
  if (key === 'thumbnails') return readThumbnails(s);
  // A list of angles stays as it is typed; of the language for templates only its words are kept (Field.cpp).
  if (/^(sparse|solid)_infill_rotate_template$/.test(key)) return { value: /^[\d,\s]*$/.test(s) ? s : (s.match(key.startsWith('sparse') ? /[BT]!?|#\d+!?|[+-]?[\d.]+%?\*?\d*[/NnZz$LlUuQq~^|#]?[+-]?[\d.]*[%#'"cm]?m?[BT]?[!*]?/g : /#\d+!?|[+-]?[\d.]+%?\*?\d*[/NnZz$LlUuQq~^|#]?[+-]?[\d.]*[%#'"cm]?m?[!*]?/g) ?? []).join(', ') };
  if (key === 'extra_solid_infills' && s && !/^\s*['"]?\s*\d+(\s*#\s*\d*)?(\s*,\s*\d+(\s*#\s*\d*)?)*\s*['"]?\s*$/.test(s)) return { error: tr('Invalid pattern. Use N, N#K, or a comma-separated list with optional #K per entry. Examples: 5, 5#2, 1,7,9, 5,9#2,18.') };
  if (/^points?$/.test(def.type)) {
    const list = s.replace(/\s/g, '').split(',').filter(Boolean);
    return list.every((p) => /^-?[\d.]+x-?[\d.]+$/i.test(p)) ? { value: list.join(',') } : { error: fill(tr('Invalid format. Expected vector format: "%1%"'), 'XxY, XxY, ...') };
  }
  return { value: /^(string|points)/.test(def.type) ? String(text) : s };
}
/** "48x48, 300X300/png" → "48x48/PNG, 300x300/PNG" */
function readThumbnails(text) {
  const out = [], said = new Set();
  for (const part of text.split(',').map((p) => p.trim()).filter(Boolean)) {
    const m = /^(\d+)\s*x\s*(\d+)\s*(?:\/\s*(\w*))?$/i.exec(part);
    if (!m) { said.add(fill(tr('Invalid input format. Expected vector of dimensions in the following format: "%1%"'), 'XxY/EXT, XxY/EXT, ...')); continue; }
    const [x, y] = [m[1], m[2]].map(Number), kind = (m[3] || 'PNG').toUpperCase();
    if (!(x > 0 && x < 1000 && y > 0 && y < 1000)) { said.add(tr('Input value is out of range')); continue; }
    if (!/^(PNG|JPG|QOI|BTT_TFT|COLPIC)$/.test(kind)) said.add(tr('Some extension in the input is invalid'));
    out.push(`${x}x${y}/${/^(PNG|JPG|QOI|BTT_TFT|COLPIC)$/.test(kind) ? kind : 'PNG'}`);
  }
  return { value: out.join(', '), ...(said.size && { error: [...said].join('\n\n') }) };
}

// ---- the change ---------------------------------------------------------------------------------------

const isList = (key) => /s$/.test(S.defs[key]?.type ?? '') && !/^points$/.test(S.defs[key].type);
/** Text for the engine: percentages carry their sign. */
const wire = (key, to) => { const s = to === true ? '1' : to === false ? '0' : String(to); return /^percent/.test(S.defs[key]?.type ?? '') && s !== 'nil' && s !== '' && !s.endsWith('%') ? `${s}%` : s; };
/** What is pulled out before the cut decides how much has to be flushed (Tab::on_value_change). */
const CUTS = new Set(['long_retractions_when_cut', 'filament_long_retractions_when_cut', 'nozzle_volume_type']);
/** Changes of the edited presets, one step together. [{ scope, key, to, index, all }] index: the entry of a list (nozzle, variant); to may be a whole list. */
export const applyChanges = (changes) => change('Change settings', async () => {
  // Those of one preset go together: the engine refuses what does not fit in between, firmware retraction while Wipe is still on.
  const values = {};
  for (const { scope, key, to, index = 0, all } of changes) {
    const own = (values[scope] ??= {}), now = [own[key] ?? S.cfg[scope]?.[key] ?? []].flat();
    own[key] = Array.isArray(to) ? to.map(String) : !isList(key) ? wire(key, to) : Array.from({ length: Math.max(now.length, index + 1) }, (_, i) => (all || i === index ? wire(key, to) : now[i] ?? now[0]));
  }
  for (const [scope, own] of Object.entries(values)) await engine.call('set_options', { scope, values: own, force: true });
  if (changes.some((c) => CUTS.has(c.key)) && pref('auto_calculate_flush') === 'all') await autoFlush(true);
}, { objects: false });
/** Another number of extruders, the new ones like the first, and as many filaments (Preset::set_num_extruders).
 *  changes: others of the printer made in the same step. One nozzle for several materials comes after there is only one, its end before there are several. */
export const setExtruders = (count, changes = []) => change('Change settings', async () => {
  const values = Object.fromEntries(changes.map((c) => [c.key, wire(c.key, c.to)])), one = isOn(values.single_extruder_multi_material ?? S.cfg.printer.single_extruder_multi_material);
  const set = () => changes.length && engine.call('set_options', { scope: 'printer', values, force: true }), resize = () => engine.call('set_extruders', { count });
  if (one) { if (count !== [S.cfg.printer.nozzle_diameter].flat().length) await resize(); await set(); } else { await set(); await resize(); }
  S.slot = Math.min(S.slot, (await engine.call('state')).filaments.length - 1);
});
/** Settings of objects or parts: targets [{ object, volume }], values { key: text or null: as in the level above }. */
export const applyToTargets = (targets, values) => change(`Change Option ${Object.keys(values)[0]}`, async (now) => {
  const wired = Object.fromEntries(Object.entries(values).map(([key, to]) => [key, to === null ? null : wire(key, to)]));
  for (const { object, volume } of targets) await engine.call('set_object_options', { object: now(object), ...(volume ? { volume: now(volume) } : {}), values: wired });
}, staleAll(targets.map((t) => t.object)));
/** Puts entries of lists back, the others stay. Plain values go through resetOptions(). */
export const resetEntry = (scope, key, index) => applyChanges([{ scope, key, to: String([S.base[scope][key]].flat()[index] ?? ''), index }]);
/** The values the "Default" of a tooltip means: those of the preset this one comes from. Rejects with busy while it slices. */
export const parentValues = (scope) => ask('base_config', { scope, system: true });
