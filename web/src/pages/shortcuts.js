// Keyboard Shortcuts: the pages of KBShortcutsDialog.cpp:164. The rows are the desktop's list, in its words.
import { isMac } from '../state.js';
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { pref } from '../core/prefs.js';
import { el, openDialog, sideTabs } from '../ui/index.js';
import { BROWSER_KEYS } from './limits.js';

// C: ⌘ or Ctrl, A: ⌥ or Alt, S: Shift; what follows them is a letter or a word of the catalogue
const G = 'Global', P = 'Prepare', T = 'Toolbar', O = 'Objects list', V = 'Preview', wheel = 'Mouse wheel', left = 'Left mouse button', right = 'Right mouse button', any = 'Any arrow';
const PAGES = [
  [G, () => [['C+N', 'New Project'], ['C+O', 'Open Project'], ['C+S', 'Save Project'], ['C+S+S', 'Save Project as'], ['C+I', 'Import geometry data from STL/STEP/3MF/OBJ/AMF files'], ['C+G', 'Export plate sliced file'],
    ['C+R', 'Slice plate'], ['C+S+G', 'Print plate'], ['C+X', 'Cut'], ['C+C', 'Copy to clipboard'], ['C+V', 'Paste from clipboard'], [isMac ? 'C+,' : 'C+P', 'Preferences'],
    ['C+Tab', 'Switch table page'], [isMac ? 'fn+⌫' : 'Del', 'Delete selected'], ['?', 'Show keyboard shortcuts list']]], // without the window of the 3Dconnexion mouse (N9)
  [P, () => [[left, pref('swap_mouse_buttons') ? 'Pan view' : 'Rotate view'], [right, pref('swap_mouse_buttons') ? 'Rotate view' : 'Pan view'], [wheel, 'Zoom view'], ['A', 'Arrange all objects'], ['S+A', 'Arrange objects on selected plates'],
    ['Q', 'Auto orients selected objects or all objects. If there are selected objects, it just orients the selected ones. Otherwise, it will orient all objects in the current project.'], ['S+Q', 'Auto orients all objects on the active plate.'],
    ['S+Tab', 'Collapse/Expand the sidebar'], [`C+${any}`, 'Movement in camera space'], [`A+${left}`, 'Select a part'], [`C+${left}`, 'Select multiple objects'], [`S+${left}`, 'Select objects by rectangle'],
    ['Arrow Up', 'Move selection 10 mm in positive Y direction'], ['Arrow Down', 'Move selection 10 mm in negative Y direction'], ['Arrow Left', 'Move selection 10 mm in negative X direction'], ['Arrow Right', 'Move selection 10 mm in positive X direction'],
    [`S+${any}`, 'Movement step set to 1 mm'], ['Esc', 'Deselect all'], ['1-9', 'Keyboard 1-9: set filament for object/part'],
    ['C+0', 'Camera view - Default'], ['C+1', 'Camera view - Top'], ['C+2', 'Camera view - Bottom'], ['C+3', 'Camera view - Front'], ['C+4', 'Camera view - Behind'], ['C+5', 'Camera Angle - Left side'], ['C+6', 'Camera Angle - Right side'],
    ['C+A', 'Select all objects'], ['C+D', 'Delete all'], ['C+Z', 'Undo'], ['C+Y', 'Redo'], ['M', 'Gizmo move'], ['R', 'Gizmo rotate'], ['S', 'Gizmo scale'], ['F', 'Gizmo place face on bed'], ['C', 'Gizmo cut'], ['B', 'Gizmo mesh boolean'],
    ['H', 'Gizmo FDM paint-on fuzzy skin'], ['L', 'Gizmo SLA support points'], ['P', 'Gizmo FDM paint-on seam'], ['T', 'Gizmo text emboss/engrave'], ['U', 'Gizmo measure'], ['Y', 'Gizmo assemble'], ['E', 'Gizmo brim ears'],
    ['I', 'Zoom in'], ['O', 'Zoom out'], ['V', 'Toggle printable for object/part'], ['Tab', 'Switch between Prepare/Preview']]],
  [T, () => [['Esc', 'Deselect all'], ['Shift+', 'Move: press to snap by 1mm'], [`C+${wheel}`, 'Support/Color Painting: adjust pen radius'], [`A+${wheel}`, 'Support/Color Painting: adjust section position']]],
  [O, () => [['1-9', 'Set extruder number for the objects and parts'], ['Del', 'Delete objects, parts, modifiers'], ['Esc', 'Deselect all'], ['C+C', 'Copy to clipboard'], ['C+V', 'Paste from clipboard'], ['C+X', 'Cut'], ['C+A', 'Select all objects'],
    ['C+K', 'Clone selected'], ['C+Z', 'Undo'], ['C+Y', 'Redo'], ['Space', 'Select the object/part and press space to change the name'], ['Mouse click', 'Select the object/part and mouse click to change the name']]],
  [V, () => [['Arrow Up', 'Vertical slider - Move active thumb Up'], ['Arrow Down', 'Vertical slider - Move active thumb Down'], ['Arrow Left', 'Horizontal slider - Move active thumb Left'], ['Arrow Right', 'Horizontal slider - Move active thumb Right'],
    ['L', 'On/Off one layer mode of the vertical slider'], ['C', 'On/Off G-code window'], ['Tab', 'Switch between Prepare/Preview'], [`S+${any}`, 'Move slider 5x faster'], [`S+${wheel}`, 'Move slider 5x faster'],
    [`C+${any}`, 'Move slider 5x faster'], [`C+${wheel}`, 'Move slider 5x faster'], ['Home', 'Horizontal slider - Move to start position'], ['End', 'Horizontal slider - Move to last position']]],
];
/** [{ title, rows: [[keys, what]] }], in the language of the page. */
export const pages = (mac = isMac) => PAGES.map(([title, rows]) => ({ title: tr(title), rows: rows().map(([keys, what]) => [keysOn(keys, mac), tr(what)]) }));
export function keysOn(keys, mac) {
  const signs = { C: mac ? '⌘+' : 'Ctrl+', A: mac ? '⌥+' : 'Alt+', S: 'Shift+' }, parts = keys.split('+');
  if (keys === 'Shift+') return keys;
  const last = parts.pop();
  // The program looks up the whole text, so only keys without a sign in front are in Korean.
  return parts.length ? parts.map((p) => signs[p] ?? `${p}+`).join('') + last : last.length > 1 ? tr(last) : last;
}

let open_ = null;
export function open() {
  if (open_) return open_.closed;
  const all = pages(), page = el('div', { class: 'vs-page-keys', role: 'tabpanel', tabindex: '0' });
  const show = (n) => {
    page.setAttribute('aria-label', all[n].title);
    page.replaceChildren(el('dl', {}, all[n].rows.map(([keys, what]) => [el('dt', {}, keys), el('dd', {}, what)])), ...(n ? [] : [el('p', {}, t('pgKeysNote', { k: BROWSER_KEYS }))]));
    page.scrollTop = 0;
  };
  const tabs = sideTabs({ tabs: all.map((p, id) => ({ id, label: p.title })), value: 0, width: 150, rowHeight: 28, arrow: false, label: tr('Keyboard Shortcuts'), onChange: (id) => show(Number(id)) });
  show(0);
  open_ = openDialog({ title: tr('Keyboard Shortcuts'), padding: false, className: 'vs-page-shortcuts', body: el('div', { class: 'vs-page-shortcuts-body' }, tabs, page), focus: tabs.querySelector('[tabindex="0"]'), onClose: () => { open_ = null; } });
  return open_.closed;
}
define({ id: 'help.shortcuts', enabled: () => true, run: () => { open(); return true; } });
