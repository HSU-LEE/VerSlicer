// "Transfer or discard changes": what happens to changed settings when another preset is chosen (03 §11.3, UnsavedChangesDialog.cpp).
import { S, first } from '../state.js';
import { tr } from '../i18n.js';
import { sameValue } from '../words.js';
import { fill } from '../core/config-checks.js';
import { profileValue } from '../core/presets.js';
import { save } from '../settings/preset-bar.js';
import { nameOf, showValue } from '../settings/field.js';
import { el, link, openDialog, tooltip } from '../ui/index.js';

/** The page and group of every setting of a scope: key -> { page, group } in English */
export function places(scope) {
  const out = {};
  for (const p of S.pages) if (p.tab === scope) for (const g of p.groups) for (const l of g.lines) for (const k of l.options ?? []) out[k] ??= { page: p.page, icon: p.icon, group: g.title };
  return out;
}
/** Changed settings in the order of the table: pages by name, in them groups by name. rows: [{ key, … }] → [{ title, icon, groups: [{ title, rows }] }]
 *  sorted: false keeps the order in which the settings come */
export function arrange(rows, where, sorted = true) {
  const pages = new Map();
  for (const r of rows) {
    const at = where[r.key] ?? { page: 'Others', group: 'Others', icon: '' };
    if (!pages.has(at.page)) pages.set(at.page, { title: tr(at.page), icon: at.icon, groups: new Map() });
    const { groups } = pages.get(at.page);
    if (!groups.has(at.group)) groups.set(at.group, { title: tr(at.group), rows: [] });
    groups.get(at.group).rows.push(r);
  }
  const byTitle = (a, b) => (sorted ? a.title.localeCompare(b.title) : 0);
  return [...pages.values()].sort(byTitle).map((p) => ({ ...p, groups: [...p.groups.values()].sort(byTitle) }));
}
const differs = (a, b) => (Array.isArray(a) && Array.isArray(b) ? Math.max(0, a.findIndex((v, i) => !sameValue(v, b[i]))) : 0);
/** The table: settings, old value, new value. */
export function changeTable(scope, changed) {
  const old = S.base[scope], now = S.cfg[scope], cell = (text) => { const node = el('span', { role: 'cell' }, text); return tooltip(node, () => (node.scrollWidth > node.clientWidth || text.includes('\n') ? text : '')); };
  const rows = changed.filter((k) => k in now).map((key) => { const at = differs(now[key], old[key]); return { key, name: nameOf(key, true), old: showValue(key, old[key], at), now: showValue(key, now[key], at) }; });
  return el('div', { class: 'vs-dlg-changes', role: 'table', tabindex: '0', 'aria-label': tr('Transfer or discard changes') },
    el('div', { class: 'vs-dlg-changes-head', role: 'row' }, ['Settings', 'Old Value', 'New Value'].map((s) => el('span', { role: 'columnheader' }, tr(s)))),
    el('div', { class: 'vs-dlg-changes-body' }, arrange(rows, places(scope)).map((p) => [el('div', { class: 'vs-dlg-changes-page' }, p.title), p.groups.map((g) => [el('div', { class: 'vs-dlg-changes-group' }, g.title), g.rows.map((r) => el('div', { class: 'vs-dlg-changes-row', role: 'row', data: { key: r.key } }, cell(r.name), cell(r.old), cell(r.now)))])])));
}

/** Answers the question 'unsaved' of leaving() in core/presets.js: 'transfer', 'discard' or 'cancel'. changed: the keys;
 *  transfer: whether they can go along. "Save" saves by itself and then answers 'discard'. */
export async function open({ scope, preset, next, changed, transfer }) {
  const kind = (name) => (name === preset ? first(S.cfg.filament.filament_type) : first(profileValue('filament', name, 'filament_type')));
  const along = transfer && scope !== 'printer' && !(scope === 'filament' && next && kind(next) !== kind(preset)), into = next || tr('the new profile');
  const text = fill(tr('You have changed some settings of preset "%1%".'), preset) + tr(along ? '\nYou can save or discard the preset values you have modified, or choose to transfer the values you have modified to the new preset.' : '\nYou can save or discard the preset values you have modified.');
  let dialog = null;
  const buttons = [
    ...(along ? [{ id: 'transfer', label: tr('Transfer'), style: 'confirm', title: fill(tr('All "New Value" settings modified in\n"%1%"\nwill be transferred to\n"%2%".'), preset, into) }] : []),
    { id: 'discard', label: tr('Discard'), style: 'regular', title: fill(tr('Switch to\n"%1%"\ndiscarding any changes made in\n"%2%".'), into, preset) },
    { id: 'save', label: tr('Save'), style: 'regular', title: fill(tr('All "New Value" settings are saved in\n"%1%"\nand "%2%" will open without any changes.'), preset, into), onClick: () => { save(scope).then((done) => { if (done) dialog.close('save'); }); return false; } },
  ];
  dialog = openDialog({ title: tr('Transfer or discard changes'), body: [el('p', { class: 'vs-dlg-unsaved-text' }, text), changeTable(scope, changed)], width: 530, className: 'vs-dlg-unsaved', buttons, primary: along ? 'transfer' : 'discard', focus: undefined,
    extra: link({ label: tr('Help'), href: 'https://www.orcaslicer.com/wiki/transfer_discard_changes' }) });
  (dialog.buttons.transfer ?? dialog.buttons.discard).focus();
  const result = await dialog.closed;
  return result === 'save' ? 'discard' : result;
}
