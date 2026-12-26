// Where the sidebar stands (Plater.cpp, the pane "sidebar" of wxAuiManager): left, right, or on its own over the 3D view. It is pulled by the
// title bar "Printer"; a frame shows where it will go. View ▸ Reset Window Layout puts it back.
import { on } from '../core/bus.js';
import { pref, setPref } from '../core/prefs.js';
import { el, narrow } from '../ui/index.js';

const LEAST = { w: 300, h: 240 };
const side = () => pref('layout.sidebar_side');
/** Where the pointer lets it go: near an edge of the page it docks there. */
export const target = (x, width) => (x < Math.min(120, width / 6) ? 'left' : x > width - Math.min(120, width / 6) ? 'right' : 'float');

/** place: #sidebar; its page is what it moves in. */
export function mountDock(place) {
  const page = place.closest('#page-editor'), caption = el('div', { class: 'vs-side-caption', 'aria-hidden': 'true' });
  place.prepend(caption);
  /** The free one stays inside the page, whatever size that has now. */
  function stand() {
    const free = side() === 'float' && !narrow(), { clientWidth: w, clientHeight: h } = page;
    page.classList.toggle('vs-side-float', free);
    if (!free) { for (const name of ['left', 'top', 'width', 'height']) place.style.removeProperty(name); return; }
    if (!w) return; // another page is on show
    const wide = Math.max(LEAST.w, Math.min(pref('layout.sidebar_width'), w)), high = Math.max(LEAST.h, Math.min(pref('layout.sidebar_height'), h));
    Object.assign(place.style, { width: `${wide}px`, height: `${high}px`, left: `${Math.max(0, Math.min(pref('layout.sidebar_x'), w - wide))}px`, top: `${Math.max(0, Math.min(pref('layout.sidebar_y'), h - high))}px` });
  }
  place.addEventListener('pointerdown', (e) => {
    const handle = e.target.closest?.('.vs-side-caption, .vs-side-printer .vs-title');
    if (!handle || e.button || narrow() || e.target.closest('button:not(.vs-title-text), input')) return;
    const box = place.getBoundingClientRect(), grab = { x: Math.min(e.clientX - box.left, 200), y: Math.min(e.clientY - box.top, 20) };
    let hint = null, at = null;
    const move = (m) => {
      if (m.pointerId !== e.pointerId) return;
      if (!hint) {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 8) return;
        page.append(hint = el('div', { class: 'vs-side-hint' }));
        document.documentElement.classList.add('vs-side-dragging');
      }
      const all = page.getBoundingClientRect(), to = target(m.clientX - all.left, all.width), w = Math.min(pref('layout.sidebar_width'), all.width), h = side() === 'float' ? box.height : Math.min(pref('layout.sidebar_height'), all.height);
      at = { to, x: Math.max(0, Math.min(m.clientX - all.left - grab.x, all.width - w)), y: Math.max(0, Math.min(m.clientY - all.top - grab.y, all.height - h)) };
      Object.assign(hint.style, to === 'float' ? { left: `${at.x}px`, top: `${at.y}px`, width: `${w}px`, height: `${h}px` } : { left: to === 'left' ? 0 : `${all.width - w}px`, top: 0, width: `${w}px`, height: '100%' });
    };
    const end = (m) => {
      if (m.type === 'keydown' ? m.key !== 'Escape' : m.pointerId !== e.pointerId) return;
      for (const [type, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end], ['keydown', end]]) removeEventListener(type, fn, true);
      if (!hint) return;
      hint.remove();
      document.documentElement.classList.remove('vs-side-dragging');
      m.preventDefault(); m.stopPropagation();
      if (m.type !== 'pointerup') return;
      const quiet = (c) => { c.preventDefault(); c.stopPropagation(); };
      addEventListener('click', quiet, true); // it does not fold the printer as well
      setTimeout(() => removeEventListener('click', quiet, true));
      if (at.to === 'float') { setPref('layout.sidebar_x', Math.round(at.x)); setPref('layout.sidebar_y', Math.round(at.y)); }
      setPref('layout.sidebar_side', at.to);
      stand();
    };
    for (const [type, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end], ['keydown', end]]) addEventListener(type, fn, true);
  });
  // The free one is made larger at its corner.
  new ResizeObserver(() => {
    if (side() !== 'float' || narrow() || !place.offsetWidth || !place.style.width) return;
    const { offsetWidth: w, offsetHeight: h } = place;
    if (w !== pref('layout.sidebar_width') && w < page.clientWidth) setPref('layout.sidebar_width', w);
    if (h !== pref('layout.sidebar_height') && h < page.clientHeight) setPref('layout.sidebar_height', h);
  }).observe(place);
  on('prefs', ({ key }) => { if (key.startsWith('layout.')) stand(); });
  on('tab', stand);
  addEventListener('resize', stand);
  stand();
}
