// The object list: plate, object, part, instances, with printable, filament, painted, reset (06 §1-8, GUI_ObjectList.cpp).
// Layers, height profiles and the marks the engine does not report yet come with later stages. Role F.
import { S, isMac } from '../state.js';
import { t, tr, trCount } from '../i18n.js';
import * as act from '../core/actions.js';
import { pressed, run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { placeOf, renamePlate, selectPlate } from '../core/plates.js';
import { swatch } from '../sidebar/filaments.js';
import { ask, dropDown, el, icon, iconButton, openMenu, setIcon, tooltip, tree } from '../ui/index.js';
import { menuFor, rowsOf } from './menus.js';
import { mount as mountSearch } from './search.js';

const PART = { part: 'menu_add_part', negative: 'menu_add_negative', modifier: 'menu_add_modifier', support_blocker: 'menu_support_blocker', support_enforcer: 'menu_support_enforcer' };
const ORDER = Object.keys(PART), BAD = /[<>:/\\|?*"]/;
let list = null, following = false; // following: the list takes over the selection of the 3D view, or gives its own to it

// ---- rows -----------------------------------------------------------------------------------------

/** An id says what a row is: p:0  o:21  v:21:24  g:21 (Instances)  i:21:30  out */
export const read = (id) => { const [kind, a, b] = String(id).split(':'); return { kind, object: kind === 'p' ? 0 : Number(a), plate: kind === 'p' ? Number(a) : -1, volume: kind === 'v' ? Number(b) : 0, instance: kind === 'i' ? Number(b) : 0 }; };
/** The plate a model stands on completely, else -1: "Outside" (PartPlateList::find_instance_belongs). */
export function homeOf(i) {
  const no = S.es?.printer.excluded ?? [], [x, y] = [0, 1].map((k) => no.map((p) => p[k])); // the corner the printer keeps for itself
  if (!i.max) return i.plate;
  return placeOf(i) === 'in' && !(no.length > 2 && i.max[0] > Math.min(...x) && i.min[0] < Math.max(...x) && i.max[1] > Math.min(...y) && i.min[1] < Math.max(...y)) ? i.plate : -1;
}
/** The sign of a mesh with holes: says what is wrong, a click repairs it. */
function faulty(o) {
  const text = trCount('%1$d non-manifold edge', '%1$d non-manifold edges', o.open_edges);
  return () => tooltip(el('button', { type: 'button', tabindex: '-1', class: 'vs-obj-faulty', 'aria-label': tr('Fix model'), onclick: () => { if (!busy()) act.repair([o.id]); } }, icon('obj_warning', 16)), () => `${tr('Remaining errors')}:\n${text}\n\n${tr('Click the icon to repair model object')}`);
}
export function rows(objects, plates) {
  const node = (o) => {
    const parts = o.volumes.length > 1 ? [...o.volumes].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)) : [];
    return { id: `o:${o.id}`, label: o.name, rename: true, icon: o.open_edges ? faulty(o) : undefined, children: [
      ...parts.map((v) => ({ id: `v:${o.id}:${v.id}`, label: v.name, rename: true, icon: PART[v.type] })),
      ...(o.instances.length > 1 ? [{ id: `g:${o.id}`, label: tr('Instances'), children: o.instances.map((i, n) => ({ id: `i:${o.id}:${i.id}`, label: `${tr('Instance')} ${n + 1}` })) }] : []),
    ] };
  };
  const at = (n) => objects.filter((o) => homeOf(o.instances[0]) === n).map(node);
  return [...plates.map((name, n) => ({ id: `p:${n}`, label: `${tr('Plate')} ${n + 1}${name ? ` (${name})` : ''}`, rename: name || true, children: at(n) })), { id: 'out', label: tr('Outside'), selectable: false, children: objects.filter((o) => !(homeOf(o.instances[0]) in plates)).map(node) }];
}
const objectOf = (r) => act.objectOf(r.object), volumeOf = (r) => objectOf(r)?.volumes.find((v) => v.id === r.volume), instanceOf = (r) => objectOf(r)?.instances.find((i) => i.id === r.instance);
/** What a row selects in the 3D view. An object means all its copies, and so does its row "Instances". */
function itemsOf(id) {
  const r = read(id), o = objectOf(r);
  if (!o) return [];
  if (r.kind === 'v') return [{ object: o.id, instance: (o.instances.find((i) => i.plate === S.plate) ?? o.instances[0]).id, volume: r.volume }];
  return (r.kind === 'i' ? [instanceOf(r)] : o.instances).filter(Boolean).map((i) => ({ object: o.id, instance: i.id }));
}
const hasRow = (id) => { const r = read(id), o = objectOf(r); return r.kind === 'v' ? o?.volumes.length > 1 && Boolean(volumeOf(r)) : r.kind === 'o' ? Boolean(o) : o?.instances.length > 1 && (r.kind === 'g' || Boolean(instanceOf(r))); };
/** The rows of the selection: all copies of an object are its own row. */
function chosenRows() {
  const out = [], done = new Set();
  for (const s of S.selected) {
    const o = act.objectOf(s.object);
    if (!o) continue;
    if (s.volume) { out.push(o.volumes.length > 1 ? `v:${o.id}:${s.volume}` : `o:${o.id}`); continue; }
    const all = o.instances.every((i) => S.selected.some((x) => x.instance === i.id && !x.volume));
    if (!all) out.push(`i:${o.id}:${s.instance}`); else if (!done.has(o.id)) { done.add(o.id); out.push(`o:${o.id}`); }
  }
  return out.length ? [...new Set(out)] : [`p:${S.plate}`];
}

// ---- cells ----------------------------------------------------------------------------------------

/** Nothing changes while it slices: a change would end that. */
const busy = () => { if (S.phase === 'slicing') emit('notice', { level: 'info', text: t('whileSlicing') }); return S.phase === 'slicing'; };
const press = (name, title, action, className = '') => iconButton({ icon: name, title: () => tr(title), name: tr(title), className: `vs-obj-icon ${className}`, onClick: action });
function printable({ id }) {
  const r = read(id), copies = r.kind === 'o' ? objectOf(r)?.instances : r.kind === 'i' ? [instanceOf(r)] : null;
  if (!copies?.[0]) return null;
  const shown = copies.some((i) => i.printable !== false);
  const file = (on) => (on ? 'check_on' : 'check_off_focused'), sign = icon(file(shown), 16);
  const cell = el('button', { type: 'button', class: 'vs-obj-icon', role: 'checkbox', 'aria-checked': String(shown), 'aria-label': tr('Printable'), 'data-cell': 'printable', onclick: async () => {
    if (busy()) return;
    const mine = list.selected.includes(id) ? itemsOfAll(list.selected).filter((i) => !i.volume) : itemsOf(id), on = cell.getAttribute('aria-checked') !== 'true';
    const show = (v) => { cell.setAttribute('aria-checked', String(v)); setIcon(sign, file(v)); };
    show(on); // at once: a second click means the opposite, not the same again
    if (!await act.setPrintable(mine, on)) show(!on);
  } }, sign);
  return tooltip(cell, () => tr('Click the icon to toggle printable property of the object'));
}
/** The number of the filament a row has, 0 for "default", null when it has none. */
function slotOf(r) {
  const o = objectOf(r), v = r.kind === 'v' && volumeOf(r);
  if (r.kind === 'o') return o.extruder || 1;
  return v?.type === 'part' ? v.extruder || o.extruder || 1 : v?.type === 'modifier' ? v.extruder || 0 : null;
}
function filament({ id }) {
  const r = read(id), slot = 'ov'.includes(r.kind) ? slotOf(r) : null;
  if (slot === null) return null;
  const face = (n) => (n ? swatch(n - 1, 20, { width: 44, height: 20 }) : el('span', { class: 'vs-obj-default' }, tr('default')));
  const cell = el('button', { type: 'button', class: 'vs-obj-filament', 'aria-haspopup': 'listbox', 'aria-label': `${tr('Filament')} ${slot || tr('default')}`, 'data-cell': 'filament', onclick: () => {
    if (busy()) return;
    if (!list.selected.includes(id)) { list.select([id]); give([id]); }
    const follows = r.kind === 'v' && volumeOf(r).type === 'modifier';
    dropDown({ anchor: cell, label: tr('Filament'), value: slot, items: [...(follows ? [{ value: 0, label: tr('default') }] : []), ...S.es.filaments.map((name, n) => ({ value: n + 1, label: '', name, title: name, icon: () => face(n + 1) }))],
      onPick: (item) => { if (item.value !== slot) act.setFilament([{ object: r.object, ...(r.volume && { volume: r.volume }) }], item.value); } });
  } }, face(slot));
  return cell;
}
const painted = (kind, name, title, tool) => ({ id }) => { const r = read(id), o = objectOf(r), on = r.kind === 'o' ? o.volumes.some((v) => v.painted[kind]) : r.kind === 'v' && volumeOf(r)?.painted[kind]; return on ? press(name, title, () => { if (busy() || S.tab !== 'prepare') return; act.select(itemsOf(`o:${r.object}`).slice(0, 1)); run(tool); }) : null; };
function reset({ id }) {
  const r = read(id), row = { object: r.object, ...(r.volume && { volume: r.volume }) };
  if (r.kind !== 'o' && !(r.kind === 'v' && /^(part|modifier)$/.test(volumeOf(r)?.type))) return null;
  return Object.keys(act.ownSettings(row)).length ? press('lock_normal', 'Click the icon to reset all settings of the object', () => { if (!busy()) act.setOwnSettings([row], {}, 'Reset Options'); }) : null;
}
function columns() {
  const has = (kind) => S.objects.some((o) => o.volumes.some((v) => v.painted[kind]));
  return [
    { id: 'printable', width: 30, cell: printable }, { id: 'filament', width: 50, cell: filament, hidden: !((S.es?.filaments.length ?? 0) > 1) },
    { id: 'support', width: 30, cell: painted('support', 'objlist_support_painting', 'Click the icon to edit support painting of the object', 'tool.support'), hidden: !has('support') },
    { id: 'color', width: 30, cell: painted('color', 'objlist_color_painting', 'Click the icon to edit color painting of the object', 'tool.color'), hidden: !has('color') },
    { id: 'reset', width: 30, cell: reset },
  ];
}

// ---- choosing, naming -----------------------------------------------------------------------------

/** Objects and copies go together, parts only with parts of the same object (ObjectList::selection_changed). */
export function fits(ids) {
  const first = read(ids[0]), whole = (r) => r.kind === 'o' || r.kind === 'i';
  if (ids.length < 2) return ids;
  const all = ids.map((id) => [id, read(id)]);
  const kept = whole(first) ? all.filter(([, r]) => whole(r)) : first.kind === 'v' ? all.filter(([, r]) => r.kind === 'v' && r.object === first.object) : all.slice(-1);
  // A row together with its parent: only the child stays.
  return kept.filter(([, r]) => r.kind !== 'o' || !kept.some(([, x]) => x.kind === 'i' && x.object === r.object)).map(([id]) => id);
}
let telling = false;
function canSelect(ids) {
  const kept = fits(ids), lost = ids.length > kept.length && ids.some((id) => !kept.includes(id) && !(read(id).kind === 'o' && kept.some((k) => read(k).object === read(id).object)));
  if (lost && /[ovi]/.test(read(ids[0]).kind) && !telling) {
    telling = true;
    const text = tr(read(ids[0]).kind === 'v' ? 'If the first selected item is a part, the second should be a part in the same object.' : 'If the first selected item is an object, the second should also be an object.');
    ask({ icon: 'info', title: `VerSlicer - ${tr('Info')}`, text: `${tr('Selection conflicts')}\n\n${text}` }).then(() => { telling = false; });
  }
  return kept;
}
const itemsOfAll = (ids) => { const items = ids.flatMap(itemsOf); return items.filter((i, k) => items.findIndex((x) => x.instance === i.instance && x.volume === i.volume) === k); };
let heading = null; // the plate the list is changing to: that takes a moment, and somebody may click on meanwhile
/** Selects in the 3D view what is chosen in the list: at once, so that menus and keys already mean it, then its plate. */
async function give(ids) {
  const r = ids.length ? read(ids.at(-1)) : { kind: '' };
  const plate = r.kind === 'p' ? r.plate : act.instanceOf(itemsOf(ids.at(-1) ?? '')[0] ?? {})?.plate;
  following = true;
  act.select(r.kind === 'p' ? [] : itemsOfAll(ids));
  if (plate >= 0 && plate !== (heading ?? S.plate) && S.phase !== 'slicing') {
    heading = plate;
    await selectPlate(plate);
    if (heading !== plate) return; // on the way to another one
    heading = null;
  }
  if (heading === null) following = false;
}
function named(id, text) {
  const r = read(id), name = text.trim();
  if (busy()) return;
  if (r.kind !== 'p' && name === (r.volume ? volumeOf(r) : objectOf(r))?.name) return;
  if (BAD.test(name)) { ask({ icon: 'error', title: tr('%s error').replace('%s', 'VerSlicer'), text: `${tr('Invalid name, the following characters are not allowed:')} <>:/\\|?*"` }); return; }
  if (r.kind === 'p') renamePlate(r.plate, name); else if (name) act.rename(r.object, name, r.volume || undefined);
}
/** Renames the chosen row in its place. */
export function rename() { const [id] = list?.selected ?? []; if (id) list.edit(id); }

function menu(ids, at, id) {
  if (S.tab !== 'prepare' || S.phase === 'slicing') return;
  const r = id ? read(id) : { kind: '' }, kind = { p: 'plate', o: 'object', v: 'part', i: 'instance' }[r.kind] ?? (r.kind === 'g' ? '' : 'empty');
  const ctx = { plate: r.kind === 'p' ? r.plate : S.plate }, items = menuFor(ids.length > 1 && /[ovi]/.test(r.kind) ? 'several' : kind, ctx);
  if (items.length) openMenu(items, at, { ctx });
}
/** With a part or a copy: all of its object; else all objects of all plates (ObjectList::select_item_all_children). */
function selectAll() {
  const [id] = list.selected, r = read(id ?? ''), o = objectOf(r);
  list.select(r.kind === 'v' ? o.volumes.map((v) => `v:${o.id}:${v.id}`) : r.kind === 'i' ? o.instances.map((i) => `i:${o.id}:${i.id}`) : S.objects.map((x) => `o:${x.id}`));
  following = true;
  act.select(itemsOfAll(list.selected));
  following = heading !== null;
}
/** Deletes what is chosen and goes to the object it belonged to; the row "Instances" leaves one copy. */
async function removeChosen() {
  const r = read(list.selected.at(-1) ?? '');
  if ((r.kind !== 'p' && busy()) || (r.kind === 'g' ? !await act.setInstances(r.object, 1) : !await run('edit.delete'))) return;
  if (objectOf(r) && !S.selected.length) act.select(itemsOf(`o:${r.object}`));
}
function key(e) {
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1], plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  if (e.code === 'KeyA' && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) { selectAll(); return true; }
  if (plain && /^(Delete|Backspace)$/.test(e.key)) { removeChosen(); return true; }
  if (plain && !isMac && /^[+-]$/.test(e.key)) { run(e.key === '+' ? 'object.add_instance' : 'object.remove_instance'); return true; }
  if (plain && digit && S.selected.length) { if (!busy() && S.es.filaments.length > 1 && Number(digit) <= S.es.filaments.length) act.setFilament(rowsOf(), Number(digit)); return true; }
  if (plain && e.code === 'KeyP') { run('object.printable'); return true; }
  return pressed(e, ['list']);
}

// ---- drawing ----------------------------------------------------------------------------------------

export function mount(host) {
  let drawn = '', soon = 0;
  list = tree({ label: tr('Objects'), className: 'vs-obj-list', multi: true, columns: columns(), canSelect, onSelect: give, onRename: named, onMenu: menu, onKey: key });
  const search = mountSearch(host, { nodes: () => rows(S.objects, S.plates), onPick: (id) => { if (id === 'out') return; list.select([id], { reveal: true }); give([id]); } });
  host.append(list);
  function draw() {
    soon = 0;
    if (S.scope !== 'objects' || !S.printerReady) return;
    const now = JSON.stringify([S.plates, S.es.filaments.length, S.es.colors, S.cfg.project?.filament_multi_colour, S.objects.map((o) => [o.id, o.name, o.extruder, o.open_edges > 0, o.config, o.volumes.map((v) => [v.id, v.name, v.type, v.extruder, v.painted, v.config]), o.instances.map((i) => [i.id, homeOf(i), i.printable])])]);
    if (now !== drawn) { drawn = now; search.words(); list.fill(rows(S.objects, S.plates), columns()); }
    follow();
  }
  /** The list already shows it, perhaps by other rows: "Instances", or every copy for its own. */
  const shown = () => { const all = itemsOfAll(list.selected); return all.length > 0 && list.selected.every(hasRow) && all.length === S.selected.length && all.every((i) => S.selected.some((s) => s.instance === i.instance && (s.volume ?? 0) === (i.volume ?? 0))); };
  const follow = () => { if (S.scope === 'objects' && !following && !shown()) list.select(chosenRows(), { reveal: true }); };
  const later = () => { soon ||= requestAnimationFrame(draw); };
  for (const event of ['job', 'printer', 'state']) on(event, (data) => { if (!data?.download) later(); });
  on('selection', follow);
  on('plate', follow);
}
