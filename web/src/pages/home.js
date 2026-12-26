// Home (07 §3): the page of resources/web/homepage, drawn by the page itself: without a frame it is there at once, also while the engine
// is still loading. What is clicked meanwhile waits for it.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { mayLeaveProject } from '../core/files.js';
import { pref } from '../core/prefs.js';
import { forgetRecent, openRecent, recentFiles } from '../core/recent.js';
import { statusText } from '../frame/splash.js';
import { ask, button, contextMenu, el, single } from '../ui/index.js';
import { show as explain } from './limits.js';

const svg = (body, size, box = size) => { const node = el('span', { class: 'vs-page-svg', 'aria-hidden': 'true' }); node.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`; return node; };
// homepage/img: i4.svg, i5.svg, i2.png, d.png, remove.svg and the arrow of index.html
const NEW = '<g stroke="#FF8F4A" stroke-width="2.5"><rect x="10" y="10" width="36" height="36" rx="8"/><path d="M28 20v16M20 28h16"/></g>';
const OPEN = '<g stroke="#FF8F4A" stroke-width="2.5"><path d="M18 14h14l8 8v22a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z"/><path d="M30 14v8h8M22 28h12M22 34h8"/></g>';
const CLOCK = '<g stroke="currentColor" stroke-width="1.2"><circle cx="10" cy="10" r="9"/><path d="M9.2 5.4v5h4.6"/></g>';
const ARROW = '<path d="M4.5 2.5L8 6L4.5 9.5" stroke="currentColor" stroke-width="1.5"/>';
const NOTHING = '<g stroke="#BFBFBF" stroke-width="3"><circle cx="129" cy="49" r="15.5"/><path d="M33 95c10-12 18-18 27-18 11 0 15 9 24 12M80 90c8-8 13-9 18-9 8 0 13 5 18 12M21 119c11-10 18-11 24-10 13 2 19 10 31 9 12-1 17-11 29-11 9 0 13 6 19 9M157 114l6-5M49 148c8-5 13-4 20-1 9 4 14 3 22-1 9-4 13-4 21 0 9 4 14 4 23-1"/></g><path d="M124 114c3-7 9-10 12-10-1-4-2-7-3-11 6 2 10 5 12 11 6 2 9 6 11 10-3 6-10 7-17 7-6 0-12-2-15-7z" fill="#BFBFBF"/>';
const TRASH = '<g stroke="#D01B1B" stroke-width=".8" stroke-miterlimit="10"><path d="M11.8 5.1v8.1c0 .2-.2.5-.5.5H2.7c-.3 0-.5-.3-.5-.5V5.1M1 3.6h12M4.3 1.6v-.4c0-.2.3-.4.6-.4h4.2c.3 0 .6.2.6.4v.4M5.2 5.3V12M8.8 5.3V12"/></g>';

let list = null, drawn = null, clear = null, loading = null, cloudBox = null;
const pictures = new Map(); // id of a file -> address of its picture

/** While it slices nothing is opened (GUI_App::request_open_project). */
function mayOpen() {
  if (S.phase !== 'slicing') return true;
  ask({ title: tr('Open Project'), icon: 'info', text: tr('new or open project file is not allowed during the slicing process!') });
  return false;
}
/** Goes to Prepare, where the start picture tells how far the engine is. */
const prepare = () => emit('goto', { tab: 'prepare' });
const fresh = () => { if (mayOpen() && (!S.printerReady || run('file.new') === false)) prepare(); };
const other = () => { if (mayOpen()) run('file.open'); };
const again = async (id) => { if (!mayOpen() || !await mayLeaveProject()) return; if (!S.printerReady) prepare(); await openRecent(id); };
const card = (picture, title, text, id, onclick) => el('button', { type: 'button', class: 'vs-page-card', data: { action: id }, onclick: single(onclick) }, svg(picture, 56), el('span', {}, el('span', { class: 'vs-page-strong' }, title), el('span', { class: 'vs-page-soft' }, text)));

const time = (date) => { const d = new Date(date), two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
function draw() {
  if (S.tab !== 'home') return;
  const files = recentFiles().filter((f) => f.id !== 'session').slice(0, Number(pref('max_recent_count'))), now = JSON.stringify(files.map((f) => [f.id, f.name, f.date]));
  if (now !== drawn) { drawn = now; fill(files); }
  cloudBox.hidden = !pref('cloud_providers').includes('bbl');
  loading.hidden = S.engineReady || Boolean(S.engineError) || !S.layout;
  const words = loading.hidden ? '' : statusText();
  if (loading.textContent !== words) loading.textContent = words;
}
function fill(files) {
  for (const [id, address] of pictures) if (!files.some((f) => f.id === id)) { URL.revokeObjectURL(address); pictures.delete(id); }
  for (const f of files) if (f.picture && !pictures.has(f.id)) pictures.set(f.id, URL.createObjectURL(f.picture));
  clear.hidden = !files.length;
  list.replaceChildren(...files.map((f) => {
    const tile = el('button', { type: 'button', class: 'vs-page-file', title: f.name, onclick: single(() => again(f.id)) },
      el('span', { class: 'vs-page-thumb' }, f.picture ? el('img', { src: pictures.get(f.id), alt: '', draggable: 'false' }) : svg(NOTHING, 184)), el('span', { class: 'vs-page-name' }, f.name), f.date ? el('span', { class: 'vs-page-soft' }, time(f.date)) : null);
    contextMenu(tile, () => [{ label: t('pgRemove'), icon: svg(TRASH, 16, 14), run: () => forgetRecent(f.id) }], { label: f.name });
    return tile;
  }));
}
export function mount(host) {
  const login = el('div', { class: 'vs-page-login', hidden: true }, button({ label: t('pgLogin'), onClick: () => explain('N4') }));
  const cloud = el('button', { type: 'button', class: 'vs-page-cloud', 'aria-expanded': 'false', onclick: () => { login.hidden = !login.hidden; cloud.setAttribute('aria-expanded', String(!login.hidden)); } }, svg(ARROW, 12), el('span', {}, 'Bambu Cloud'), el('span', { class: 'vs-page-dot' }));
  cloudBox = el('div', {}, cloud, login);
  list = el('div', { class: 'vs-page-files' });
  clear = button({ label: t('pgClear'), className: 'vs-page-clear', onClick: () => forgetRecent() });
  loading = el('p', { class: 'vs-page-loading', role: 'status', hidden: true });
  host.classList.add('vs-page-home');
  host.append(el('aside', {}, cloudBox, el('div', { class: 'vs-page-menu', 'aria-current': 'page' }, svg(CLOCK, 20), t('pgRecent'))),
    el('div', { class: 'vs-page-board' }, el('div', { class: 'vs-page-cards' }, card(NEW, t('pgNew'), t('pgNewSub'), 'file.new', fresh), card(OPEN, t('pgOpen'), '3mf', 'file.open', other)),
      el('div', { class: 'vs-page-recent' }, el('h2', {}, t('pgRecently')), clear), list), loading);
  for (const event of ['tab', 'state', 'opened', 'prefs']) on(event, draw);
}
