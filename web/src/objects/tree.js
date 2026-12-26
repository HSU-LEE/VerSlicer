// The object list: plate, object, part, instances, with printable, filament, painted, reset (06 §1-8, GUI_ObjectList.cpp).
// Role F.
import { S, isMac } from '../state.js';
import { t, tr, trCount } from '../i18n.js';
import * as act from '../core/actions.js';
import { pressed, run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { isCustomized, placeOf, renamePlate, selectPlate, setPlateValues } from '../core/plates.js';
import { swatch } from '../sidebar/filaments.js';
import { canDrop, placeFor } from './order.js';
import { mount as mountRanges } from './ranges.js';
import { ask, dropDown, el, icon, iconButton, openMenu, setIcon, tooltip, tree } from '../ui/index.js';
import { menuFor, rowsOf } from './menus.js';
import { mount as mountSearch } from './search.js';

const PART = { part: 'menu_add_part', negative: 'menu_add_negative', modifier: 'menu_add_modifier', support_blocker: 'menu_support_blocker', support_enforcer: 'menu_support_enforcer' };
const TEXT = { part: 'add_text_part', negative: 'add_text_negative', modifier: 'add_text_modifier' }, SVG = { part: 'svg_part', negative: 'svg_negative', modifier: 'svg_modifier' };
const ORDER = Object.keys(PART), BAD = /[<>:/\\|?*"]/;
let list = null, following = false; // following: the list takes over the selection of the 3D view, or gives its own to it

// ---- rows -----------------------------------------------------------------------------------------

/** An id says what a row is: p:0  o:21  v:21:24  c:21 (Cut connectors)  h:21 (Layers)  l:21:0:2 (a height range)  g:21 (Instances)  i:21:30  out */
export const read = (id) => { const [kind, a, b, c] = String(id).split(':'); return { kind, object: kind === 'p' ? 0 : Number(a), plate: kind === 'p' ? Number(a) : -1, volume: kind === 'v' ? Number(b) : 0, instance: kind === 'i' ? Number(b) : 0, ...(kind === 'l' && { range: [Number(b), Number(c)] }) }; };
/** The plate a model stands on completely, else -1: "Outside" (PartPlateList::find_instance_belongs). */
export function homeOf(i) {
  const no = S.es?.printer.excluded ?? [], [x, y] = [0, 1].map((k) => no.map((p) => p[k])); // the corner the printer keeps for itself
  if (!i.max) return i.plate;
  return placeOf(i) === 'in' && !(no.length > 2 && i.max[0] > Math.min(...x) && i.min[0] < Math.max(...x) && i.max[1] > Math.min(...y) && i.min[1] < Math.max(...y)) ? i.plate : -1;
}
/** The sign of a mesh with errors: says which, a click repairs it (ObjectList::get_mesh_errors_info). */
function faulty(o, { repaired = 0, open_edges: open = 0 }) {
  const text = () => [repaired ? trCount('%1$d error repaired', '%1$d errors repaired', repaired) : '', open ? `${tr('Remaining errors')}:\n\t${trCount('%1$d non-manifold edge', '%1$d non-manifold edges', open)}` : '', `\n${tr('Click the icon to repair model object')}`].filter(Boolean).join('\n');
  return () => tooltip(el('button', { type: 'button', tabindex: '-1', class: 'vs-obj-faulty', 'aria-label': tr('Fix model'), onclick: () => { if (busy() || S.tab !== 'prepare') return; act.select(itemsOf(`o:${o.id}`)); run('object.fix'); } }, icon('obj_warning', 16)), () => (list?.selected.length > 1 ? '' : text()));
}
/** The pictures before a name: errors, a piece of a cut, the kind of the part. */
const signs = (o, of, kind) => [of.repaired || of.open_edges ? faulty(o, of) : null, o.is_cut && (!kind || /^(part|negative)$/.test(of.type)) ? 'cut_' : null, kind].filter(Boolean);
/** Parts have rows when there are several; those that only hold the pieces of a cut together do not count (can_add_volumes_to_object). */
function partsOf(o) {
  const own = o.is_cut ? o.volumes.filter((v) => !v.is_connector) : o.volumes;
  return o.volumes.length > 1 && (!o.is_cut || own.length > 1 || own.some((v) => v.type !== 'part')) ? [...own].sort((a, b) => ORDER.indexOf(a.type) - ORDER.indexOf(b.type)) : [];
}
export function rows(objects, plates) {
  const node = (o) => ({ id: `o:${o.id}`, label: o.name, rename: true, icons: signs(o, o), children: [
    ...(o.has_connectors && o.volumes.length > 1 ? [{ id: `c:${o.id}`, label: tr('Cut connectors'), icon: 'cut_connectors' }] : []),
    ...partsOf(o).map((v) => ({ id: `v:${o.id}:${v.id}`, label: v.name, rename: true, icons: signs(o, v, (v.is_text && TEXT[v.type]) || (v.is_svg && SVG[v.type]) || PART[v.type]) })),
    ...(o.ranges?.length ? [{ id: `h:${o.id}`, label: tr('Layers'), icon: 'height_range_modifier', children: o.ranges.map((r) => ({ id: `l:${o.id}:${r.from}:${r.to}`, label: `${tr('Range')} ${r.from.toFixed(2)}-${r.to.toFixed(2)} (${tr('mm')})`, icon: 'height_range_layer' })) }] : []),
    ...(o.instances.length > 1 ? [{ id: `g:${o.id}`, label: tr('Instances'), children: o.instances.map((i, n) => ({ id: `i:${o.id}:${i.id}`, label: `${tr('Instance')} ${n + 1}` })) }] : []),
  ] });
  const at = (n) => objects.filter((o) => homeOf(o.instances[0]) === n).map(node);
  return [...plates.map((name, n) => ({ id: `p:${n}`, label: `${tr('Plate')} ${n + 1}${name ? ` (${name})` : ''}`, rename: name || true, children: at(n) })), { id: 'out', label: tr('Outside'), selectable: false, children: objects.filter((o) => !(homeOf(o.instances[0]) in plates)).map(node) }];
}
const objectOf = (r) => act.objectOf(r.object), volumeOf = (r) => objectOf(r)?.volumes.find((v) => v.id === r.volume), instanceOf = (r) => objectOf(r)?.instances.find((i) => i.id === r.instance);
/** What a row selects in the 3D view. An object means all its copies, and so does its row "Instances". */
function itemsOf(id) {
  const r = read(id), o = objectOf(r);
  if (!o) return [];
  const shown = (o.instances.find((i) => i.plate === S.plate) ?? o.instances[0]).id;
  if (r.kind === 'v') return [{ object: o.id, instance: shown, volume: r.volume }];
  if (r.kind === 'c') return o.volumes.filter((v) => v.is_connector).map((v) => ({ object: o.id, instance: shown, volume: v.id }));
  return (r.kind === 'i' ? [instanceOf(r)] : o.instances).filter(Boolean).map((i) => ({ object: o.id, instance: i.id }));
}
const hasRow = (id) => { const r = read(id), o = objectOf(r); return !o ? false : r.kind === 'v' ? partsOf(o).some((v) => v.id === r.volume) : r.kind === 'o' ? true : r.kind === 'c' ? o.has_connectors : r.kind === 'h' ? o.ranges?.length > 0 : r.kind === 'l' ? act.findRange(o.ranges ?? [], r.range) >= 0 : o?.instances.length > 1 && (r.kind === 'g' || Boolean(instanceOf(r))); };
/** The rows of the selection: all copies of an object are its own row. */
function chosenRows() {
  const out = [], done = new Set(), layers = act.chosenLayers();
  if (layers) return layers.root ? [`h:${layers.object}`] : act.rangesOf(layers.object).filter((r) => layers.ranges.some((x) => act.findRange([r], x) === 0)).map((r) => `l:${layers.object}:${r.from}:${r.to}`);
  for (const s of S.selected) {
    const o = act.objectOf(s.object);
    if (!o) continue;
    if (s.volume) { out.push(hasRow(`v:${o.id}:${s.volume}`) ? `v:${o.id}:${s.volume}` : o.volumes.find((v) => v.id === s.volume)?.is_connector && o.has_connectors ? `c:${o.id}` : `o:${o.id}`); continue; }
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
  if (r.kind === 'l') return Number(o.ranges[act.findRange(o.ranges, r.range)]?.config.extruder) || 0;
  return v?.type === 'part' ? v.extruder || o.extruder || 1 : v?.type === 'modifier' ? v.extruder || 0 : null;
}
function filament({ id }) {
  const r = read(id), slot = 'ovl'.includes(r.kind) ? slotOf(r) : null;
  if (slot === null) return null;
  const face = (n) => (n ? swatch(n - 1, 20, { width: 44, height: 20 }) : el('span', { class: 'vs-obj-default' }, tr('default')));
  const cell = el('button', { type: 'button', class: 'vs-obj-filament', 'aria-haspopup': 'listbox', 'aria-label': `${tr('Filament')} ${slot || tr('default')}`, 'data-cell': 'filament', onclick: () => {
    if (busy()) return;
    if (!list.selected.includes(id)) { list.select([id]); give([id]); }
    const follows = r.kind === 'l' || (r.kind === 'v' && volumeOf(r).type === 'modifier');
    dropDown({ anchor: cell, label: tr('Filament'), value: slot, items: [...(follows ? [{ value: 0, label: tr('default') }] : []), ...S.es.filaments.map((name, n) => ({ value: n + 1, label: '', name, title: name, icon: () => face(n + 1) }))],
      onPick: (item) => { if (item.value !== slot) act.setFilament([rowOf(r)], item.value); } });
  } }, face(slot));
  return cell;
}
/** A mark of an object with a click that opens the tool it is made with; once more: closes it. */
const marked = (shown, name, title, action) => ({ id }) => { const r = read(id); return r.kind === 'o' && shown(objectOf(r)) ? press(name, title, () => { if (busy() || S.tab !== 'prepare') return; act.select(itemsOf(id)); action(r.object); }) : null; };
const isPainted = (kind) => (o) => o.volumes.some((v) => v.painted[kind]), sinks = (o) => o.instances.some((i) => i.sinking);
/** What a row has as object, part or height range. */
const rowOf = (r) => ({ object: r.object, ...(r.volume && { volume: r.volume }), ...(r.range && { range: r.range }) });
/** Settings of its own; a click takes them away. A plate has them, too. */
function reset({ id }) {
  const r = read(id), lock = (action) => press('lock_normal', 'Click the icon to reset all settings of the object', () => { if (!busy()) action(); });
  if (r.kind === 'p') return isCustomized(r.plate) ? lock(() => setPlateValues(r.plate, Object.fromEntries(Object.keys(S.plateInfo[r.plate].values).map((k) => [k, null])), 'Reset Options')) : null;
  if (!'ol'.includes(r.kind) && !(r.kind === 'v' && /^(part|modifier)$/.test(volumeOf(r)?.type))) return null;
  return Object.keys(act.ownSettings(rowOf(r))).length ? lock(() => act.setOwnSettings([rowOf(r)], {}, 'Reset Options')) : null;
}
function columns() {
  const has = (shown) => S.objects.some(shown), varies = (o) => o.variable_height;
  return [
    { id: 'height', width: 30, cell: marked(varies, 'obj_variable_layer_height', 'Variable layer height', () => run('tool.layer_height')), hidden: !has(varies) },
    { id: 'printable', width: 30, cell: printable }, { id: 'filament', width: 50, cell: filament, hidden: !((S.es?.filaments.length ?? 0) > 1) },
    { id: 'support', width: 30, cell: marked(isPainted('support'), 'objlist_support_painting', 'Click the icon to edit support painting of the object', () => run('tool.support')), hidden: !has(isPainted('support')) },
    { id: 'color', width: 30, cell: marked(isPainted('color'), 'objlist_color_painting', 'Click the icon to edit color painting of the object', () => run('tool.color')), hidden: !has(isPainted('color')) },
    { id: 'sinking', width: 30, cell: marked(sinks, 'objlist_sinking', 'Click the icon to shift this object to the bed', act.shiftToBed), hidden: !has(sinks) },
    { id: 'reset', width: 30, cell: reset },
  ];
}

// ---- choosing, naming -----------------------------------------------------------------------------

/** Objects and copies go together, parts and height ranges only with those of the same object (ObjectList::selection_changed). */
export function fits(ids) {
  const first = read(ids[0]), whole = (r) => r.kind === 'o' || r.kind === 'i';
  if (ids.length < 2) return ids;
  const all = ids.map((id) => [id, read(id)]);
  const kept = whole(first) ? all.filter(([, r]) => whole(r)) : 'vl'.includes(first.kind) ? all.filter(([, r]) => r.kind === first.kind && r.object === first.object) : all.slice(-1);
  // A row together with its parent: only the child stays.
  return kept.filter(([, r]) => r.kind !== 'o' || !kept.some(([, x]) => x.kind === 'i' && x.object === r.object)).map(([id]) => id);
}
let telling = false;
function canSelect(ids) {
  const kept = fits(ids), lost = ids.length > kept.length && ids.some((id) => !kept.includes(id) && !(read(id).kind === 'o' && kept.some((k) => read(k).object === read(id).object)));
  if (lost && /[ovil]/.test(read(ids[0]).kind) && !telling) {
    telling = true;
    const text = tr('vl'.includes(read(ids[0]).kind) ? 'If the first selected item is a part, the second should be a part in the same object.' : 'If the first selected item is an object, the second should also be an object.');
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
  if ('hl'.includes(r.kind || '-')) act.selectLayers(r.object, r.kind === 'l' ? ids.map((id) => read(id).range) : null); else act.select(r.kind === 'p' ? [] : itemsOfAll(ids));
  if (plate >= 0 && plate !== (heading ?? S.plate) && S.phase !== 'slicing') {
    heading = plate;
    await selectPlate(plate);
    if (heading !== plate) return; // on the way to another one
    heading = null;
  }
  if (heading === null) following = false;
}
/** Another name for an object or a part, unless it has signs a file cannot have. */
export function renameTo({ object, volume }, text) {
  const name = text.trim(), now = (volume ? volumeOf({ object, volume }) : act.objectOf(object))?.name;
  if (busy() || !name || name === now) return false;
  return wellNamed(name) && act.rename(object, name, volume || undefined);
}
function wellNamed(name) {
  if (BAD.test(name)) ask({ icon: 'error', title: tr('%s error').replace('%s', 'VerSlicer'), text: `${tr('Invalid name, the following characters are not allowed:')} <>:/\\|?*"` });
  return !BAD.test(name);
}
function named(id, text) {
  const r = read(id);
  if (r.kind !== 'p') renameTo(r, text); else if (!busy() && wellNamed(text)) renamePlate(r.plate, text.trim());
}
/** Renames the chosen row in its place. */
export function rename() { const [id] = list?.selected ?? []; if (id) list.edit(id); }

function menu(ids, at, id) {
  if (S.tab !== 'prepare' || S.phase === 'slicing') return;
  const r = id ? read(id) : { kind: '' }, kind = { p: 'plate', o: 'object', v: 'part', i: 'instance' }[r.kind] ?? (/[gchl]/.test(r.kind) ? '' : 'empty');
  const ctx = { plate: r.kind === 'p' ? r.plate : S.plate }, copies = ids.length > 1 && ids.every((x) => read(x).kind === 'i' && read(x).object === r.object), items = menuFor(ids.length > 1 && /[ovi]/.test(r.kind) && !copies ? 'several' : kind, ctx);
  if (items.length) openMenu(items, at, { ctx });
}
/** With a part, a copy or a height range: all of its object; else all objects of all plates (ObjectList::select_item_all_children). */
function selectAll() {
  const [id] = list.selected, r = read(id ?? ''), o = objectOf(r);
  if (r.kind === 'l') { act.selectLayers(r.object, o.ranges.map((x) => [x.from, x.to])); return; }
  list.select(r.kind === 'v' ? partsOf(o).map((v) => `v:${o.id}:${v.id}`) : r.kind === 'i' ? o.instances.map((i) => `i:${o.id}:${i.id}`) : S.objects.map((x) => `o:${x.id}`));
  following = true;
  act.select(itemsOfAll(list.selected));
  following = heading !== null;
}
/** Deletes what is chosen and goes to the object it belonged to; the row "Instances" leaves one copy, "Layers" no range. */
async function removeChosen() {
  const r = read(list.selected.at(-1) ?? '');
  if ('hl'.includes(r.kind || '-')) { if (!busy()) act.removeRanges(r.object, r.kind === 'l' ? list.selected.map((id) => read(id).range) : null); return; }
  if ((r.kind !== 'p' && busy()) || (r.kind === 'g' ? !await act.setInstances(r.object, 1) : !await run('edit.delete'))) return;
  if (objectOf(r) && !S.selected.length) act.select(itemsOf(`o:${r.object}`));
}
function key(e) {
  const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1], plain = !e.ctrlKey && !e.metaKey && !e.altKey;
  if (e.code === 'KeyA' && (isMac ? e.metaKey : e.ctrlKey) && !e.shiftKey && !e.altKey) { selectAll(); return true; }
  if (plain && /^(Delete|Backspace)$/.test(e.key)) { removeChosen(); return true; }
  if (plain && !isMac && /^[+-]$/.test(e.key)) { run(e.key === '+' ? 'object.add_instance' : 'object.remove_instance'); return true; }
  if (plain && digit && S.selected.length) { if (!busy() && rowsOf().length && S.es.filaments.length > 1 && Number(digit) <= S.es.filaments.length) act.setFilament(rowsOf(), Number(digit)); return true; }
  if (plain && !isMac && e.code === 'KeyP') { run('object.printable'); return true; }
  if (plain && !isMac && e.code === 'KeyD') { run('object.auto_drop'); return true; }
  if (e.altKey && !e.ctrlKey && !e.metaKey && /^Arrow(Up|Down)$/.test(e.key)) { shiftRow(e.key === 'ArrowUp' ? -1 : 1); return true; } // the page's own way of dragging without a mouse
  return pressed(e, ['list']);
}

/** Puts a row where another one is. */
async function moveRow(id, onto) {
  if (busy()) return;
  const r = read(id), to = placeFor(S.objects, r, read(onto));
  if (to >= 0) await act.reorder(r.object, to, r.volume || undefined);
}
/** One place up or down among those it can change places with. */
function shiftRow(by) {
  const [id] = list.selected, r = read(id ?? '');
  if (list.selected.length !== 1 || !'ov'.includes(r.kind)) return;
  const all = r.kind === 'o' ? S.objects.map((o) => `o:${o.id}`) : partsOf(objectOf(r)).map((v) => `v:${r.object}:${v.id}`), can = all.filter((x) => x === id || canDrop(S.objects, r, read(x))), next = can[can.indexOf(id) + by];
  if (next) moveRow(id, next);
}

// ---- drawing ----------------------------------------------------------------------------------------

export function mount(host) {
  let drawn = '', soon = 0;
  list = tree({ label: tr('Objects'), className: 'vs-obj-list', multi: true, columns: columns(), canSelect, onSelect: give, onRename: named, onMenu: menu, onKey: key,
    canDrag: (id) => 'ov'.includes(read(id).kind) && S.phase !== 'slicing' && S.tab === 'prepare', canDrop: (id, onto) => canDrop(S.objects, read(id), read(onto)), onDrop: moveRow });
  const search = mountSearch(host, { nodes: () => rows(S.objects, S.plates), onPick: (id) => { if (id === 'out') return; list.select([id], { reveal: true }); give([id]); } });
  host.append(list);
  mountRanges(host);
  // The panel of the height ranges takes some of its height: what is chosen stays in sight.
  new ResizeObserver(() => { const row = list.querySelector('.vs-tree-row[aria-selected="true"]'); const over = row ? row.getBoundingClientRect().bottom - list.getBoundingClientRect().bottom : 0; if (over > 0) list.scrollTop += over; }).observe(list);
  function draw() {
    soon = 0;
    if (S.scope !== 'objects' || !S.printerReady) return;
    const now = JSON.stringify([S.plates, S.es.filaments.length, S.es.colors, S.cfg.project?.filament_multi_colour, S.objects.map((o) => [o.id, o.name, o.extruder, o.open_edges, o.repaired, o.config, o.ranges, o.variable_height, o.is_cut, o.has_connectors, o.volumes.map((v) => [v.id, v.name, v.type, v.extruder, v.painted, v.config, v.open_edges, v.repaired]), o.instances.map((i) => [i.id, homeOf(i), i.printable, i.sinking])]), S.plateInfo?.map((p) => p.values), S.cfg.print.layer_height]);
    if (now !== drawn) { drawn = now; search.words(); list.fill(rows(S.objects, S.plates), columns()); }
    follow();
  }
  /** The list already shows it, perhaps by other rows: "Instances", or every copy for its own. */
  const shown = () => { if (S.layers || list.selected.some((id) => /^[hl]/.test(id))) return String(chosenRows()) === String(list.selected); const all = itemsOfAll(list.selected); return all.length > 0 && list.selected.every(hasRow) && all.length === S.selected.length && all.every((i) => S.selected.some((s) => s.instance === i.instance && (s.volume ?? 0) === (i.volume ?? 0))); };
  const follow = () => { if (S.scope === 'objects' && !following && !shown()) list.select(chosenRows(), { reveal: true }); };
  const later = () => { soon ||= requestAnimationFrame(draw); };
  for (const event of ['job', 'printer', 'state']) on(event, (data) => { if (!data?.download) later(); });
  on('selection', follow);
  on('plate', follow);
}
