// Panels, lines, title bars, tab rows, progress.
import { el, props, px, focus } from './el.js';
import { icon as makeIcon, iconNode } from './icons.js';

/** Widgets/StaticBox.cpp: a card. { radius = 8, badge: true | icon name, onClick, disabled } + children. With onClick it is a button. */
export function staticBox({ radius = 8, badge, disabled = false, label, onClick, className = '', ...attrs } = {}, ...children) {
  const node = el(onClick ? 'button' : 'div', { ...(onClick && { type: 'button' }), class: `vs-box ${className}`.trim(), 'aria-label': label, disabled: onClick && disabled, 'aria-disabled': !onClick && disabled ? 'true' : undefined, onclick: onClick, style: { borderRadius: px(radius) }, ...attrs }, ...children);
  props(node, { badge: [() => badge, (v) => { badge = v; node.querySelector(':scope > .vs-badge')?.remove(); if (v) node.append(makeIcon(v === true ? 'badge' : v, 18, { className: 'vs-badge' })); }] });
  node.badge = badge;
  return node;
}
/** Widgets/LabeledStaticBox.cpp: the title sits on the top line. */
export const labeledBox = ({ title, className = '', ...attrs }, ...children) => el('fieldset', { class: `vs-group ${className}`.trim(), ...attrs }, el('legend', {}, title), ...children);

/** Widgets/StaticLine.cpp: [18 px icon] [title] ————. bold: the title of a group on a settings page. */
export function staticLine({ icon, label, bold = false, vertical = false, level, className = '' } = {}) {
  return el('div', { class: `vs-line ${vertical ? 'vs-line-vertical' : ''} ${bold ? 'vs-line-bold' : ''} ${className}`.replace(/\s+/g, ' ').trim(), role: label ? undefined : 'separator' },
    iconNode(icon, 18), label ? el('span', { class: 'vs-line-text', ...(bold && { role: 'heading', 'aria-level': level ?? 3 }) }, label) : null);
}

/** The bars of the sidebar: 30 px, gradient, [icon] title … things. { icon, title, onToggle(open), open = true } + children at the right
 *  With onToggle a click beside the buttons folds the part below; children come after the stretch, `left` before it. */
export function titleBar({ icon, title, left = [], open = true, onToggle, className = '' } = {}, ...children) {
  const name = onToggle ? el('button', { type: 'button', class: 'vs-title-text', 'aria-expanded': String(open) }, title) : el('span', { class: 'vs-title-text', role: 'heading', 'aria-level': '2' }, title);
  const node = el('div', { class: `vs-title ${onToggle ? 'vs-title-folds' : ''} ${className}`.replace(/\s+/g, ' ').trim() }, iconNode(icon, 16), name, left, el('span', { class: 'vs-stretch' }), ...children);
  if (onToggle) node.addEventListener('click', (e) => {
    const inside = e.target.closest('button, input, label, a, [role="switch"]');
    if (inside && inside !== name) return;
    open = !open;
    name.setAttribute('aria-expanded', String(open));
    onToggle(open);
  });
  return node;
}

/** Keys of every tab row: arrows, Home, End; the chosen tab has the focus. */
function tabKeys(list, buttons, ids, pick) {
  list.addEventListener('keydown', (e) => {
    const all = buttons().filter((b) => !b.disabled), i = all.indexOf(document.activeElement), n = { ArrowLeft: i - 1, ArrowUp: i - 1, ArrowRight: i + 1, ArrowDown: i + 1, Home: 0, End: all.length - 1 }[e.key];
    if (n === undefined || i < 0) return;
    e.preventDefault(); e.stopPropagation();
    if (all[n]) { pick(ids(all[n])); focus(buttons().find((b) => b.tabIndex === 0)); }
  });
}

/** Widgets/TabCtrl.cpp: text only, the chosen one bold with a 3 px line under it.
 *  { tabs: [{ id, label, changed }], value, label, onChange(id) }; too narrow: the first tabs go until the chosen one and the next fit.
 *  node.value, node.tabs (same form; keeps the chosen one if it is still there) */
export function tabCtrl({ tabs, value, label, onChange, className = '' } = {}) {
  let list = [], now, last = null;
  const node = el('div', { class: `vs-tabs ${className}`.trim(), role: 'tablist', 'aria-label': label });
  const buttons = () => [...node.children];
  function fold() { // relayout(): offset is the width up to the tab after the chosen one
    const all = buttons(), width = node.clientWidth;
    if (!width) return;
    for (const b of all) b.hidden = false;
    if (matchMedia('(pointer: coarse)').matches) { all.find((b) => b.tabIndex === 0)?.scrollIntoView({ block: 'nearest', inline: 'center' }); return; } // a finger scrolls the row
    const sizes = all.map((b) => b.firstChild.offsetWidth + 8), sel = all.findIndex((b) => b.tabIndex === 0);
    let end = Math.min(sel + 1, all.length - 1), used = 10 + sizes.slice(0, end + 1).reduce((a, b) => a + b, 0);
    for (let i = 0; i < sel && used > width; i++) { all[i].hidden = true; used -= sizes[i]; }
    for (let i = end + 1; i < all.length; i++) { if (used + sizes[i] <= width) used += sizes[i]; else all[i].hidden = true; }
  }
  const show = (v) => { now = v; for (const b of buttons()) { const on = b.dataset.tab === String(v); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; } if (!buttons().some((b) => b.tabIndex === 0) && node.firstChild) node.firstChild.tabIndex = 0; fold(); };
  const pick = (id) => { if (id === now) return; show(id); onChange?.(id); };
  tabKeys(node, buttons, (b) => list.find((t) => String(t.id) === b.dataset.tab).id, pick);
  props(node, {
    value: [() => now, show],
    tabs: [() => list, (next) => {
      const text = JSON.stringify(next);
      if (text === last) return;
      const had = node.contains(document.activeElement); last = text; list = next;
      // The bold copy keeps the width, so nothing moves when another tab is chosen.
      node.replaceChildren(...next.map((t) => el('button', { type: 'button', role: 'tab', class: `vs-tab ${t.changed ? 'vs-changed' : ''}`.trim(), data: { tab: t.id }, onclick: () => pick(t.id) }, el('span', { class: 'vs-tab-text' }, t.label))));
      show(now);
      if (had) focus(buttons().find((b) => b.tabIndex === 0));
    }],
  });
  now = value; node.tabs = tabs;
  new ResizeObserver(fold).observe(node);
  return node;
}

/** The column of tabs at the left: Device page (220 x 46, arrow) and Keyboard Shortcuts (150 x 28).
 *  { tabs: [{ id, label, icon, dot }], value, width = 220, rowHeight = 46, arrow = true, label, onChange(id) }; node.value */
export function sideTabs({ tabs, value, width = 220, rowHeight = 46, arrow = true, label, onChange, className = '' } = {}) {
  let now;
  const node = el('div', { class: `vs-side-tabs ${className}`.trim(), role: 'tablist', 'aria-orientation': 'vertical', 'aria-label': label, style: { width: px(width) } }, tabs.map((t) => el('button', { type: 'button', role: 'tab', data: { tab: t.id }, style: { height: px(rowHeight) }, onclick: () => pick(t.id) },
    iconNode(t.icon, 16), el('span', { class: 'vs-side-tab-text' }, t.label), t.dot ? el('span', { class: 'vs-dot' }) : null, arrow ? makeIcon('monitor_arrow', 14) : null)));
  const buttons = () => [...node.children], show = (v) => { now = v; for (const b of buttons()) { const on = b.dataset.tab === String(v); b.setAttribute('aria-selected', String(on)); b.tabIndex = on ? 0 : -1; } };
  const pick = (id) => { if (id === now) return; show(id); onChange?.(id); };
  tabKeys(node, buttons, (b) => tabs.find((t) => String(t.id) === b.dataset.tab).id, pick);
  props(node, { value: [() => now, show] });
  node.value = value;
  return node;
}

/** Widgets/ProgressBar.cpp. { value: 0-100 or null (nobody knows), width, height = 14, text: '42%' unless given, disabled, label }; node.value */
export function progressBar({ value = 0, width = '100%', height = 14, text, disabled = false, label, className = '' } = {}) {
  let now;
  const fill = el('span', { class: 'vs-progress-fill' }), words = el('span', { class: 'vs-progress-text' });
  const node = el('div', { class: `vs-progress ${disabled ? 'vs-off' : ''} ${className}`.replace(/\s+/g, ' ').trim(), role: 'progressbar', 'aria-valuemin': '0', 'aria-valuemax': '100', 'aria-label': label, style: { width: px(width), height: px(height) } }, fill, words);
  props(node, { value: [() => now, (v) => {
    now = v; node.classList.toggle('vs-busy', v === null);
    if (v === null) { node.removeAttribute('aria-valuenow'); fill.style.width = ''; words.textContent = text ?? ''; return; }
    const p = Math.max(0, Math.min(100, v));
    node.setAttribute('aria-valuenow', Math.round(p)); fill.style.width = `${p}%`; words.textContent = text ?? `${Math.round(p)}%`;
  }] });
  node.value = value;
  return node;
}
