// The menus as data, one model for both title bars (01 §3). Entries are action ids; see ui/menu.js for the shape.
import { S, isMac } from '../state.js';
import { tr } from '../i18n.js';
import { define, get, isChecked, isEnabled, labelOf, run } from '../core/actions-registry.js';
import { mayLeaveProject } from '../core/files.js';
import { pref, resetPrefs } from '../core/prefs.js';
import { openRecent, recentFiles } from '../core/recent.js';

const GUIDE = 'https://www.orcaslicer.com/wiki/calibration_guide';
const idle = () => S.phase !== 'slicing' && !S.busy && S.engineReady;

/** The Mac shows only the pictures of Import and Export (MainFrame.cpp gives the others an empty name there). */
const plain = (id) => ({ id, icon: '' });
/** Windows and Linux keep the letter in brackets that belongs to Korean labels: "이름표 보기 (L)". */
const lettered = (id, text) => ({ id, label: () => tr(text).replace('%s', 'VerSlicer').replace('&', '') });
/** An action with something of its own in the menu: a round tick, or no key because the program does not write it there. */
const own = (id, more) => ({ id, label: labelOf(id), icon: get(id).icon, enabled: () => isEnabled(id), ...(get(id).checked && { checked: () => isChecked(id) }), run: () => run(id), ...more });

const recent = () => ({ label: tr('Recent files'), enabled: idle, items: recentFiles().slice(0, Number(pref('max_recent_count'))).map((f, i) => ({ label: `${i + 1} ${f.name}`, title: [f.name, f.date && new Date(f.date).toLocaleString()].filter(Boolean).join('\n'), run: async () => { if (await mayLeaveProject()) await openRecent(f.id); } })) });
const importing = () => ({ label: tr('Import'), items: ['file.import', 'file.import_zip', 'file.import_configs'] });
const exporting = () => ({ label: tr('Export'), items: ['export.stl', 'export.stls', 'export.drc', 'export.drcs', 'export.generic_3mf', 'export.sliced', 'export.sliced_all', 'export.gcode', 'export.toolpaths', 'export.configs'] });

const MENUS = {
  app: () => ['help.about', '-', 'app.preferences'],
  file: (mac) => (mac
    ? ['file.new_window', plain('file.new'), plain('file.open'), recent(), plain('file.save'), plain('file.save_as'), '-', importing(), exporting(), '-', 'file.preset_bundle']
    : ['file.new', 'file.open', recent(), 'file.save', 'file.save_as', '-', importing(), exporting()]),
  edit: (mac) => (mac
    ? ['edit.undo', 'edit.redo', '-', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.delete_all', '-', 'edit.clone', '-', 'plate.duplicate', '-', 'edit.select_all', 'edit.deselect'].map((id) => (id === '-' ? id : plain(id)))
    : ['edit.undo', 'edit.redo', '-', 'edit.cut', 'edit.copy', 'edit.paste', 'edit.delete', 'edit.delete_all', '-', own('edit.clone'), '-', 'plate.duplicate', '-', 'edit.select_all', 'edit.deselect']),
  view: (mac) => ['view.default', 'view.top', 'view.bottom', 'view.front', 'view.rear', 'view.left', 'view.right', '-',
    own('view.perspective', { radio: true }), own('view.orthogonal', { radio: true }), 'view.auto_perspective', '-',
    mac ? 'view.gcode_window' : lettered('view.gcode_window', 'Show &G-code Window'), 'view.navigator', 'view.gridlines', 'view.reset_layout', '-',
    mac ? 'view.labels' : lettered('view.labels', 'Show &Labels'), mac ? 'view.overhang' : lettered('view.overhang', 'Show &Overhang'), 'view.outline'],
  calibration: () => ['calib.temperature', 'calib.flowrate', 'calib.pressure_advance', 'calib.flow_ratio', 'calib.retraction', 'calib.cornering',
    { label: tr('Input Shaping'), items: ['calib.shaping_frequency', 'calib.shaping_damping'] }, 'calib.vfa', 'calib.guide'],
  smart: () => ['smart.analyze', 'smart.analyze_all', 'smart.slice', '-', 'smart.sign_in', 'smart.sign_out', '-', 'smart.printer_control', 'smart.undo_ai', 'smart.learned', 'smart.failures', '-', 'smart.privacy', 'smart.scope'],
  help: (mac) => [mac ? 'help.shortcuts' : own('help.shortcuts'), 'help.wizard', '-', 'help.config_folder', 'help.tip', 'help.updates', 'help.network_test', ...(mac ? [] : [lettered('help.about', '&About %s')])],
  more: (mac) => [{ label: tr('Edit'), items: menu('edit', mac) }, { label: tr('View'), items: menu('view', mac) }, { label: tr('Smart Print'), items: menu('smart', mac) },
    'app.preferences', 'file.preset_bundle', { label: tr('Help'), items: menu('help', mac) }],
  phone: (mac) => { const all = menu('more', mac); all.splice(2, 0, { label: tr('Calibration'), items: menu('calibration', mac) }); return all; }, // its button has no room there
};
/** name: 'app' (the Apple menu), 'file', 'edit', 'view', 'calibration', 'smart', 'help', 'more' (the drop-down), 'phone' (the same there). */
export const menu = (name, mac = isMac) => MENUS[name](mac);
/** The menu bar of the Mac: [name, title]. */
export const macBar = () => [['app', 'VerSlicer'], ['file', tr('File')], ['edit', tr('Edit')], ['view', tr('View')], ['calibration', tr('Calibration')], ['smart', tr('Smart Print')], ['help', tr('Help')]];

// Commands that belong to no other part. New Window is greyed as long as only one program is allowed, as on the desktop.
define({ id: 'file.new_window', enabled: () => pref('single_instance') === false, run: () => { window.open(location.href.split('#')[0], '_blank', 'noopener'); } });
define({ id: 'calib.guide', enabled: () => true, run: () => { window.open(GUIDE, '_blank', 'noopener'); } });
define({ id: 'view.reset_layout', enabled: () => S.tab === 'prepare' || S.tab === 'preview', run: () => resetPrefs(['layout.sidebar_width', 'layout.sidebar_collapsed', 'layout.sidebar_side', 'layout.sidebar_x', 'layout.sidebar_y', 'layout.sidebar_height']) });

/** Every action id of a menu, submenus included. */
export function idsOf(entries) {
  return entries.flatMap((e) => (e === '-' ? [] : typeof e === 'string' ? [e] : e.items ? idsOf(typeof e.items === 'function' ? e.items() : e.items) : e.id ? [e.id] : []));
}
