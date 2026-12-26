// The few lines every widget needs: making elements, one place for layers, ids.

/** el('div', { class: 'a', onclick: fn, 'aria-label': 'x', style: { width: '10px' } }, child, 'text', [more]) */
export function el(tag, props = {}, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value === undefined || value === null || value === false) continue;
    if (key.startsWith('on')) node.addEventListener(key.slice(2), value);
    else if (key === 'style' && typeof value === 'object') for (const [name, v] of Object.entries(value)) { if (v !== undefined && v !== null) node.style.setProperty(name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`), px(v)); }
    else if (key === 'data') Object.assign(node.dataset, value);
    else node.setAttribute(key, value === true ? '' : value);
  }
  node.append(...children.flat(9).filter((c) => c !== null && c !== undefined && c !== false));
  return node;
}
export const px = (v) => (typeof v === 'number' ? `${v}px` : v);

/** Properties with a getter and a setter on an element: node.value, node.disabled … */
export function props(node, table) {
  for (const [name, [get, set]] of Object.entries(table)) Object.defineProperty(node, name, { get, set, configurable: true });
  return node;
}

/** A click handler for what saves a file: the second click of a double click, and those while it still runs, do nothing. */
export function single(fn) {
  let running = false;
  return async (e) => {
    if (running || e.detail > 1) return;
    running = true;
    try { await fn(e); } finally { running = false; }
  };
}

let count = 0;
export const newId = (kind = 'id') => `vs-${kind}-${++count}`;

/** Where menus, popups, dialogs and tooltips live. */
export function layers() {
  let box = document.getElementById('layers');
  if (!box) document.body.append(box = el('div', { id: 'layers' }));
  return box;
}

/** The phone layout of PLAN 7: lists and menus are sheets at the bottom edge. */
export const narrow = () => matchMedia('(max-width: 759.98px), (max-height: 489.98px)').matches;

export const FOCUSABLE = 'a[href], button:not(:disabled), input:not(:disabled), select:not(:disabled), textarea:not(:disabled), [tabindex]:not([tabindex="-1"])';
export const focusables = (box) => [...box.querySelectorAll(FOCUSABLE)].filter((n) => n.tabIndex >= 0 && !n.closest('[inert]') && n.getClientRects().length);

/** Moves the focus and says so to the page only when the keyboard did it, as the browser does by itself. */
export const focus = (node) => node?.focus?.({ preventScroll: false });
