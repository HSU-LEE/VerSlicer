// Colour fields of filaments: the square in the sidebar, the field in the object list, the swatches of pickers.
import { el, props, px } from './el.js';
import { tooltip } from './popup.js';

/** '#RRGGBB' or '#RRGGBBAA' → [r, g, b, a], each 0-255 */
export const rgba = (hex) => [1, 3, 5, 7].map((i) => (hex.length > i ? parseInt(hex.slice(i, i + 2), 16) : 255));
/** wxColour::GetLuminance */
export const luminance = (hex) => { const [r, g, b] = rgba(hex); return (0.299 * r + 0.587 * g + 0.114 * b) / 255; };
const hue = (hex) => { const [r, g, b] = rgba(hex), max = Math.max(r, g, b), d = max - Math.min(r, g, b); if (!d) return 0; const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d; return (h * 60 + 360) % 360; };

/** The picture of one or several colours as CSS: 2 or 3 stripes, 4 quarters, more or gradient: from left to right. */
export function colorFill(colors, gradient = false) {
  const list = colors.length > 1 ? [...colors].sort((a, b) => hue(a) - hue(b)) : colors, n = list.length;
  if (n < 2) return list[0] ?? 'transparent';
  if (gradient || n > 4) return `linear-gradient(90deg, ${list.join(', ')})`;
  if (n === 4) return `conic-gradient(${list[1]} 25%, ${list[3]} 0 50%, ${list[2]} 0 75%, ${list[0]} 0)`;
  return `linear-gradient(90deg, ${list.map((c, i) => `${c} ${(i / n) * 100}% ${((i + 1) / n) * 100}%`).join(', ')})`;
}

/** wxExtensions.cpp get_extruder_color_icon. { colors: ['#FF8F4A'], text: '1', gradient, width = 20, height = 20, title, name, onClick, plain }
 *  plain: only a word ("default") without a fill. With onClick it is a button. node.colors, node.text */
export function colorField({ colors = [], text = '', gradient = false, width = 20, height = 20, title, name, plain = false, onClick, className = '', ...attrs } = {}) {
  const words = el('span', { class: 'vs-color-text' }), node = el(onClick ? 'button' : 'span', { ...(onClick && { type: 'button' }), class: `vs-color ${className}`.trim(), 'aria-label': name, onclick: onClick, style: { width: px(width), height: px(height) }, ...attrs }, words);
  function show() {
    const [first = '#FFFFFF'] = colors, clear = colors.length === 1 && rgba(first)[3] === 0, white = colors.length > 0 && colors.every((c) => rgba(c).slice(0, 3).every((v) => v > 224));
    words.textContent = text;
    words.style.fontSize = String(text).length * 8 > width ? px(Math.max(7, (width / String(text).length) * 1.4)) : '';
    node.style.background = plain || clear ? '' : colorFill(colors, gradient);
    node.style.color = plain ? '' : colors.length > 1 ? '#FFFFFF' : !clear && luminance(first) < 0.51 ? '#FFFFFF' : '#000000';
    node.classList.toggle('vs-color-plain', plain); node.classList.toggle('vs-color-clear', clear); node.classList.toggle('vs-color-white', white && !clear && !plain); node.classList.toggle('vs-color-many', colors.length > 1);
  }
  props(node, { colors: [() => colors, (v) => { colors = v; show(); }], text: [() => text, (v) => { text = v; show(); }] });
  show();
  return title ? tooltip(node, title) : node;
}

/** The colour dialog of the system. Promise of '#RRGGBB', null when it was closed without a choice. */
export function pickColor(start = '#FFFFFF', { near } = {}) {
  return new Promise((resolve) => {
    const r = near?.getBoundingClientRect(), input = el('input', { type: 'color', value: start.slice(0, 7), 'aria-hidden': 'true', tabindex: '-1', style: { position: 'fixed', left: px(r?.left ?? 0), top: px(r?.bottom ?? 0), width: 0, height: 0, opacity: 0, border: 0, padding: 0 } });
    const end = (v) => { input.remove(); resolve(v); };
    input.addEventListener('change', () => end(input.value.toUpperCase()));
    input.addEventListener('cancel', () => end(null));
    document.body.append(input);
    input.showPicker?.() ?? input.click();
  });
}
