// The G-code around the current move, in colours (05 §8, GCodeViewer.cpp:717). As many lines as fit; nothing to scroll or press.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { pref } from '../core/prefs.js';
import { el } from '../ui/index.js';
import { lineWindow } from './data.js';
import { now, shownMove } from './current.js';
import { legendHeight } from './legend.js';

let box;
function draw() {
  const { paths } = now;
  box.hidden = !pref('show_gcode_window') || !paths?.gcode || S.tab !== 'preview' || S.preview.stats;
  if (box.hidden) return;
  const line = Number.parseFloat(getComputedStyle(box).lineHeight) || 20, high = box.parentElement.clientHeight, legend = legendHeight(), height = high - 78.4 - (legend + 2), count = Math.floor((height - 12) / (line * 1.02)), current = paths.moves.line[Math.max(0, shownMove())];
  if (count < 1) { box.hidden = true; return; }
  if (getComputedStyle(box).position === 'absolute') Object.assign(box.style, { top: `${legend + 8}px`, height: `${height}px` });
  box.replaceChildren(...lineWindow(paths.gcode, current, count).map(([k, { command, parameters, comment }]) => el('div', { class: k === current ? 'vs-pv-now' : '', style: { height: `${line}px` } }, el('span', {}, String(k)), el('span', {}, el('b', {}, command), parameters, el('i', {}, comment)))));
}
let queued = 0;
const later = () => { queued ||= requestAnimationFrame(() => { queued = 0; draw(); }); }; // after the legend, whose height it takes
export function mount(host) {
  box = el('section', { class: 'vs-pv-dark vs-pv-code', 'aria-label': tr('G-code'), hidden: true });
  host.append(box);
  for (const name of ['preview', 'tab', 'prefs']) on(name, later);
  new ResizeObserver(later).observe(host);
}
