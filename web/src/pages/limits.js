// What a browser cannot do, and what helps instead: the only file with these words (spec/PLAN.md 6, N1-N17).
// Actions with a limit and without a run open it through the event 'limit'.
import { S, download, isMac } from '../state.js';
import { t, tr } from '../i18n.js';
import { store } from '../store.js';
import { isEnabled, labelOf, run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { DEFAULTS, pref } from '../core/prefs.js';
import { el, openDialog, openMenu } from '../ui/index.js';
import { menu } from '../frame/menus.js';

const SITE = 'https://github.com/HSU-LEE/VerSlicer/releases/latest';
const outside = (url) => window.open(url, '_blank', 'noopener');
const macApp = () => ({ id: 'app', label: t('pgMacApp'), run: () => outside(SITE) });
/** Saves the sliced file; before there is one it offers to slice. */
const file = () => (isEnabled('slice.plate') ? { id: 'slice', label: tr('Slice plate'), run: () => run('slice.plate') }
  : { id: 'export', label: tr('Export plate sliced file'), disabled: !isEnabled('export.sliced'), run: () => run('export.sliced') });
/** The address of the printer's own page (PrintHost.cpp:35), '' without one. */
export function printerPage(cfg = S.cfg.printer) {
  const [own, host] = [cfg?.print_host_webui, cfg?.print_host].map((v) => String([v].flat()[0] ?? '').trim()), url = own || host;
  return !url ? '' : /^https?:\/\//i.test(url) ? url : /^[a-z][\w+.-]*:/i.test(url) && !/^[^/]+:\d+(\/|$)/.test(url) ? '' : `http://${url}`;
}
/** Own presets and preferences as one JSON file. */
async function saveAll() {
  const kept = {};
  for (const key of Object.keys(DEFAULTS)) if (pref(key) !== DEFAULTS[key]) kept[key] = pref(key);
  download(JSON.stringify({ program: 'VerSlicer', preferences: kept, presets: await store.get('presets') ?? {} }, null, 2), 'VerSlicer_settings.json', 'application/json');
}

const C = isMac ? '⌘' : 'Ctrl+';
export const BROWSER_KEYS = [`${C}N`, `${C}T`, `${C}W`, 'Ctrl+Tab', `${C}1…8`].join(', ');

const LIMITS = {
  N2: () => ({ title: t('pgPrinterTitle'), why: t('pgPrinterWhy'), steps: [t('pgPrinterStep1'), t('pgPrinterStep2')], buttons: [file(), macApp()] }),
  N3: () => ({ title: t('pgHostTitle'), why: t('pgHostWhy'), steps: [t('pgHostStep')], buttons: [{ id: 'export', label: tr('Export G-code file'), disabled: !isEnabled('print.export_gcode'), run: () => run('print.export_gcode') },
    ...(printerPage() ? [{ id: 'page', label: t('pgHostOpen'), run: () => outside(printerPage()) }] : [])] }),
  N4: () => ({ title: t('pgSignTitle'), why: t('pgSignWhy'), buttons: [macApp()] }),
  N5: () => ({ title: t('pgSyncTitle'), why: t('pgSyncWhy'), buttons: [macApp()] }),
  N6: () => ({ title: t('pgFolderTitle'), why: t('pgFolderWhy'), buttons: [{ id: 'save', label: t('pgFolderSave'), run: saveAll }] }),
  N7: () => ({ title: t('pgNetTitle'), why: t('pgNetWhy'), buttons: [] }),
  N8: () => ({ title: t('pgKeysTitle'), why: t('pgKeysWhy', { k: BROWSER_KEYS }), buttons: [] }),
  N10: () => ({ title: t('pgScriptTitle'), why: t('pgScriptWhy'), buttons: [macApp()] }),
  N11: () => ({ title: t('pgReloadTitle'), why: t('pgReloadWhy'), buttons: [{ id: 'import', label: t('pgReloadPick'), disabled: !isEnabled('file.import'), run: () => run('file.import') }] }),
  N12: () => ({ title: t('pgFormatTitle'), why: t('pgFormatWhy'), buttons: [macApp()] }),
  N13: () => ({ title: t('pgPrefTitle'), why: t('pgPrefWhy'), buttons: [macApp()] }),
  N14: () => ({ title: t('pgCalTitle'), why: t('pgCalWhy'), buttons: [{ id: 'menu', label: t('pgCalOpen'), run: openCalibration }] }),
  N15: () => ({ title: t('pgAiTitle'), why: t('pgAiWhy'), buttons: [] }),
  N16: () => ({ title: t('pgWorldTitle'), why: t('pgWorldWhy'), buttons: [{ id: 'site', label: t('pgWorldOpen'), run: () => outside('https://makerworld.com') }] }),
  N17: () => ({ title: t('pgConnectTitle'), why: t('pgConnectWhy'), steps: [t('pgConnectStep1'), t('pgConnectStep2'), t('pgConnectStep3')], buttons: [macApp()] }),
};
LIMITS.N9 = LIMITS.N13; LIMITS.N1 = LIMITS.N8;

/** The menu works only on Prepare: go there and open it. On a phone it stands at the drop-down, which holds it there. */
function openCalibration() {
  emit('goto', { tab: 'prepare' });
  setTimeout(() => {
    const shown = (s) => [...document.querySelectorAll(s)].find((n) => n.getClientRects().length);
    const own = shown('#topbar [data-tool="calibration"]') ?? shown('#topbar [data-menu="calibration"]');
    if (own) own.showMenu(); else openMenu(menu('calibration'), shown('#topbar [data-tool="more"]'), { label: tr('Calibration') });
  });
}

/** { title, why, steps?, buttons: [{ id, label, disabled?, run }] } */
export const text = (limit) => (LIMITS[limit] ?? LIMITS.N13)();
/** The words of a limit as elements, for a dialog and for the card on the Device page. */
export const words = ({ why, steps }) => [el('p', {}, why), steps?.length ? el('ol', {}, steps.map((s) => el('li', {}, s))) : null].filter(Boolean);

/** Opens the explanation. id: the action that was asked for; its name is the title then. */
export function show(limit, id) {
  const about = text(limit);
  openDialog({
    title: id ? labelOf(id).replace(/(\.\.\.|…)$/, '') : about.title, width: 460, className: 'vs-page-limit',
    body: [el('h2', {}, about.title), ...words(about)],
    buttons: [...about.buttons.map((b, i) => ({ id: b.id, label: b.label, disabled: b.disabled, style: i ? 'regular' : 'confirm' })), { id: 'cancel', label: tr('Close') }],
    primary: about.buttons.find((b) => !b.disabled)?.id ?? 'cancel',
    onClose: (result) => about.buttons.find((b) => b.id === result)?.run(),
  });
}
export function mount() { on('limit', ({ limit, id }) => show(limit, id)); }
