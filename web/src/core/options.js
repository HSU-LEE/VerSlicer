// Values of settings: how what somebody typed or chose becomes what the engine takes.
import { S, first } from '../state.js';
import { isVector } from '../settings.js';
import { sameValue } from '../words.js';
import { staleAll } from './actions.js';
import { engine } from './engine.js';
import { change } from './queue.js';

/** changes: [{ scope, key, to }]; vector settings get the same value for every nozzle variant. Inside an action only. */
export async function setOptions(changes) {
  const by = {};
  for (const c of changes) (by[c.scope] ??= {})[c.key] = c.to;
  for (const [scope, values] of Object.entries(by)) {
    const plain = {}, single = {};
    for (const [key, to] of Object.entries(values)) {
      const d = S.defs[key], now = S.cfg[scope]?.[key], vector = d && isVector(d);
      let v = to === true ? '1' : to === false ? '0' : String(to);
      if (/^percent/.test(d?.type ?? '') && !v.endsWith('%') && v !== 'nil') v += '%';
      if (!vector) plain[key] = v;
      else if (Array.isArray(now) && now.length > 1 && !(scope === 'printer' && /^machine_max|^machine_min/.test(key))) plain[key] = now.map(() => v);
      else single[key] = v; // the first element: commas in it are data
    }
    const force = Object.keys(S.es?.dirty ?? {}).length > 0;
    if (Object.keys(plain).length) await engine.call('set_options', { scope, values: plain, force });
    if (Object.keys(single).length) await engine.call('set_options', { scope, values: single, index: 0, force });
  }
}

const PLATE_TEMP = { 'Cool Plate': 'cool_plate_temp', 'Engineering Plate': 'eng_plate_temp', 'High Temp Plate': 'hot_plate_temp', 'Textured PEI Plate': 'textured_plate_temp', 'Textured Cool Plate': 'textured_cool_plate_temp', 'Supertack Plate': 'supertack_plate_temp' };
/** Suggested changes as plain values: functions of the present value, twins and "bed" are resolved, what is so already goes. */
export function resolveChanges(list) {
  const out = [];
  for (const c of list) {
    const to = (key) => (typeof c.to === 'function' ? c.to(first(S.cfg[c.scope][key])) : c.to);
    if (c.key === 'bed') {
      const plate = PLATE_TEMP[S.es.bed_type] ?? 'hot_plate_temp';
      for (const key of [plate, `${plate}_initial_layer`]) out.push({ ...c, key, to: to(key) });
      continue;
    }
    if (!(c.key in (S.cfg[c.scope] ?? {}))) continue;
    out.push({ ...c, to: to(c.key) });
    if (c.key === 'nozzle_temperature') out.push({ ...c, key: 'nozzle_temperature_initial_layer', to: to('nozzle_temperature_initial_layer') });
  }
  return out.filter((c) => !sameValue(first(S.cfg[c.scope][c.key]), c.to === true ? '1' : c.to === false ? '0' : c.to));
}

/** What was typed into a number field, inside the limits of the option; null when it is no number. */
export function readValue(def, text) {
  let v = String(text).trim();
  if (v === '' && def.nullable) return 'nil';
  if (!/^(float|int|percent)/.test(def.type)) return v;
  v = v.replace(',', '.');
  if (v !== 'nil' && !/^-?\d*\.?\d+%?$/.test(v)) return null;
  const n = Number.parseFloat(v);
  if (def.min !== undefined && n < def.min) v = String(def.min);
  if (def.max !== undefined && n > def.max && !v.endsWith('%')) v = String(def.max);
  return v;
}

/** Undoable changes of the edited presets. */
export const applyOptions = (changes) => change('Change settings', () => setOptions(changes), { objects: false });
/** A value that is one string whatever it contains (points, lists): the engine takes it apart. */
export const applyWhole = (scope, key, value) => change('Change settings', () => engine.call('set_options', { scope, values: { [key]: value.replace(/\s/g, '') } }).then(() => true));
export const resetOptions = (scope, keys) => change('Reset settings', () => engine.call('reset_options', { scope, keys }).then(() => true), { objects: false });
/** Settings of one object, or of one part of it; null gives a key back to the process preset. */
export const applyToObject = (object, values, volume) => change('Change settings', (now) => {
  for (const [key, v] of Object.entries(values)) if (/^percent/.test(S.defs[key]?.type ?? '') && v !== null && !String(v).endsWith('%')) values[key] = `${v}%`;
  return engine.call('set_object_options', { object: now(object), ...(volume ? { volume: now(volume) } : {}), values }).then(() => true);
}, staleAll([object]));
