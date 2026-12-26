// The left dock: width, collapsing, order of the blocks; mounts them and the settings pages (02 §1).
import { S } from '../state.js';
import { lang, t, tr } from '../i18n.js';
import { prefs } from '../store.js';
import { define, run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { DEFAULTS, pref, setPref } from '../core/prefs.js';
import { mount as mountTree } from '../objects/tree.js';
import { mountPages } from '../settings/pages.js';
import { mountPresetBar } from '../settings/preset-bar.js';
import { el, icon, iconButton, narrow } from '../ui/index.js';
import { mountDock } from './dock.js';
import * as filaments from './filaments.js';
import * as nozzles from './nozzles.js';
import * as printer from './printer.js';
import * as process from './process.js';

const LEAST = 300;
let place = null, sash = null, button = null;
/** 39 em: an em is 10 px with the Korean font and 11 px with the other one. */
const usual = () => (lang.index === 0 ? DEFAULTS['layout.sidebar_width'] : 429);
const width = () => { const w = pref('layout.sidebar_width'); return w === DEFAULTS['layout.sidebar_width'] ? usual() : w; };
const most = () => Math.max(LEAST, innerWidth - 360);
/** A G-code file alone has no settings: there is no sidebar then (Plater::enable_sidebar). */
const none = () => S.project.only === 'gcode';
const shut = () => none() || pref('layout.sidebar_collapsed');

export function collapse(yes) { setPref('layout.sidebar_collapsed', yes); }

function arrange() {
  const page = place.closest('#page-editor'), w = Math.min(width(), most());
  page.style.setProperty('--vs-side-w', `${w}px`);
  page.classList.toggle('vs-side-off', shut());
  page.classList.toggle('vs-side-right', pref('layout.sidebar_side') === 'right');
  sash.setAttribute('aria-valuenow', w); sash.setAttribute('aria-valuemax', most());
  button.setAttribute('aria-expanded', String(!shut()));
  button.hidden = gone = none();
}
let gone = false;
/** Room for the 3D view changed: it follows the size of its box, others hear it as if the window had changed. */
function resize(w) { setPref('layout.sidebar_width', Math.round(Math.max(LEAST, Math.min(w, most())))); }

function makeSash() {
  let from = null;
  const right = () => pref('layout.sidebar_side') === 'right';
  sash = el('div', { class: 'vs-side-sash', role: 'separator', tabindex: '0', 'aria-orientation': 'vertical', 'aria-label': t('sdWidth'), 'aria-valuemin': LEAST });
  sash.addEventListener('pointerdown', (e) => { if (e.button) return; from = { x: e.clientX, w: Math.min(width(), most()) }; sash.setPointerCapture(e.pointerId); sash.classList.add('vs-side-pulled'); });
  sash.addEventListener('pointermove', (e) => { if (from) resize(from.w + (e.clientX - from.x) * (right() ? -1 : 1)); });
  for (const type of ['pointerup', 'pointercancel']) sash.addEventListener(type, () => { from = null; sash.classList.remove('vs-side-pulled'); });
  sash.addEventListener('dblclick', () => setPref('layout.sidebar_width', DEFAULTS['layout.sidebar_width']));
  sash.addEventListener('keydown', (e) => {
    const by = { ArrowLeft: -10, ArrowRight: 10 }[e.key];
    if (by) { e.preventDefault(); e.stopPropagation(); resize(Math.min(width(), most()) + by * (right() ? -1 : 1)); }
  });
  return sash;
}

/** Widgets/DropDown.cpp: a row is as high as its text + 10. Only lists with Hangul are 30 high in Korean, others 28. */
function fitRows() {
  new MutationObserver((records) => {
    if (lang.index) return;
    for (const r of records) for (const n of r.addedNodes) if (n.classList?.contains('vs-list') && ![...n.querySelectorAll('.vs-list-row')].some((row) => /[ㄱ-힣]/.test(row.textContent))) n.style.setProperty('--vs-row', '28px');
  }).observe(document.getElementById('layers'), { childList: true });
}

export function mount(host) {
  place = host;
  const block = (name, fill) => { const box = el('div', { class: `vs-side-${name}` }); host.append(box); try { fill?.(box); } catch (e) { console.error(name, e); } return box; };
  const mine = [['printer', printer], ['nozzles', nozzles], ['filaments', filaments], ['process', process]].map(([name, part]) => [block(name), part]);
  const tree = block('tree', mountTree); // shown while S.scope is 'objects'
  const presets = block('presets', (box) => mountPresetBar(box, 'print'));
  block('pages', (box) => mountPages(box, { tab: 'print' }));
  host.after(makeSash());
  mountDock(host);
  // The words of the program come with the data, after mount().
  let filled = false;
  const fill = () => {
    if (filled || !(S.printers.length || S.engineError)) return;
    filled = true;
    for (const [box, part] of mine) try { part.mount(box); } catch (e) { console.error(box.className, e); }
    button.setAttribute('aria-label', tr('Collapse/Expand the sidebar'));
  };

  button = iconButton({ icon: icon('collapse', 16, { mask: true }), className: 'vs-side-collapse', title: () => `${tr(shut() ? 'Expand sidebar' : 'Collapse sidebar')} [${tr('Shift+')}${tr('Tab')}]`, onClick: () => run('view.sidebar'), 'data-action': 'view.sidebar' });
  document.getElementById('overlay').append(button);
  define({ id: 'view.sidebar', enabled: () => !narrow() && !none() && (S.tab === 'prepare' || S.tab === 'preview'), checked: () => !shut(), run: () => collapse(!shut()) });

  const scope = () => { const objects = S.scope === 'objects'; tree.hidden = !objects; presets.hidden = objects; };
  on('state', () => { fill(); scope(); if (gone !== none()) arrange(); });
  scope();
  on('prefs', ({ key }) => { if (key.startsWith('layout.')) arrange(); });
  addEventListener('resize', arrange);
  // On a tablet the 3D view comes first, until the visitor opens the sidebar.
  if (innerWidth < 1024 && !narrow() && matchMedia('(pointer: coarse)').matches && !prefs.get('sideSeen', false)) { collapse(true); prefs.set('sideSeen', true); }
  arrange();
  fitRows();
}
/** Shows the settings of the selection or of the whole project; blinks the arrow when the program does it by itself. */
export function showScope(scope) { if (S.scope === scope) return; S.scope = scope; emit('state'); }
