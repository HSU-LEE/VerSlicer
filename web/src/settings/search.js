// "Search in preset", 380 x 400, fuzzy (03 §12). It lies over the preset bar and brings its own field, as in the program.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { el, focus, popup } from '../ui/index.js';
import { fuzzy } from './fuzzy.js';
import { defOf, nameOf } from './field.js';
import { inMode, pagesOf, reveal } from './pages.js';

/** Every setting of a scope that the mode shows: [{ key, extruder, english, label, group, page, both }], sorted by the English name.
 *  both: the same group and name stand on two pages. */
export function entries(scope) {
  const all = new Map();
  for (const { page, extruder, title } of pagesOf(scope)) for (const g of page.groups) for (const l of g.lines) for (const key of l.options ?? []) {
    if (!(key in S.defs) || !inMode(key) || !g.title) continue;
    // The program loses these: their names carry the number of a list entry that its search does not know.
    if (l.index === 'variant' || /^(bed_exclude_area|nozzle_type|extruder_printable_area)$/.test(key)) continue;
    const d = defOf(key), english = d.full_label || d.label;
    if (english) all.set(`${key}#${extruder}`, { key, extruder, english, label: nameOf(key, true), group: tr(g.title), page: title, both: false });
  }
  const list = [...all.values()].sort((a, b) => (a.english < b.english ? -1 : a.english > b.english ? 1 : a.key < b.key ? -1 : 1));
  for (const [i, e] of list.entries()) { const last = list[i - 1]; if (last && last.english === e.english && last.group === e.group && last.page !== e.page) last.both = e.both = true; }
  return list;
}
/** "Group : Name". The program leaves the sign out after a word of one letter, in its results after two (Search.cpp get_label). */
export function textOf(e, full) {
  let out = '', last = null;
  for (const s of [e.both ? e.page : null, e.group, e.label]) if (s !== null && s !== last) { if (out.length + (full ? 1 : 0) > 2) out += ' : '; out += s; last = s; }
  return out;
}
/** The rows for what is typed: [{ entry, text, at }], the best first. */
export function find(list, typed) {
  const wanted = typed.trimStart();
  if (!wanted) return list.map((entry) => ({ entry, text: textOf(entry, true), at: [] }));
  return list.map((entry) => { const text = textOf(entry, false); return { entry, text, ...(fuzzy(wanted, text) ?? { score: -Infinity, at: [] }) }; }).filter((r) => r.score > 90).sort((a, b) => b.score - a.score);
}
const marked = (text, at) => { const hits = new Set(at), out = []; for (const [i, c] of [...text].entries()) { const bold = hits.has(i), last = out.at(-1); if (last && last.bold === bold) last.text += c; else out.push({ bold, text: c }); } return out.map((p) => (p.bold ? el('b', {}, p.text) : p.text)); };

/** Opens over the row of the preset; scope: 'print', 'filament' or 'printer' */
export function openSearch(anchor, scope) {
  const list = entries(scope), rows = el('div', { class: 'vs-set-hits', role: 'listbox', 'aria-label': tr('Search in preset') }), field = el('input', { type: 'text', class: 'vs-set-search-field', role: 'combobox', 'aria-expanded': 'true', 'aria-label': tr('Search in preset'), autocomplete: 'off', spellcheck: 'false' });
  const r = anchor.getBoundingClientRect(), box = el('div', { class: 'vs-set-search' }, el('div', { class: 'vs-set-search-box' }, field), rows);
  const handle = popup(box, { at: { x: r.left, y: r.top }, keep: null, onClose: () => anchor.classList.remove('vs-set-searching') });
  anchor.classList.add('vs-set-searching');
  let shown = [], active = -1;
  const go = (n) => { rows.children[active]?.classList.remove('vs-active'); active = n; const row = rows.children[n]; row?.classList.add('vs-active'); row?.scrollIntoView({ block: 'nearest' }); };
  const pick = (hit) => { handle.close(); reveal(scope, hit.entry.key, hit.entry.extruder); };
  function draw() {
    shown = find(list, field.value); active = -1;
    rows.replaceChildren(...shown.map((hit) => el('div', { class: 'vs-set-hit', role: 'option', data: { key: hit.entry.key }, onclick: () => pick(hit) }, marked(hit.text, hit.at))));
    rows.scrollTop = 0;
  }
  field.addEventListener('input', draw);
  // Not in the program, which has no keys here; nothing is lost by them.
  field.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    const by = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (by) { e.preventDefault(); if (shown.length) go(Math.max(0, Math.min(shown.length - 1, active + by))); } else if (e.key === 'Enter' && shown.length) { e.preventDefault(); pick(shown[Math.max(active, 0)]); }
    e.stopPropagation();
  });
  draw();
  focus(field);
  return handle;
}
