// "Edit in Parameter Table": all objects and parts in rows, the settings of the chosen cell beside it (GUI_ObjectTable.cpp,
// GUI_ObjectTableSettings.cpp; 06 §12).
import { S, first, isMac } from '../state.js';
import { tr } from '../i18n.js';
import * as act from '../core/actions.js';
import { on } from '../core/bus.js';
import { applyToTargets } from '../core/config-checks.js';
import { context, isEnabled, isOn, isShown } from '../core/config-rules.js';
import { shortName, swatch } from '../sidebar/filaments.js';
import { commit, commitTyped, modelSource } from '../settings/commit.js';
import { enumRows, label, makeField, nameOf, tooltipOf } from '../settings/field.js';
import { inMode } from '../settings/pages.js';
import { ask, checkBox, dropDown, el, focus, grid, iconButton, openDialog, textInput } from '../ui/index.js';
import { homeOf, renameTo } from './tree.js';

// ---- rows and columns --------------------------------------------------------------------------------

/** Each object, and its parts when there are several: [{ id, object, volume?, name, plate, type }] */
export function rowsOf(objects) {
  return objects.flatMap((o) => {
    const plate = homeOf(o.instances[0]) + 1, row = { object: o.id, plate, type: 'object' };
    return [{ ...row, id: `o:${o.id}`, name: o.name, filament: o.extruder || 1 }, ...(o.volumes.length > 1 ? o.volumes.map((v) => ({ ...row, id: `v:${o.id}:${v.id}`, volume: v.id, name: v.name.trimStart(), type: v.type, filament: v.extruder || o.extruder || 1 })) : [])];
  });
}
/** Objects in another order, each with its parts behind it. by: 'plate', 'name' or 'filament'; "Outside" comes after the plates. */
export function sorted(rows, { id, down }) {
  const text = (a, b) => (a < b ? -1 : a > b ? 1 : 0), place = (r) => r.plate || 100, by = { plate: (a, b) => place(a) - place(b) || text(a.name, b.name), name: (a, b) => text(a.name, b.name), filament: (a, b) => text(String(a.filament), String(b.filament)) }[id];
  const groups = [];
  for (const r of rows) if (r.type === 'object') groups.push([r]); else groups.at(-1).push(r);
  return groups.sort((a, b) => (down ? -1 : 1) * by(a[0], b[0])).flat();
}
const PRINTS = /^(object|part|modifier)$/, whole = (r) => r.type === 'object';
const targetOf = (r) => ({ object: r.object, ...(r.volume && { volume: r.volume }) }), sourceOf = (r) => modelSource(r.volume ? 'part' : 'object', () => [targetOf(r)]);
const valueOf = (r, key) => String(first(sourceOf(r).cfg()[key]) ?? '');
const number = (digits) => (v) => (Number.isFinite(Number.parseFloat(v)) ? Number.parseFloat(v).toFixed(digits) : v);
// Columns that hold a setting: how it is written, and the group of settings shown beside them.
const SETTINGS = {
  layer_height: { title: 'Layer height', group: 'Quality', show: number(2), objects: true, width: 62 }, wall_loops: { title: 'Wall loops', group: 'Strength', show: number(0), width: 48, align: 'center' },
  sparse_infill_density: { title: 'Infill density(%)', group: 'Strength', show: number(1), width: 83, align: 'center' }, enable_support: { title: 'Support', group: 'Support', objects: true, width: 33, align: 'center' },
  brim_type: { title: 'Brim', group: 'Support', objects: true, width: 56 }, outer_wall_speed: { title: 'Outer wall speed', group: 'Speed', show: number(0), width: 90 },
};
const BRIM = { auto_brim: 'Auto', brim_ears: 'Mouse ear', painted: 'Painted', outer_only: 'Outer brim only', inner_only: 'Inner brim only', outer_and_inner: 'Outer and inner brim', no_brim: 'No-brim' };
/** "1: PLA", or the whole name of a filament of another kind (convert_filament_string). */
export const shortFilament = (name, slot) => { const kind = ['PLA', 'ABS', 'PETG', 'TPU'].find((k) => name.includes(k)); return kind ? `${slot + 1}: ${kind}` : name; };

/** The settings of a group (SettingsFactory::PART_CATEGORY_SETTINGS and OBJECT_CATEGORY_SETTINGS), those of parts and those only objects have. */
const PART = {
  Quality: ['bridge_density', 'zaa_enabled', 'zaa_minimize_perimeter_height', 'zaa_dont_alternate_fill_direction', 'zaa_min_z', 'ironing_type', 'ironing_flow', 'ironing_spacing', 'make_overhang_printable', 'bridge_flow', 'ironing_inset', 'ironing_expansion'],
  Strength: ['wall_loops', 'top_shell_layers', 'top_shell_thickness', 'top_surface_density', 'bottom_shell_layers', 'bottom_shell_thickness', 'bottom_surface_density', 'sparse_infill_density', 'sparse_infill_pattern', 'lateral_lattice_angle_1', 'lateral_lattice_angle_2', 'infill_overhang_angle', 'infill_anchor', 'infill_anchor_max', 'top_surface_pattern', 'bottom_surface_pattern', 'internal_solid_infill_pattern', 'align_infill_direction_to_model', 'extra_solid_infills', 'infill_combination', 'infill_combination_max_layer_height', 'infill_wall_overlap', 'top_bottom_infill_wall_overlap', 'solid_infill_direction', 'infill_direction', 'bridge_angle', 'internal_bridge_angle', 'minimum_sparse_infill_area'],
  Support: [],
  Speed: ['outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'top_surface_speed', 'internal_solid_infill_speed', 'enable_overhang_speed', 'overhang_1_4_speed', 'overhang_2_4_speed', 'overhang_3_4_speed', 'overhang_4_4_speed', 'bridge_speed', 'gap_infill_speed', 'internal_bridge_speed'],
};
const OBJECT = {
  ...PART,
  Quality: ['bridge_density', 'zaa_enabled', 'layer_height', 'zaa_minimize_perimeter_height', 'seam_position', 'zaa_dont_alternate_fill_direction', 'slice_closing_radius', 'zaa_min_z', 'resolution', 'xy_hole_compensation', 'xy_contour_compensation', 'elefant_foot_compensation', 'ironing_type', 'make_overhang_printable_angle', 'ironing_flow', 'make_overhang_printable_hole_size', 'ironing_spacing', 'wall_sequence', 'precise_z_height', 'make_overhang_printable', 'bridge_flow', 'ironing_inset', 'ironing_expansion'],
  Support: ['brim_type', 'brim_width', 'brim_object_gap', 'brim_flow_ratio', 'brim_use_efc_outline', 'enable_support', 'support_type', 'support_threshold_angle', 'support_threshold_overlap', 'support_on_build_plate_only', 'support_filament', 'support_interface_filament', 'support_expansion', 'support_style', 'tree_support_brim_width', 'tree_support_branch_angle', 'tree_support_branch_angle_organic', 'tree_support_wall_count', 'tree_support_branch_diameter_angle', 'support_bottom_z_distance', 'support_top_z_distance', 'support_base_pattern', 'support_base_pattern_spacing', 'support_interface_top_layers', 'support_interface_bottom_layers', 'support_interface_spacing', 'support_bottom_interface_spacing', 'support_object_xy_distance', 'bridge_no_support', 'max_bridge_length', 'support_critical_regions_only', 'support_remove_small_overhang', 'support_object_first_layer_gap'],
  Speed: [...PART.Speed.slice(0, 12), 'support_speed', 'internal_bridge_speed', 'support_interface_speed'],
};
/** [[group, keys]] beside a cell: the group of its column; of name, plate and the box everything that was changed; of the filament nothing. */
export function groupsFor(row, column, changed) {
  if (!row || column === 'filament' || !PRINTS.test(row.type)) return [];
  const all = whole(row) ? OBJECT : PART, group = SETTINGS[column.replace(/^reset_/, '')]?.group;
  return group ? [[group, all[group]]] : Object.entries(all).map(([name, keys]) => [name, keys.filter(changed)]).filter(([, keys]) => keys.length);
}
const NAMES = { top_shell_layers: 'Top Solid Layers', top_shell_thickness: 'Top Minimum Shell Thickness', top_surface_density: 'Top Surface Density', bottom_shell_layers: 'Bottom Solid Layers', bottom_shell_thickness: 'Bottom Minimum Shell Thickness', bottom_surface_density: 'Bottom Surface Density' };

// ---- the dialog ----------------------------------------------------------------------------------------

const busy = () => S.phase === 'slicing';
/** The icon beside "Process": the table can do nothing with several nozzles yet, in the program either. */
export function openAll() {
  if ([S.cfg.printer.nozzle_diameter ?? ''].flat().length > 1) return ask({ icon: 'warning', title: tr('Not available'), text: tr('Currently, the object configuration form cannot be used with a multiple-extruder printer.') });
  return open(S.selected[0]);
}
/** at: { object, volume? } whose row is chosen first */
export async function open(at) {
  let sort = { id: 'plate', down: false }, marked = [], copied = null, editing = false; // marked: more rows in the column of the chosen cell
  const rowAt = (id) => table.rows.find((r) => r.id === id), can = (row, column) => { const c = SETTINGS[column]; return column === 'plate' ? false : column === 'name' ? true : column === 'printable' ? whole(row) : column === 'filament' ? PRINTS.test(row.type) : Boolean(c) && PRINTS.test(row.type) && (whole(row) || !c.objects); };

  // -- cells
  const tick = (name, checked, onChange) => checkBox({ name, checked, disabled: busy(), onChange });
  const setting = (key, c) => (row) => {
    if (!can(row, key)) return '';
    const v = valueOf(row, key);
    if (key === 'enable_support') return tick(tr(isOn(v) ? 'Support Enabled' : 'Support Disabled'), isOn(v), (on) => commit(sourceOf(row), key, on ? '1' : '0'));
    return el('span', { class: 'vs-obj-cell' }, key === 'brim_type' ? tr(BRIM[v] ?? v) : c.show(v));
  };
  const back = (key) => (row) => (can(row, key) && sourceOf(row).changed(key) ? iconButton({ icon: 'lock_normal', title: () => tr('Reset parameter'), name: tr('Reset parameter'), disabled: busy(), onClick: () => sourceOf(row).reset(key) }) : '');
  const columns = [
    { id: 'printable', title: tr('Printable'), width: 71, align: 'center', cell: (r) => (whole(r) ? tick(tr('Printable'), act.objectOf(r.object).instances[0].printable !== false, (on) => act.setPrintable(copiesOf(r), on)) : '') },
    { id: 'plate', title: tr('Plate'), sortable: true, width: 68, align: 'center', cell: (r) => (whole(r) ? (r.plate ? String(r.plate) : tr('Outside')) : '') },
    { id: 'name', title: tr('Name'), sortable: true, width: 140, cell: (r) => el('span', { class: `vs-obj-cell ${whole(r) ? '' : 'vs-obj-inner'}`.trim(), title: r.name }, r.name) },
    { id: 'filament', title: tr('Filament'), sortable: true, width: 93, cell: (r) => (can(r, 'filament') ? swatch(r.filament - 1, 22, { width: 48, height: 22 }) : '') },
    ...Object.entries(SETTINGS).flatMap(([key, c]) => [{ id: key, title: tr(c.title), width: c.width, align: c.align, cell: setting(key, c) }, { id: `reset_${key}`, title: '', width: 28, align: 'center', cell: back(key) }]),
  ];
  const copiesOf = (r) => act.objectOf(r.object).instances.map((i) => ({ object: r.object, instance: i.id }));

  // -- editing
  const cellOf = (row, column) => table.querySelector(`tr[data-row="${CSS.escape(row)}"] td[data-column="${column}"]`);
  function edit(id, column, typed) {
    const row = rowAt(id), td = cellOf(id, column);
    if (busy() || editing || !td || !can(row, column)) return;
    if (column === 'printable' || column === 'enable_support') { td.querySelector('input')?.click(); return; }
    if (column === 'filament' || column === 'brim_type') {
      const list = column === 'filament' ? S.es.filaments.map((name, slot) => ({ value: slot + 1, label: shortFilament(shortName(name), slot), icon: () => swatch(slot, 20) })) : enumRows('brim_type').map((x) => ({ value: x.value, label: tr(BRIM[x.value] ?? x.label) }));
      dropDown({ anchor: td, label: tr(column === 'filament' ? 'Filament' : 'Brim'), value: column === 'filament' ? row.filament : valueOf(row, column), items: list, iconSize: 20, onPick: (item) => { if (column === 'filament') act.setFilament([targetOf(row)], item.value); else commit(sourceOf(row), column, item.value); } });
      return;
    }
    const before = column === 'name' ? row.name : SETTINGS[column].show(valueOf(row, column)), field = textInput({ value: before, width: '100%', height: 26, className: 'vs-obj-edit', label: columns.find((c) => c.id === column).title, inputmode: column === 'name' ? undefined : 'decimal',
      onChange: (text) => { if (column === 'name') renameTo(row, text); else commitTyped(sourceOf(row), column, text); } });
    const end = () => { if (!editing) return; editing = false; draw(); };
    editing = true;
    td.replaceChildren(field);
    field.input.setAttribute('data-enter', ''); // Enter ends the cell, not the dialog
    field.input.addEventListener('blur', end);
    field.input.addEventListener('keydown', (e) => {
      if (e.isComposing || !/^(Enter|Escape|Tab)$/.test(e.key)) return;
      if (e.key === 'Escape') field.input.value = before;
      if (e.key !== 'Tab') { e.preventDefault(); e.stopPropagation(); }
      field.input.blur();
      const next = cellOf(id, column);
      if (next) focus(next);
    });
    field.select();
    if (typed !== undefined) { field.input.value = typed; field.input.setSelectionRange(typed.length, typed.length); field.input.dispatchEvent(new Event('input')); }
  }

  // -- copying down a column
  const same = () => { const [id, column] = table.cell ?? []; return id ? [...new Set([id, ...marked])].map(rowAt).filter((r) => r && can(r, column)) : []; };
  function copy() {
    const [id, column] = table.cell ?? [], row = id && rowAt(id);
    if (row) copied = { column, many: marked.length > 1, value: column === 'name' ? row.name : column === 'filament' ? row.filament : column === 'printable' ? act.objectOf(row.object).instances[0].printable !== false : SETTINGS[column] && can(row, column) ? valueOf(row, column) : undefined };
  }
  async function paste() {
    const [, column] = table.cell ?? [], rows = same();
    if (!copied || busy()) return;
    const wrong = copied.many ? 'Copying multiple cells is not supported.' : copied.column !== column ? 'One cell can only be copied to one or more cells in the same column.' : '';
    if (wrong) { await ask({ icon: 'warning', title: tr('%s warning').replace('%s', 'VerSlicer'), text: tr(wrong) }); return; }
    if (!rows.length || copied.value === undefined) return;
    if (column === 'name') for (const r of rows) await renameTo(r, copied.value);
    else if (column === 'filament') await act.setFilament(rows.map(targetOf), copied.value);
    else if (column === 'printable') await act.setPrintable(rows.flatMap(copiesOf), copied.value);
    else if (rows.length === 1) await commit(sourceOf(rows[0]), column, copied.value);
    else await applyToTargets(rows.map(targetOf), { [column]: copied.value });
  }
  function mark(ids) { marked = ids; const [, column] = table.cell ?? []; for (const td of table.querySelectorAll('td')) td.classList.toggle('vs-obj-marked', marked.length > 1 && td.dataset.column === column && marked.includes(td.parentNode.dataset.row)); }
  /** Shift: from the chosen cell to another one of its column. */
  function reach(to) { const ids = table.rows.map((r) => r.id), [a, b] = [ids.indexOf(table.cell[0]), ids.indexOf(to)].sort((x, y) => x - y); mark(ids.slice(a, b + 1)); }

  const table = grid({ columns, label: tr('Object/Part Settings'), className: 'vs-obj-table', sort, rows: sorted(rowsOf(S.objects), sort), onSort: (next) => { sort = next; mark([]); draw(); },
    onCell: (id, column) => {
      mark([]);
      const row = rowAt(id), o = act.objectOf(row.object), i = o.instances.find((x) => x.plate === S.plate) ?? o.instances[0];
      act.select(row.volume ? [{ object: o.id, instance: i.id, volume: row.volume }] : copiesOf(row));
      beside();
    },
    onKey: (e, [id, column]) => {
      const command = isMac ? e.metaKey : e.ctrlKey;
      if (command && e.code === 'KeyC') { copy(); return true; }
      if (command && e.code === 'KeyV') { paste(); return true; }
      if (e.shiftKey && /^Arrow(Up|Down)$/.test(e.key)) { const ids = table.rows.map((r) => r.id), from = ids.indexOf(id), last = marked.length > 1 ? ids.indexOf(marked[0]) === from ? ids.indexOf(marked.at(-1)) : ids.indexOf(marked[0]) : from, to = ids[last + (e.key === 'ArrowDown' ? 1 : -1)]; if (to) reach(to); return true; }
      if (/^(Enter|F2| )$/.test(e.key) || (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey && !e.isComposing)) {
        if (column.startsWith('reset_')) { cellOf(id, column).querySelector('button')?.click(); return true; }
        const free = column === 'name' || SETTINGS[column]?.show;
        edit(id, column, e.key.length === 1 && e.key !== ' ' && free ? e.key : undefined);
        return true;
      }
      return false;
    } });
  // The first click chooses a cell, the next one goes into it.
  let was = null;
  table.addEventListener('pointerdown', (e) => { const td = e.target.closest('td'); was = td && table.cell && td === cellOf(...table.cell) ? td : null; if (td && e.shiftKey && table.cell && td.dataset.column === table.cell[1]) { e.preventDefault(); reach(td.parentNode.dataset.row); } }, true);
  table.addEventListener('mousedown', (e) => { if (e.shiftKey && marked.length > 1) { e.preventDefault(); e.stopPropagation(); } }, true);
  table.addEventListener('click', (e) => { const td = e.target.closest('td'); if (td && td === was && !e.target.closest('button, input, label')) edit(td.parentNode.dataset.row, td.dataset.column); });
  table.addEventListener('dblclick', (e) => { const td = e.target.closest('td'); if (td && !e.target.closest('button, input, label')) edit(td.parentNode.dataset.row, td.dataset.column); });

  // -- the settings beside it
  const side = el('div', { class: 'vs-obj-side' });
  let built = '', lines = [];
  function beside() {
    const [id, column] = table.cell ?? [], row = id && rowAt(id);
    if (!row) { side.replaceChildren(); built = ''; return; }
    const source = sourceOf(row), groups = groupsFor(row, column, (k) => source.has(k) && source.own(k)), key = JSON.stringify([id, groups]);
    if (key !== built) {
      built = key;
      lines = [];
      side.replaceChildren(...groups.map(([group, keys]) => el('fieldset', { class: 'vs-obj-group' }, el('legend', {}, tr(group)), keys.filter((k) => source.has(k)).map((k) => {
        const f = makeField(k, source), node = el('div', { class: 'vs-obj-line', 'data-line': k }, f.reset, label(`${NAMES[k] ? tr(NAMES[k]) : nameOf(k)}:`, k, { tip: () => tooltipOf(k) }), f.node);
        lines.push({ f, node, k });
        return node;
      }))));
    }
    const cfg = source.cfg(), c = context(cfg, { index: 0, tab: source.tab });
    for (const { f, node, k } of lines) { node.hidden = !(inMode(k) && isShown(k, cfg, c)); if (!node.hidden) f.update(!busy() && isEnabled(k, cfg, c)); }
    for (const box of side.children) box.hidden = ![...box.querySelectorAll('.vs-obj-line')].some((n) => !n.hidden);
  }
  function draw() {
    if (editing) return;
    table.rows = sorted(rowsOf(S.objects), sort);
    mark(marked.filter(rowAt));
    beside();
  }

  const wide = columns.reduce((n, c) => n + c.width, 0) + 11 + 442, dialog = openDialog({ title: tr('Object/Part Settings'), className: 'vs-obj-params', padding: false, resizable: true, width: `min(${wide}px, 100vw - 24px)`, height: 'max(455px, 40vh)', body: el('div', { class: 'vs-obj-both' }, table, side), focus: table });
  const offs = [on('job', draw), on('settings', beside), on('mode', beside), on('state', () => { if (busy() !== shut) { shut = busy(); draw(); } })];
  let shut = busy();
  const start = table.rows.find((r) => r.object === at?.object && r.volume === at.volume) ?? table.rows.find((r) => r.object === at?.object);
  if (start) { table.cell = [start.id, 'name']; focus(cellOf(start.id, 'name')); beside(); } else dialog.box.focus();
  await dialog.closed;
  for (const off of offs) off();
}
