// Windows of the program inside the page: caption, content, row of buttons. The last modal one has the page for itself.
import { el, layers, focusables, focus, newId, px } from './el.js';
import { dialogButtons } from './button.js';
import { popupOpen, closePopups } from './popup.js';
import { tr } from '../i18n.js';

const open = [];
export const dialogOpen = () => open.some((d) => d.modal);

/** Everything behind the last modal dialog is inert; menus and lists, which come later in #layers, are not. */
function shut() {
  for (const n of document.querySelectorAll('[data-shut]')) { n.inert = false; delete n.dataset.shut; }
  const top = open.findLast((d) => d.modal), box = layers();
  if (!top) return;
  const behind = [...document.body.children].filter((n) => n !== box && !/^(SCRIPT|STYLE|TEMPLATE)$/.test(n.tagName));
  for (const n of box.children) { if (n === top.element) break; behind.push(n); }
  for (const n of behind) if (!n.inert) { n.inert = true; n.dataset.shut = ''; }
}

/** openDialog({ title, body, buttons, … }) → handle
 *  body:      element(s)          buttons: ['ok', 'cancel'] or { id, label, style, disabled, onClick(handle) → false keeps it open } (button.js)
 *  width, height: of the content; number or CSS.   padding: false when the body goes to the edges
 *  modal = true, resizable = false, left (buttons at the left edge), extra (element in the button row), primary (id), className
 *  focus:     the element that gets the focus first; default: the first field, else the primary button
 *  onClose(result): result is the button's id; Esc and the close box give 'cancel'. Return false from canClose(result) to stay.
 *  handle: { element, body, buttons: { id: <button> }, close(result), closed: Promise of the result, setTitle(text) }
 *  Enter in a one-line field, or after a click on the text, presses the primary button. The focus goes back to where it was. */
export function openDialog({ title = '', body, buttons = [], width, height, padding = true, modal = true, resizable = false, left, extra, primary, focus: first, className = '', role = 'dialog', describedBy, canClose, onClose } = {}) {
  closePopups();
  // Opened by Enter: the same press would go on to the button that gets the focus here.
  if (globalThis.event?.type === 'keydown' && globalThis.event.key === 'Enter') globalThis.event.preventDefault();
  const back = document.activeElement, id = newId('dialog'), name = el('span', { class: 'vs-dialog-title', id }, title);
  const shutter = el('button', { type: 'button', class: 'vs-dialog-close', 'aria-label': tr('Close') });
  const caption = el('div', { class: 'vs-dialog-caption' }, name, shutter);
  const content = el('div', { class: `vs-dialog-body ${padding ? '' : 'vs-dialog-flush'}`.trim(), style: { width: px(width), height: px(height) } }, body);
  const row = buttons.length || extra ? dialogButtons({ buttons, left, extra, primary, tr, onPick: (key, b) => { if (b.onClick?.(handle) !== false) handle.close(key); } }) : null;
  const box = el('div', { class: `vs-dialog ${resizable ? 'vs-dialog-resizable' : ''} ${className}`.replace(/\s+/g, ' ').trim(), role, 'aria-modal': modal ? 'true' : undefined, 'aria-labelledby': id, 'aria-describedby': describedBy, tabindex: '-1' }, caption, content, row);
  const layer = el('div', { class: `vs-dialog-layer ${modal ? 'vs-modal' : ''}`.trim() }, box);
  let settle;
  const handle = {
    element: layer, box, body: content, buttons: row?.buttons ?? {}, primary: row?.primary ?? null, modal, closed: new Promise((r) => { settle = r; }),
    setTitle: (text) => { name.textContent = text; },
    close(result = 'cancel') {
      if (!open.includes(handle) || canClose?.(result) === false) return false;
      closePopups();
      const had = layer.contains(document.activeElement) || document.activeElement === document.body;
      open.splice(open.indexOf(handle), 1);
      layer.remove();
      shut();
      if (had) { if (back?.isConnected && back !== document.body && !back.closest('[inert]')) focus(back); else open.at(-1)?.box.focus(); }
      onClose?.(result);
      settle(result);
      return true;
    },
  };
  shutter.addEventListener('click', () => handle.close('cancel'));
  layer.addEventListener('keydown', (e) => {
    e.stopPropagation(); // the page's shortcuts stay out
    if (e.isComposing || e.defaultPrevented) return;
    if (e.key === 'Escape' && !popupOpen()) { e.preventDefault(); handle.close('cancel'); }
    if (e.key === 'Enter' && (e.target === box || e.target.matches('input:not([type=checkbox], [type=radio], [data-enter])')) && handle.primary && !handle.primary.disabled) { e.preventDefault(); handle.primary.click(); }
    if (e.key === 'Tab' && modal) {
      const all = focusables(box), i = all.indexOf(document.activeElement);
      if (!all.length) e.preventDefault();
      else if (e.shiftKey ? i <= 0 : i === all.length - 1) { e.preventDefault(); all.at(e.shiftKey ? -1 : 0).focus(); }
    }
  });
  drag(caption, box);
  open.push(handle);
  layers().append(layer);
  shut();
  const field = focusables(content).find((n) => n.matches('input:not([type=checkbox]), textarea, [role=combobox]'));
  focus(first ?? field ?? handle.primary ?? focusables(content)[0] ?? box);
  if (!layer.contains(document.activeElement)) box.focus({ preventScroll: true }); // first can be something that takes no focus; Esc needs it here
  if (!first && field?.matches('input[type=text]')) field.select();
  return handle;
}

/** A window can be moved by its title. */
function drag(caption, box) {
  let from = null, at = { x: 0, y: 0 };
  /** The title can always be reached; whole: all of it stays in the window. */
  function move(x, y, whole = false) {
    const r = box.getBoundingClientRect(), home = { x: r.left - at.x, y: r.top - at.y }, [left, right, foot] = whole ? [0, r.width, r.height] : [60 - r.width, 60, 30];
    at = { x: Math.max(left - home.x, Math.min(x, innerWidth - right - home.x)), y: Math.max(-home.y, Math.min(y, innerHeight - foot - home.y)) };
    box.style.translate = `${at.x}px ${at.y}px`;
  }
  caption.addEventListener('pointerdown', (e) => { if (e.button || e.target.closest('button')) return; from = { x: e.clientX - at.x, y: e.clientY - at.y }; caption.setPointerCapture(e.pointerId); });
  caption.addEventListener('pointermove', (e) => { if (from) move(e.clientX - from.x, e.clientY - from.y); });
  for (const type of ['pointerup', 'pointercancel']) caption.addEventListener(type, () => { from = null; });
  new ResizeObserver(() => { if (at.x || at.y) move(at.x, at.y, true); }).observe(box.parentElement); // the window has another size
}
