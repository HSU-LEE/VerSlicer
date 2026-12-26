// Where a page of settings reads and writes: the edited preset, or the chosen objects and parts. And what happens when a
// value is changed: the questions of core/config-checks.js one after the other, the silent corrections, then one step.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { sameValue } from '../words.js';
import { emit } from '../core/bus.js';
import { applyChanges, applyToTargets, fill, question, readTyped, resetEntry, setExtruders } from '../core/config-checks.js';
import { corrections, isOn } from '../core/config-rules.js';
import { resetOptions } from '../core/options.js';
import { ask } from '../ui/index.js';

export const APP = 'VerSlicer';
export const caption = (what) => fill(tr(what), APP);
export const isListed = (key) => /s$/.test(S.defs[key]?.type ?? '') && S.defs[key].type !== 'points';
const entry = (v, index) => (Array.isArray(v) ? v[index] ?? v[0] ?? '' : v ?? '');
/** The part of a value a field shows: one entry of a list, all of a list of points or lines. */
export const partOf = (key, value, index = 0) => (S.defs[key]?.type === 'strings' && /^(post_process|compatible_)/.test(key) ? [value ?? []].flat().join('\n') : isListed(key) ? entry(value, index) : Array.isArray(value) ? value.join(', ') : value ?? '');

const extruders = (from = S.cfg) => [from.printer.nozzle_diameter ?? ''].flat().length;
/** The edited preset of a scope: 'print', 'filament' or 'printer'. */
export function presetSource(scope) {
  return {
    tab: scope, scope, preset: true,
    cfg: () => S.cfg[scope] ?? {}, saved: () => S.base[scope] ?? {}, has: (key) => key in (S.cfg[scope] ?? {}) || key === 'extruders_count',
    value: (key, index) => (key === 'extruders_count' ? String(extruders()) : partOf(key, S.cfg[scope][key], index)), mixed: () => false,
    changed(key, index) {
      if (key === 'extruders_count') return extruders() !== extruders(S.base);
      return S.es.dirty[scope].changed.some((k) => k.split('#')[0] === key) && (index === undefined ? !sameValue(S.cfg[scope][key], S.base[scope][key]) : !sameValue(partOf(key, S.cfg[scope][key], index), partOf(key, S.base[scope][key], index)));
    },
    own: () => false,
    // One nozzle for several materials means one extruder (Tab.cpp:4950).
    apply: (changes) => { const semm = changes.find((c) => c.key === 'single_extruder_multi_material'); return semm ? setExtruders(isOn(semm.to) ? 1 : extruders(), changes) : applyChanges(changes); },
    reset: (key, index) => (key === 'extruders_count' ? setExtruders(extruders(S.base)) : isListed(key) && [S.cfg[scope][key]].flat().length > 1 && index !== undefined ? resetEntry(scope, key, index) : resetOptions(scope, [key])),
  };
}

const objectOf = (id) => S.objects.find((o) => o.id === id);
/** The chosen objects, or parts: [{ object, volume }] without copies counted twice. */
export function chosen(tab) {
  const seen = new Set(), out = [];
  for (const s of S.selected) { const id = tab === 'part' ? `${s.object}:${s.volume}` : s.object; if ((tab === 'part' && !s.volume) || seen.has(id) || !objectOf(s.object)) continue; seen.add(id); out.push(tab === 'part' ? { object: s.object, volume: s.volume } : { object: s.object }); }
  return out;
}
/** Settings of objects or parts; what is not set there is the value of the level above. targets(): [{ object, volume }] */
export function modelSource(tab, targets = () => chosen(tab)) {
  const configs = () => targets().map(({ object, volume }) => { const o = objectOf(object), v = volume && o?.volumes.find((x) => x.id === volume); return { own: (volume ? v?.config : o?.config) ?? {}, above: volume ? { ...S.cfg.print, ...o?.config } : S.cfg.print }; });
  const values = (key) => configs().map((c) => c.own[key] ?? c.above[key]);
  const source = {
    tab, scope: 'print', preset: false,
    cfg: () => { const c = configs()[0]; return c ? { ...c.above, ...c.own } : S.cfg.print; }, saved: () => configs()[0]?.above ?? S.cfg.print, has: (key) => key in S.cfg.print,
    value: (key) => (source.mixed(key) ? '' : partOf(key, values(key)[0])), mixed: (key) => { const all = values(key); return all.some((v) => !sameValue(v, all[0])); },
    changed: (key) => configs().some((c) => key in c.own && !sameValue(c.own[key], c.above[key])) || source.mixed(key), own: (key) => configs().some((c) => key in c.own),
    apply: (changes) => applyToTargets(targets(), Object.fromEntries(changes.map((c) => [c.key, c.to]))),
    reset: (key) => applyToTargets(targets(), { [key]: null }),
  };
  return source;
}

/** A dialog that opens while Enter is still going down would be answered by it. */
const askSoon = async (options) => { await new Promise((r) => { setTimeout(r); }); return ask(options); };
/** Shows a question or an error; the answer is the id of the button, 'no' for a closed question. */
async function say({ title, text, buttons }) {
  const answer = await askSoon({ icon: 'warning', title: title || caption('%s info'), text, buttons });
  return buttons.length > 1 && answer === 'cancel' ? 'no' : buttons.length === 1 ? 'ok' : answer;
}
export const tellError = (text) => askSoon({ icon: 'error', title: caption('%s error'), text });

/** Changes a setting and what follows from it. to: text for the engine. Resolves when it is done; fields read their value again on 'job'. */
export async function commit(source, key, to, index = 0) {
  const before = source.cfg(), was = before[key], cfg = { ...before }, changes = new Map(), asked = new Set(), more = { index, tab: source.tab };
  const put = (c) => {
    if (!(c.key in cfg) || !source.has(c.key)) return;
    const now = cfg[c.key], at = c.index ?? index;
    cfg[c.key] = Array.isArray(c.to) ? c.to : isListed(c.key) && Array.isArray(now) ? (c.all ? now.map(() => c.to) : now.map((v, i) => (i === at ? c.to : v))) : c.to;
    changes.set(c.key, { ...c, scope: source.preset ? c.scope : 'print', index: at });
  };
  put({ scope: source.scope, key, to, index });
  const correct = () => { if (source.scope === 'printer') more.printer = cfg; for (const c of corrections(key, cfg, more)) put(c); };
  correct();
  for (let q = question(key, cfg, partOf(key, was, index), asked, more); q; q = question(key, cfg, partOf(key, was, index), asked, more)) {
    for (const c of q[await say(q)] ?? []) put(c);
    correct();
  }
  const real = [...changes.values()].filter((c) => !sameValue(partOf(c.key, cfg[c.key], c.index), partOf(c.key, before[c.key], c.index)) || (!source.preset && c.key === key));
  const done = real.length ? await source.apply(real) : true;
  emit('settings', { key }); // also when nothing came of it: the field still shows what was typed
  return done;
}

/** What was typed into a field: read, complained about, taken. Answers the text the field should show, or null: as before. */
export async function commitTyped(source, key, text, index) {
  let got = readTyped(key, text);
  if (got.ask) got = { value: await askSoon({ icon: 'warning', title: `${tr('Parameter validation')}: ${key}`, text: got.ask, buttons: ['yes', 'no'] }) === 'yes' ? got.yes : got.no };
  if (got.error) await tellError(got.error);
  if (got.value === undefined) { emit('settings', { key }); return; }
  await commit(source, key, got.value, index);
}
