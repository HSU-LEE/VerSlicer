// The desktop's commands: names, icons, keys and places, from MainFrame.cpp, GUI_Factories.cpp, GLCanvas3D.cpp and
// KBShortcutsDialog.cpp. What core/ can do already is connected here; everything else stays greyed until its owner
// calls define({ id, run, enabled, … }).
import { S, hasModel } from '../state.js';
import { tr } from '../i18n.js';
import { define } from './actions-registry.js';
import * as act from './actions.js';
import { emit } from './bus.js';
import { addHandyModel, exportGcode, exportGeneric, exportMeshes, exportSliced, mayLeaveProject, newProject, saveProject } from './files.js';
import { canRedo, canUndo, redo, undo } from './history.js';
import { removePlate } from './plates.js';
import { pref, setPref } from './prefs.js';
import { cancelSlice, fresh, hasPrintable, sliceAll, slicePlate } from './slicing.js';

const canvas = 'canvas', preview = 'preview', frame = 'frame', list = 'list', view = [canvas, preview], edit = [canvas, list], anywhere = [frame, canvas, list];
// [id, label or [text, context], icon, keys, when, limit]
const COMMANDS = [
  // File
  ['file.new_window', 'New Window'], ['file.new', 'New Project', '', 'C+N', frame], ['file.open', 'Open Project…', 'menu_open', 'C+O', frame],
  ['file.recent', 'Recent files'], ['file.save', 'Save Project', 'menu_save', 'C+S', frame], ['file.save_as', 'Save Project as…', 'menu_save', 'C+Shift+S', frame],
  ['file.import', 'Import 3MF/STL/STEP/SVG/OBJ/AMF…', 'menu_import', 'C+I', frame], ['file.import_zip', 'Import Zip Archive…', 'menu_import'], ['file.import_configs', 'Import Configs…', 'menu_import'],
  ['export.stl', 'Export all objects as one STL…', 'menu_export_stl'], ['export.stls', 'Export all objects as STLs…', 'menu_export_stl'],
  ['export.drc', 'Export all objects as one DRC…', 'menu_export_stl'], ['export.drcs', 'Export all objects as DRCs…', 'menu_export_stl'],
  ['export.generic_3mf', 'Export Generic 3MF…', 'menu_export_sliced_file'], ['export.sliced', 'Export plate sliced file…', 'menu_export_sliced_file', 'C+G', frame],
  ['export.sliced_all', 'Export all plate sliced file…', 'menu_export_sliced_file'], ['export.gcode', 'Export G-code…', 'menu_export_gcode'],
  ['export.toolpaths', 'Export toolpaths as OBJ…', 'menu_export_toolpaths'], ['export.configs', 'Export Preset Bundle…', 'menu_export_config'],
  ['file.preset_bundle', 'Preset Bundle'],
  // Edit
  ['edit.undo', 'Undo', 'menu_undo', 'C+Z', anywhere], ['edit.redo', 'Redo', 'menu_redo', 'C+Y', anywhere],
  ['edit.cut', 'Cut', 'menu_cut', 'C+X', edit], ['edit.copy', 'Copy', 'menu_copy', 'C+C', edit], ['edit.paste', 'Paste', 'menu_paste', 'C+V', edit],
  ['edit.delete', 'Delete selected', 'menu_remove', ['Del', 'Backspace'], edit], ['edit.delete_all', 'Delete all', 'menu_remove', 'C+D', edit],
  ['edit.clone', 'Clone selected', 'menu_remove', 'C+K', edit], ['plate.duplicate', 'Duplicate Current Plate', 'menu_remove'],
  ['edit.select_all', 'Select all', '', 'C+A', edit], ['edit.select_all_plates', 'Select All Plates', '', 'C+Shift+A', edit], ['edit.deselect', 'Deselect all', '', 'Esc', edit],
  // View
  ['view.default', 'Default View', '', 'C+0', view], ['view.top', 'Top', '', 'C+1', view], ['view.bottom', 'Bottom', '', 'C+2', view], ['view.front', 'Front', '', 'C+3', view], ['view.rear', 'Rear', '', 'C+4', view],
  ['view.left', ['Left', 'Camera'], '', 'C+5', view], ['view.right', ['Right', 'Camera'], '', 'C+6', view], ['view.plate', 'Default View', '', 'C+7', view],
  ['view.perspective', 'Use Perspective View'], ['view.orthogonal', 'Use Orthogonal View'], ['view.auto_perspective', 'Auto Perspective'],
  ['view.gcode_window', 'Show &G-code Window', '', 'C', view], ['view.navigator', 'Show 3D Navigator'], ['view.gridlines', 'Show Gridlines'], ['view.reset_layout', 'Reset Window Layout'],
  ['view.labels', 'Show &Labels', '', 'C+E', canvas], ['view.overhang', 'Show &Overhang'], ['view.outline', 'Show Selected Outline (beta)'], ['view.axes', 'Axes'], ['view.zoom_button', 'Zoom button'],
  ['view.zoom_in', 'Zoom in', '', 'I', view], ['view.zoom_out', 'Zoom out', '', 'O', view], ['view.fit', 'Fit camera to scene or selected object.'],
  ['view.sidebar', 'Collapse/Expand the sidebar', '', 'Shift+Tab', view], ['tab.toggle', 'Switch between Prepare/Preview', '', 'Tab', view],
  // Preferences, Help
  ['app.preferences', 'Preferences', '', { mac: '⌘,', other: 'Ctrl+P' }, frame], ['help.shortcuts', 'Keyboard Shortcuts', '', '?', [frame, canvas, preview]], ['help.wizard', 'Setup Wizard'],
  ['help.config_folder', 'Show Configuration Folder', '', '', '', 'N6'], ['help.tip', 'Show Tip of the Day'], ['help.updates', 'Check for Updates'],
  ['help.network_test', 'Open Network Test', '', '', '', 'N7'], ['help.about', () => tr('&About %s').replace(/ ?\(&.\)|&/, '').replace('%s', 'VerSlicer')],
  // Calibration
  ['calib.temperature', 'Temperature'], ['calib.flowrate', 'Max flowrate'], ['calib.pressure_advance', 'Pressure advance'], ['calib.flow_ratio', 'Flow ratio'], ['calib.retraction', 'Retraction'],
  ['calib.cornering', 'Cornering'], ['calib.shaping_frequency', 'Input Shaping Frequency'], ['calib.shaping_damping', 'Input Shaping Damping/zeta factor'], ['calib.vfa', 'VFA'], ['calib.guide', 'Calibration Guide'],
  // Smart Print
  ['smart.analyze', 'Analyze current plate'], ['smart.analyze_all', 'Analyze all plates'], ['smart.slice', 'Smart slice'], ['smart.sign_in', () => tr('Sign in to Bambu Lab…'), '', '', '', 'N4'],
  ['smart.sign_out', 'Sign out of Bambu Lab'], ['smart.printer_control', 'Allow AI printer control', '', '', '', 'N5'], ['smart.undo_ai', 'Undo last AI change'], ['smart.learned', () => tr('What VerSlicer learned…')],
  ['smart.failures', 'View failure history'], ['smart.privacy', () => tr('Privacy and data…')], ['smart.scope', () => tr('About Smart Print scope…')],
  // Slice and Print buttons
  ['slice.plate', 'Slice plate', '', 'C+R', frame], ['slice.all', 'Slice all'], ['slice.cancel', 'Cancel'],
  ['print.connect', 'Print with Bambu Connect', '', '', '', 'N17'], ['print.plate', 'Print plate', '', 'C+Shift+G', frame, 'N2'], ['print.all', 'Print all', '', '', '', 'N2'], ['print.send', 'Send', '', '', '', 'N2'],
  ['print.send_all', 'Send all', '', '', '', 'N2'], ['print.multi', 'Send to Multi-device', '', '', '', 'N2'], ['print.export_sliced', 'Export plate sliced file'], ['print.export_sliced_all', 'Export all sliced file'],
  ['print.export_gcode', 'Export G-code file'], ['print.host', 'Print', '', '', '', 'N3'],
  // Toolbar over the canvas
  ['add.models', 'Add Models'], ['plate.add', 'Add plate', 'toolbar_add_plate'], ['orient.auto', 'Auto orient all/selected objects', 'toolbar_orient', 'Q', canvas], ['orient.plate', 'Auto orient all objects on current plate', '', 'Shift+Q', canvas],
  ['arrange.panel', 'Arrange options', 'toolbar_arrange'], ['arrange.all', 'Arrange all objects', 'toolbar_arrange', 'A', canvas], ['arrange.plate', 'Arrange objects on selected plates', '', 'Shift+A', canvas],
  ['object.split_objects', 'Split to objects', 'split_objects'], ['object.split_parts', 'Split to parts', 'split_parts'], ['tool.layer_height', 'Variable layer height', 'toolbar_variable_layer_height'], ['view.assembly', 'Assembly View', 'toolbar_assemble'],
  // Gizmos; key and icon as in GLGizmosManager.cpp
  ['tool.move', 'Move', 'toolbar_move', 'M', canvas], ['tool.rotate', 'Rotate', 'toolbar_rotate', 'R', canvas], ['tool.scale', 'Scale', 'toolbar_scale', 'S', canvas], ['tool.flatten', 'Lay on face', 'toolbar_flatten', 'F', canvas],
  ['tool.cut', 'Cut', 'toolbar_cut', 'C', canvas], ['tool.boolean', 'Mesh Boolean', 'toolbar_meshboolean', 'B', canvas], ['tool.support', 'Support Painting', 'toolbar_support', 'L', canvas], ['tool.seam', 'Seam painting', 'toolbar_seam', 'P', canvas],
  ['tool.fuzzy', 'Paint-on fuzzy skin', 'toolbar_fuzzy_skin_paint', 'H', canvas], ['tool.color', 'Color Painting', 'mmu_segmentation', 'N', canvas], ['tool.text', 'Emboss', 'toolbar_text', 'T', canvas], ['tool.measure', 'Measure', 'toolbar_measure', 'U', canvas],
  ['tool.assemble', 'Assemble', 'toolbar_assembly', 'Y', canvas], ['tool.brim_ears', 'Brim Ears', 'toolbar_brimears', 'E', canvas], ['tool.svg', 'SVG'], ['tool.simplify', 'Simplify'],
  // Context menus: plate
  ['plate.select_all', 'Select All'], ['plate.delete_all', 'Delete All'], ['plate.arrange', 'Arrange'], ['plate.reload', 'Reload All', '', '', '', 'N11'], ['plate.rotate', 'Auto Rotate'], ['plate.delete', 'Delete Plate', 'menu_delete'],
  ['plate.replace_all', 'Replace all with 3D files…'], ['plate.lock', 'Lock'], ['plate.unlock', 'Unlock'], ['plate.rename', 'Edit Plate Name'], ['plate.settings', 'Customize current plate'], ['plate.front', 'Move plate to the front'],
  // Context menus: object, part
  ['object.add_instance', 'Add instance', 'instance_add', '+', canvas], ['object.remove_instance', 'Remove instance', 'instance_remove', '-', canvas], ['object.set_instances', 'Set number of instances…'], ['object.fill_bed', 'Fill bed with instances…'],
  ['object.individual', 'Set as an individual object'], ['object.fix', 'Fix model'], ['object.simplify', 'Simplify Model'], ['object.subdivide', 'Subdivision mesh'], ['object.boolean', 'Mesh boolean'], ['object.assemble', 'Assemble'],
  ['object.center', 'Center'], ['object.drop', 'Drop'], ['object.mirror_x', 'Along X axis', 'menu_mirror_x'], ['object.mirror_y', 'Along Y axis', 'menu_mirror_y'], ['object.mirror_z', 'Along Z axis', 'menu_mirror_z'],
  ['object.to_objects', 'To objects', 'menu_split_objects'], ['object.to_parts', 'To parts', 'menu_split_parts'], ['object.delete', 'Delete', 'menu_delete'],
  ['object.height_range', 'Height range Modifier', 'height_range_modifier'], ['object.printable', 'Printable', '', 'V', canvas], ['object.auto_drop', 'Auto Drop'],
  ['object.edit_settings', 'Edit Process Settings'], ['object.copy_settings', 'Copy Process Settings'], ['object.paste_settings', 'Paste Process Settings'], ['object.table', 'Edit in Parameter Table'],
  ['object.reload', 'Reload from disk', '', '', '', 'N11'], ['object.replace', 'Replace 3D file…'], ['object.replace_all', 'Replace all with 3D files…'], ['object.export_stl', 'Export as one STL…'], ['object.export_stls', 'Export as STLs…'],
  ['object.export_drc', 'Export as one DRC…'], ['object.export_drcs', 'Export as DRCs…'], ['object.from_inches', 'Convert from inches'], ['object.to_inches', 'Restore to inches'], ['object.from_meters', 'Convert from meters'], ['object.to_meters', 'Restore to meters'],
  ['object.uncut', 'Invalidate cut info'], ['object.edit_text', 'Edit text', 'cog'], ['object.edit_svg', 'Edit SVG', 'cog'],
  // Preview
  ['preview.one_layer', 'On/Off one layer mode of the vertical slider', '', 'L', preview], ['preview.jump', 'Jump to Layer', '', 'Shift+G', preview],
  // Sidebar, settings
  ['search.objects', 'Search', '', 'C+F', frame], ['assistant.toggle', 'Open AI assistant'], ['assistant.voice', 'Voice input (speech)'],
];
for (const [id, label, icon, keys, when, limit] of COMMANDS) define({ id, label, icon: icon || '', keys: keys || '', when: when || '', ...(limit ? { limit } : {}) });

/** The six shapes and eight models of the menus "Add Primitive" and "Add Handy models": id shape.cube, handy.benchy … */
export const SHAPES = [['cube', 'Cube', 'menu_obj_cube'], ['cylinder', 'Cylinder', 'menu_obj_cylinder'], ['sphere', 'Sphere', 'menu_obj_sphere'], ['cone', 'Cone', 'menu_obj_cone'], ['disc', 'Disc', 'menu_obj_disc'], ['torus', 'Torus', 'menu_obj_torus']];
export const HANDY = [['cube', 'Orca Cube', 'OrcaCube_v2.3mf'], ['tolerance', 'Orca Tolerance Test', 'OrcaToleranceTest.drc'], ['benchy', '3DBenchy', '3DBenchy.drc'], ['cat', 'Cali Cat', 'calicat.drc'], ['fdm', 'Autodesk FDM Test', 'ksr_fdmtest_v4.drc'],
  ['voron', 'Voron Cube', 'Voron_Design_Cube_v7.drc'], ['bunny', 'Stanford Bunny', 'Stanford_Bunny.drc'], ['string_hell', 'Orca String Hell', 'Orca_stringhell.drc']];

// ---- what core/ can do already --------------------------------------------------------------------

const idle = () => S.phase !== 'slicing' && S.printerReady && !S.busy;
const adding = () => idle() && !S.project.only; // nothing comes to a file that is only looked at
const prepare = () => idle() && S.tab === 'prepare';
const picked = () => prepare() && S.selected.length > 0;
const oneObject = () => picked() && new Set(S.selected.map((s) => s.object)).size === 1;
const connect = (id, run, enabled = idle, more = {}) => define({ id, run, enabled, ...more });
const sliceable = () => idle() && hasPrintable();
const exportable = () => { const r = fresh(); return idle() && Boolean(r) && !r.summary.outside; };
const chosen = () => S.selected[0]?.object, copies = () => S.selected.filter((s) => !s.volume).map(({ object, instance }) => ({ object, instance }));

connect('file.new', async () => await mayLeaveProject('new') && newProject());
connect('file.save', () => saveProject(), () => idle() && S.project.dirty && !S.project.only);
connect('file.save_as', () => saveProject({ as: true }), () => idle() && !S.project.only); // also without a model
const withModels = () => idle() && S.objects.length > 0;
for (const format of ['stl', 'drc']) {
  connect(`export.${format}`, () => exportMeshes({ format }), withModels);
  connect(`export.${format}s`, () => exportMeshes({ format, each: true }), withModels);
  connect(`object.export_${format}`, () => exportMeshes({ format, items: oneObject() ? [{ object: chosen() }] : copies() }), () => idle() && copies().length > 0);
  connect(`object.export_${format}s`, () => exportMeshes({ format, items: copies(), each: true }), () => idle() && copies().length > 1);
}
connect('export.generic_3mf', () => exportGeneric(), withModels);
connect('export.sliced', () => exportSliced(), exportable);
connect('print.export_sliced', () => exportSliced(), exportable);
connect('export.gcode', () => exportGcode(), exportable);
connect('print.export_gcode', () => exportGcode(), exportable);

connect('edit.undo', undo, () => canUndo() && S.tab === 'prepare');
connect('edit.redo', redo, () => canRedo() && S.tab === 'prepare');
connect('edit.delete', () => act.remove(S.selected), picked);
connect('object.delete', () => act.remove(S.selected), picked);
connect('edit.delete_all', act.removeEverything, () => prepare() && S.objects.length > 0);
connect('edit.select_all', () => act.select(act.everything()), () => prepare() && hasModel());
connect('plate.select_all', () => act.select(act.everything()), () => prepare() && hasModel());
connect('edit.select_all_plates', () => act.select(S.objects.flatMap((o) => o.instances.map((i) => ({ object: o.id, instance: i.id })))), () => prepare() && S.objects.length > 0);
connect('edit.deselect', () => act.select([]), picked);

connect('slice.plate', () => { emit('goto', { tab: 'preview' }); return slicePlate(); }, () => sliceable() && !fresh());
connect('slice.all', () => { emit('goto', { tab: 'preview' }); return sliceAll(); }, () => idle() && S.plates.some((_, n) => hasPrintable(n) && !fresh(n)));
connect('slice.cancel', cancelSlice, () => S.phase === 'slicing');

connect('plate.delete', (ctx) => removePlate(ctx.plate ?? S.plate), () => prepare() && S.plates.length > 1);
connect('plate.delete_all', act.removeAll, () => prepare() && hasModel());

connect('object.add_instance', () => act.addInstances(1), oneObject);
connect('object.remove_instance', () => act.removeInstance(), () => oneObject() && act.objectOf(chosen())?.instances.length > 1);
connect('object.fix', () => act.repair([...new Set(S.selected.map((s) => s.object))]), picked);
connect('object.center', () => act.center(), picked);
for (const [axis, id] of ['object.mirror_x', 'object.mirror_y', 'object.mirror_z'].entries()) connect(id, () => act.mirror(axis), oneObject);
for (const [id, into] of [['object.split_objects', 'objects'], ['object.to_objects', 'objects'], ['object.split_parts', 'parts'], ['object.to_parts', 'parts']]) connect(id, () => act.split(chosen(), into), oneObject);

for (const [kind, label, icon] of SHAPES) define({ id: `shape.${kind}`, label, icon, keys: '', when: '', enabled: adding, run: () => act.addShape(kind, tr(label)) });
for (const [name, label, file] of HANDY) define({ id: `handy.${name}`, label, icon: '', keys: '', when: '', enabled: adding, run: () => addHandyModel(file) });

/** Menu entries that switch a preference; the parts that draw listen to 'prefs'. */
const shown = () => S.tab === 'prepare' || S.tab === 'preview';
for (const [id, key, enabled] of [['view.auto_perspective', 'auto_perspective', shown], ['view.navigator', 'show_3d_navigator', shown], ['view.gridlines', 'show_plate_gridlines', shown], ['view.axes', 'show_axes', shown], ['view.zoom_button', 'show_canvas_zoom_button', shown],
  ['view.gcode_window', 'show_gcode_window', () => S.tab === 'preview'], ['view.labels', 'show_labels', prepare], ['view.overhang', 'show_overhang', prepare], ['view.outline', 'show_outline', prepare]])
  define({ id, enabled, checked: () => pref(key), run: () => setPref(key, !pref(key)) });
define({ id: 'view.perspective', enabled: () => true, checked: () => pref('use_perspective_camera'), run: () => setPref('use_perspective_camera', true) });
define({ id: 'view.orthogonal', enabled: () => true, checked: () => !pref('use_perspective_camera'), run: () => setPref('use_perspective_camera', false) });
