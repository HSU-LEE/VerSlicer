// The context menus of canvas and list as data, by what is selected (04 §11, 06 §9; GUI_Factories.cpp). Entries are action
// ids; what an action needs before it can start is said here, next to the menus that show it. Role F.
import { S, hasModel, isMac } from '../state.js';
import { t, tr } from '../i18n.js';
import * as act from '../core/actions.js';
import { define, get, isEnabled, keyText, run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { HANDY, SHAPES } from '../core/commands.js';
import { exportStl } from '../core/files.js';
import { selectPlate } from '../core/plates.js';
import { applyToObject } from '../core/options.js';
import { pref, setPref } from '../core/prefs.js';
import { openSimplify } from '../gizmos/simplify.js';
import { swatch } from '../sidebar/filaments.js';
import { showScope } from '../sidebar/sidebar.js';
import { ask, checkBox, el, openDialog, spinInput } from '../ui/index.js';

const idle = () => S.phase !== 'slicing' && S.printerReady && !S.busy && S.tab === 'prepare';
const ids = () => [...new Set(S.selected.map((s) => s.object))];
const parts = () => S.selected.filter((s) => s.volume);
const copies = () => S.selected.filter((s) => !s.volume);
const object = () => (ids().length === 1 ? act.objectOf(S.selected[0].object) : null);
/** What the settings and the filament of the selection belong to: [{ object, volume? }] */
export const rowsOf = (selection = S.selected) => { const seen = new Set(); return selection.map(({ object: o, volume }) => ({ object: o, ...(volume && { volume }) })).filter((r) => { const k = `${r.object}:${r.volume}`; return !seen.has(k) && seen.add(k); }); };
/** All copies of the chosen objects when whole objects are meant, or just the chosen ones. */
const printed = () => copies().length > 0 && copies().every((s) => act.instanceOf(s)?.printable !== false);

// ---- filament and settings --------------------------------------------------------------------------

/** One entry for each filament, with its square; modifiers can also follow their object. */
function filaments(rows = rowsOf()) {
  const follows = rows.some((r) => r.volume && act.objectOf(r.object)?.volumes.find((v) => v.id === r.volume)?.type === 'modifier');
  return [...(follows ? [{ label: tr('Default'), run: () => act.setFilament(rows, 0) }] : []), ...S.es.filaments.map((name, slot) => ({ label: S.presets.filament.find((p) => p.name === name)?.alias ?? name, icon: () => swatch(slot, 20), run: () => act.setFilament(rows, slot + 1) }))];
}
const paints = () => rowsOf().some((r) => !r.volume || /^(part|modifier)$/.test(act.objectOf(r.object)?.volumes.find((v) => v.id === r.volume)?.type));
const change = (label) => ({ label: () => tr(label), shown: () => (S.es?.filaments.length ?? 0) > 1 && paints(), items: () => filaments() });
/** Three switches of the object that say where the material of a filament change may go. */
const flush = () => ({ label: tr('Flush Options'), shown: () => copies().length > 0 && (S.es?.filaments.length ?? 0) > 1 && used() > 1, items: [['flush_into_infill', 'Flush into objects\' infill'], ['flush_into_objects', 'Flush into this object'], ['flush_into_support', 'Flush into objects\' support']].map(([key, label]) => {
  const own = () => String(object()?.config[key] ?? S.cfg.print[key]) === '1';
  return { label: tr(label), checked: own, enabled: String(S.cfg.print.enable_prime_tower) === '1' && Boolean(object()), run: () => applyToObject(object().id, { [key]: own() ? '0' : '1' }) };
}) });
/** How many filaments the models on the plate use. */
function used() {
  const seen = new Set();
  for (const o of S.objects) if (o.instances.some((i) => i.plate === S.plate)) for (const v of o.volumes) if (v.type === 'part') { seen.add(v.extruder || o.extruder); if (v.painted.color) return 2; }
  return seen.size;
}

let copied = null; // { kind: 'part' | 'object', values }
const kindOf = (rows) => (rows.length && rows.every((r) => r.volume) ? 'part' : 'object');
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

// ---- parts of menus -----------------------------------------------------------------------------------

const TYPES = [['part', 'Part'], ['negative', 'Negative Part'], ['modifier', 'Modifier'], ['support_blocker', 'Support Blocker'], ['support_enforcer', 'Support Enforcer']];
const soon = (label, icon) => ({ label: tr(label), icon, enabled: false, title: t('obLater') });
/** The six shapes. type: as a part of the chosen object; without one: as a new object. */
export const primitives = (type) => (type
  ? [soon('Load...', 'menu_load'), '-', ...SHAPES.map(([kind, label, icon]) => ({ label: tr(label), icon, run: () => addPart(type, kind, label) })), ...(/^support_/.test(type) ? [] : ['-', soon('Text', 'menu_obj_text'), '-', soon('SVG', 'menu_obj_svg')])]
  : [...SHAPES.map(([kind]) => `shape.${kind}`), '-', soon('Text', 'menu_obj_text'), '-', soon('SVG', 'menu_obj_svg')]);
export const handyModels = () => HANDY.map(([name]) => `handy.${name}`);
const adding = () => [{ label: tr('Add Primitive'), enabled: idle, items: primitives() }, { label: tr('Add Handy models'), enabled: idle, items: handyModels() }, 'add.models'];
const only1 = () => idle() && Boolean(object()) && !parts().length;
const addTo = (label, icon, type) => ({ label: tr(label), icon, enabled: only1, items: () => primitives(type) });
const mirror = () => ({ label: tr('Mirror'), enabled: () => idle() && S.selected.length === 1, items: ['object.mirror_x', 'object.mirror_y', 'object.mirror_z'] });
const split = () => ({ label: tr('Split'), enabled: () => isEnabled('object.to_objects') || isEnabled('object.to_parts'), items: ['object.to_objects', 'object.to_parts'] });
const units = ['object.from_inches', 'object.from_meters'];
const type = () => ({ label: tr('Change type'), enabled: idle, items: TYPES.map(([id, label]) => ({ label: tr(label), checked: () => parts().some((p) => act.objectOf(p.object)?.volumes.find((v) => v.id === p.volume)?.type === id), run: () => changeType(id) })) });
/** An object keeps at least one solid part. */
function changeType(to) {
  const [p] = parts(), solid = act.objectOf(p.object).volumes.filter((v) => v.type === 'part'), moved = parts().map((x) => x.volume);
  if (to !== 'part' && solid.every((v) => moved.includes(v.id))) return ask({ icon: 'error', title: tr('%s error').replace('%s', 'VerSlicer'), text: tr('The type of the last solid object part is not to be changed.') });
  return act.setPartType(p.object, moved, to);
}
const removing = () => ({ id: 'object.delete', icon: '', keys: isMac ? keyText(get('edit.delete')) : tr('Del') });
const subdivide = () => ({ id: 'object.subdivide', label: tr('Subdivision mesh') + tr('(Lost color)') });
const settings = ['object.edit_settings', 'object.copy_settings', 'object.paste_settings'];

const MENUS = {
  empty: () => [...adding(), '-', { id: 'view.labels', keys: '' }],
  plate: () => ['plate.select_all', { id: 'edit.select_all_plates', keys: '' }, 'plate.delete_all', 'plate.arrange', 'plate.reload', 'plate.rotate', 'plate.delete', '-', ...adding(), 'plate.replace_all', ...(isEnabled('plate.unlock') ? ['plate.unlock'] : ['plate.lock']), 'plate.rename'],
  object: () => [{ id: 'object.add_instance', icon: '' }, { id: 'object.remove_instance', icon: '' }, 'object.set_instances', 'object.fill_bed', '-', 'object.individual', '-',
    { id: 'edit.clone', label: tr('Clone'), icon: '' }, 'object.fix', 'object.simplify', subdivide(), '-', 'object.boolean', 'object.center', 'object.drop', split(), mirror(), removing(), '-',
    addTo('Add part', 'menu_add_part', 'part'), addTo('Add negative part', 'menu_add_negative', 'negative'), addTo('Add modifier', 'menu_add_modifier', 'modifier'), addTo('Add support blocker', 'menu_support_blocker', 'support_blocker'), addTo('Add support enforcer', 'menu_support_enforcer', 'support_enforcer'), 'object.height_range', '-',
    'object.printable', '-', 'object.auto_drop', '-', ...settings, 'object.table', flush(), '-', 'object.reload', 'object.replace', 'object.replace_all', 'object.export_stl', 'object.export_drc', ...units, change('Change Filament')],
  part: () => [removing(), 'object.fix', 'object.simplify', subdivide(), 'object.center', 'object.drop', mirror(), split(), '-', ...settings, type(), 'object.reload', 'object.replace', 'object.replace_all', ...units, change('Change Filament'), 'object.table'],
  instance: () => ['object.individual'],
  several: () => (parts().length
    ? ['object.center', 'object.drop', 'object.fix', removing(), ...units, 'object.replace_all', split(), ...settings, '-', type(), change('Set Filament for selected items')]
    : ['object.assemble', 'object.center', 'object.drop', 'object.fix', removing(), '-', 'object.printable', '-', 'object.auto_drop', '-', ...settings, '-', ...units, 'object.replace_all', change('Set Filament for selected items'), '-', 'object.export_stl', 'object.export_stls', 'object.export_drc', 'object.export_drcs']),
  assembly: () => [removing(), '-', change(S.selected.length > 1 ? 'Set Filament for selected items' : 'Change filament')],
};
/** kind: 'empty', 'plate', 'object', 'part', 'instance', 'several' or 'assembly' */
export const menuFor = (kind) => MENUS[kind]?.() ?? [];

// ---- what the entries do --------------------------------------------------------------------------------

/** "Copies of the selected object" */
async function askInstances() {
  const o = object(), count = spinInput({ value: o.instances.length, min: 1, max: 1000, width: 120, name: tr('Number of copies:') });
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

define({ id: 'object.set_instances', enabled: only1, run: askInstances });
const inMiddle = () => { const b = act.boxOf(copies()), { all: p } = act.freePlate(); return Boolean(b) && Math.hypot((b.min[0] + b.max[0] - p.x0 - p.x1) / 2, (b.min[1] + b.max[1] - p.y0 - p.y1) / 2) < 0.01; };
define({ id: 'object.center', enabled: () => idle() && copies().length > 0 && !parts().length && !inMiddle(), run: () => act.center() });
define({ id: 'object.auto_drop', checked: () => true }); // always on until the engine lets a model float (E10)
define({ id: 'object.drop', enabled: () => idle() && copies().length > 0 && !parts().length, run: () => act.drop() });
define({ id: 'object.printable', enabled: () => idle() && copies().length > 0, checked: printed, run: () => act.setPrintable(copies(), !printed()) });
for (const [axis, id] of ['object.mirror_x', 'object.mirror_y', 'object.mirror_z'].entries()) define({ id, enabled: () => idle() && Boolean(object()) && !parts().length, run: () => act.mirror(axis) });
define({ id: 'object.simplify', enabled: () => idle() && Boolean(object()), run: openSimplify });
define({ id: 'object.edit_settings', enabled: () => idle() && S.selected.length > 0, run: () => toObjects('Edit Process Settings', 'Switch to per-object setting mode to edit process settings of selected objects.', 'do_not_show_object_process_tips') });
define({ id: 'object.copy_settings', enabled: () => idle() && rowsOf().length === 1, run: () => { const [row] = rowsOf(); copied = { kind: kindOf([row]), values: { ...(row.volume ? act.ownSettings({ object: row.object }) : {}), ...act.ownSettings(row) } }; emit('state'); } });
define({ id: 'object.paste_settings', enabled: () => idle() && Boolean(copied) && S.selected.length > 0 && kindOf(rowsOf()) === copied.kind, run: () => act.setOwnSettings(rowsOf(), copied.values) });
define({ id: 'object.export_stl', enabled: () => idle() && copies().length > 0 && Boolean(object()), run: () => exportStl(object().id) });
define({ id: 'object.export_stls', enabled: () => idle() && ids().length > 1, run: async () => { for (const id of ids()) await exportStl(id); } });
define({ id: 'export.stls', enabled: () => idle() && S.objects.length > 0, run: async () => { for (const o of S.objects) await exportStl(o.id); } });
define({ id: 'object.fix', enabled: () => idle() && S.selected.length > 0 });
on('opened', ({ project }) => { if (project && S.objects.some((o) => Object.keys(act.ownSettings({ object: o.id })).length || o.volumes.some((v) => Object.keys(act.ownSettings({ object: o.id, volume: v.id })).length))) showScope('objects'); });
