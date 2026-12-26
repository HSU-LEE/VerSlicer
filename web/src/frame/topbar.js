// Title bar: File, drop-down, Save, Undo, Redo, Calibration, project title (BBLTopbar.cpp); on a Mac a strip with the menu
// bar of the system, which a page cannot fill (01 §2, D6). Phones always get the first one.
import { S, isMac } from '../state.js';
import { t, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { run } from '../core/actions-registry.js';
import { closePopups, el, focus, icon, openMenu, setIcon, single } from '../ui/index.js';
import { macBar, menu } from './menus.js';
import { isPhone } from './phone.js';

/** The name in the title, without its ending: that of a project file, or of the first model file that was imported (Plater::add_file). */
export function projectTitle(project) {
  const file = /^(.+?)(\.gcode)?(\.3mf|\.gcode)$/i.exec(project.name);
  return (project.dirty ? '*' : '') + (file ? file[1] : project.titled ? project.name.replace(/\.[^.]*$/, '') : tr('Untitled'));
}

let bar = null, form = '', drawn = '';
let done = false; // a slice was finished while another browser tab was in front: its title tells
let menuOf = null; // the button whose menu is open

/** A button with a menu below it. A second click closes it; in the menu bar the pointer and ← → go on to the next one. */
function opensMenu(button, name, { row, ...where }) {
  const open = async (keyboard) => {
    menuOf = button;
    button.classList.add('vs-frame-open');
    button.setAttribute('aria-expanded', 'true');
    const done = openMenu(menu(name === 'more' && isPhone() ? 'phone' : name, Boolean(row)), button, { label: button.textContent.trim() || button.getAttribute('aria-label'), ...where, onSide: (step) => {
      const all = row ? [...row.children] : [...bar.querySelectorAll('[aria-haspopup]:not(:disabled)')];
      all.at((all.indexOf(button) + step) % all.length)?.showMenu(true);
    } });
    if (keyboard) focus(document.querySelector('#layers .vs-menu .vs-menu-item:not([aria-disabled])'));
    await done;
    button.classList.remove('vs-frame-open');
    button.setAttribute('aria-expanded', 'false');
    if (menuOf === button) menuOf = null;
  };
  Object.assign(button, { showMenu: open });
  button.setAttribute('aria-haspopup', 'menu');
  button.setAttribute('aria-expanded', 'false');
  button.addEventListener('click', (e) => { if (menuOf === button) closePopups(); else open(e.detail === 0); });
  button.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { e.preventDefault(); open(true); }
    if (row && /^Arrow(Left|Right)$/.test(e.key)) { const all = [...row.children]; focus(all.at((all.indexOf(button) + (e.key === 'ArrowRight' ? 1 : -1)) % all.length)); }
  });
  if (row) button.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch' && menuOf && menuOf !== button) { closePopups(); open(); } });
  return button;
}
const tool = (id, name, picture, label, onclick) => el('button', { type: 'button', class: 'vs-frame-tool', data: { tool: id }, 'aria-label': name, onclick }, icon(picture, 18), label ? el('span', {}, label) : null);

function desktopBar() {
  const save = single(() => run('file.save') || run('file.save_as'));
  const full = document.documentElement.requestFullscreen ? tool('full', t('frFullscreen'), 'topbar_max', '', () => (document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen()).catch(() => {})) : null;
  return el('div', { class: 'vs-frame-bar', role: 'toolbar', 'aria-label': t('frMenus') },
    opensMenu(tool('file', tr('File'), 'topbar_file', tr('File')), 'file', { gap: 3 }), opensMenu(tool('more', t('frMenus'), 'topbar_dropdown'), 'more', { gap: 3 }),
    el('span', { class: 'vs-frame-split' }),
    tool('save', tr('Save'), 'topbar_save', '', save), tool('undo', tr('Undo'), 'topbar_undo', '', () => run('edit.undo')), tool('redo', tr('Redo'), 'topbar_redo', '', () => run('edit.redo')),
    opensMenu(tool('calibration', tr('Calibration'), 'calib_sf', tr('Calibration')), 'calibration', { gap: 3 }),
    el('span', { class: 'vs-frame-title' }), full);
}
function macStrip() {
  const row = el('div', { class: 'vs-frame-menus', role: 'menubar', 'aria-label': t('frMenus') });
  row.append(...macBar().map(([name, title]) => opensMenu(el('button', { type: 'button', role: 'menuitem', data: { menu: name } }, title), name, { row })));
  return el('div', { class: 'vs-frame-mac' }, row, el('span', { class: 'vs-frame-title' }), el('span', { class: 'vs-frame-rest' }));
}

function draw() {
  const wanted = isMac && !isPhone() ? 'mac' : 'other', title = projectTitle(S.project);
  const words = `${wanted}|${tr('File')}|${tr('Calibration')}`;
  if (words !== form) { // another shape, or the catalogue has come
    form = words; drawn = '';
    closePopups();
    const host = document.getElementById('topbar');
    host.replaceChildren(bar = wanted === 'mac' ? macStrip() : desktopBar());
    host.dataset.form = wanted;
  }
  const now = `${done}|${title}|${S.tab}|${Boolean(document.fullscreenElement)}`;
  if (now === drawn) return;
  drawn = now;
  Object.assign(bar.querySelector('.vs-frame-title'), { textContent: title, title });
  document.title = `${done ? '✓ ' : ''}${title} - VerSlicer`;
  // They follow the page, not the undo stack (BBLTopbar.cpp:453).
  for (const [id, picture] of [['undo', 'topbar_undo'], ['redo', 'topbar_redo'], ['calibration', 'calib_sf']]) {
    const b = bar.querySelector(`[data-tool="${id}"]`), off = S.tab !== 'prepare';
    if (!b) return;
    b.disabled = off;
    setIcon(b.firstChild, off ? { undo: 'topbar_undo_inactive', redo: 'topbar_redo_inactive', calibration: 'calib_sf_inactive' }[id] : picture);
  }
  const full = bar.querySelector('[data-tool="full"]');
  if (full) { setIcon(full.firstChild, document.fullscreenElement ? 'topbar_win' : 'topbar_max'); full.setAttribute('aria-label', t(document.fullscreenElement ? 'frLeaveFullscreen' : 'frFullscreen')); }
}
export function mount() {
  draw();
  for (const event of ['state', 'job', 'tab', 'dirty']) on(event, draw);
  on('result', () => { done = document.hidden; draw(); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { done = false; draw(); } });
  addEventListener('resize', draw);
  document.addEventListener('fullscreenchange', draw);
}
