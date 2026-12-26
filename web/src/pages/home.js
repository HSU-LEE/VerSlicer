// Home (07 §3): the page of resources/web/homepage drawn by the page itself until stage 4 shows the desktop's own one.
import { S } from '../state.js';
import { t } from '../i18n.js';
import { isEnabled, run } from '../core/actions-registry.js';
import { on } from '../core/bus.js';
import { mayLeaveProject } from '../core/files.js';
import { pref } from '../core/prefs.js';
import { openRecent, recentFiles } from '../core/recent.js';
import { button, el, single } from '../ui/index.js';
import { show as explain } from './limits.js';

const svg = (body, size, box = size) => { const node = el('span', { class: 'vs-page-svg', 'aria-hidden': 'true' }); node.innerHTML = `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 ${box} ${box}" fill="none" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`; return node; };
// homepage/img: i4.svg, i5.svg, i2.png and the arrow of index.html
const NEW = '<g stroke="#FF8F4A" stroke-width="2.5"><rect x="10" y="10" width="36" height="36" rx="8"/><path d="M28 20v16M20 28h16"/></g>';
const OPEN = '<g stroke="#FF8F4A" stroke-width="2.5"><path d="M18 14h14l8 8v22a2 2 0 0 1-2 2H18a2 2 0 0 1-2-2V16a2 2 0 0 1 2-2z"/><path d="M30 14v8h8M22 28h12M22 34h8"/></g>';
const CLOCK = '<g stroke="currentColor" stroke-width="1.2"><circle cx="10" cy="10" r="9"/><path d="M9.2 5.4v5h4.6"/></g>';
const ARROW = '<path d="M4.5 2.5L8 6L4.5 9.5" stroke="currentColor" stroke-width="1.5"/>';

let list = null, drawn = null, cards = [];
const pictures = new Map(); // id of a file -> address of its picture
const card = (picture, title, text, id) => el('button', { type: 'button', class: 'vs-page-card', data: { action: id }, onclick: () => run(id) }, svg(picture, 56), el('span', {}, el('span', { class: 'vs-page-strong' }, title), el('span', { class: 'vs-page-soft' }, text)));

const time = (date) => { const d = new Date(date), two = (n) => String(n).padStart(2, '0'); return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`; };
function draw() {
  if (S.tab !== 'home') return;
  const files = recentFiles().slice(0, Number(pref('max_recent_count'))), now = JSON.stringify(files.map((f) => [f.id, f.name, f.date]));
  if (now !== drawn) { drawn = now; fill(files); }
  for (const c of cards) c.disabled = !isEnabled(c.dataset.action); // as in the File menu
  for (const f of list.children) f.disabled = !isEnabled('file.open');
}
function fill(files) {
  for (const [id, address] of pictures) if (!files.some((f) => f.id === id)) { URL.revokeObjectURL(address); pictures.delete(id); }
  for (const f of files) if (f.picture && !pictures.has(f.id)) pictures.set(f.id, URL.createObjectURL(f.picture));
  list.replaceChildren(...files.map((f) => el('button', { type: 'button', class: 'vs-page-file', title: f.name, onclick: single(async () => { if (await mayLeaveProject()) await openRecent(f.id); }) },
    el('span', { class: 'vs-page-thumb' }, f.picture ? el('img', { src: pictures.get(f.id), alt: '' }) : null), el('span', { class: 'vs-page-name' }, f.name), f.date ? el('span', { class: 'vs-page-soft' }, time(f.date)) : null)));
}
export function mount(host) {
  const login = el('div', { class: 'vs-page-login' }, button({ label: t('pgLogin'), onClick: () => explain('N4') }));
  const cloud = el('button', { type: 'button', class: 'vs-page-cloud', 'aria-expanded': 'true', onclick: () => { login.hidden = !login.hidden; cloud.setAttribute('aria-expanded', String(!login.hidden)); } }, svg(ARROW, 12), el('span', {}, 'Bambu Cloud'), el('span', { class: 'vs-page-dot' }));
  list = el('div', { class: 'vs-page-files' });
  cards = [card(NEW, t('pgNew'), t('pgNewSub'), 'file.new'), card(OPEN, t('pgOpen'), '3mf', 'file.open')];
  host.classList.add('vs-page-home');
  host.append(el('aside', {}, cloud, login, el('div', { class: 'vs-page-menu', 'aria-current': 'page' }, svg(CLOCK, 20), t('pgRecent'))),
    el('div', { class: 'vs-page-board' }, el('div', { class: 'vs-page-cards' }, cards), el('h2', {}, t('pgRecently')), list));
  for (const event of ['tab', 'state', 'opened', 'slicing', 'prefs']) on(event, draw);
}
