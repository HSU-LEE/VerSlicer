// Which settings are shown, which can be edited, which choices they have, and what the desktop corrects without asking
// (03 §9; ConfigManipulation.cpp, Tab.cpp toggle_options). The rules are data: show_when and enabled_when of S.options,
// written in a small language that is read here. Nothing in this file touches the engine or the page.
import { S } from '../state.js';

const one = (v, index = 0) => (Array.isArray(v) ? v[index] ?? v[0] : v) ?? '';
export const isOn = (v) => { const s = String(one(v)); return s === '1' || s === 'true'; };
const num = (v) => { const n = Number.parseFloat(one(v)); return Number.isFinite(n) ? n : 0; };

const MULTILINE = new Set('gyroid grid rectilinear tpmsd tpmsfk crosshatch honeycomb lateral-lattice lateral-honeycomb concentric cubic tri-hexagon alignedrectilinear lightning 3dhoneycomb adaptivecubic supportcubic triangles quartercubic archimedeanchords hilbertcurve octagramspiral'.split(' '));
/** Printers that feel for filament sticking to the nozzle: support_wrapping_detection in resources/printers. */
const WRAPPING = new Set(['Bambu Lab H2D', 'Bambu Lab H2D Pro', 'Bambu Lab P2S']);
export const PLATE_KEYS = { 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp', 'Textured PEI Plate': 'textured_plate_temp', 'Textured Cool Plate': 'textured_cool_plate_temp', 'Supertack Plate': 'supertack_plate_temp' };

/** The conditions that have a name in the specification (table in 03 §9). c: see context(). */
const NAMED = {
  bbl: (c) => c.bbl, flavor: (c) => c.P('gcode_flavor'), semm: (c) => isOn(c.P('single_extruder_multi_material')),
  type2: (c) => !c.bbl && c.P('wipe_tower_type') === 'type2',
  jd: (c) => c.P('gcode_flavor') === 'marlin2' && num(c.P('machine_max_junction_deviation')) > 0,
  wrappingDetection: (c) => WRAPPING.has(c.P('printer_model')),
  walls: (c) => num(c.get('wall_loops')) > 0, infill: (c) => num(c.get('sparse_infill_density')) > 0,
  topShell: (c) => num(c.get('top_shell_layers')) > 0 || (isOn(c.get('spiral_mode')) && num(c.get('bottom_shell_layers')) > 1),
  bottomShell: (c) => num(c.get('bottom_shell_layers')) > 0, solid: (c) => is(c, 'topShell') || is(c, 'bottomShell'),
  adaptivePattern: (c) => /^(adaptivecubic|supportcubic)$/.test(c.get('sparse_infill_pattern')), multilinePattern: (c) => MULTILINE.has(c.get('sparse_infill_pattern')),
  skirt: (c) => num(c.get('skirt_loops')) > 0, brim: (c) => c.get('brim_type') !== 'no_brim', raft: (c) => num(c.get('raft_layers')) > 0,
  support: (c) => isOn(c.get('enable_support')) || is(c, 'raft'), autoSupport: (c) => /\(auto\)$/.test(c.get('support_type')),
  tree: (c) => isOn(c.get('enable_support')) && /^tree/.test(c.get('support_type')),
  organic: (c) => is(c, 'tree') && /^(default|organic)$/.test(c.get('support_style')), normalTree: (c) => is(c, 'tree') && !is(c, 'organic'),
  supportInterface: (c) => num(c.get('support_interface_top_layers')) > 0 || num(c.get('support_interface_bottom_layers')) > 0,
  supportIroning: (c) => isOn(c.get('support_ironing')) && (is(c, 'raft') || (is(c, 'support') && num(c.get('support_interface_top_layers')) > 0)),
  ironing: (c) => c.get('ironing_type') !== 'no ironing', tower: (c) => isOn(c.get('enable_prime_tower')), arachne: (c) => c.get('wall_generator') === 'arachne',
  scarf: (c) => !isOn(c.get('spiral_mode')) && c.get('seam_slope_type') !== 'none', fuzzy: (c) => c.get('fuzzy_skin') !== 'disabled_fuzzy',
  retraction: (c) => num(c.P('retraction_length')) > 0 || isOn(c.P('use_firmware_retraction')),
  // What the specification says in words
  ofObject: (c) => /^(object|part|layer)$/.test(c.tab), severalNozzles: (c) => c.nozzles > 1, twoNozzles: (c) => c.nozzles === 2, never: () => false,
  thisPlate: (c, key) => key.replace(/_initial_layer$/, '') === PLATE_KEYS[c.bed], overridden: (c, key) => one(c.get(key)) !== 'nil',
  retracts: (c) => { const v = c.get('filament_retraction_length'); return v === 'nil' || num(v) > 0; },
  fitsAll: (c, key) => !c.list(key.replace('_condition', '')).length,
};
const is = (c, name) => NAMED[name](c);
const WORDS = [['object, part and layer pages only', 'ofObject'], ['P.nozzle_diameter count > 1', 'severalNozzles'], ['exactly 2 extruders', 'twoNozzles'], ['never (read only)', 'never'], ['this is the current bed type', 'thisPlate'],
  ['its check box is on, and filament_retraction_length is unset or > 0', 'overridden && retracts'], ['its check box is on', 'overridden'], ['"All" is checked in the line above', 'fitsAll'], ['all machine_max_junction_deviation == 0', '!jd']];

/** Turns "tower && wipe_tower_wall_type == rib" into a function of (context, key). */
export function compile(rule) {
  let text = rule, at = 0;
  for (const [words, name] of WORDS) text = text.replace(words, name);
  text = text.replace(/\s*\((forced|else)\b[^)]*\)\s*$/, '');
  const skip = () => { while (text[at] === ' ') at++; }, eat = (s) => { skip(); if (!text.startsWith(s, at)) return false; at += s.length; return true; };
  const many = (next, sign, join) => () => { const all = [next()]; while (eat(sign)) all.push(next()); return all.length === 1 ? all[0] : join(all); };
  const value = () => { skip(); const m = /^(?:'([^']*)'|[^&|,)]+)/.exec(text.slice(at)); if (!m) throw new Error(`Rule: ${rule}`); at += m[0].length; return m[1] ?? m[0].trim(); };
  const read = (name) => (NAMED[name] ? (c, key) => NAMED[name](c, key) : name.startsWith('P.') ? (c) => c.P(name.slice(2)) : (c) => c.get(name));
  function term() {
    if (eat('!')) { const f = term(); return (c, k) => !truth(f(c, k)); }
    if (eat('(')) { const f = any(); if (!eat(')')) throw new Error(`Rule: ${rule}`); return f; }
    skip();
    const name = /^[A-Za-z_][\w.]*/.exec(text.slice(at))?.[0];
    if (!name) throw new Error(`Rule: ${rule}`);
    at += name.length;
    const get = read(name);
    for (const not of [true, false]) if (eat(not ? 'not in (' : 'in (')) { const set = [value()]; while (eat(',')) set.push(value()); eat(')'); return (c, k) => set.includes(String(one(get(c, k)))) !== not; }
    for (const [sign, test] of Object.entries(TESTS)) if (eat(sign)) { const v = value(); return (c, k) => test(one(get(c, k)), v); }
    return get;
  }
  const all = many(term, '&&', (f) => (c, k) => f.every((x) => truth(x(c, k)))), any = many(all, '||', (f) => (c, k) => f.some((x) => truth(x(c, k))));
  const f = any();
  skip();
  if (at < text.length) throw new Error(`Rule: ${rule} at "${text.slice(at)}"`);
  return (c, key) => truth(f(c, key));
}
const truth = (v) => (typeof v === 'boolean' ? v : isOn(v));
const same = (a, b) => (/^-?[\d.]+$/.test(b) ? num(a) === Number(b) : String(a) === b);
const TESTS = { '==': same, '!=': (a, b) => !same(a, b), '>=': (a, b) => num(a) >= num(b), '<=': (a, b) => num(a) <= num(b), '>': (a, b) => num(a) > num(b), '<': (a, b) => num(a) < num(b) };

/** What a rule looks at. cfg: the values by key, as in S.cfg.print; more: { index: which nozzle or variant, tab, printer, bbl, bed, filaments } */
export function context(cfg, { index = 0, tab = 'print', printer = S.cfg.printer, bbl = S.es?.printer.bbl ?? false, bed = S.es?.bed_type, filaments = S.es?.filaments?.length ?? 1, mode = S.mode } = {}) {
  return { cfg, tab, bbl, bed, filaments, mode, nozzles: [printer.nozzle_diameter ?? []].flat().length, get: (key) => one(cfg[key], index), list: (key) => [cfg[key] ?? []].flat(), P: (key) => one(printer[key], index) };
}

const compiled = new Map();
function test(rule, key, cfg, more) {
  if (!rule) return true;
  if (!compiled.has(rule)) compiled.set(rule, compile(rule));
  return compiled.get(rule)(more?.get ? more : context(cfg, more), key);
}
// The program hides a line by its name, and misses lines whose name has the number of a list entry behind it.
// It also leaves the conditions of compatible presets open.
const ALWAYS = new Set(['machine_max_acceleration_travel', 'machine_max_junction_deviation']);
const OFF = { compatible_printers_condition: '', compatible_prints_condition: '', machine_max_acceleration_travel: 'flavor not in (marlin, klipper)', machine_max_junction_deviation: 'flavor == marlin2' };

/** more: the options of context(), or a context itself when many keys are asked. */
export const isShown = (key, cfg, more) => ALWAYS.has(key) || test(S.options[key]?.show_when, key, cfg, more);
export const isEnabled = (key, cfg, more) => !S.defs[key]?.readonly && test(OFF[key] ?? S.options[key]?.enabled_when, key, cfg, more);

// ---- choices -------------------------------------------------------------------------------------

const SHAPERS = { klipper: 'Default ZV MZV ZVD EI 2HUMP_EI 3HUMP_EI Disable', reprapfirmware: 'Default MZV ZVD ZVDD ZVDDD EI2 EI3 DAA Disable', marlin2: 'ZV Disable' };
const STYLES = { tree: ['default', 'tree_slim', 'tree_strong', 'tree_hybrid', 'organic'], normal: ['default', 'grid', 'snug'] };
/** The values a list offers now; null: all of them. */
export function choices(key, cfg, more) {
  const c = more?.get ? more : context(cfg, more);
  if (key === 'support_style') return /^tree/.test(c.get('support_type')) ? STYLES.tree : STYLES.normal;
  if (key === 'wipe_tower_wall_type' && c.bbl) return ['rectangle', 'rib'];
  if (key === 'input_shaping_type') return (SHAPERS[c.P('gcode_flavor')] ?? 'Default Disable').split(' ');
  return null;
}

// ---- silent corrections ----------------------------------------------------------------------------

const text = (n) => String(Number(n.toFixed(6)));
/** [{ scope, key, to }] that follow from a change. cfg: the values with the new one already in it. */
export function corrections(key, cfg, more) {
  const c = context(cfg, more), out = [], has = (k) => k in cfg, print = (k, to) => { if (has(k)) out.push({ scope: 'print', key: k, to }); };
  if (has('layer_height') || has('wall_loops')) {
    if (num(c.get('max_volumetric_extrusion_rate_slope')) > 0) {
      if (isOn(c.get('enable_arc_fitting'))) print('enable_arc_fitting', '0');
      if (has('max_volumetric_extrusion_rate_slope_segment_length') && num(c.get('max_volumetric_extrusion_rate_slope_segment_length')) < 0.5) print('max_volumetric_extrusion_rate_slope_segment_length', '1');
    }
    if (has('sparse_infill_pattern') && num(c.get('fill_multiline')) > 1 && !is(c, 'multilinePattern')) print('fill_multiline', '1');
    if (isOn(c.get('overhang_reverse_internal_only')) && num(c.get('overhang_reverse_threshold')) !== 0) print('overhang_reverse_threshold', '0%');
    if (key === 'support_type' && c.mode === 'simple' ? c.get('support_style') !== 'default' : isOn(c.get('enable_support')) && has('support_style') && !choices('support_style', cfg, c).includes(c.get('support_style'))) print('support_style', 'default');
    if (is(c, 'tower') && c.bbl && c.get('wipe_tower_wall_type') === 'cone') print('wipe_tower_wall_type', 'rectangle');
    if (key === 'enable_support' && c.tab === 'print' && isOn(c.get('enable_support')) && !isOn(c.get('detect_overhang_wall'))) print('detect_overhang_wall', '1');
    if (isOn(c.get('enable_wrapping_detection')) && !is(c, 'wrappingDetection')) print('enable_wrapping_detection', '0');
    for (const k of ['support_filament', 'support_interface_filament']) if (num(c.get(k)) > c.filaments) print(k, '0');
  }
  if (key === 'filament_diameter' && num(c.get(key)) > 0) out.push({ scope: 'filament', key: 'pellet_flow_coefficient', to: text(4 / (num(c.get(key)) ** 2 * Math.PI)) });
  if (key === 'pellet_flow_coefficient' && num(c.get(key)) > 0) out.push({ scope: 'filament', key: 'filament_diameter', to: text(Math.sqrt(4 / (Math.PI * num(c.get(key))))) });
  if (has('gcode_flavor')) {
    const printer = (k, to) => out.push({ scope: 'printer', key: k, to });
    if (!isOn(c.get('single_extruder_multi_material'))) for (const k of ['manual_filament_change', 'purge_in_prime_tower']) if (isOn(c.get(k))) printer(k, '0');
    const shapers = (SHAPERS[c.get('gcode_flavor')] ?? 'Default Disable').split(' ');
    if (/^(gcode_flavor|input_shaping_emit)$/.test(key) && has('input_shaping_type') && !shapers.includes(c.get('input_shaping_type'))) printer('input_shaping_type', shapers[0]);
    const kind = /\/(\w+)/.exec(c.get('thumbnails'))?.[1]?.toUpperCase();
    if (key === 'thumbnails' && kind && has('thumbnails_format') && c.get('thumbnails_format') !== kind) printer('thumbnails_format', kind);
  }
  return out.filter((x) => x.key !== key);
}
