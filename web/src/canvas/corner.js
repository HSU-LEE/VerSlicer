// Buttons at the bottom left: menu of the canvas, assistant, voice, fit (GLCanvas3D::_render_canvas_toolbar; 04 §8.3).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { isEnabled, run } from '../core/actions-registry.js';
import { on } from '../core/bus.js';
import { pref, setPref } from '../core/prefs.js';
import { el, icon, popup, setIcons, tooltip } from '../ui/index.js';

// These two are in resources/web/image, not with the other icons.
const chat = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="72" height="72" viewBox="0 0 72 72"><path fill="${c}" d="M16 16c-4.4 0-8 3.6-8 8v20c0 4.4 3.6 8 8 8h15.6l8.2 7.6c.9.8 2.2.2 2.2-1v-6.6H56c4.4 0 8-3.6 8-8V24c0-4.4-3.6-8-8-8H16zm6 14.2c1.5 0 2.8 1.3 2.8 2.8S23.5 35.8 22 35.8 19.2 34.5 19.2 33s1.3-2.8 2.8-2.8zm14 0c1.5 0 2.8 1.3 2.8 2.8S37.5 35.8 36 35.8 33.2 34.5 33.2 33s1.3-2.8 2.8-2.8zm14 0c1.5 0 2.8 1.3 2.8 2.8S51.5 35.8 50 35.8 47.2 34.5 47.2 33s1.3-2.8 2.8-2.8z"/></svg>`;
const mic = (c) => `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 64 64"><g fill="none" stroke="${c}" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round"><rect x="24" y="10" width="16" height="28" rx="8"/><path d="M18 30v2c0 7.7 6.3 14 14 14s14-6.3 14-14v-2"/><path d="M32 46v8"/><path d="M24 54h16"/></g></svg>`;
const OWN = Object.fromEntries([['chat', chat, '#262E30', '#FFFFFF'], ['mic', mic, '#1f1f1f', '#e9e9e9']].flatMap(([name, make, light, dark]) => [[`canvas_${name}`, make(light)], [`canvas_${name}_dark`, make(dark)], [`canvas_${name}_hover`, make('#FF8F4A')], [`canvas_${name}_dark_hover`, make('#FF8F4A')]]));

const ROWS = [
  ['show_3d_navigator', '3D Navigator', () => true, true], ['show_canvas_zoom_button', 'Zoom button', () => true, true], null,
  ['show_overhang', 'Overhangs', () => S.tab === 'prepare'], ['show_outline', 'Outline', () => S.tab !== 'preview'], null,
  ['use_perspective_camera', 'Perspective', () => true], null,
  ['show_axes', 'Axes', () => true], ['show_plate_gridlines', 'Gridlines', () => true], null,
  ['show_labels', 'Labels', () => S.tab === 'prepare'],
];
let open = null;
function menu(button, last) {
  if (open) { open.close({ focus: true }); return; }
  const list = el('div', { class: 'vs-cv-menu', role: 'menu', 'aria-label': tr('View') });
  const draw = () => {
    const at = [...list.children].indexOf(document.activeElement);
    list.replaceChildren(...ROWS.map((row) => {
      if (!row) return el('div', { class: 'vs-cv-line', role: 'separator' });
      const [key, label, can, closes] = row, shown = Boolean(pref(key));
      return el('button', { type: 'button', role: 'menuitemcheckbox', 'aria-checked': String(shown), disabled: !can(), 'data-pref': key, onclick: () => { setPref(key, !shown); if (closes) open?.close(); else draw(); } }, icon(shown ? 'im_visible' : 'im_hidden', 16), el('span', {}, tr(label)));
    }));
    if (at >= 0) list.children[at].focus();
  };
  draw();
  list.addEventListener('keydown', (e) => {
    const all = [...list.querySelectorAll('button:not(:disabled)')], by = { ArrowDown: 1, ArrowUp: -1 }[e.key], i = all.indexOf(document.activeElement);
    if (by) { e.preventDefault(); e.stopPropagation(); all[(i + by + all.length) % all.length].focus(); }
  });
  button.setAttribute('aria-expanded', 'true');
  open = popup(list, { above: last, gap: 6, keep: button, onClose: () => { open = null; button.setAttribute('aria-expanded', 'false'); } });
  // It stands on the button below the assistant and covers the others, as on the desktop.
  if (!list.classList.contains('vs-sheet')) { const r = last.getBoundingClientRect(), all = button.parentElement.getBoundingClientRect(); list.style.left = `${Math.round(all.left)}px`; list.style.top = `${Math.round((pref('show_canvas_zoom_button') ? r.top - 6 : r.bottom) - list.offsetHeight)}px`; }
  list.querySelector('button')?.focus({ preventScroll: true });
}

export function mount(host) {
  setIcons(OWN);
  const button = (name, tip, press, more = {}) => {
    const node = el('button', { type: 'button', class: 'vs-cv-round', 'aria-label': tip(), onclick: press, ...more }, icon(name, 36), icon(name, 36, { state: 'hover' }));
    return more.plain ? node : tooltip(node, tip, { look: 'canvas', delay: 0 });
  };
  const zoom = button('canvas_zoom', () => tr('Fit camera to scene or selected object.'), () => run('view.fit'), { 'data-action': 'view.fit' });
  const talk = button('canvas_chat', () => tr('Open AI assistant'), () => run('assistant.toggle'), { 'data-action': 'assistant.toggle' });
  const voice = button('canvas_mic', () => tr('Voice input (speech)'), () => run('assistant.voice'), { 'data-action': 'assistant.voice' });
  const view = button('canvas_menu', () => tr('View'), () => menu(view, pref('show_canvas_zoom_button') ? zoom : voice), { 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'data-action': 'canvas.menu', plain: true });
  const box = el('div', { class: 'vs-cv-corner' }, view, talk, voice, zoom);
  host.append(box);
  const draw = () => { zoom.hidden = !pref('show_canvas_zoom_button'); voice.disabled = !isEnabled('assistant.voice'); talk.disabled = !isEnabled('assistant.toggle'); };
  for (const name of ['prefs', 'state', 'tab']) on(name, draw);
  draw();
}
