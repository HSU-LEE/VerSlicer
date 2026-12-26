// Compare presets: printer, filament and process side by side, and values from the left into the right (03 §11.4, DiffPresetDialog).
// The values come from the profiles the page already holds: the engine tells only those of the chosen presets.
import { S, first } from '../state.js';
import { tr } from '../i18n.js';
import { sameValue } from '../words.js';
import { applyChanges } from '../core/config-checks.js';
import { changePrinter, chooseFilament, chooseProcess, offered, profileValue } from '../core/presets.js';
import { on } from '../core/bus.js';
import { button, checkBox, comboBox, el, icon, iconButton, openDialog, setIcon, tooltip } from '../ui/index.js';
import { isListed } from '../settings/commit.js';
import { nameOf, showValue } from '../settings/field.js';
import { editedName, presetItems } from '../settings/preset-bar.js';
import { arrange, places } from './unsaved.js';

const SCOPES = ['printer', 'filament', 'print'], TYPE = { printer: 'machine', filament: 'filament', print: 'process' }, ICON = { printer: 'printer', filament: 'spool', print: 'cog' };
// Profiles are files of many years: what PrintConfigDef::handle_legacy makes of old names and values.
const OLD_NAME = { wall_sequence: 'wall_infill_order', chamber_temperature: 'chamber_temperatures', solid_infill_rotate_template: 'rotate_solid_infill_direction', wipe_tower_filament: 'wipe_tower_extruder', extruder_clearance_radius: 'extruder_clearance_max_radius', machine_tool_change_time: 'machine_switch_extruder_time', infill_anchor: 'sparse_infill_anchor', thumbnails: 'thumbnail_size' };
const NO_PERCENT = /^(initial_layer_print_height|(initial_layer|internal_solid_infill|top_surface|support_interface|outer_wall)_speed|support_object_xy_distance)$/;
const OLD_VALUE = { ensure_vertical_shell_thickness: { 1: 'ensure_all', 0: 'ensure_moderate' }, wall_direction: { auto: 'ccw' }, enable_power_loss_recovery: { 1: 'enable', 0: 'disable' }, draft_shield: { limited: 'disabled' }, solid_infill_rotate_template: { 1: '0,90' },
  wall_sequence: { 'inner wall/outer wall/infill': 'inner wall/outer wall', 'infill/inner wall/outer wall': 'inner wall/outer wall', 'outer wall/inner wall/infill': 'outer wall/inner wall', 'infill/outer wall/inner wall': 'outer wall/inner wall', 'inner-outer-inner wall/infill': 'inner-outer-inner wall' } };
function written(type, name, key) {
  const old = OLD_NAME[key];
  let v = profileValue(type, name, key) ?? (old ? profileValue(type, name, old) : null);
  // An absolute value now: what is written as a percentage does not count, the preset above says it.
  for (let n = 0; NO_PERCENT.test(key) && String(v).includes('%') && n < 20; n++) { name = first(profileValue(type, name, 'inherits')); v = name ? profileValue(type, name, key) : null; }
  return v;
}
/** One value of a profile as the engine writes it. */
function modern(key, d, value) {
  const v = String(value);
  if (v === 'zig-zag' && /_pattern$/.test(key)) return 'rectilinear';
  if (/^percents?$/.test(d.type)) return /^-?[\d.]+$/.test(v) ? `${v}%` : v;
  if (d.type === 'point') return v.replace('x', ',');
  return OLD_VALUE[key]?.[v] ?? v;
}
/** The value of a setting in any preset, in the form the engine uses. */
export function presetValue(scope, name, key) {
  const d = S.defs[key], found = written(TYPE[scope], name, key), list = /s$/.test(d.type);
  if (found === null) return scope === 'filament' && places(scope)[key]?.page === 'Setting Overrides' ? ['nil'] : list || !Array.isArray(d.default) ? d.default : d.default[0] ?? '';
  const all = [found].flat().map((v) => modern(key, d, v));
  if (key === 'thumbnails') return all.join(',').split(',').map((v) => v.trim()).filter(Boolean).map((v) => (v.includes('/') ? v : `${v}/PNG`)).join(', ');
  return list ? all : d.type === 'string' ? all.join(', ') : all[0] ?? '';
}
const alike = (a, b) => (Array.isArray(a) && Array.isArray(b) ? Array.from({ length: Math.max(a.length, b.length) }).every((_, i) => sameValue(a[i] ?? a[0], b[i] ?? b[0])) : sameValue(a, b));
/** A list with one value for each nozzle or kind of nozzle gets as many as the preset it goes into has: that one can be of another printer. */
export const fitted = (key, value, now) => (Array.isArray(value) && Array.isArray(now) && isListed(key) ? now.map((_, i) => value[i] ?? value[0]) : value);
/** [{ key, name, left, right, value }] for all settings on a page that are not alike */
export function differences(scope, left, right) {
  if (left === right) return [];
  const out = [];
  for (const key of Object.keys(places(scope)).sort()) {
    if (!(key in S.defs) || /^compatible_/.test(key)) continue;
    const a = presetValue(scope, left, key), b = presetValue(scope, right, key);
    if (alike(a, b)) continue;
    const at = Array.isArray(a) && Array.isArray(b) ? Math.max(0, a.findIndex((v, i) => !sameValue(v, b[i] ?? b[0]))) : 0;
    out.push({ key, name: nameOf(key, true), left: showValue(key, a, at), right: showValue(key, b, at), value: a });
  }
  return out;
}

let shown = null;
export function open() {
  if (shown || !S.printerReady) return shown;
  const names = Object.fromEntries(SCOPES.map((s) => [s, { left: editedName(s), right: editedName(s) }])), ticked = new Set(), folded = new Set();
  let everything = false, moving = false;
  const items = (scope) => {
    if (!everything) return presetItems(scope).map((i) => (i.value ? { ...i, label: i.value } : i));
    const row = (p) => ({ value: p.name, label: p.name }), sort = (list) => list.sort((a, b) => a.name.localeCompare(b.name)).map(row), own = sort(S.presets[scope].filter((p) => p.user)), all = sort(S.presets[scope].filter((p) => !p.user));
    return [...(own.length ? [{ split: true, label: tr('User presets') }, ...own] : []), { split: true, label: tr('System presets') }, ...all];
  };
  const table = el('div', { class: 'vs-dlg-diff', role: 'treegrid', tabindex: '0', 'aria-label': tr('Compare presets') }), note = el('div', { class: 'vs-dlg-diff-note' });
  const rows = SCOPES.map((scope) => {
    const combo = (side) => comboBox({ items: () => items(scope), value: names[scope][side], width: 350, label: tr(side === 'left' ? 'Left Preset Value' : 'Right Preset Value'), onChange: (name) => { names[scope][side] = name; draw(); } });
    const left = combo('left'), right = combo('right'), same = iconButton({ icon: 'equal', name: '=', onClick: () => { names[scope].right = right.value = names[scope].left; draw(); } });
    return { scope, left, right, same, node: el('div', { class: 'vs-dlg-diff-pair' }, left, same, right) };
  });
  const move = checkBox({ label: tr('Transfer values from left to right'), title: tr('If enabled, this dialog can be used for transfer selected values from left to right preset.'), onChange: (on) => { moving = on; if (on) for (const s of SCOPES) for (const d of found[s]) ticked.add(`${s}/${d.key}`); draw(); } });
  const all = checkBox({ label: tr('Show all presets (including incompatible)'), onChange: (on) => { everything = on; for (const r of rows) { r.left.items = r.left.items; r.right.items = r.right.items; } } });
  const go = button({ label: 'Transfer', /* the program does not translate it here */ type: 'choice', style: 'confirm', onClick: transfer }), stop = button({ label: tr('Cancel'), type: 'choice', onClick: () => dialog.close() });
  const foot = el('div', { class: 'vs-dlg-diff-foot' }, move, el('span', { class: 'vs-stretch' }), go, stop);
  let found = {};

  /** Values can only go into a preset that is chosen or can be chosen without losing changes. */
  const blocked = () => SCOPES.some((s) => found[s].some((d) => ticked.has(`${s}/${d.key}`)) && S.es.dirty[s].changed.length && names[s].right !== editedName(s));
  function draw() {
    found = Object.fromEntries(SCOPES.map((s) => [s, differences(s, names[s].left, names[s].right)]));
    const keys = SCOPES.flatMap((s) => found[s].map((d) => `${s}/${d.key}`));
    for (const k of [...ticked]) if (!keys.includes(k)) ticked.delete(k);
    for (const r of rows) setIcon(r.same.firstChild, names[r.scope].left === names[r.scope].right || !found[r.scope].length ? 'equal' : 'not_equal');
    const top = table.scrollTop;
    table.replaceChildren(head(), ...SCOPES.flatMap((s) => (found[s].length ? section(s) : [])));
    table.scrollTop = top;
    table.hidden = foot.hidden = !keys.length;
    table.classList.toggle('vs-dlg-diff-moving', moving);
    go.hidden = stop.hidden = !moving;
    tick();
  }
  function tick() {
    const no = blocked();
    go.disabled = !ticked.size || no;
    note.textContent = moving && no ? tr('You can only transfer to current active profile because it has been modified.') : '';
    for (const box of table.querySelectorAll('.vs-check')) { const keys = box.keys, n = keys.filter((k) => ticked.has(k)).length; box.checked = n === keys.length; box.half = n > 0 && n < keys.length; }
  }
  const head = () => el('div', { class: 'vs-dlg-diff-head', role: 'row' }, moving ? el('span', { role: 'columnheader' }, '✔') : null, el('span', { role: 'columnheader' }), el('span', { role: 'columnheader' }, tr('Left Preset Value')), el('span', { role: 'columnheader' }, tr('Right Preset Value')));
  /** One row. keys: the settings below it. */
  function line(id, level, text, { picture, keys, left, right, bold = true, folds = true }) {
    const shut = folded.has(id), box = moving ? checkBox({ name: text, onChange: (on) => { for (const k of keys) if (on) ticked.add(k); else ticked.delete(k); tick(); } }) : null;
    if (box) box.keys = keys;
    const fold = folds ? el('span', { class: `vs-dlg-diff-fold ${shut ? 'vs-closed' : ''}`.trim(), 'aria-hidden': 'true' }) : null, words = el('span', { class: 'vs-dlg-diff-text' }, text), at = { paddingLeft: `${4 + (level - 1) * 18}px` };
    const cell = (value, mark) => { const node = el('span', { role: 'gridcell', class: mark ? 'vs-changed' : '' }, value ?? ''); return tooltip(node, () => (value && (node.scrollWidth > node.clientWidth || value.includes('\n')) ? value : '')); };
    return el('div', { class: `vs-dlg-diff-row ${bold ? 'vs-bold' : ''}`.trim(), role: 'row', 'aria-level': level, 'aria-expanded': folds ? String(!shut) : undefined, data: { id }, onclick: (e) => { if (folds && !e.target.closest('label')) { if (shut) folded.delete(id); else folded.add(id); draw(); } } },
      moving ? el('span', { class: 'vs-dlg-diff-tick', role: 'gridcell', style: at }, fold, box) : null, el('span', { role: 'gridcell', class: 'vs-dlg-diff-name', style: moving ? { paddingLeft: '2px' } : at }, moving ? null : fold, picture ? icon(picture, 16) : null, words), cell(left), cell(right, true));
  }
  function section(scope) {
    const list = found[scope], key = (d) => `${scope}/${d.key}`, out = [line(scope, 1, `"${names[scope].left}" vs "${names[scope].right}"`, { picture: ICON[scope], keys: list.map(key) })];
    if (folded.has(scope)) return out;
    for (const p of arrange(list, places(scope), false)) {
      const id = `${scope}/${p.title}`, inside = p.groups.flatMap((g) => g.rows);
      out.push(line(id, 2, p.title, { picture: p.icon, keys: inside.map(key) }));
      if (!folded.has(id)) for (const g of p.groups) {
        out.push(line(`${id}/${g.title}`, 3, g.title, { picture: 'node_dot', keys: g.rows.map(key) }));
        if (!folded.has(`${id}/${g.title}`)) for (const d of g.rows) out.push(line(key(d), 5, d.name, { keys: [key(d)], left: d.left, right: d.right, bold: false, folds: false }));
      }
    }
    return out;
  }
  async function transfer() {
    const jobs = SCOPES.map((scope) => ({ scope, name: names[scope].right, list: found[scope].filter((d) => ticked.has(`${scope}/${d.key}`)) })).filter((j) => j.list.length);
    dialog.close('transfer');
    for (const { scope, name, list } of jobs) {
      const values = Object.fromEntries(list.map((d) => [d.key, d.value]));
      let ok = true, set = name === editedName(scope);
      if (!set && scope === 'print') ok = await chooseProcess(name, values);
      else if (!set && scope === 'filament') { ok = await chooseFilament(S.slot, name, {}); set = true; }
      else if (!set) { const p = offered().find((x) => x.variants.some((v) => v.preset === name)); ok = p && await changePrinter({ vendor: p.vendor, model: p.model, preset: name }); set = true; }
      if (ok && set) await applyChanges(list.map((d) => ({ scope, key: d.key, to: fitted(d.key, d.value, S.cfg[scope][d.key]) })));
    }
  }
  const dialog = shown = openDialog({ title: tr('Compare presets'), modal: false, resizable: true, width: 748, padding: false, className: 'vs-dlg-compare', body: el('div', { class: 'vs-dlg-diff-body' }, el('div', { class: 'vs-dlg-diff-title' }, tr('Select presets to compare')), rows.map((r) => r.node), all, table, note, foot), onClose: () => { shown = null; off(); } });
  const off = on('job', ({ what }) => { if (what.includes('presets') || what.includes('config')) draw(); });
  draw();
  return dialog;
}
