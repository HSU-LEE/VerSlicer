// Edit Custom G-code: the code at the right, the tree of placeholders at the left (03 §11.1, EditGCodeDialog.cpp).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { fetchJson } from '../core/engine.js';
import { fill } from '../core/config-checks.js';
import { el, iconButton, openDialog, textArea, textInput, tree } from '../ui/index.js';

const TYPES = { float: 'float', int: 'integer', string: 'string', percent: 'percent', float_or_percent: 'float or percent', point: 'point', bool: 'bool', enum: 'enum' };
/** 'coFloats', 'floats_or_percents', 'enum' → ['float', true] … */
export function typeOf(raw = '') {
  const type = raw.startsWith('co') ? raw.slice(2).replace(/(?!^)([A-Z])/g, '_$1').toLowerCase() : raw, many = type !== 'points' || raw === 'coPoints' ? /s$/.test(type) || type === 'floats_or_percents' : true;
  const one = type.replace('floats_or_percents', 'float_or_percent').replace(/s$/, '');
  return [TYPES[one] ?? 'undef', many];
}
/** The tree: [{ id, title, icon, items: [{ key, def }], groups: [...] }], in the order of the program. */
export function placeholderTree(p, gcodeKey, { pages = S.pages, defs = S.defs, scopes = S.cfg } = {}) {
  const some = (from) => Object.entries(from).map(([key, def]) => ({ key, def })), group = (id, title, icon, items, groups = []) => ({ id, title, icon, items, groups });
  const names = p.specific_by_gcode[gcodeKey] ?? [], preset = (scope, title, icon) => {
    const inside = pages.filter((x) => x.tab === scope), seen = new Set(), own = new Set(Object.keys(scopes[scope] ?? {})), rows = (keys) => keys.sort().map((key) => ({ key, def: defs[key] }));
    const groups = inside.map((page) => group(`${scope}/${page.page}`, tr(page.page), page.icon, rows([...new Set(page.groups.flatMap((g) => g.lines.flatMap((l) => l.options ?? [])))].filter((k) => own.has(k) && !seen.has(k) && seen.add(k))))).filter((g) => g.items.length);
    return group(scope, title, icon, rows([...own].filter((k) => !seen.has(k) && defs[k])), groups);
  };
  return [
    group('global', tr('[Global] Slicing State'), 'custom-gcode_slicing-state_global', [], [group('ro', tr('Read Only'), 'lock_closed', some(p.ro)), group('rw', tr('Read Write'), 'lock_open', some(p.rw))]),
    group('state', tr('Slicing State'), 'custom-gcode_slicing-state', some(p.slicing_state)), group('stats', tr('Print Statistics'), 'custom-gcode_stats', some(p.statistics)),
    group('objects', tr('Objects Info'), 'custom-gcode_object-info', some(p.objects)), group('dimensions', tr('Dimensions'), 'custom-gcode_measure', some(p.dimensions)),
    group('temperatures', tr('Temperatures'), 'custom-gcode_temperature', some(p.temperatures)), group('timestamps', tr('Timestamps'), 'custom-gcode_time', some(p.timestamps)),
    ...(names.length ? [{ ...group('specific', fill(tr('Specific for %1%'), gcodeKey), 'custom-gcode_gcode', names.filter((k) => p.specific[k]).map((key) => ({ key, def: p.specific[key] }))), open: true }] : []),
    group('presets', tr('Presets'), 'cog', some(p.presets_other), [preset('print', tr('Print settings'), 'process'), preset('filament', tr('Filament settings'), 'filament'), preset('printer', tr('Printer settings'), 'printer')]),
  ];
}
/** Where the text goes and what is selected then: at the end of the code a new line is begun. */
export function insertAt(code, from, to, key) {
  const text = (from === code.length && to === code.length && code ? '\n' : '') + key, next = code.slice(0, from) + text + code.slice(to), end = from + text.length;
  return { code: next, start: key.endsWith('[]') ? end - 1 : end, end: key.endsWith('[]') ? end - 1 : end };
}

let words = null;
/** key: the setting with the code; answers the new code, or null */
export async function open(key, code) {
  try { words ??= await fetchJson('data/placeholders.json'); } catch (e) { console.error(e); return null; }
  const all = placeholderTree(words, key), about = el('div', { class: 'vs-dlg-code-about' }), editor = textArea({ value: code, code: true, width: '100%', height: '100%', label: tr('Edit Custom G-code'), className: 'vs-dlg-code-text' });
  const defs = new Map(), holder = el('div', { class: 'vs-dlg-code-tree' });
  let list = null, chosen = null, wanted = '';
  const nameOf = (item) => item.key + (typeOf(item.def?.type)[1] ? '[]' : '');
  const lit = (name) => { const i = wanted ? name.toLowerCase().indexOf(wanted) : -1; return i < 0 ? name : [name.slice(0, i), el('mark', {}, name.slice(i, i + wanted.length)), name.slice(i + wanted.length)]; };
  const nodes = (groups, path = '') => groups.map((g) => {
    const id = `${path}${g.id}`, inside = [...nodes(g.groups, `${id}/`), ...g.items.filter((i) => !wanted || i.key.toLowerCase().includes(wanted)).map((i) => { const leaf = `${id}:${i.key}`; defs.set(leaf, { ...i, name: nameOf(i) }); return { id: leaf, label: lit(nameOf(i)), icon: nameOf(i).endsWith('[]') ? 'custom-gcode_vector' : 'custom-gcode_single' }; })];
    return { id, label: g.title, icon: g.icon, bold: true, open: Boolean(wanted || g.open), children: inside };
  }).filter((n) => n.children.length || !wanted);
  function show() { list = tree({ nodes: nodes(all), label: tr('Search G-code placeholders'), onSelect: ([id]) => tell(id), onActivate: (id) => { tell(id); insert(); } }); holder.replaceChildren(list); }
  function tell(id) {
    const item = defs.get(id);
    chosen = item ?? null; add.disabled = !item;
    if (!item) { about.replaceChildren(el('b', {}, tr('Select placeholder'))); return; }
    const d = item.def ?? {}, [type, many] = typeOf(d.type), long = tr(d.full_label ?? ''), short = tr(d.label ?? '');
    about.replaceChildren(el('b', {}, `${long && short ? `${long} > ${short}` : long || short || item.key}\n(${type}${many ? '[]' : ''})`), el('p', {}, tr(d.tooltip ?? '')));
  }
  function insert() {
    if (!chosen) return;
    const next = insertAt(editor.value, editor.selectionStart, editor.selectionEnd, chosen.name);
    editor.value = next.code; editor.focus(); editor.setSelectionRange(next.start, next.end);
  }
  const add = iconButton({ icon: 'add_copies', title: () => tr('Add selected placeholder to G-code'), name: tr('Add selected placeholder to G-code'), disabled: true, onClick: insert });
  const search = textInput({ icon: 'search', placeholder: tr('Search G-code placeholders'), width: '100%', height: 34, label: tr('Search G-code placeholders'), 'data-enter': '', className: 'vs-dlg-code-search', onInput: (text) => { wanted = text.trim().toLowerCase(); show(); } });
  show(); tell(null);
  const dialog = openDialog({ title: fill(tr('Edit Custom G-code (%1%)'), key), resizable: true, width: 998, height: 621, padding: false, className: 'vs-dlg-code', buttons: ['ok', 'cancel'], focus: search.input,
    body: [el('div', { class: 'vs-dlg-code-top' }, `${tr('Built-in placeholders (Double click item to add to G-code)')}:`), el('div', { class: 'vs-dlg-code-main' }, el('div', { class: 'vs-dlg-code-left' }, search, holder), add, editor), about] });
  editor.setSelectionRange(code.length, code.length);
  return await dialog.closed === 'ok' ? editor.value : null;
}
