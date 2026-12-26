// Preferences (Preferences.cpp; 07 §7). Every row of the program is a line of TABS; what a browser has no use for, or what
// comes in a later stage, is there greyed and says why. Values: core/prefs.js, kept at once, so there is no OK button. Role J.
import { S, isMac } from '../state.js';
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { pref, setPref } from '../core/prefs.js';
import { keepAndReload } from '../core/session.js';
import { ask, button, checkBox, comboBox, el, openDialog, showTooltip, spinInput, staticLine, tabCtrl, textInput, tooltip } from '../ui/index.js';
import { show as explain } from './limits.js';

const isWindows = /Win/.test(globalThis.navigator?.platform ?? '');
const NO = 'pgPrefWhy', LATER = 'pgPrefLater';
// check(label, key, { tip, off, after }) and so on. off: why it is greyed.
const check = (label, key, more) => ({ kind: 'check', label, key, ...more });
const combo = (label, key, items, more) => ({ kind: 'combo', label, key, items, ...more });
const press = (label, text, run, more) => ({ kind: 'button', label, text, run, ...more });
const number = (label, key, min, max, more) => ({ kind: 'number', label, key, min, max, ...more });

/** [tab, [[section, rows]]] in the order of the program. */
export const TABS = [
  ['General', [
    ['Settings', [
      { kind: 'language', label: 'Language' },
      combo('Units', 'use_inches', [['0', () => `${tr('Metric')} (mm, g)`], ['1', () => `${tr('Imperial')} (in, oz)`]]),
      combo('Default page', 'default_page', [['0', 'Home'], ['1', 'Prepare']], { tip: 'Set the page opened on startup.', off: LATER }),
      ...(isWindows ? [check('Enable dark mode', 'dark_color_mode', { on: '1', none: '0' })] : []),
      check('Allow only one %s instance', 'single_instance'),
      check('Show splash screen', 'show_splash_screen', { tip: 'Show the splash screen during startup.' }),
      check('Show shared profiles notification', 'show_shared_profiles_notification', { tip: 'Show a notification with a link to browse shared profiles when the selected printer is changed.', off: NO }),
      ...(isMac ? [] : [check('Use window buttons on left side', null, { off: NO, after: '(Requires restart)' })]),
      press('Downloads folder', 'Browse', null, { tip: 'Target folder for downloaded items', off: NO }),
    ]],
    ['Project', [
      combo('Load behaviour', 'project_load_behaviour', [['load_all', 'Load All'], ['ask_when_relevant', 'Ask When Relevant'], ['always_ask', 'Always Ask'], ['load_geometry_only', 'Load Geometry Only']], { tip: 'Should printer/filament/process settings be loaded when opening a 3MF file?' }),
      number('Maximum recent files', 'max_recent_count', 0, 999, { tip: 'Maximum count of recent files' }),
      check('Add STL/STEP files to recent files list', 'recent_models', { off: LATER }),
      check("Don't warn when loading 3MF with modified G-code", 'no_warn_when_modified_gcodes'),
      check('Show options when importing STEP file', 'enable_step_mesh_setting', { tip: 'If enabled, a parameter settings dialog will appear during STEP file import.', off: LATER }),
      check('Auto backup', 'backup_switch', { tip: 'Backup your project periodically for restoring from the occasional crash.', off: 'pgPrefBackup' }),
    ]],
    ['Preset', [
      check('Remember printer configuration', 'remember_printer_config', { tip: 'If enabled, VerSlicer will remember and switch filament/process configuration for each printer automatically.' }),
      combo('Group user filament presets', 'group_filament_presets', [['0', 'All'], ['1', 'None'], ['2', 'By type'], ['3', 'By vendor']], { tip: 'Group user filament presets based on selection' }),
      number('Optimize filaments area height for...', 'filaments_area_preferred_count', 8, 99, { spin: true, unit: 'filaments', tip: 'Optimizes filament area maximum height by chosen filament count.' }),
    ]],
    ['Features', [
      check('Multi device management', 'enable_multi_machine', { tip: 'With this option enabled, you can send a task to multiple devices at the same time and manage multiple devices.' }),
      check('Smart Print assistant', 'bambu_smart_print_enabled', { off: LATER }),
      check('AI Coach suggestions', 'ai_coach_enabled', { tip: 'Show non-intrusive tips in the bottom-right corner (recommended off in Expert mode).', off: NO }),
      check('Keep Bambu Connect up to date', 'bambu_connect_auto_update', { tip: "Check Bambu Lab's update server at launch and install new Bambu Connect versions automatically.", off: NO }),
      number('Quality level for Draco export', 'drc_bits', 0, 30, { unit: 'bits', off: LATER }),
    ]],
  ]],
  ['Control', [
    ['Behaviour', [
      combo('Auto flush after changing...', 'auto_calculate_flush', [['all', 'All'], ['color change', 'Color'], ['disabled', 'None']], { tip: 'Auto calculate flushing volumes when selected values changed' }),
      check('Auto arrange plate after cloning', 'auto_arrange', { off: LATER }),
    ]],
    ['Slicing', [
      check('Auto slice after changes', 'auto_slice_after_change', { tip: 'If enabled, %s will re-slice automatically whenever slicing-related settings change.', more: { key: 'auto_slice_change_delay_seconds', unit: 'sec', tip: 'Delay in seconds before auto slicing starts, allowing multiple edits to be grouped. Use 0 to slice immediately.' } }),
      check('Remove mixed temperature restriction', 'enable_high_low_temp_mixed_printing', { tip: 'With this option enabled, you can print materials with a large temperature difference together.', off: LATER }),
    ]],
    ['Camera', [
      combo('Camera style', 'camera_navigation_style', [['0', 'Default'], ['1', 'Touchpad']], { tip: 'Select camera navigation style.\nDefault: LMB+move for rotation, RMB/MMB+move for panning.\nTouchpad: Alt+move for rotation, Shift+move for panning.' }),
      number('Orbit speed multiplier', 'camera_orbit_mult', 0.05, 2, { digits: 2, tip: 'Multiplies the orbit speed for finer or coarser camera movement.' }),
      check('Zoom to mouse position', 'zoom_to_mouse', { tip: "Zoom in towards the mouse pointer's position in the 3D view, rather than the 2D window center." }),
      check('Use free camera', 'use_free_camera', { tip: 'If enabled, use free camera. If not enabled, use constrained camera.' }),
      check('Swap pan and rotate mouse buttons', 'swap_mouse_buttons', { tip: 'If enabled, swaps the left and right mouse buttons pan and rotate functions.' }),
      check('Reverse mouse zoom', 'reverse_mouse_wheel_zoom', { tip: 'If enabled, reverses the direction of zoom with mouse wheel.' }),
    ]],
    ['Clear my choice on...', [
      press('Unsaved projects', 'Clear', () => setPref('save_project_choise', ''), { tip: 'Clear my choice on the unsaved projects.' }),
      press('Unsaved presets', 'Clear', () => setPref('save_preset_choise', ''), { tip: 'Clear my choice on the unsaved presets.' }),
      press('Synchronizing printer preset', 'Clear', () => setPref('sync_after_load_file_show_flag', ''), { tip: 'Clear my choice for synchronizing printer preset after loading the file.' }),
    ]],
  ]],
  ['Graphics', [
    ['Anti-aliasing', [
      combo('MSAA Multiplier', 'opengl_antialiasing_samples', [['0', 'Disabled'], ['4', () => '4x']], { after: '(Requires restart)' }), // WebGL knows on and off only
      check('FXAA post-processing', 'opengl_fxaa_enabled', { off: NO }),
    ]],
    ['FPS', [number('FPS cap', 'opengl_fps_cap', 0, 240, { spin: true, unit: 'FPS', after: '(0 = unlimited)', off: NO }), check('Show FPS overlay', 'opengl_show_fps_overlay', { tip: 'Displays current viewport FPS in the top-right corner.', off: NO })]],
  ]],
  ['Online', [
    ['Connection', [
      combo('Login region', 'region', [['Asia-Pacific', 'Asia-Pacific'], ['China', 'China'], ['Europe', 'Europe'], ['North America', 'North America'], ['Others', 'Others']], { off: NO }),
      check('Stealth mode', 'stealth_mode', { off: NO }),
      press('Network test', 'Test', () => explain('N7', 'help.network_test'), { tip: 'Open Network Test' }),
    ]],
    ['Cloud Providers', [check('Enable Bambu Cloud', null, { off: NO })]],
    ['Update & sync', [
      check('Check for stable updates only', 'check_stable_update_only', { off: NO }), check('Auto sync user presets (Printer/Filament/Process)', 'sync_user_preset', { off: NO }),
      check('Update built-in Presets automatically.', 'sync_system_preset', { off: 'pgPrefPresets' }), check('Use encrypted file for token storage', null, { off: NO }),
    ]],
    ['Filament Sync Options', [combo('Filament sync mode', 'sync_ams_filament_mode', [['0', 'Filament & Color'], ['1', 'Color only']], { tip: 'Choose whether sync updates both filament preset and color, or only color.', off: NO })]],
    ['Network plug-in', [check('Enable network plug-in', 'installed_networking', { off: NO, never: true })]],
  ]],
  ['Smart Print', [['Smart Print', [{ kind: 'text', text: LATER }]]]],
  ['Developer', [
    ['Settings', [check('Developer mode', 'developer_mode'), check('Skip AMS blacklist check', 'skip_ams_blacklist_check', { off: NO })]],
    ['Storage', [check('Allow Abnormal Storage', 'allow_abnormal_storage', { off: NO })]],
    ['Log Level', [combo('Log Level', 'log_severity_level', [['info', () => 'info']], { off: NO })]],
    ['Network plug-in', [press('Network plug-in', 'Reload', null, { off: NO })]],
  ]],
];

const words = (text) => (typeof text === 'function' ? text() : tr(text).replace('%s', 'VerSlicer'));
const field = (key, { min = 0, max = 999, digits = 0, unit, disabled, width = 120, name }) => textInput({ label: name, value: digits ? Number(pref(key)).toFixed(1) : pref(key), width, unit: unit ? tr(unit) : '', disabled, inputmode: 'decimal', 'data-pref': key,
  parse: (s) => { const n = Number(String(s).replace(',', '.')); return s.trim() !== '' && Number.isFinite(n) ? String(Number(Math.max(min, Math.min(max, n)).toFixed(digits))) : undefined; }, onChange: (v) => setPref(key, String(v)) });

/** The language is read once, at the start, so another one means a fresh page; the job comes back with it. */
async function chooseLanguage(value, node) {
  if (value === now()) return;
  if (await ask({ icon: 'info', title: tr('Language'), text: `${tr('Switching the language requires application restart.\n')}\n${tr('Do you want to continue?')}`, buttons: ['ok', 'cancel'] }) !== 'ok') { node.value = now(); return; }
  setPref('language', value);
  await keepAndReload();
}
const now = () => (document.documentElement.lang === 'en' ? 'en_US' : 'ko_KR');

function control(row) {
  const disabled = Boolean(row.off), { key } = row, name = words(row.label ?? '');
  if (row.kind === 'language') { const node = comboBox({ items: [{ value: 'en_US', label: 'English' }, { value: 'ko_KR', label: '한국어' }], value: now(), label: name, 'data-pref': 'language', onChange: (v) => chooseLanguage(v, node) }); return node; }
  if (row.kind === 'combo') return comboBox({ items: row.items.map(([value, label]) => ({ value, label: words(label) })), value: pref(key), label: name, disabled, 'data-pref': key, onChange: (v) => setPref(key, v) });
  if (row.kind === 'button') return button({ label: `${words(row.text)}${/^(Browse|Test)$/.test(row.text) ? ' ...' : ''}`, type: 'parameter', disabled, onClick: () => row.run() });
  if (row.kind === 'number') return row.spin ? spinInput({ value: Number(pref(key)), min: row.min, max: row.max, unit: row.unit ? tr(row.unit) : '', disabled, label: name, onChange: (v) => setPref(key, String(v)) }) : field(key, { ...row, disabled, name });
  const on = row.on ?? true, none = row.none ?? false, extra = row.more && field(row.more.key, { unit: row.more.unit, name: `${name}, ${tr(row.more.unit)}`, width: 97, max: 600, disabled: pref(key) !== on });
  const box = checkBox({ checked: row.never ? false : key ? pref(key) === on : false, big: true, name, disabled, 'data-pref': key, onChange: (yes) => { setPref(key, yes ? on : none); if (extra) extra.disabled = !yes; } });
  if (extra && row.more.tip) tooltip(extra, tr(row.more.tip));
  return extra ? [box, extra] : box;
}
function line(row) {
  if (row.kind === 'text') return el('p', { class: 'vs-page-note' }, t(row.text));
  const tip = [row.tip ? words(row.tip) : '', row.off ? t(row.off) : ''].filter(Boolean).join('\n\n');
  const node = el('div', { class: `vs-page-pref${row.off ? ' vs-off' : ''}` }, el('span', { class: 'vs-page-prefname' }, words(row.label)), el('span', { class: 'vs-page-prefvalue' }, control(row), row.after ? el('span', {}, tr(row.after)) : null));
  if (!tip) return node;
  node.addEventListener('click', (e) => { if (row.off || e.target.closest('.vs-page-prefname')) showTooltip(node); }); // a finger does not hover
  return tooltip(node, tip);
}
let handle = null;
/** tab: its English name */
export async function open(tab = 'General') {
  if (handle) return;
  const page = el('div', { class: 'vs-page-prefs', tabindex: '-1' }), draw = (id) => { page.replaceChildren(...TABS.find(([name]) => name === id)[1].map(([title, rows]) => el('section', {}, staticLine({ label: tr(title), bold: true }), rows.map(line)))); page.scrollTop = 0; };
  const tabs = tabCtrl({ tabs: TABS.map(([id]) => ({ id, label: tr(id) })), value: tab, label: tr('Preferences'), onChange: draw });
  draw(tab);
  handle = openDialog({ title: tr('Preferences'), className: 'vs-dlg-prefs', width: 638, height: 613, padding: false, resizable: true, focus: tabs.querySelector('[tabindex="0"]'), body: [el('div', { class: 'vs-page-preftabs' }, tabs), page] });
  await handle.closed;
  handle = null;
}
define({ id: 'app.preferences', enabled: () => S.engineReady || Boolean(S.engineError), run: () => { open(); } });
