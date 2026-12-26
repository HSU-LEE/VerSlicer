// The horizontal slider through the lines of the top layer, and the window with the place of the nozzle (05 §5, §7; IMSlider.cpp:488, GCodeViewer.cpp:303).
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { t, tr } from '../i18n.js';
import { el, icon, setIcon } from '../ui/index.js';
import { ROLES, longTime } from './data.js';
import { lastStep, now, setStep, shownMove, unfold } from './current.js';

const P = S.preview, MOVES = ['Noop', 'Retract', 'Unretract', 'Seam', 'Tool Change', 'Color Change', 'Pause Print', 'Custom G-code', 'Travel', 'Wipe', 'Extrude'];
let bar, thumb, fill, number, box, table, name, value, foldButton, profile, plot, hovered = -1;

// From the ends of the window to where the thumb stops.
const LEFT = 9.6, right = () => 42 * (Number(getComputedStyle(bar).getPropertyValue('--vs-pv-k')) || 1) + 9.6;
const at = () => LEFT + (bar.clientWidth - LEFT - right()) * (lastStep() ? P.step / lastStep() : P.step ? 1 : 0);
function drawBar() {
  bar.hidden = S.tab !== 'preview' || P.stats;
  if (bar.hidden) return;
  thumb.style.left = `${at()}px`;
  fill.style.width = `${at() - 6}px`;
  number.textContent = P.step;
  for (const [key, v] of [['valuemin', 0], ['valuemax', lastStep()], ['valuenow', P.step]]) thumb.setAttribute(`aria-${key}`, v);
}
function down(e) {
  if (e.button !== 0) return;
  e.preventDefault();
  thumb.focus({ preventScroll: true });
  const r = bar.getBoundingClientRect(), to = (m) => setStep(Math.round((m.clientX - r.left - LEFT) / (r.width - LEFT - right()) * lastStep()));
  bar.setPointerCapture(e.pointerId);
  to(e);
  const up = () => { bar.removeEventListener('pointermove', to); for (const type of ['pointerup', 'pointercancel']) bar.removeEventListener(type, up); };
  bar.addEventListener('pointermove', to);
  for (const type of ['pointerup', 'pointercancel']) bar.addEventListener(type, up);
}
function key(e) {
  const by = { ArrowLeft: -1, ArrowDown: -1, ArrowRight: 1, ArrowUp: 1 }[e.key], to = { Home: 0, End: lastStep() }[e.key];
  if (by) setStep(P.step + by * (e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1)); else if (to !== undefined) setStep(to); else return;
  e.preventDefault(); e.stopPropagation();
}

const roleName = (id) => (id === 10 ? 'Internal bridge' : id === 0 ? 'Unknown' : id === 19 ? 'Mixed' : ROLES.find(([r]) => r === id)?.[1] ?? 'Unknown');
/** What a view type tells about a move, in the second line. */
function detail(paths, i) {
  const { moves, gcode } = paths, solid = paths.isExtrusion(i), na = tr('N/A'), of = (label, v) => `${tr(label)}${v}`;
  switch (P.type) {
    case 'FeatureType': return solid ? tr(roleName(moves.role[i])) : moves.type[i] ? tr(MOVES[moves.type[i]] ?? 'Unknown') : na;
    case 'Height': return of('Height: ', solid ? moves.height[i].toFixed(2) : na);
    case 'Width': return of('Width: ', solid ? moves.width[i].toFixed(2) : na);
    case 'Flow': return of('Flow: ', solid ? paths.value('Flow', i).toFixed(2) : na);
    case 'Fan': return of('Fan: ', moves.fan[i].toFixed(0));
    case 'Temperature': return of('Temperature: ', moves.temp[i].toFixed(0));
    case 'LayerTime': case 'LayerTimeLog': return of('Layer Time: ', paths.value('LayerTime', i).toFixed(1));
    case 'ColorPrint': return of('Color: ', moves.extruder[i] + 1);
    case 'Acceleration': return of('Acceleration: ', (gcode?.acceleration[i] ?? 0).toFixed(0));
    case 'Jerk': return of('Jerk: ', (gcode?.jerk[i] ?? 0).toFixed(1));
    case 'Advance': return of('PA: ', (gcode?.advance[i] ?? 0).toFixed(4));
    default: return '';
  }
}
function properties(paths, i) {
  const { moves, gcode } = paths, solid = paths.isExtrusion(i), na = tr('N/A'), mm = tr('mm'), of = (v, digits, unit) => (v === undefined ? '…' : `${v.toFixed(digits)} ${unit}`);
  return [
    ['Type', tr(MOVES[moves.type[i]] ?? 'Unknown')], ['Line Type', solid ? tr(roleName(moves.role[i])) : na], ['Width', solid ? of(moves.width[i], 3, mm) : na], ['Height', solid ? of(moves.height[i], 3, mm) : na], ['Layer', String(moves.layer[i] + 1)],
    ['Speed', of(gcode?.speed[i], 1, tr('mm/s'))], ['Acceleration', of(gcode?.acceleration[i], 0, tr('mm/s²'))], ['Jerk', of(gcode?.jerk[i], 1, tr('mm/s'))], ['Flow rate', solid ? of(gcode ? paths.value('Flow', i) : undefined, 3, tr('mm³/s')) : na],
    ['Fan speed', of(moves.fan[i], 0, '%')], ['Temperature', of(moves.temp[i], 0, tr('°C'))], ['Pressure Advance', gcode ? gcode.advance[i].toFixed(4) : '…'], ['Time', `${longTime(paths.timeAt(i))} (${moves.time[i].toFixed(3)}s)`],
  ];
}
function drawBox() {
  const { paths } = now, i = shownMove();
  box.hidden = profile.hidden = !paths || !P.marker || i < 0 || S.tab !== 'preview' || P.stats;
  if (box.hidden) return;
  const { pos, type } = paths.moves, xyz = [0, 1, 2].map((k) => pos[3 * i + k]), high = Math.round(Math.max(...xyz)), digits = high > 9999 ? 1 : high > 999 ? 2 : 3;
  table.replaceChildren(...(P.unfolded ? [
    el('dl', {}, properties(paths, i).map(([label, v]) => [el('dt', {}, tr(label)), el('dd', {}, v)])),
    el('div', { class: 'vs-pv-speed' }, el('button', { type: 'button', disabled: type[i] < 8, 'aria-expanded': String(P.profile), onclick: () => unfold('profile') }, el('span', {}, tr(P.profile ? 'Hide' : 'Show')), el('span', { 'aria-hidden': 'true' }, tr(P.profile ? 'Show' : 'Hide'))), tr('Actual speed profile')),
    el('hr'),
  ] : []));
  setIcon(foldButton.firstChild, P.unfolded ? 'im_unfold' : 'im_fold');
  foldButton.setAttribute('aria-expanded', String(P.unfolded));
  xyz.forEach((v, k) => { value.children[k].lastChild.textContent = v.toFixed(digits); });
  name.firstChild.lastChild.textContent = `${tr('Speed: ')}${(paths.gcode?.speed[i] ?? paths.moves.feed[i]).toFixed(0)}`;
  name.lastChild.textContent = detail(paths, i);
  profile.hidden = !P.unfolded || !P.profile || type[i] < 8;
  if (!profile.hidden) drawProfile(paths, i);
}
/** The speed the machine really reaches along this line of the G-code. */
function drawProfile(paths, i) {
  const points = paths.profile(i), range = paths.range('ActualSpeed', P), w = 222, h = 135, top = range.max || 1, end = points.at(-1).at || 1, x = (p) => 14 + p.at / end * (w - 18), y = (v) => h - 5 - v / top * (h - 10);
  const line = (a, b, c, d, stroke, width = 1) => svg('line', { x1: a, y1: b, x2: c, y2: d, stroke, 'stroke-width': width });
  const graph = svg('svg', { viewBox: `0 0 ${w} ${h}`, role: 'img', 'aria-label': tr('Actual speed profile') });
  for (const [v, color] of range.rows()) graph.append(line(0, y(v), 10, y(v), `${color}80`, 3));
  points.forEach((p, k) => {
    graph.append(line(x(p), 4, x(p), h - 4, p.inner ? '#FF8F4A80' : '#80808080'));
    if (k) graph.append(line(x(points[k - 1]), y(points[k - 1].speed), x(p), y(p.speed), hovered === k - 1 ? '#FF8F4A' : '#CCCCCC', 2));
  });
  graph.addEventListener('pointermove', (e) => { const px = (e.clientX - graph.getBoundingClientRect().left) / graph.clientWidth * w, k = points.findIndex((p, n) => n && px <= x(p)) - 1; if (k !== hovered) { hovered = k; drawProfile(paths, i); } });
  graph.addEventListener('pointerleave', () => { hovered = -1; drawProfile(paths, i); });
  plot.replaceChildren(graph, el('table', {}, el('thead', {}, el('tr', {}, el('th', {}, `${tr('Position')} (${tr('mm')})`), el('th', {}, `${tr('Speed')} (${tr('mm/s')})`))),
    el('tbody', {}, points.map((p, k) => el('tr', { class: `${p.inner ? 'vs-pv-inner' : ''}${hovered >= 0 && (k === hovered || k === hovered + 1) ? ' vs-pv-hot' : ''}` }, el('td', {}, p.at.toFixed(3)), el('td', {}, p.speed.toFixed(1)))))));
}
function svg(tag, attributes) { const n = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attributes)) n.setAttribute(k, v); return n; }

const draw = () => { drawBar(); drawBox(); };
export function mount(host) {
  thumb = el('div', { class: 'vs-pv-thumb', role: 'slider', tabindex: '0', 'aria-label': t('pvMoves'), onkeydown: key }, el('i'), number = el('span', { class: 'vs-pv-number' }));
  fill = el('div', { class: 'vs-pv-range' });
  bar = el('div', { class: 'vs-pv-moves', hidden: true, onpointerdown: down }, el('div', { class: 'vs-pv-strip' }), fill, thumb);
  bar.addEventListener('wheel', (e) => { e.preventDefault(); setStep(P.step + Math.sign(-(e.deltaY || e.deltaX)) * (e.shiftKey || e.ctrlKey || e.metaKey ? 5 : 1)); }, { passive: false });
  foldButton = el('button', { type: 'button', class: 'vs-pv-tool', 'aria-label': t('pvPosition'), onclick: () => unfold('unfolded') }, icon('im_fold', 16));
  // The hidden texts are the widest ones there can be: nothing moves while the numbers run.
  value = el('div', { class: 'vs-pv-xyz' }, ['X', 'Y', 'Z'].map((axis, k) => el('span', { class: `vs-pv-${axis.toLowerCase()}` }, el('i', {}, `X 999.999${k < 2 ? 'sp' : ''}`), el('b', {}, axis), el('span'))));
  name = el('div', { class: 'vs-pv-detail' }, el('span', {}, el('i', {}, `${tr('Speed: ')}9999  `), el('span')), el('span'));
  table = el('div', { class: 'vs-pv-properties' });
  box = el('section', { class: 'vs-pv-dark vs-pv-position', 'aria-label': t('pvPosition'), hidden: true }, table, el('div', { class: 'vs-pv-place' }, foldButton, el('div', {}, value, name)));
  plot = el('div', {});
  profile = el('section', { class: 'vs-pv-dark vs-pv-profile', 'aria-label': tr('Actual speed profile'), hidden: true }, plot);
  host.append(bar, el('div', { class: 'vs-pv-windows' }, profile, box));
  on('preview', draw);
  on('tab', draw);
  new ResizeObserver(drawBar).observe(host);
}
