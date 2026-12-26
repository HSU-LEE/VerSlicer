// The program's own icons: data/icons.json holds the SVG files of resources/images which src/ names in quotes.
// They become <img>, so that ids inside the files cannot meet, and change with the theme.
import { el, px } from './el.js';

let files = null, loading = null;
const shown = new Set(); // WeakRef of every icon, to change them with the theme

// BitmapCache.cpp:load_svg: the colours are swapped in the text of the file. Quoted ones only match fill="…", not style="…".
const LIGHT = [['"#0xFF8F4A"', '"#FF8F4A"'], ['"#00FF00"', '"#FFB07A"'], ['#949494', '#7C8282']];
const DARK = [['"#0xFF8F4A"', '"#FF8F4A"'], ['"#262E30"', '"#EFEFF0"'], ['"#323A3D"', '"#B3B3B5"'], ['"#808080"', '"#818183"'], ['"#CECECE"', '"#54545B"'],
  ['"#6B6B6B"', '"#818182"'], ['"#909090"', '"#FFFFFF"'], ['"#00FF00"', '"#FF0000"'], ['"#FF8F4A"', '"#E67A2E"'], ['"#F1F1F1"', '"#36363B"'],
  ['#DBDBDB', '#4A4A51'], ['#F0F0F1', '#333337'], ['#262E30', '#EFEFF0']];
export const recolour = (svg, dark) => (dark ? DARK : LIGHT).reduce((text, [from, to]) => text.replaceAll(from, to), svg);
export const isDark = () => document.documentElement.dataset.theme === 'dark';

/** Gives the icons directly (tests), or adds some: { name: svgText }. */
export function setIcons(map) { files = { ...files, ...map }; repaint(); }

/** Loads them once. Icons made before are empty until then. */
export function loadIcons() {
  loading ??= fetch(`data/icons.json?v=${import.meta.env?.VITE_DATA_VERSION}`).then((r) => (r.ok ? r.json() : Promise.reject(new Error(`icons.json: ${r.status}`)))).then(setIcons)
    .catch((e) => { loading = null; console.error(e); });
  return loading;
}
export const hasIcon = (name) => Boolean(files?.[name]);

/** The file for a name, a state and the theme: name_hover_dark, name_dark_hover, name_hover, name_dark, name. */
function source(name, state) {
  const dark = isDark(), states = state === 'disabled' ? ['_disabled', '_disable'] : state ? [`_${state}`] : [''];
  for (const s of states) {
    if (dark) for (const n of [`${name}${s}_dark`, `${name}_dark${s}`]) if (files[n]) return files[n];
    if (files[name + s]) return recolour(files[name + s], dark);
  }
  return state ? source(name, '') : '';
}
export function iconUrl(name, state = '') {
  if (!files) { loadIcons(); return ''; }
  const svg = /\.png$/.test(name) ? '' : source(name, state);
  return svg ? `data:image/svg+xml,${encodeURIComponent(svg)}` : /\.png$/.test(name) ? `data/images/${name}` : '';
}

function paint(node) {
  const { icon: name, state, mask } = node.dataset, url = iconUrl(name, state);
  if (mask !== undefined) node.style.setProperty('--vs-mask', url ? `url("${url}")` : 'none');
  else if (url) node.src = url; else node.removeAttribute('src');
}
export function repaint() {
  for (const ref of shown) { const node = ref.deref(); if (node) paint(node); else shown.delete(ref); }
}

let watching = false;
/** icon('save', 16) → <img>. Decoration for a screen reader: the button around it has the name.
 *  state: 'hover' | 'disabled' | 'focused' | 'active' takes that file of the icon when there is one.
 *  mask: true → one colour, currentColor (the canvas toolbar in its normal state).
 *  size is the height; width: a number for icons which are not square. */
export function icon(name, size = 16, { state = '', mask = false, width = size, className = '' } = {}) {
  const box = { class: `vs-icon ${mask ? 'vs-icon-mask ' : ''}${className}`.trim(), data: { icon: name, ...(state && { state }), ...(mask && { mask: '' }) }, style: { width: px(width), height: px(size) } };
  const node = mask ? el('span', { ...box, 'aria-hidden': 'true' }) : el('img', { ...box, alt: '', draggable: 'false' });
  if (!watching) { watching = true; new MutationObserver(repaint).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] }); }
  shown.add(new WeakRef(node));
  paint(node);
  return node;
}
/** Another file or state for an icon that is already there. */
export function setIcon(node, name, state = '') {
  node.dataset.icon = name;
  if (state) node.dataset.state = state; else delete node.dataset.state;
  paint(node);
}
/** A name, an element or a function that makes one → an element. Lists and menus take all three. */
export const iconNode = (what, size, options) => (!what ? null : typeof what === 'string' ? icon(what, size, options) : typeof what === 'function' ? what() : what);
