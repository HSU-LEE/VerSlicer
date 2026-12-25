// The "all settings" drawer: every option of the desktop tabs, searchable by name, symptom or key.
import { $, S, esc, first, patch } from './state.js';
import { L, lang, t, tr } from './i18n.js';
import { SEARCH_WORDS } from './understand.js';
import { sameValue } from './words.js';

const CATS = [['Quality', ['품질', 'Quality']], ['Strength', ['강도', 'Strength']], ['Speed', ['속도', 'Speed']], ['Support', ['서포트', 'Support']], ['Multimaterial', ['다중 재료', 'Multi']], ['Others', ['기타', 'Others']], ['filament', ['필라멘트', 'Filament']], ['printer', ['프린터', 'Printer']]];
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
export const catOf = (key) => rows.find((r) => r.key === key)?.cat ?? '';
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

const target = () => (S.scope === 'object' ? S.objects.find((o) => o.id === S.selected?.[0]?.object) : null);
const valueOf = (r) => { const o = target(); if (o && r.scope === 'print' && r.key in o.config) return o.config[r.key]; return S.cfg[r.scope][r.key]; };
export const changed = (r) => { const o = target(); if (o) return r.scope === 'print' && r.key in o.config; return !sameValue(S.cfg[r.scope][r.key], S.base[r.scope][r.key]); };
export const changedRows = () => rows.filter((r) => r.key in S.cfg[r.scope] && !sameValue(S.cfg[r.scope][r.key], S.base[r.scope][r.key]));

function field(r) {
  const d = S.defs[r.key], raw = valueOf(r), id = `o-${r.key}`, data = `id="${id}" data-key="${r.key}" data-scope="${r.scope}"`;
  const v = String(first(raw) ?? '');
  if (/^bool/.test(d.type) && !d.nullable) return `<input class="toggle" type="checkbox" role="switch" ${data} ${v === '1' ? 'checked' : ''}>`;
  if (/^bool/.test(d.type)) return `<div class="field"><select ${data}><option value="nil" ${v === 'nil' ? 'selected' : ''}>${t('inherit')}</option><option value="1" ${v === '1' ? 'selected' : ''}>${L(['켬', 'On'])}</option><option value="0" ${v === '0' ? 'selected' : ''}>${L(['끔', 'Off'])}</option></select></div>`;
  if (/^enum/.test(d.type)) return `<div class="field"><select ${data}>${d.nullable ? `<option value="nil" ${v === 'nil' ? 'selected' : ''}>${t('inherit')}</option>` : ''}${(d.values ?? []).map((x, i) => `<option value="${esc(x)}" ${x === v ? 'selected' : ''}>${esc(tr(d.labels?.[i] ?? x))}</option>`).join('')}</select></div>`;
  if (d.multiline || d.code) return `<textarea class="code" rows="5" spellcheck="false" ${data}>${esc(v)}</textarea>`;
  if (d.color) return `<div class="field"><input type="color" ${data} value="${/^#[0-9a-f]{6}/i.test(v) ? v.slice(0, 7) : '#ffffff'}"></div>`;
  const whole = /^point/.test(d.type) || d.one_string;
  const percent = /^percent/.test(d.type), text = whole && Array.isArray(raw) ? raw.join(d.type === 'points_groups' ? '#' : ', ') : percent ? v.replace('%', '') : v;
  const unit = percent ? '%' : tr(d.unit ?? '').split('\n')[0];
  const numeric = /^(float|int|percent)/.test(d.type);
  return `<div class="field"><input ${data} ${numeric ? 'inputmode="decimal"' : ''} ${whole ? 'data-whole' : ''} autocomplete="off" value="${esc(text === 'nil' ? '' : text)}" ${d.nullable ? `placeholder="${t('inherit')}"` : ''} ${d.readonly ? 'readonly' : ''}>${unit && unit.length < 9 && !(d.type.startsWith('float_or') || d.type.startsWith('floats_or')) ? `<span>${esc(unit)}</span>` : ''}</div>`;
}

export function renderSettings() {
  const box = $('#settings');
  box.hidden = S.panel !== 'settings';
  if (box.hidden) return;
  const usable = (r) => r.key in (S.cfg[r.scope] ?? {});
  const count = (c) => rows.filter((r) => r.cat === c && usable(r)).length;
  $('#cats').innerHTML = CATS.map(([id, name]) => `<button type="button" data-cat="${id}" aria-pressed="${S.cat === id}">${L(name)}<small>${count(id)}</small></button>`).join('');
  const one = S.selected?.length === 1 && S.objects.find((o) => o.id === S.selected[0].object);
  $('#scope').hidden = !one;
  if (!one) S.scope = 'all';
  else $('#scope').innerHTML = `<div class="seg" role="group"><button type="button" data-setscope="all" aria-pressed="${S.scope === 'all'}">${t('forAll')}</button><button type="button" data-setscope="object" aria-pressed="${S.scope === 'object'}">${t('forThis')}</button></div>${S.scope === 'object' ? `<small>${t('forThisHint', { n: esc(one.name) })}</small>` : ''}`;
  const q = S.query.trim();
  let list = q ? search(q, 500) : rows.filter((r) => !S.cat || r.cat === S.cat);
  list = list.filter((r) => usable(r) && (S.scope !== 'object' || r.scope === 'print') && (!S.onlyChanged || changed(r)));
  const total = list.length;
  if (!S.showAll) list = list.slice(0, LIMIT);
  $('#hits').textContent = total > list.length ? t('hitsMore', { n: total, m: list.length }) : t('hits', { n: total });
  let last = '';
  patch($('#opts'), list.map((r) => {
    const ch = changed(r), d = S.defs[r.key], g = `${r.scope === 'print' ? r.page : L(CATS.find((c) => c[0] === r.scope)[1])}, ${r.group || r.page}`;
    const head = g === last ? '' : `<h3>${esc(g)}</h3>`;
    last = g;
    const tip = tr(d.tooltip ?? ''), wide = d.multiline || d.code;
    return `${head}<div class="opt${ch ? ' is-changed' : ''}${wide ? ' is-wide' : ''}"><div><label for="o-${r.key}">${esc(r.label)}</label>${tip ? `<button type="button" class="why" data-why="${r.key}" aria-expanded="false" aria-label="${esc(r.label)} ${t('explain')}">?</button>` : ''}${ch ? `<br><button type="button" class="btn-text" data-reset="${r.key}" data-scope="${r.scope}">${t('reset', { v: esc(show(r.key, S.base[r.scope][r.key])) })}</button>` : `<small>${r.key}</small>`}</div>${field(r)}</div>`;
  }).join('') + (total > list.length ? `<button type="button" class="btn more-rows" data-showall>${t('hits', { n: total })}</button>` : '')
    || `<div class="no-hit"><p>${t('noHit')}</p>${q ? `<button type="button" class="btn" data-askq>${t('askInstead', { q: esc(q) })}</button>` : ''}</div>`);
  const dirty = changedRows().length;
  $('#setFoot').innerHTML = dirty ? `<button type="button" class="btn" data-resetall>${t('resetAll')}</button><button type="button" class="btn" data-savepreset>${t('savePreset')}</button>` : '';
  $('#setFoot').hidden = !dirty;
}

/** A plain-language card for "what is …?" */
export function explain(query) {
  const hit = search(query, 1)[0];
  if (!hit) return null;
  const d = S.defs[hit.key];
  return { key: hit.key, label: hit.label, text: tr(d.tooltip ?? ''), value: show(hit.key, S.cfg[hit.scope]?.[hit.key]) };
}
export { lang };
