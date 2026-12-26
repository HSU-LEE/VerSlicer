// The context menus of canvas and list as data, by what is selected (04 §11, 06 §9; GUI_Factories.cpp). Entries are action
// ids; what an action needs before it can start is said here, next to the menus that show it. Role F.
import * as THREE from 'three';
import { S, hasModel, isMac } from '../state.js';
import { t, tr, trCount } from '../i18n.js';
import * as act from '../core/actions.js';
import { define, get, isEnabled, keyText, run } from '../core/actions-registry.js';
import { answer, emit, on } from '../core/bus.js';
import { HANDY, SHAPES } from '../core/commands.js';
import * as clip from '../core/clipboard.js';
import { KINDS } from '../core/files.js';
import { selectPlate } from '../core/plates.js';
import { applyToObject } from '../core/options.js';
import { pref, setPref } from '../core/prefs.js';
import { dropMoved, moveItems } from '../canvas/input.js';
import { view } from '../canvas/viewport.js';
import { openSimplify } from '../gizmos/simplify.js';
import { swatch } from '../sidebar/filaments.js';
import { showScope } from '../sidebar/sidebar.js';
import { ask, checkBox, el, openDialog, spinInput } from '../ui/index.js';
import { sameValue } from '../words.js';
import { fillBed } from '../dialogs/clone.js';
import { open as openTable } from './table.js';

const idle = () => S.phase !== 'slicing' && S.printerReady && !S.busy && S.tab === 'prepare';
const ids = () => [...new Set(S.selected.map((s) => s.object))];
const parts = () => S.selected.filter((s) => s.volume);
const copies = () => S.selected.filter((s) => !s.volume);
const object = () => (ids().length === 1 ? act.objectOf(S.selected[0].object) : null);
/** What the settings and the filament of the selection belong to: [{ object, volume? }], or [{ object, range }] for height ranges */
export const rowsOf = (selection = S.selected) => { const layers = selection === S.selected && act.chosenLayers(); if (layers) return layers.ranges.map((range) => ({ object: layers.object, range })); const seen = new Set(); return selection.map(({ object: o, volume }) => ({ object: o, ...(volume && { volume }) })).filter((r) => { const k = `${r.object}:${r.volume}`; return !seen.has(k) && seen.add(k); }); };
/** The chosen parts of each object: Map of object -> Set of volumes */
function partsBy(selection = S.selected) { const by = new Map(); for (const { object: o, volume } of selection) if (volume) by.set(o, (by.get(o) ?? new Set()).add(volume)); return by; }
/** Whether an object would be left without a solid part. */
const lastSolid = ([id, gone]) => act.objectOf(id).volumes.every((v) => v.type !== 'part' || gone.has(v.id));
const refuse = (text) => { ask({ icon: 'error', title: tr('%s error').replace('%s', 'VerSlicer'), text }); return false; };
/** All copies of the chosen objects when whole objects are meant, or just the chosen ones. */
const printed = () => copies().length > 0 && copies().every((s) => act.instanceOf(s)?.printable !== false);
const drops = () => copies().every((s) => act.instanceOf(s)?.auto_drop !== false);
/** A piece of a cut: its copies and parts belong to the other pieces too (ObjectList::has_selected_cut_object). */
const cutPiece = () => ids().some((id) => act.objectOf(id)?.is_cut);
const volumeOf = (r) => act.objectOf(r.object)?.volumes.find((v) => v.id === r.volume);

// ---- filament and settings --------------------------------------------------------------------------

/** One entry for each filament, with its square; modifiers can also follow their object. */
function filaments(rows = rowsOf()) {
  const follows = rows.some((r) => r.volume && act.objectOf(r.object)?.volumes.find((v) => v.id === r.volume)?.type === 'modifier');
  return [...(follows ? [{ label: tr('Default'), run: () => act.setFilament(rows, 0) }] : []), ...S.es.filaments.map((name, slot) => ({ label: S.presets.filament.find((p) => p.name === name)?.alias ?? name, icon: () => swatch(slot, 20), run: () => act.setFilament(rows, slot + 1) }))];
}
/** In the assembly view "Default" is always there, and the one in use is marked and greyed (append_menu_item_change_extruder). */
function assemblyFilaments() {
  const rows = rowsOf(), [{ object: o, volume }] = rows, of = act.objectOf(o), now = rows.length > 1 ? -1 : volume ? of.volumes.find((v) => v.id === volume).extruder || 1 : of.extruder || 1;
  const list = filaments(rows);
  return [...(list.length > S.es.filaments.length ? [] : [{ label: tr('Default'), run: () => act.setFilament(rows, 0) }]), ...list].map((e, slot) => (slot === now ? { ...e, label: `${e.label} (${tr('current')})`, enabled: false } : e));
}
/** Blockers, enforcers and negative parts have neither a filament nor settings. */
const prints = (r) => !r.volume || /^(part|modifier)$/.test(act.objectOf(r.object)?.volumes.find((v) => v.id === r.volume)?.type);
const paints = () => rowsOf().some(prints);
const change = (label) => ({ label: () => tr(label), shown: () => (S.es?.filaments.length ?? 0) > 1 && paints(), items: () => filaments() });
/** Three switches of the object that say where the material of a filament change may go. */
const flush = () => ({ label: tr('Flush Options'), shown: () => copies().length > 0 && (S.es?.filaments.length ?? 0) > 1 && used() > 1, items: [['flush_into_infill', 'Flush into objects\' infill'], ['flush_into_objects', 'Flush into this object'], ['flush_into_support', 'Flush into objects\' support']].map(([key, label]) => {
  const own = () => String(object()?.config[key] ?? S.cfg.print[key]) === '1';
  return { label: tr(label), checked: own, enabled: String(S.cfg.print.enable_prime_tower) === '1' && Boolean(object()), run: () => applyToObject(object().id, { [key]: own() ? '0' : '1' }) };
}) });
/** How many filaments the models on the plate of the selection use. */
function used() {
  const seen = new Set(), plate = act.instanceOf(S.selected[0])?.plate;
  for (const o of S.objects) if (o.instances.some((i) => i.plate === plate)) for (const v of o.volumes) if (v.type === 'part') { seen.add(v.extruder || o.extruder); if (v.painted.color) return 2; }
  return seen.size;
}

let copied = null; // { kind: 'part' | 'object', values }
const kindOf = (rows) => (rows.length && rows.every((r) => r.volume) ? 'part' : rows[0]?.range ? 'layer' : 'object');
/** What pasting gives a part of an object, so that it prints as the copied one (ObjectList::paste_settings_into_list): only what a part
 *  can have; what its object has already stays there, and what only its object has goes back to the preset.
 *  own: settings of the object, preset: the global ones, keys: Set of the settings of parts */
export function forPart(values, own, preset, keys) {
  const out = {};
  for (const k of Object.keys(own)) if (keys.has(k) && !(k in values)) out[k] = preset[k];
  for (const [k, v] of Object.entries(values)) if (keys.has(k) && !sameValue(v, own[k] ?? preset[k])) out[k] = v;
  return out;
}
const pasteRows = () => rowsOf().filter(prints);
async function paste() {
  const rows = pasteRows(), { kind, values } = copied;
  if (kind === 'object') return act.setOwnSettings(rows, values);
  const keys = new Set(S.pages.filter((p) => p.tab === 'part').flatMap((p) => p.groups.flatMap((g) => g.lines.flatMap((l) => l.options ?? []))));
  for (const id of new Set(rows.map((r) => r.object))) await act.setOwnSettings(rows.filter((r) => r.object === id), forPart(values, act.ownSettings({ object: id }), S.cfg.print, keys));
  return true;
}
/** A box that says where the program went by itself, until it is told not to (ParamsPanel.cpp:36). */
export async function toObjects(title, text, key) {
  showScope('objects');
  if (pref(key)) return;
  const again = checkBox({ label: tr("Don't show again"), className: 'vs-obj-again' });
  await openDialog({ title: tr(title), className: 'vs-obj-tip', body: el('p', {}, tr(text)), extra: again, buttons: ['ok'] }).closed;
  if (again.checked) setPref(key, true);
}
async function addPart(type, kind, label) {
  const added = await act.addPart(object().id, type, `${tr('Generic')}-${tr(label)}`, kind);
  if (!added) return;
  act.select([added]);
  toObjects('Add Modifier', 'Switch to per-object setting mode to edit modifier settings.', 'do_not_show_modifer_tips');
}
/** "Load...": files become parts of the chosen object. */
async function loadParts(type) {
  const { id } = object(), files = await pickFiles(), taken = files.filter((f) => KINDS.test(f.name) && !/\.(svg|ply)$/i.test(f.name));
  if (!taken.length || !act.objectOf(id)) return;
  const name = taken.map((f) => f.name).join(', ');
  S.busy = name;
  emit('loading', { name }); emit('state');
  let made = false;
  try { made = await act.addPartFiles(id, type, taken); } finally { S.busy = ''; emit('loading', { name: null }); emit('state'); }
  if (made) act.select(made);
}
const pickFiles = () => new Promise((resolve) => {
  const input = el('input', { type: 'file', multiple: true, accept: '.stl,.step,.stp,.obj,.amf,.3mf,.drc', hidden: true, 'data-control': 'part-files' }), done = (files) => { input.remove(); resolve(files); };
  input.addEventListener('change', () => done([...input.files])); input.addEventListener('cancel', () => done([]));
  document.body.append(input);
  input.click();
});

// ---- parts of menus -----------------------------------------------------------------------------------

const TYPES = [['part', 'Part'], ['negative', 'Negative Part'], ['modifier', 'Modifier'], ['support_blocker', 'Support Blocker'], ['support_enforcer', 'Support Enforcer']];
const soon = (label, icon) => ({ label: tr(label), icon, enabled: false, title: t('obLater') });
/** The six shapes. type: as a part of the chosen object; without one: as a new object. */
export const primitives = (type) => (type
  ? [{ label: tr('Load...'), icon: 'menu_load', run: () => loadParts(type) }, '-', ...SHAPES.map(([kind, label, icon]) => ({ label: tr(label), icon, run: () => addPart(type, kind, label) })), ...(/^support_/.test(type) ? [] : ['-', soon('Text', 'menu_obj_text'), '-', soon('SVG', 'menu_obj_svg')])]
  : [...SHAPES.map(([kind]) => `shape.${kind}`), '-', soon('Text', 'menu_obj_text'), '-', soon('SVG', 'menu_obj_svg')]);
export const handyModels = () => HANDY.map(([name]) => `handy.${name}`);
const adding = () => [{ label: tr('Add Primitive'), enabled: idle, items: primitives() }, { label: tr('Add Handy models'), enabled: idle, items: handyModels() }, 'add.models'];
const only1 = () => idle() && Boolean(object()) && !parts().length;
const addTo = (label, icon, type) => ({ label: tr(label), icon, enabled: only1, items: () => primitives(type) });
const mirror = () => ({ label: tr('Mirror'), enabled: () => idle() && S.selected.length === 1 && !cutPiece(), items: ['object.mirror_x', 'object.mirror_y', 'object.mirror_z'] });
const split = () => ({ label: tr('Split'), enabled: () => isEnabled('object.to_objects'), items: ['object.to_objects', 'object.to_parts'] });
const individual = () => ({ id: 'object.individual', label: tr(object() && copies().length === object().instances.length ? 'Set as individual objects' : 'Set as an individual object') });
const units = ['object.from_inches', 'object.from_meters'];
const type = () => ({ label: tr('Change type'), enabled: idle, items: TYPES.map(([id, label]) => ({ label: tr(label), enabled: !(/^support_/.test(id) && parts().some((p) => volumeOf(p)?.is_text || volumeOf(p)?.is_svg)), checked: () => parts().some((p) => volumeOf(p)?.type === id), run: () => changeType(id) })) });
/** An object keeps at least one solid part. In the 3D view the parts can be of several objects. */
async function changeType(to) {
  const all = [...partsBy()], typeOf = (id, volume) => act.objectOf(id).volumes.find((v) => v.id === volume).type;
  if (to !== 'part' && all.some(lastSolid)) return refuse(tr('The type of the last solid object part is not to be changed.'));
  for (const [id, volumes] of all) if ([...volumes].some((v) => typeOf(id, v) !== to)) await act.setPartType(id, [...volumes], to);
  return true;
}
async function remove(name) {
  if ([...partsBy()].some(lastSolid)) return refuse(tr('Deleting the last solid part is not allowed.'));
  if (!parts().length && cutPiece() && await ask({ icon: 'warning', title: tr('Delete object which is a part of cut object'), text: tr("You try to delete an object which is a part of a cut object.\nThis action will break a cut correspondence.\nAfter that model consistency can't be guaranteed."), buttons: [{ id: 'delete', label: tr('Delete') }, 'cancel'], primary: 'cancel' }) !== 'delete') return false;
  return act.remove(S.selected, typeof name === 'string' ? name : undefined);
}
const removing = () => ({ id: 'object.delete', icon: '', keys: isMac ? keyText(get('edit.delete')) : tr('Del') });
const subdivide = () => ({ id: 'object.subdivide', label: tr('Subdivision mesh') + tr('(Lost color)') });
const settings = ['object.edit_settings', 'object.copy_settings', 'object.paste_settings'];

const MENUS = {
  empty: () => [...adding(), '-', { id: 'view.labels', keys: '' }],
  plate: (ctx) => ['plate.select_all', { id: 'edit.select_all_plates', keys: '' }, 'plate.delete_all', 'plate.arrange', 'plate.reload', 'plate.rotate', 'plate.delete', '-', ...adding(), 'plate.replace_all', isEnabled('plate.unlock', ctx) ? 'plate.unlock' : 'plate.lock', 'plate.rename'],
  object: () => [{ id: 'object.add_instance', icon: '' }, { id: 'object.remove_instance', icon: '' }, 'object.set_instances', 'object.fill_bed', '-', individual(), '-',
    { id: 'edit.clone', label: tr('Clone'), icon: '' }, 'object.fix', 'object.simplify', subdivide(), '-', 'object.boolean', 'object.center', 'object.drop', split(), mirror(), removing(), '-',
    addTo('Add part', 'menu_add_part', 'part'), addTo('Add negative part', 'menu_add_negative', 'negative'), addTo('Add modifier', 'menu_add_modifier', 'modifier'), addTo('Add support blocker', 'menu_support_blocker', 'support_blocker'), addTo('Add support enforcer', 'menu_support_enforcer', 'support_enforcer'), 'object.height_range', '-',
    'object.printable', '-', 'object.auto_drop', '-', ...settings, 'object.table', flush(), '-', 'object.reload', 'object.replace', 'object.replace_all', 'object.export_stl', 'object.export_drc', ...units, ...(cutPiece() ? ['object.uncut'] : []), change('Change Filament')],
  part: () => {
    const v = parts().length === 1 && volumeOf(parts()[0]), kind = v?.is_text ? 'object.edit_text' : v?.is_svg ? 'object.edit_svg' : null;
    if (kind) return [kind, removing(), 'object.fix', 'object.simplify', ...(v.is_text ? ['object.center'] : []), mirror(), '-', ...settings, type(), change('Change Filament'), 'object.table'];
    return MENUS.mesh();
  },
  mesh: () => [removing(), 'object.fix', object()?.volumes.length > 1 ? soon('Simplify Model') : 'object.simplify', subdivide(), 'object.center', 'object.drop', mirror(), split(), '-', ...settings, type(), 'object.reload', 'object.replace', 'object.replace_all', ...units, change('Change Filament'), 'object.table'],
  instance: () => [individual()],
  several: () => (parts().length
    ? ['object.center', 'object.drop', 'object.fix', removing(), ...units, 'object.replace_all', split(), ...settings, '-', type(), change('Set Filament for selected items')]
    : [...(ids().length > 1 && !cutPiece() ? ['object.assemble'] : []), 'object.center', 'object.drop', 'object.fix', removing(), '-', 'object.printable', '-', 'object.auto_drop', '-', ...settings, '-', ...units, 'object.replace_all', change('Set Filament for selected items'), '-', 'object.export_stl', 'object.export_stls', 'object.export_drc', 'object.export_drcs']),
  assembly: () => [visible(), removing(), '-', { ...change(S.selected.length > 1 ? 'Set filament for selected items' : 'Change filament'), items: assemblyFilaments }],
};
/** "Hide" and "Show" of the assembly view: black glass instead of the chosen parts (append_menu_item_set_visible). */
function visible() {
  const all = S.selected.flatMap((s) => (s.volume ? [s.volume] : act.objectOf(s.object)?.volumes.map((v) => v.id) ?? [])), some = all.some((id) => !view.hidden.has(id));
  return { label: tr(some ? 'Hide' : 'Show'), run: () => { for (const id of all) if (some) view.hidden.add(id); else view.hidden.delete(id); view.refresh(); } };
}
/** kind: 'empty', 'plate', 'object', 'part', 'instance', 'several' or 'assembly'; ctx: { plate } the one that was clicked */
export const menuFor = (kind, ctx) => MENUS[kind]?.(ctx) ?? [];

// ---- what the entries do --------------------------------------------------------------------------------

/** "Copies of the selected object" */
async function askInstances() {
  const o = object(), count = spinInput({ value: o.instances.length, min: 1, max: 1000, width: 120, label: tr('Number of copies:') });
  const dialog = openDialog({ title: tr('Copies of the selected object'), className: 'vs-obj-copies', buttons: ['ok', 'cancel'], focus: count.input, body: el('label', {}, el('span', {}, tr('Number of copies:')), count) });
  count.input.select();
  count.input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); count.input.blur(); dialog.close('ok'); } });
  if (await dialog.closed !== 'ok' || !await act.setInstances(o.id, Math.round(count.value))) return;
  act.select(act.copiesOf(o.id).slice(-1));
}
/** The entries of a plate mean the one that was clicked: it becomes the current one first. */
const atPlate = (action) => async (ctx = {}) => { if (ctx.plate !== undefined && ctx.plate !== S.plate) await selectPlate(ctx.plate); return action(); };
for (const id of ['plate.select_all', 'plate.delete_all', 'plate.arrange', 'plate.rotate']) { const old = get(id)?.run; if (old) define({ id, run: atPlate(old) }); }
const filled = (ctx) => idle() && (ctx?.plate === undefined ? hasModel() : S.objects.some((o) => o.instances.some((i) => i.plate === ctx.plate)));
define({ id: 'plate.select_all', enabled: filled }); define({ id: 'plate.delete_all', enabled: filled });

/** One object whose copies all print, and no piece of a cut (Plater::priv::can_increase_instances). */
const more = () => idle() && S.tool === 'none' && Boolean(object()) && !cutPiece() && object().instances.every((i) => i.printable !== false);
define({ id: 'object.add_instance', enabled: more });
define({ id: 'object.remove_instance', enabled: () => idle() && S.tool === 'none' && object()?.instances.length > 1 && !cutPiece() });
// Meshes of another kind wait for the engine: greyed, with the reason.
for (const id of ['object.boolean', 'object.subdivide', 'object.replace', 'object.replace_all', 'plate.replace_all', 'object.from_inches', 'object.from_meters', 'object.uncut']) if (!get(id).run) define({ id, title: () => t('obLater') });
define({ id: 'object.set_instances', enabled: more, run: askInstances });
define({ id: 'object.fill_bed', enabled: more, run: () => fillBed(S.selected[0]) });
define({ id: 'object.individual', enabled: () => idle() && !parts().length && object()?.instances.length > 1, run: () => act.separate(copies()) });
define({ id: 'object.assemble', enabled: () => idle() && !parts().length && ids().length > 1 && !cutPiece(), run: () => act.assemble(copies()) });
define({ id: 'object.height_range', enabled: only1, run: async () => { showScope('objects'); await act.editLayers(object().id); } });
/** Models, or solid parts: the program offers no settings to edit for modifiers here, although they have some. */
const solid = () => S.selected.length > 0 && parts().every((p) => volumeOf(p)?.type === 'part');
define({ id: 'object.table', enabled: () => idle() && rowsOf().length === 1 && Boolean(object()) && solid(), run: () => openTable(S.selected[0]) });
for (const [id, tool] of [['object.edit_text', 'tool.text'], ['object.edit_svg', 'tool.svg']]) define({ id, enabled: () => isEnabled(tool), run: () => run(tool) });
define({ id: 'edit.copy', enabled: () => idle() && clip.canCopy(), run: clip.copy });
define({ id: 'edit.cut', enabled: () => idle() && clip.canCopy(), run: async () => await clip.copy() && (Boolean(act.chosenLayers()) || remove('Cut Selected Objects')) });
define({ id: 'edit.paste', enabled: () => idle() && clip.canPaste(), run: clip.paste });
answer('floating', () => ask({ icon: 'question', title: tr('Object with floating parts was detected'), text: tr('Disable Auto-Drop to preserve z positioning?\n').trim(), buttons: ['yes', 'no'] }));
/** Moves the chosen parts in the scene, as their tools do. make(middle, box) → matrix */
function moveParts(name, make) { const items = parts(), box = view.boxOf(items); moveItems(items, make(box.getCenter(new THREE.Vector3()), box)); return dropMoved(name); }
const shift = (x, y, z) => new THREE.Matrix4().makeTranslation(x, y, z);
/** From the middle of the selection to that of its plate: [x, y], or null. */
function toMiddle() {
  const { all: p } = act.freePlate(), [first] = S.selected, c = parts().length ? view.boxOf(parts()) : act.boxOf(copies());
  if (!c || c.isEmpty?.()) return null;
  const [ox, oy] = c.isBox3 ? view.plateOrigin(Math.max(0, act.instanceOf(first).plate)) : [0, 0], [a, b] = c.isBox3 ? [c.min.toArray(), c.max.toArray()] : [c.min, c.max];
  return [ox + (p.x0 + p.x1) / 2 - (a[0] + b[0]) / 2, oy + (p.y0 + p.y1) / 2 - (a[1] + b[1]) / 2];
}
const inMiddle = () => { const way = toMiddle(); return !way || Math.hypot(...way) < 0.01; };
define({ id: 'object.center', enabled: () => idle() && S.selected.length > 0 && !inMiddle(), run: () => (parts().length ? moveParts('Move Object', () => shift(...toMiddle(), 0)) : act.center()) });
define({ id: 'object.auto_drop', enabled: () => idle() && copies().length > 0, checked: drops, run: () => act.setAutoDrop(copies(), !drops()) });
define({ id: 'object.drop', enabled: () => idle() && S.selected.length > 0, run: () => (parts().length ? moveParts('Move Object', (c, box) => shift(0, 0, -box.min.z)) : act.drop()) });
define({ id: 'object.printable', enabled: () => idle() && copies().length > 0, checked: printed, run: () => act.setPrintable(copies(), !printed()) });
for (const [axis, id] of ['object.mirror_x', 'object.mirror_y', 'object.mirror_z'].entries()) define({ id, enabled: () => idle() && Boolean(object()) && !cutPiece(), run: () => (parts().length ? moveParts('Mirror Object', (c) => act.about(c, new THREE.Matrix4().makeScale(...[0, 1, 2].map((k) => (k === axis ? -1 : 1))))) : act.mirror(axis)) });
/** Several parts, or one whose mesh falls apart; "To parts" is for one mesh only (ObjectList::is_splittable). */
const splits = (toParts) => { const o = object(), one = o?.volumes.length === 1; return idle() && Boolean(o) && !parts().length && (toParts ? one && o.volumes[0].splittable : !one || o.volumes[0].splittable); };
for (const [id, toParts] of [['object.split_objects', false], ['object.to_objects', false], ['object.split_parts', true], ['object.to_parts', true]]) define({ id, enabled: () => splits(toParts) });
define({ id: 'object.simplify', enabled: () => idle() && Boolean(object()), run: openSimplify });
define({ id: 'object.edit_settings', enabled: () => idle() && solid(), run: () => toObjects('Edit Process Settings', 'Switch to per-object setting mode to edit process settings of selected objects.', 'do_not_show_object_process_tips') });
define({ id: 'object.copy_settings', enabled: () => idle() && rowsOf().length === 1, run: () => { const [row] = rowsOf(); copied = { kind: kindOf([row]), values: { ...(row.volume || row.range ? act.ownSettings({ object: row.object }) : {}), ...act.ownSettings(row) } }; emit('state'); } });
define({ id: 'object.paste_settings', enabled: () => idle() && Boolean(copied) && pasteRows().length > 0 && kindOf(rowsOf()) === copied.kind, run: paste });
for (const id of ['edit.delete', 'object.delete']) define({ id, run: remove });
/** Repairs the chosen models and says which, as in the program. */
async function fix() {
  const list = ids(), ok = await act.repair(list), names = list.map(act.objectOf).filter(Boolean), good = names.filter((o) => !o.open_edges), bad = names.filter((o) => o.open_edges), say = (one, many, some) => (some.length ? `${trCount(one, many, some.length)}:\n${some.map((o) => `   - ${o.name}`).join('\n')}` : '');
  if (ok) emit('notice', { level: bad.length ? 'warning' : 'regular', text: [say('Following model object has been repaired', 'Following model objects have been repaired', good), say('Failed to repair following model object', 'Failed to repair following model objects', bad)].filter(Boolean).join('\n') });
  return ok;
}
define({ id: 'object.fix', enabled: () => idle() && S.tool === 'none' && S.selected.length > 0, run: fix });
on('opened', ({ project }) => { if (project && S.objects.some((o) => Object.keys(act.ownSettings({ object: o.id })).length || o.volumes.some((v) => Object.keys(act.ownSettings({ object: o.id, volume: v.id })).length))) showScope('objects'); });
