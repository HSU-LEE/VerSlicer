// The settings as data: every option of the desktop tabs with its name, found by name, symptom or key; values as people read them.
import { S, first } from './state.js';
import { L, tr } from './i18n.js';
import { SEARCH_WORDS } from './understand.js';

const LIMIT = 90;
let rows = []; // { key, scope, cat, group, label, words }

export function indexSettings() {
  rows = [];
  const seen = new Set();
  const add = (scope, cat, page, group, key, lineLabel) => {
    const d = S.defs[key];
    if (!d || d.scope !== scope || seen.has(key)) return;
    seen.add(key);
    const own = tr(d.label || d.full_label || key), full = tr(d.full_label || d.label || key);
    const label = lineLabel ? `${tr(lineLabel)}${own && tr(lineLabel) !== own ? `, ${own}` : ''}` : (own || full);
    rows.push({ key, scope, cat, page: tr(page), group: tr(group), label, words: `${key} ${key.replaceAll('_', ' ')} ${d.label} ${d.full_label} ${own} ${full} ${tr(group)} ${group} ${lineLabel ?? ''} ${tr(lineLabel ?? '')} ${SEARCH_WORDS[key] ?? ''}`.toLowerCase() });
  };
  for (const [scope, pages] of Object.entries(S.layout)) for (const p of pages) for (const g of p.groups) for (const r of g.rows) for (const k of r.keys)
    add(scope, scope === 'print' ? p.title : scope, p.title, g.title, k, r.label);
  // Options the desktop shows through special widgets still have to be reachable.
  const quiet = /^(compatible_|inherits|printer_settings_id|filament_settings_id|print_settings_id|.*_settings_id|printer_variant|printer_extruder_|print_extruder_|filament_extruder_|filament_self|extruder_variant|different_settings|filament_ids|setting_id|upward_compatible|host_type|print_host|printhost_|bbl_use_printhost|physical_extruder|bed_custom_|default_print_profile|default_filament_profile|printer_model|printer_agent|printer_technology|template_custom)/;
  for (const [key, d] of Object.entries(S.defs)) if (!seen.has(key) && d.scope !== 'project' && !quiet.test(key) && (d.label || d.full_label)) add(d.scope, d.scope === 'print' ? 'Others' : d.scope, 'Others', d.category || 'Others', key);
}

export const labelOf = (key) => rows.find((r) => r.key === key)?.label ?? tr(S.defs[key]?.full_label || S.defs[key]?.label || key);
export const isVector = (d) => /s$/.test(d.type) && d.type !== 'points';

/** Text for a value as people read it: units, translated choices, on/off. */
export function show(key, value) {
  const d = S.defs[key];
  const v = String(first(value) ?? '');
  if (!d) return v;
  if (/^bool/.test(d.type)) return v === '1' || v === 'true' ? L(['켬', 'On']) : L(['끔', 'Off']);
  if (/^enum/.test(d.type)) return tr(d.labels?.[d.values?.indexOf(v)] ?? v);
  if (v === 'nil' || v === '') return L(['비움', 'empty']);
  if (d.multiline) return L(['(코드)', '(code)']);
  const unit = tr(d.unit ?? '').split('\n')[0].replace(/^%$/, '');
  return v.includes('%') || !unit || unit.length > 8 ? v : `${v} ${unit}`;
}

export function search(query, limit = LIMIT) {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  const scored = [];
  for (const r of rows) {
    let score = 0;
    for (const w of words) {
      const label = r.label.toLowerCase();
      const s = r.key === w || label === w ? 100 : label.startsWith(w) ? 40 : label.includes(w) ? 25 : r.key.includes(w.replaceAll(' ', '_')) ? 20 : r.words.includes(w) ? 10
        : w.length > 2 && r.words.includes(w.slice(0, -1)) ? 5 : 0; // Korean endings: "늘어져요" still finds "늘어"
      if (!s) { score = 0; break; }
      score += s;
    }
    if (score) scored.push([score, r]);
  }
  return scored.sort((a, b) => b[0] - a[0]).slice(0, limit).map(([, r]) => r);
}

/** A plain-language card for "what is …?" */
export function explain(query) {
  const hit = search(query, 1)[0];
  if (!hit) return null;
  const d = S.defs[hit.key];
  return { key: hit.key, label: hit.label, text: tr(d.tooltip ?? ''), value: show(hit.key, S.cfg[hit.scope]?.[hit.key]) };
}
