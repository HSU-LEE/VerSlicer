// Boxes that float over the page: popups (lists, menus, hover panels) and tooltips.
import { el, layers, narrow, newId, focus } from './el.js';

const open = []; // the last one is on top; a popup opened from inside another one belongs to it
let listening = false;

/** popup(element, { below | above | right | at, gap, align, keep, sheet, onClose }) → { element, place(), close({ focus }) }
 *  below / right: the element it hangs on; at: { x, y } for a place in the window
 *  align:   'left' (default) or 'right' edge of the anchor
 *  gap:     distance to the anchor; when there is no room below it goes above; dy: with right, how much lower than the anchor
 *  keep:    clicks on this element do not close it (default: the anchor, whose own click closes it)
 *  sheet:   on a phone: a sheet at the bottom edge (default true)
 *  onClose: ({ focus }) => …, once. Esc and a choice give the focus back to where it was. */
export function popup(element, { below, above, right, at, gap = 0, dy = 0, align = 'left', keep, sheet = true, onClose } = {}) {
  const anchor = below ?? above ?? right ?? null, back = document.activeElement;
  const parent = open.findLast((p) => p.element.contains(anchor)) ?? null;
  closeAbove(parent);
  const asSheet = sheet && narrow();
  element.classList.add('vs-popup');
  element.classList.toggle('vs-sheet', asSheet);
  layers().append(element);
  const handle = {
    element, anchor, parent, keep: keep ?? anchor,
    place() {
      if (asSheet) return;
      const { offsetWidth: w, offsetHeight: h } = element, m = 4;
      let x = at?.x ?? 0, y = at?.y ?? 0;
      if (anchor) {
        const a = anchor.getBoundingClientRect();
        handle.stood = a;
        if (right) { x = a.right + gap; y = a.top + dy; if (x + w > innerWidth - m && a.left - gap - w >= m) x = a.left - gap - w; } else {
          x = align === 'right' ? a.right - w : a.left;
          const down = a.bottom + gap, up = a.top - gap - h, room = innerHeight - m - down;
          y = above ? (up >= m ? up : down) : (h <= room || room >= a.top - gap - m ? down : Math.max(m, up));
        }
      } else { if (x + w > innerWidth - m) x -= w; if (y + h > innerHeight - m) y -= h; }
      element.style.left = `${Math.round(Math.max(m, Math.min(x, innerWidth - w - m)))}px`;
      element.style.top = `${Math.round(Math.max(m, Math.min(y, innerHeight - h - m)))}px`;
    },
    close({ focus: giveBack = false } = {}) {
      const i = open.indexOf(handle);
      if (i < 0) return;
      for (const child of open.filter((p) => p.parent === handle)) child.close();
      open.splice(open.indexOf(handle), 1);
      const had = giveBack || element.contains(document.activeElement);
      element.remove();
      onClose?.({ focus: had });
      if (had && back?.isConnected && (document.activeElement === document.body || !document.activeElement)) focus(back);
    },
  };
  open.push(handle);
  handle.place();
  listen();
  return handle;
}
/** Closes every popup, or those that hang on one. */
export function closePopups() { closeAbove(null); }
export const popupOpen = () => open.length > 0;
function closeAbove(handle) { while (open.length && open.at(-1) !== handle) open.at(-1).close(); }

const moved = ({ anchor, stood }) => { const a = anchor.getBoundingClientRect(); return !stood || Math.abs(a.top - stood.top) > 1 || Math.abs(a.left - stood.left) > 1; };
function listen() {
  if (listening) return;
  listening = true;
  addEventListener('pointerdown', (e) => {
    if (!open.length) return;
    // From the top: leave the one that was hit, or whose own button was hit.
    while (open.length) {
      const top = open.at(-1);
      if (top.element.contains(e.target) || top.keep?.contains?.(e.target)) break;
      top.close();
    }
  }, true);
  addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || !open.length || e.isComposing) return;
    e.preventDefault(); e.stopImmediatePropagation();
    open.at(-1).close({ focus: true });
  }, true);
  addEventListener('blur', (e) => { if (e.target === window && !document.activeElement?.matches?.('iframe')) closePopups(); });
  addEventListener('resize', () => { for (const p of [...open]) p.place(); });
  // The list closes when the page under it scrolls (Widgets/ComboBox.cpp onMove). The event of a scroll that was over before it opened can come late.
  addEventListener('scroll', (e) => { for (const p of [...open]) if (p.anchor && e.target !== document && e.target.contains?.(p.anchor) && moved(p)) p.close(); }, true);
}

/** A finger held still for half a second: show(event, x, y). Phones of Apple have no contextmenu event, the others send one too.
 *  → { down(): a finger is on the element, off() } */
export function longPress(node, show) {
  let timer = 0, start = null;
  const stop = () => { clearTimeout(timer); start = null; };
  const down = (e) => { if (e.pointerType !== 'touch' || !e.isPrimary) { stop(); return; } start = { x: e.clientX, y: e.clientY }; timer = setTimeout(() => { if (start) show(e, start.x, start.y); }, 500); };
  const move = (e) => { if (start && Math.hypot(e.clientX - start.x, e.clientY - start.y) > 8) stop(); };
  const on = { pointerdown: down, pointermove: move, pointerup: stop, pointercancel: stop };
  for (const [type, fn] of Object.entries(on)) node.addEventListener(type, fn);
  return { down: () => Boolean(start), off: () => { stop(); for (const [type, fn] of Object.entries(on)) node.removeEventListener(type, fn); } };
}

// ---- tooltips ------------------------------------------------------------------------------------

const texts = new WeakMap();
let tip = null, timer = 0, owner = null, pointer = { x: 0, y: 0 }, watching = false;

/** tooltip(element, text | () => text | Element, { look, delay }) – shown under the pointer, and for the keyboard under the element.
 *  look 'canvas': the dark box of the 3D view (toolbar 500 ms, plate icons 0); without: the system's one. An empty text removes it. */
export function tooltip(node, content, { look = '', delay = 500 } = {}) {
  watch();
  if (content) { texts.set(node, { content, look, delay }); node.dataset.tip = ''; } else { texts.delete(node); delete node.dataset.tip; }
  if (owner === node) { if (tip && content) show(node); else hideTooltip(); }
  return node;
}
export function hideTooltip() {
  clearTimeout(timer);
  if (owner && tip) owner.removeAttribute('aria-describedby');
  tip?.remove();
  tip = owner = null;
}
function show(node, atElement) {
  const { content, look } = texts.get(node) ?? {}, value = typeof content === 'function' ? content() : content;
  tip?.remove(); tip = null;
  if (!value || !node.isConnected) return;
  tip = el('div', { class: `vs-tooltip ${look ? `vs-tooltip-${look}` : ''}`, role: 'tooltip', id: newId('tip') }, value);
  layers().append(tip);
  if (typeof value === 'string' && value !== node.getAttribute('aria-label')) node.setAttribute('aria-describedby', tip.id);
  const r = node.getBoundingClientRect(), w = tip.offsetWidth, h = tip.offsetHeight;
  const x = atElement ? r.left : pointer.x, below = (atElement ? r.bottom : pointer.y) + (atElement ? 4 : 16);
  tip.style.left = `${Math.max(2, Math.min(x, innerWidth - w - 2))}px`;
  tip.style.top = `${below + h + 2 > innerHeight ? Math.max(2, (atElement ? r.top : pointer.y) - h - 4) : below}px`;
}
/** Whether a contextmenu event comes from the keyboard. Its place is then no pointer: Chromium gives the middle of the element. */
export const byKeyboard = (e) => e.button === -1 || (e.button !== 2 && !e.clientX && !e.clientY);
/** Shows it now, under the element: what a tap does where a mouse would hover. */
export function showTooltip(node) { hideTooltip(); if (texts.has(node)) { owner = node; show(node, true); } }
function watch() {
  if (watching) return;
  watching = true;
  const enter = (node, atElement) => {
    if (node === owner) return;
    hideTooltip();
    if (!node || !texts.has(node)) return;
    owner = node;
    timer = setTimeout(() => show(node, atElement), texts.get(node).delay);
  };
  const of = (t) => t?.closest?.('[data-tip]') ?? null;
  addEventListener('pointermove', (e) => { pointer = { x: e.clientX, y: e.clientY }; }, true);
  addEventListener('pointerover', (e) => { if (e.pointerType !== 'touch') { pointer = { x: e.clientX, y: e.clientY }; enter(of(e.target)); } }, true);
  addEventListener('focusin', (e) => { const node = of(e.target); if (node && e.target.matches(':focus-visible')) enter(node, true); }, true);
  for (const type of ['pointerdown', 'wheel', 'focusout']) addEventListener(type, hideTooltip, true);
  addEventListener('keydown', (e) => { if (!e.repeat) hideTooltip(); }, true);
  document.addEventListener('pointerleave', hideTooltip);
}
