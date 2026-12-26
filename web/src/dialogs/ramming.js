// Ramming customization with its chart (03 §11.7, WipeTowerDialog.cpp, RammingChart.cpp).
import { isMac } from '../state.js';
import { tr } from '../i18n.js';
import { fill } from '../core/config-checks.js';
import { ask, el, openDialog, spinInput, staticLine } from '../ui/index.js';

const HIGH = 60, STEP = 0.25; // mm³/s at the top of the chart; seconds between two saved speeds
/** "120 100 6.6 6.8 …| 0.05 6.6 0.45 6.8 …" → { width, spacing, time, points: [[seconds, mm³/s]] } */
export function parse(text) {
  const [head, tail = ''] = String(text).split('|'), [width = 100, spacing = 100, ...speeds] = head.trim().split(/\s+/).map(Number), n = tail.trim().split(/\s+/).filter(Boolean).map(Number), points = [];
  for (let i = 0; i + 1 < n.length; i += 2) points.push([n[i], n[i + 1]]);
  return { width, spacing, time: speeds.length * STEP, points };
}
/** The cubic spline through the points before the end of the time, flat at both ends: f(seconds) → mm³/s */
export function curve(points, time) {
  const p = points.filter(([x], i) => i < 1 || x <= time).sort((a, b) => a[0] - b[0]), n = p.length - 1;
  if (n < 1) return () => p[0]?.[1] ?? 0;
  const h = p.map(([x], i) => (i ? x - p[i - 1][0] : 0)), slope = p.map(([, y], i) => (i ? (y - p[i - 1][1]) / h[i] : 0)), diag = p.map(() => 2), mu = p.map(() => 1), lambda = p.map(() => 1), m = p.map(() => 0);
  for (let i = 1; i < n; i++) { mu[i] = h[i] / (h[i] + h[i + 1]); lambda[i] = 1 - mu[i]; m[i] = (6 * (slope[i + 1] - slope[i])) / (h[i] + h[i + 1]); }
  m[0] = (6 / h[1]) * slope[1]; m[n] = (-6 / h[n]) * slope[n];
  for (let i = 1; i <= n; i++) { const k = mu[i] / diag[i - 1]; diag[i] -= k * lambda[i - 1]; m[i] -= k * m[i - 1]; }
  m[n] /= diag[n];
  for (let i = n - 1; i >= 0; i--) m[i] = (m[i] - lambda[i] * m[i + 1]) / diag[i];
  return (x) => {
    if (x <= p[0][0]) return p[0][1];
    if (x >= p[n][0]) return p[n][1];
    const i = Math.max(1, p.findIndex(([at]) => at >= x)), a = p[i][0] - x, b = x - p[i - 1][0], q = (h[i] * h[i]) / 6;
    return Math.max(0, Math.min(HIGH, (m[i - 1] * a ** 3 + m[i] * b ** 3) / (6 * h[i]) + ((p[i - 1][1] - m[i - 1] * q) * a) / h[i] + ((p[i][1] - m[i] * q) * b) / h[i]));
  };
}
export const volume = (f, time, n = 430) => { let sum = 0; for (let i = 0; i < n; i++) sum += f((time * (i + 0.5)) / n); return (sum * time) / n; };
const short = (v) => String(Number(v.toPrecision(6)));
export function format({ width, spacing, time, points }) {
  const f = curve(points, time), speeds = Array.from({ length: Math.round(time / STEP) }, (_, i) => (f(i * STEP) + f((i + 1) * STEP)) / 2);
  return `${width} ${spacing}${speeds.map((v) => ` ${short(v)}`).join('')}|${points.map(([x, y]) => ` ${short(x)} ${short(y)}`).join('')}`;
}

const W = 430, H = 310, NS = 'http://www.w3.org/2000/svg';
const svg = (tag, attributes, ...inside) => { const node = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(attributes)) node.setAttribute(k, v); node.append(...inside); return node; };

/** text: the saved form; answers the new one, or null */
export async function open(text) {
  const now = parse(text), chart = svg('svg', { viewBox: '0 0 480 360', width: 480, height: 360, class: 'vs-dlg-ram-chart' });
  const X = (s) => 50 + (s / now.time) * W, Y = (v) => H - (v / HIGH) * H;
  let held = -1;
  function draw() {
    const f = curve(now.points, now.time), parts = [svg('rect', { x: 50.5, y: 0.5, width: W - 1, height: H - 1, class: 'vs-dlg-ram-field' })], word = (x, y, anchor, s, more = {}) => svg('text', { x, y, 'text-anchor': anchor, ...more }, s);
    if (now.time < 0.499) parts.push(word(50 + W / 2, H / 2, 'middle', tr('NO RAMMING AT ALL'), { class: 'vs-dlg-ram-none' }));
    else {
      const ys = Array.from({ length: W }, (_, i) => Y(f((i / W) * now.time)));
      ys.forEach((y, i) => { const c = Math.trunc(444 * ((H - y) / H)); if (H - y > 0.5) parts.push(svg('rect', { x: 50 + i, y, width: 1.1, height: H - y, fill: `rgb(${Math.min(222, c)}, ${222 - Math.max(c - 222, 0)}, 60)` })); });
      parts.push(svg('polyline', { points: ys.map((y, i) => `${50 + i},${y.toFixed(2)}`).join(' '), class: 'vs-dlg-ram-line' }));
    }
    let last = -1e4;
    for (let s = 0; now.time && s <= now.time + 1e-6; s += 0.1) { const x = X(s); if (x - last < 50 - 1e-6) continue; parts.push(svg('line', { x1: x, x2: x, y1: H - 5, y2: H + 6, class: 'vs-dlg-ram-line' }), word(x, H + 21, 'middle', s < 0.01 ? '0' : s.toFixed(1))); last = x; }
    for (let v = 0; v < HIGH; v += 10) parts.push(svg('line', { x1: 45, x2: 56, y1: Y(v), y2: Y(v), class: 'vs-dlg-ram-line' }), word(40, Y(v) + 5, 'end', String(v)));
    parts.push(word(50 + W / 2, H + 43, 'middle', `${tr('Time')} (s)`), word(0, 0, 'middle', `${tr('Volumetric speed')} (mm³/s)`, { transform: `translate(13 ${H / 2}) rotate(-90)` }));
    if (now.time >= 0.499) now.points.forEach(([s, v], i) => {
      if (s > now.time) return;
      const value = v.toFixed(1), wide = value.length * 7 + 1, x = X(s), y = Y(v), left = Math.max(58, Math.min(x - wide / 2, 50 + W - wide - 8)), top = y - 30 < 8 ? y + 13 : y - 30;
      parts.push(svg('rect', { x: left - 4, y: top - 4, width: wide + 8, height: 25, rx: 2, class: 'vs-dlg-ram-tag' }), word(left + wide / 2, top + 13, 'middle', value));
      parts.push(svg('circle', { cx: x, cy: y, r: 5.5, class: 'vs-dlg-ram-point', tabindex: 0, role: 'slider', 'aria-label': `${s} s`, 'aria-valuenow': value, 'aria-valuemin': 0, 'aria-valuemax': HIGH, 'data-point': i }));
    });
    chart.replaceChildren(...parts);
    room.value = volume(f, now.time);
  }
  const put = (i, v, all) => { const to = Math.max(0, Math.min(HIGH, v)); if (all) for (const p of now.points) p[1] = to; else now.points[i][1] = to; draw(); };
  const uniform = (e) => (isMac ? e.metaKey : e.ctrlKey);
  chart.addEventListener('pointerdown', (e) => { const i = e.target.dataset?.point; if (i === undefined) return; e.preventDefault(); held = Number(i); chart.setPointerCapture(e.pointerId); });
  chart.addEventListener('pointermove', (e) => { if (held < 0) return; const r = chart.getBoundingClientRect(); put(held, ((H - ((e.clientY - r.top) / r.height) * 360) / H) * HIGH, uniform(e)); });
  for (const type of ['pointerup', 'pointercancel']) chart.addEventListener(type, () => { held = -1; });
  chart.addEventListener('keydown', (e) => { const i = e.target.dataset?.point, by = { ArrowUp: 0.5, ArrowDown: -0.5 }[e.key]; if (i === undefined || !by) return; e.preventDefault(); put(Number(i), now.points[i][1] + by, uniform(e)); chart.querySelector(`[data-point="${i}"]`)?.focus(); });

  const spin = (name, options) => { const node = spinInput({ label: tr(name), ...options }); node.input.setAttribute('data-enter', ''); return { node, row: el('div', { class: 'vs-dlg-ram-row' }, el('span', {}, tr(name)), node) }; };
  const time = spin('Time', { value: now.time * 1000, min: 0, max: 5000, step: 250, unit: 'ms', onChange: (v) => { now.time = Math.floor(v / 250) * STEP; time.node.value = now.time * 1000; draw(); } });
  const total = spin('Volume', { value: 0, min: 0, max: 10000, unit: 'mm³', disabled: true }), room = total.node;
  const wide = spin('Width', { value: now.width, min: 10, max: 300, unit: '%', onChange: (v) => { now.width = v; } }), gap = spin('Spacing', { value: now.spacing, min: 10, max: 300, unit: '%', onChange: (v) => { now.spacing = v; } });
  draw();
  const dialog = openDialog({ title: tr('Ramming customization'), width: 710, padding: false, className: 'vs-dlg-ram', buttons: ['ok', 'cancel'], body: el('div', { class: 'vs-dlg-ram-body' },
    el('div', {}, chart, el('p', { class: 'vs-dlg-ram-hint' }, fill(tr('For constant flow rate, hold %1% while dragging.'), isMac ? '⌘' : 'Ctrl'))),
    el('div', { class: 'vs-dlg-ram-side' }, staticLine({ label: tr('Total ramming'), bold: true }), time.row, total.row, staticLine({ label: tr('Ramming line'), bold: true }), wide.row, gap.row)) });
  ask({ icon: 'warning', title: tr('Warning'), text: tr('Ramming denotes the rapid extrusion just before a tool change in a single-extruder MM printer. Its purpose is to properly shape the end of the unloaded filament so it does not prevent insertion of the new filament and can itself be reinserted later. This phase is important and different materials can require different extrusion speeds to get the good shape. For this reason, the extrusion rates during ramming are adjustable.\n\nThis is an expert-level setting, incorrect adjustment will likely lead to jams, extruder wheel grinding into filament etc.') });
  return await dialog.closed === 'ok' ? format(now) : null;
}
