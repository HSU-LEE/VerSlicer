// The tab strip and S.tab, which only this file writes (01 §5). Listens to 'goto'; emits 'tab' { from, to }.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { define, isEnabled } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { newProject } from '../core/files.js';
import { pref } from '../core/prefs.js';
import { slicePlate } from '../core/slicing.js';
import { ask, el, focus, icon } from '../ui/index.js';
import { showPage } from './shell.js';
import { isPhone } from './phone.js';

const TABS = [['home', '', 'tab_home_active'], ['prepare', 'Prepare', 'tab_3d_active'], ['preview', 'Preview', 'tab_preview_active'], ['device', 'Device', 'tab_monitor_active'], ['multi', 'Multi-device', 'tab_monitor_active'], ['calibration', 'Calibration', 'tab_calibration_active']];
const buttons = new Map();
let strip = null, drawn = '';

/** Two pages exist only for Bambu Lab printers. 'smart' has no button: SlicePilotSimpleLayout.cpp hides it after the start. */
export function shownTabs(printer, several = true) {
  const bambu = !printer || printer.vendor === 'BBL';
  return TABS.map(([id]) => id).filter((id) => (id !== 'multi' || (bambu && several)) && (id !== 'calibration' || bambu));
}

/** The page to begin with: Home, unless Preferences say otherwise or somebody comes with a model, a job or goes on after a reload. As in the
 *  program, which goes to Prepare by itself when it is started with a file. */
export function startTab({ search, hash } = location) {
  let goOn = false;
  try { goOn = Boolean(globalThis.sessionStorage.getItem('vs.goOn')); } catch { /* storage refused */ }
  return goOn || pref('default_page') !== '0' || /[?&]model=/.test(search) || /[#&](model|job)=/.test(hash) ? 'prepare' : 'home';
}

/** tab: 'home', 'prepare', 'preview', 'device', 'multi', 'calibration', 'smart' */
export function selectTab(tab) {
  if (tab === S.tab) return;
  const from = S.tab;
  S.tab = tab;
  mark();
  emit('tab', { from, to: tab });
  emit('state');
}
/** What a click does: Preview slices when there is something to slice; an open G-code file has to go before Prepare (MainFrame.cpp:1258, 1503). */
async function choose(tab) {
  if (tab === 'prepare' && S.project.only) {
    const text = `${S.project.name} ${tr('will be closed before creating a new model. Do you want to continue?')}`;
    if (await ask({ title: tr('Warning'), icon: 'warning', text, buttons: ['yes', 'no'] }) !== 'yes' || await newProject() === false) return;
  }
  const slice = tab === 'preview' && S.tab !== 'preview' && isEnabled('slice.plate');
  selectTab(tab);
  if (slice) slicePlate();
}

function mark() {
  for (const [id, b] of buttons) { b.setAttribute('aria-selected', String(id === S.tab)); b.tabIndex = id === S.tab || (S.tab === 'smart' && id === 'home') ? 0 : -1; }
  showPage(S.tab);
  fit();
}
/** Too narrow: labels go from the last tab to the second until 15 px are free before the Slice button (MainFrame.cpp:1477). */
export function fit() {
  if (!strip) return;
  const all = [...buttons.values()].filter((b) => !b.hidden), side = strip.parentElement.querySelector('.vs-frame-side'), phone = isPhone();
  for (const b of all) b.classList.toggle('vs-frame-short', phone && b.dataset.tab !== S.tab);
  if (phone) { buttons.get(S.tab)?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); return; }
  const limit = side?.getClientRects().length ? side.getBoundingClientRect().left - 15 : innerWidth;
  for (const b of all.slice(1).reverse()) { if (all.at(-1).getBoundingClientRect().right < limit) break; b.classList.add('vs-frame-short'); }
}
function draw() {
  const there = shownTabs(S.printer, pref('enable_multi_machine')), words = `${there}|${tr('Preview')}`;
  if (words === drawn) return;
  drawn = words;
  for (const [id, label] of TABS) {
    const b = buttons.get(id), name = label ? tr(label) : tr('Home');
    b.hidden = !there.includes(id);
    b.setAttribute('aria-label', name);
    if (label) b.lastChild.textContent = ` ${name}`; // the space belongs to the desktop's label
  }
  if (S.tab !== 'smart' && !there.includes(S.tab)) selectTab('prepare'); else fit();
}

export function mount(host) {
  strip = el('div', { class: 'vs-frame-tabs', role: 'tablist', 'aria-label': t('frPages') });
  for (const [id, label, picture] of TABS) {
    const b = el('button', { type: 'button', role: 'tab', class: label ? '' : 'vs-frame-home', data: { tab: id }, onclick: (e) => {
      choose(id);
      if (e.detail && (id === 'prepare' || id === 'preview')) document.getElementById('view').focus({ preventScroll: true }); // after a click the keys belong to the page
    } }, icon(picture, 20), label ? el('span', {}) : null);
    buttons.set(id, b);
    strip.append(b);
  }
  strip.addEventListener('keydown', (e) => {
    const all = [...buttons.values()].filter((b) => !b.hidden), i = all.indexOf(document.activeElement), to = { ArrowLeft: i - 1, ArrowRight: (i + 1) % all.length, Home: 0, End: -1 }[e.key];
    if (to === undefined || i < 0) return;
    e.preventDefault();
    focus(all.at(to));
  });
  host.append(strip);
  on('goto', ({ tab }) => selectTab(tab));
  for (const event of ['state', 'printer', 'prefs', 'job']) on(event, draw);
  new ResizeObserver(fit).observe(host);
  define({ id: 'tab.toggle', enabled: () => S.tab === 'prepare' || S.tab === 'preview', run: () => { choose(S.tab === 'prepare' ? 'preview' : 'prepare'); return true; } });
  draw();
  mark();
}
