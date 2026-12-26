// The same parts in other containers on small windows (PLAN 7): Slice and Print in a bar at the bottom, the sidebar as a sheet.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { el, focus, focusables, icon, narrow, popupOpen } from '../ui/index.js';

export { narrow as isPhone }; // one rule for the whole page: under 760 px wide or 490 px high

let head = null, opener = null, title = null, open = false;
const part = (id) => document.getElementById(id);

/** Opens or closes the sidebar; does nothing on a big window. */
export function showSidebar(on = true) {
  if (on && !narrow()) return;
  if (on === open) return;
  open = on;
  document.documentElement.classList.toggle('vs-frame-sheet', on);
  for (const id of ['topbar', 'tabs', 'stage', 'phonebar']) part(id).inert = on;
  opener.setAttribute('aria-expanded', String(on));
  if (on) focus(head.lastChild); else focus(opener);
}
function arrange() {
  const phone = narrow(), bar = part('phonebar'), side = document.querySelector('.vs-frame-side');
  document.documentElement.classList.toggle('vs-frame-phone', phone);
  if (!phone) showSidebar(false);
  const home = phone ? bar : part('tabs');
  if (side && side.parentElement !== home) home.append(side);
  draw();
}
function draw() {
  const editor = S.tab === 'prepare' || S.tab === 'preview', words = S.printer?.model ?? tr('Printer');
  part('phonebar').hidden = !narrow() || !editor;
  opener.hidden = S.project.only === 'gcode'; // nothing to set there
  if (!editor || opener.hidden) showSidebar(false);
  if (title.textContent !== words) title.textContent = words;
}
/** How much of the window the on-screen keyboard covers, for the sheets at the lower edge. Two fingers that zoom are no keyboard. */
function keyboard() {
  const v = globalThis.visualViewport, covered = v.scale < 1.01 ? innerHeight - v.offsetTop - v.height : 0;
  document.documentElement.style.setProperty('--vs-keyboard', `${covered > 80 ? Math.round(covered) : 0}px`); // less is a bar of the browser
}
export function mount(host) {
  title = el('span', {});
  opener = el('button', { type: 'button', class: 'vs-frame-opener', 'aria-label': t('frSettings'), 'aria-expanded': 'false', 'aria-controls': 'sidebar', onclick: () => showSidebar(!open) }, icon('process', 20), title);
  head = el('div', { class: 'vs-frame-sheethead' }, el('span', {}, t('frSettings')), el('button', { type: 'button', class: 'vs-frame-close', 'aria-label': t('frCloseSettings'), onclick: () => showSidebar(false) }));
  part('page-editor').prepend(head);
  part('page-editor').append(el('div', { class: 'vs-frame-shade', onclick: () => showSidebar(false) }));
  host.prepend(opener);
  document.addEventListener('keydown', (e) => {
    if (!open || e.defaultPrevented || popupOpen()) return;
    if (e.key === 'Escape') { e.preventDefault(); showSidebar(false); }
    if (e.key !== 'Tab') return;
    const all = [...focusables(head), ...focusables(part('sidebar'))], i = all.indexOf(document.activeElement);
    if (i < 0 || (e.shiftKey ? i === 0 : i === all.length - 1)) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0).focus(); }
  });
  for (const type of ['resize', 'orientationchange']) addEventListener(type, arrange);
  for (const type of ['resize', 'scroll']) globalThis.visualViewport?.addEventListener(type, keyboard);
  for (const event of ['tab', 'printer', 'state', 'slicing']) on(event, draw);
  arrange();
}
