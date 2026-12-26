// The page in the desktop's layout: order of the start, and who fills which part.
import './styles/index.css';
import { S } from './state.js';
import { pref } from './core/prefs.js';
import { prefs } from './store.js';
import { lang, t, tr } from './i18n.js';
import { define, run } from './core/actions-registry.js';
import { answer, emit, on } from './core/bus.js';
import { BASE, engine } from './core/engine.js';
import { addFiles, keepHandle, openProject } from './core/files.js';
import { isReviving } from './core/queue.js';
import { offerRestore, saveNow } from './core/session.js';
import { chooseLanguage, registerWorker, startEngine } from './core/start.js';
import './core/commands.js';
import './texts.js';

import { koreanFont } from './ui/fonts.js';
import { loadIcons } from './ui/icons.js';
import { about } from './dialogs/about.js';
import { ask } from './dialogs/ask.js';
import * as dropProject from './dialogs/drop-project.js';
import * as unsaved from './dialogs/unsaved.js';
import * as shell from './frame/shell.js';
import * as splash from './frame/splash.js';
import * as topbar from './frame/topbar.js';
import * as tabs from './frame/tabs.js';
import * as slicebar from './frame/slicebar.js';
import * as shortcuts from './frame/shortcuts.js';
import * as phone from './frame/phone.js';
import * as sidebar from './sidebar/sidebar.js';
import * as viewport from './canvas/viewport.js';
import * as plates from './canvas/plates.js';
import * as input from './canvas/input.js';
import * as keys from './canvas/keys.js';
import * as toolbar from './canvas/toolbar.js';
import * as gizmobar from './canvas/gizmobar.js';
import * as arrangePanel from './canvas/arrange-panel.js';
import * as navcube from './canvas/navcube.js';
import * as corner from './canvas/corner.js';
import * as overlays from './canvas/overlays.js';
import * as notify from './canvas/notify.js';
import * as paths from './preview/scene.js';
import * as legend from './preview/legend.js';
import * as layerSlider from './preview/layer-slider.js';
import * as moves from './preview/moves.js';
import * as gcodeWindow from './preview/gcode-window.js';
import * as plateList from './preview/plate-list.js';
import * as previewKeys from './preview/keys.js';
import * as assistant from './assistant/panel.js';
import * as home from './pages/home.js';
import * as device from './pages/device.js';
import * as multiDevice from './pages/multi-device.js';
import * as calibration from './pages/calibration.js';
import * as limits from './pages/limits.js';
import { open as openWizard } from './pages/wizard.js';
import * as smart from './smart/page.js';
// These have no place in the page. They are loaded so that they can define() the actions which open them.
import './canvas/camera.js';
import './canvas/assembly.js';
import './canvas/tips.js';
import './frame/menus.js';
import './objects/menus.js';
import './objects/table.js';
import './settings/search.js';
import './settings/window.js';
import './dialogs/bed-shape.js';
import './dialogs/clone.js';
import './dialogs/color-picker.js';
import './dialogs/compare.js';
import './dialogs/create-filament.js';
import './dialogs/create-printer.js';
import './dialogs/export-configs.js';
import './dialogs/filament-map.js';
import './dialogs/flush.js';
import './dialogs/gcode-editor.js';
import './dialogs/obj-color.js';
import './dialogs/plate-settings.js';
import './dialogs/ramming.js';
import './dialogs/save-preset.js';
import './dialogs/step.js';
import './dialogs/zip.js';
import './pages/preferences.js';
import './pages/preset-bundle.js';
import './pages/shortcuts.js';
import './pages/tips.js';
import './pages/updates.js';

import './preview/export-obj.js';
import './smart/flow.js';
import './smart/history.js';
import './smart/privacy.js';
import './assistant/review.js';
import './calib/calib.js';
import './calib/flow.js';

/** [module, id of its place in the page]: mount() is called once, before the engine starts, in this order. */
const PARTS = [
  [shell, 'app'], [splash, 'layers'], [topbar, 'topbar'], [tabs, 'tabs'], [slicebar, 'tabs'], [sidebar, 'sidebar'],
  [viewport, 'view'], [plates, 'view'], [paths, 'view'], [input, 'view'], [keys, 'view'], [previewKeys, 'view'],
  [toolbar, 'overlay'], [gizmobar, 'overlay'], [arrangePanel, 'overlay'], [navcube, 'overlay'], [corner, 'overlay'], [overlays, 'overlay'],
  [legend, 'overlay'], [layerSlider, 'overlay'], [moves, 'overlay'], [gcodeWindow, 'overlay'], [plateList, 'overlay'], [notify, 'overlay'],
  [assistant, 'assistant'], [home, 'page-home'], [device, 'page-device'], [multiDevice, 'page-multi'], [calibration, 'page-calibration'], [smart, 'page-smart'],
  [limits, 'layers'], [shortcuts, 'app'], [phone, 'phonebar'],
];

/** The desktop follows the system; on Windows Preferences can choose dark as well. */
function followTheme() {
  const system = matchMedia('(prefers-color-scheme: dark)');
  const set = () => { S.theme = document.documentElement.dataset.theme = system.matches || pref('dark_color_mode') === '1' ? 'dark' : 'light'; emit('theme', { theme: S.theme }); };
  system.addEventListener('change', set);
  on('prefs', ({ key }) => { if (key === 'dark_color_mode') set(); });
  set();
}
function takeFiles() {
  for (const type of ['dragover', 'drop']) document.addEventListener(type, (e) => {
    if (!e.dataTransfer?.types.includes('Files')) return;
    e.preventDefault();
    if (type !== 'drop') return;
    if (S.phase === 'slicing') emit('notice', { level: 'info', text: t('whileSlicing') }); else addFiles(e.dataTransfer.files, { dropped: true });
  });
}
/** The browser's file dialog; the answer is a list, empty when nothing was chosen. */
const pickFiles = (accept, multiple = true) => new Promise((resolve) => {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept, multiple, hidden: true });
  const done = () => { resolve([...input.files]); input.remove(); };
  input.addEventListener('change', done);
  input.addEventListener('cancel', done);
  document.body.append(input); // tests find it there, and Safari wants it
  input.click();
});
/** The project to open, or a G-code file to look at: the program takes those only when they are dropped, which a phone cannot do. Chrome and Edge give its place on the disk along, so that "Save Project" can write there. */
async function pickProject() {
  if (typeof globalThis.showOpenFilePicker !== 'function' || navigator.webdriver) return (await pickFiles('.3mf,.gcode', false))[0]; // nobody answers the system's dialog in a test
  try {
    const [handle] = await globalThis.showOpenFilePicker({ types: [{ description: '3MF', accept: { 'model/3mf': ['.3mf'], 'text/x.gcode': ['.gcode'] } }] }), file = await handle.getFile();
    keepHandle(file, handle);
    return file;
  } catch (e) { if (e.name !== 'AbortError') console.warn(e); return null; }
}
/** Commands that need the page and belong to no folder. */
function defineCommands() {
  const enabled = () => S.engineReady && S.phase !== 'slicing' && !S.busy, adding = () => enabled() && !S.project.only, MODELS = '.3mf,.stl,.step,.stp,.svg,.obj,.amf,.drc,.ply';
  const add = async () => addFiles(await pickFiles(MODELS));
  define({ id: 'file.open', enabled: () => Boolean(S.layout) && S.phase !== 'slicing' && !S.busy, run: async () => { const file = await pickProject(); if (!file) return false; if (!S.printerReady) emit('goto', { tab: 'prepare' }); return openProject(file); } });
  define({ id: 'file.import', enabled: adding, run: add });
  define({ id: 'add.models', enabled: adding, run: add });
  define({ id: 'help.about', run: () => about({ version: S.version?.app, build: S.version?.build }) });
}

/** The dialogs that answer what core/ asks. */
function giveAnswers() {
  answer('openProject', dropProject.open);
  answer('unsaved', unsaved.open);
  answer('saveProject', () => ask({ title: `VerSlicer - ${tr('Save')}`, text: tr('This project has unsaved changes. Do you want to save before continuing?'), buttons: ['yes', 'no', 'cancel'], remember: 'save_project_choise' }));
  answer('restore', async () => {
    const yes = await ask({ title: `VerSlicer - ${tr('Restore')}`, text: tr('Previous unsaved project detected, do you want to restore it?'), buttons: ['yes', 'no'] }) === 'yes';
    if (yes) emit('goto', { tab: 'prepare' });
    return yes;
  });
  answer('projectGone', () => ask({ icon: 'error', title: tr('Error'), text: tr('The project is no longer available.') }));
  answer('download', async ({ name, host }) => await ask({ title: name, text: t('fetchAsk', { h: host }), buttons: ['yes', 'no'] }) === 'yes');
}

/** Somebody who knows the page of before is told once that it works like the program now. */
function greetOldVisitors() {
  if (!prefs.get('newShell', false) && prefs.get('printer', null)) emit('notice', { level: 'important', text: t('newShell'), link: { text: tr('Keyboard Shortcuts'), run: () => run('help.shortcuts') } });
  prefs.set('newShell', true);
}

async function main() {
  const language = pref('language');
  chooseLanguage(language ? (language.startsWith('ko') ? 0 : 1) : prefs.get('lang', null));
  followTheme();
  loadIcons();
  S.tab = tabs.startTab();
  for (const [part, id] of PARTS) try { part.mount(document.getElementById(id)); } catch (e) { console.error(id, e); } // one that fails leaves the others alone
  giveAnswers();
  defineCommands();
  takeFiles();
  document.addEventListener('visibilitychange', () => { if (document.hidden) saveNow(); });
  addEventListener('beforeunload', (e) => { if (S.leaving) return; if (S.phase === 'slicing' || isReviving() || (S.project.dirty && S.objects.length)) e.preventDefault(); });
  on('dirty', () => emit('state')); // the star in the title, the Save button
  emit('state');
  const byLink = /[?&]model=/.test(location.search); // first the question whether to fetch it; the model then asks for a printer itself
  let asked = null;
  /** The kept job, then on the first visit the setup wizard, as the program does on its first start. */
  const begin = () => (asked ??= offerRestore().then(() => { if (!S.printer && !byLink) openWizard({ first: true }); }));
  on('data', () => { if (S.tab === 'home') begin(); }); // nobody has to wait for the engine to answer them
  on('started', () => { greetOldVisitors(); begin(); }); // also after "Try again"
  const font = lang.index ? null : koreanFont(BASE, engineHere()).then((there) => { if (there) { emit('font'); emit('state'); } });
  await startEngine();
  await font; // so that the service worker hears of its files
  await registerWorker();
}
/** Resolves when the engine is downloaded, or cannot be. */
const engineHere = () => new Promise((resolve) => { const off = on('state', () => { if (S.engineReady || S.compiling || S.engineError) { off(); resolve(); } }); });
window.verslicer = { state: S, get engine() { return engine; }, get stage() { return viewport.view; } }; // for support and tests
main().catch((e) => { console.error(e); S.engineError = t('engineFail'); emit('state'); });
