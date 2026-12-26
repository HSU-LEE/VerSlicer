import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { S } = await ready();
const reg = await import('../../src/core/actions-registry.js'), { DEFAULTS, setPref } = await import('../../src/core/prefs.js');
await import('../../src/core/commands.js');
await import('../../src/frame/texts.js');
await import('../../src/pages/texts.js');
const { menu, macBar, idsOf } = await import('../../src/frame/menus.js'), { projectTitle } = await import('../../src/frame/topbar.js');
const { shownTabs } = await import('../../src/frame/tabs.js'), { printList, preselected } = await import('../../src/frame/slicebar.js'), { statusText } = await import('../../src/frame/splash.js');
const limits = await import('../../src/pages/limits.js'), { keysOn, pages } = await import('../../src/pages/shortcuts.js');

test('the title is the name of the project file, with a star while it is not saved', () => {
  const title = (name, more) => projectTitle({ name, dirty: false, only: null, ...more });
  assert.equal(title(''), 'Untitled');
  assert.equal(title('', { dirty: true }), '*Untitled');
  assert.equal(title('Vase.3mf', { dirty: true }), '*Vase');
  assert.equal(title('Vase.gcode.3mf', { only: 'gcode' }), 'Vase');
  assert.equal(title('Cube'), 'Untitled', 'a shape gives no name');
  assert.equal(title('cube.v2.stl', { titled: true }), 'cube.v2', 'an imported file does');
});

test('two tabs are only there for Bambu Lab printers', () => {
  assert.deepEqual(shownTabs({ vendor: 'BBL' }), ['home', 'prepare', 'preview', 'device', 'multi', 'calibration']);
  assert.deepEqual(shownTabs({ vendor: 'BBL' }, false), ['home', 'prepare', 'preview', 'device', 'calibration']);
  assert.deepEqual(shownTabs({ vendor: 'Prusa' }), ['home', 'prepare', 'preview', 'device']);
});

test('the Print button follows the printer and what was chosen before', () => {
  const printer = S.printer, cfg = S.cfg;
  S.printer = { vendor: 'BBL' };
  assert.equal(printList().length, 9);
  assert.equal(preselected(), 'print.connect');
  setPref('print_button_mode', 'plate');
  assert.equal(preselected(), 'print.plate');
  setPref('enable_multi_machine', false);
  assert.ok(!printList().includes('print.multi'));
  for (const key of ['print_button_mode', 'enable_multi_machine']) setPref(key, DEFAULTS[key]);
  S.printer = { vendor: 'Prusa' }; S.cfg = { ...cfg, printer: { print_host: '' } };
  assert.deepEqual([printList(), preselected()], [['print.host', 'print.export_gcode'], 'print.export_gcode']);
  S.cfg = { ...cfg, printer: { print_host: '192.168.1.5' } };
  assert.equal(preselected(), 'print.host');
  Object.assign(S, { printer, cfg });
});

test("the menus hold the desktop's entries in its order", () => {
  const source = fs.readFileSync(new URL('../../../src/slic3r/GUI/MainFrame.cpp', import.meta.url), 'utf8'), plain = (s) => s.replace(/[&…]|\.\.\./g, '').trim();
  const inOrder = (ids, from) => { let at = source.indexOf(from); assert.ok(at > 0, from); for (const id of ids) { const words = plain([reg.get(id).label].flat()[0]), next = source.slice(at).search(new RegExp(`_L\\("${words.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&').replace(/ /g, ' ?&? ?')}`)); assert.ok(next >= 0, `${id}: "${words}" after ${from}`); at += next; } };
  const items = (name) => menu(name, false).find((e) => e.items?.length > 5 || e.items);
  assert.ok(items('file'));
  const [importing, exporting] = menu('file', false).filter((e) => e.items).slice(-2);
  inOrder(idsOf(importing.items), 'import_menu = new wxMenu');
  inOrder(idsOf(exporting.items), 'export_menu = new wxMenu');
  inOrder(idsOf(menu('calibration', false)).filter((id) => !/shaping|guide/.test(id)), 'm_topbar->GetCalibMenu()');
  assert.deepEqual(menu('more', false).map((e) => e.label ?? reg.labelOf(e)), ['Edit', 'View', 'Smart Print', 'Preferences', 'Preset Bundle', 'Help']);
  assert.deepEqual(menu('phone', false).map((e) => e.label ?? reg.labelOf(e)), ['Edit', 'View', 'Calibration', 'Smart Print', 'Preferences', 'Preset Bundle', 'Help'], 'its button is hidden on a phone');
  assert.deepEqual(macBar().map(([, title]) => title), ['VerSlicer', 'File', 'Edit', 'View', 'Calibration', 'Smart Print', 'Help']);
});

test('every entry of every menu is a command, on both systems', () => {
  for (const mac of [true, false]) for (const name of ['app', 'file', 'edit', 'view', 'calibration', 'smart', 'help', 'more', 'phone']) for (const id of idsOf(menu(name, mac))) assert.ok(reg.get(id), id);
  assert.ok(!idsOf(menu('file', false)).includes('file.new_window'), 'New Window is only on the Mac');
  assert.ok(!idsOf(menu('edit', true)).includes('edit.delete'), 'Delete selected is not on the Mac');
});

test('every limit a command names is explained', () => {
  for (const a of reg.all()) if (a.limit) { const { title, why, buttons } = limits.text(a.limit); assert.ok(title && why && Array.isArray(buttons), `${a.id}: ${a.limit}`); }
  for (const b of limits.text('N2').buttons) assert.ok(b.label && b.run);
});

test("the address of a printer's own page", () => {
  const page = (print_host, print_host_webui = '') => limits.printerPage({ print_host, print_host_webui });
  assert.equal(page(''), '');
  assert.equal(page('192.168.1.5'), 'http://192.168.1.5');
  assert.equal(page('octopi:5000'), 'http://octopi:5000');
  assert.equal(page('https://p.local/', ''), 'https://p.local/');
  assert.equal(page('a.local', 'http://b.local'), 'http://b.local');
  assert.equal(page('javascript:alert(1)'), '');
});

test('the shortcuts page writes keys as each system does', () => {
  assert.deepEqual([keysOn('C+S+S', false), keysOn('C+S+S', true), keysOn('A+Left mouse button', true), keysOn('Shift+', false), keysOn('?', false)], ['Ctrl+Shift+S', '⌘+Shift+S', '⌥+Left mouse button', 'Shift+', '?']);
  assert.deepEqual(pages(false).map((p) => p.title), ['Global', 'Prepare', 'Toolbar', 'Objects list', 'Preview']);
  assert.ok(pages(false)[1].rows.length > 40);
});

test('the start picture says what is going on', () => {
  assert.match(statusText({ download: { got: 2.5e6, total: 1e7 } }), /2\.5.*10\.0/);
  assert.equal(statusText({ engineError: 'broken', compiling: true }), 'broken');
});
