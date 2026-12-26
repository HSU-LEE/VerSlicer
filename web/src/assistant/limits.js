// What the assistant may set, and how far: the limits of the program's assistant (AssistantSettingRegistry.cpp,
// AssistantConfigApply.cpp, AssistantPurposeProfiles.cpp). The errors go to the AI, so they are English.
import { S } from '../state.js';

const numbers = (v) => [v ?? []].flat().map(Number).filter((n) => n > 0);
/** The narrower limits of single settings; all others have those of the option itself. */
const NARROW = { layer_height: [0.04, 0.6], initial_layer_print_height: [0.04, 0.6], line_width: [0.1, 2], wall_loops: [1, 20], top_shell_layers: [0, 20], bottom_shell_layers: [0, 20], brim_width: [0, 25], outer_wall_speed: [5, 500], sparse_infill_speed: [5, 500],
  raft_layers: [0, 20], support_top_z_distance: [0, 5], support_bottom_z_distance: [0, 5], elefant_foot_compensation: [0, 1], filament_retraction_length: [0, 10], filament_retraction_speed: [1, 100], nozzle_temperature: [150, 300], nozzle_temperature_initial_layer: [150, 300] };
/** Code, addresses and the shape of the machine are nothing for an assistant: a review could not show what they do. */
const CLOSED = /gcode|machine_start|machine_end|layer_change|time_lapse|change_filament|print_?host|post_process|inherits|printable_area|printable_height|bed_exclude|_notes$|thumbnails|host_type|file_start|wrapping_detection/;
export const mayChange = (key) => Object.hasOwn(S.defs, key) && !CLOSED.test(key) && !S.defs[key].multiline && !/^(points?|points_groups)$/.test(S.defs[key].type);

/** [lowest, highest] of a setting on this printer. */
function range(key) {
  const d = S.defs[key] ?? {}, [low = -Infinity, high = Infinity] = NARROW[key] ?? [d.min, d.max];
  if (/^nozzle_temperature/.test(key)) return [low, Math.max(high, ...numbers(S.cfg.filament?.nozzle_temperature_range_high))]; // some plastics need more
  const nozzle = Math.min(...numbers(S.cfg.printer?.nozzle_diameter), ...numbers(S.es?.printer.nozzles));
  if (!Number.isFinite(nozzle) || !/^(layer_height|initial_layer_print_height)$/.test(key)) return [low, high];
  if (key !== 'layer_height') return [low, nozzle];
  const most = numbers(S.cfg.printer?.max_layer_height);
  return [low, Math.floor(Math.min(nozzle, ...(most.length ? most : [nozzle * 0.75])) * 100 + 1e-6) / 100];
}
/** The value itself, or the nearest one that is allowed; what is no plain number stays. */
export function within(key, value) {
  const text = String(value), n = Number(text.replace(/%$/, ''));
  if (typeof value === 'boolean' || !/^(float|int|percent)/.test(S.defs[key]?.type ?? '') || text === '' || !Number.isFinite(n) || (text.endsWith('%') && !/^percent/.test(S.defs[key].type))) return value;
  const [low, high] = range(key), to = Math.min(high, Math.max(low, n));
  return to === n ? value : text.endsWith('%') ? `${to}%` : to;
}

const ALIAS = { brim_type: { outer: 'outer_only', inner: 'inner_only', auto: 'auto_brim', ears: 'brim_ears', no: 'no_brim', off: 'no_brim', none: 'no_brim', both: 'outer_and_inner' }, support_type: { auto: 'tree(auto)', tree: 'tree(auto)', normal: 'normal(auto)' } };
/** A value from the AI as the engine takes it. Throws what is wrong with it. */
export function readable(key, given) {
  const d = S.defs[key], text = String(given ?? '').trim();
  if (/^bool/.test(d.type)) {
    const on = /^(true|on|yes|1)$/i.test(text), off = /^(false|off|no|0)$/i.test(text);
    if (!on && !off) throw new Error(`${key} is a switch: use "true" or "false".`);
    return on;
  }
  if (/^enum/.test(d.type)) {
    const same = (a) => a?.toLowerCase() === text.toLowerCase(), at = d.labels?.findIndex(same) ?? -1, hit = d.values.find(same) ?? d.values[at] ?? ALIAS[key]?.[text.toLowerCase()];
    if (hit === undefined) throw new Error(`"${text}" is no value of ${key}. Use one of: ${d.values.join(', ')}.`);
    return hit;
  }
  if (!/^(float|int|percent)/.test(d.type)) return text;
  if (text === 'nil' && d.nullable) return text;
  const m = /^(-?\d*\.?\d+)\s*(%)?\s*(mm\/s[²2]?|mm[³3]\/s|mm|°c?|℃|c)?$/i.exec(text);
  if (!m) throw new Error(`${key} takes one number, not "${text}".`);
  if (m[2] && !/percent/.test(d.type)) throw new Error(`${key} takes no percent.`);
  return `${/^int/.test(d.type) ? Math.round(m[1]) : Number(m[1])}${m[2] ?? ''}`;
}
