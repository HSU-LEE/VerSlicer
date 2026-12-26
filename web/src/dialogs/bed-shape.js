// Bed shape: rectangle, circle or the outline of a model (03 §11.6, BedShapeDialog.cpp, 2DBed.cpp).
import { tr } from '../i18n.js';
import { fill } from '../core/config-checks.js';
import { addBedFile, chooseFiles } from '../core/own-presets.js';
import { friendly } from '../core/queue.js';
import { tellError } from '../settings/commit.js';
import { button, comboBox, el, isDark, labeledBox, openDialog, textInput, tooltip } from '../ui/index.js';

const MOST_MB = 3, NODES = 72, number = (v) => Number(Number(v).toFixed(4));
export const readArea = (area) => area.map((p) => String(p).split('x').map(Number)).filter((p) => p.length === 2 && p.every(Number.isFinite));
export const writeArea = (points) => points.map(([x, y]) => `${number(x)}x${number(y)}`);
/** What kind of bed a list of points is: { kind, size, origin, diameter } (BedShape::BedShape) */
export function shapeOf(points) {
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  if (points.length === 4 && points.every(([x, y]) => (x === x0 || x === x1) && (y === y0 || y === y1))) return { kind: 'rectangle', size: [x1 - x0, y1 - y0], origin: [number(-x0), number(-y0)] };
  const cx = xs.reduce((a, b) => a + b, 0) / xs.length, cy = ys.reduce((a, b) => a + b, 0) / ys.length, far = points.map(([x, y]) => Math.hypot(x - cx, y - cy)), r = far.reduce((a, b) => a + b, 0) / far.length;
  if (points.length > 5 && far.every((d) => Math.abs(d - r) < Math.max(0.01, r * 0.001))) return { kind: 'circle', diameter: number(2 * r) };
  return { kind: 'custom' };
}
export const rectangle = ([w, d], [x, y]) => [[-x, -y], [w - x, -y], [w - x, d - y], [-x, d - y]];
export const circle = (diameter) => Array.from({ length: NODES }, (_, i) => { const a = (2 * Math.PI * i) / NODES; return [(diameter / 2) * Math.cos(a), (diameter / 2) * Math.sin(a)]; });

/** The outline of an STL seen from above: the edges of its lowest faces. Rejects with the program's words. */
export function outline(buffer) {
  const view = new DataView(buffer), count = buffer.byteLength > 84 ? view.getUint32(80, true) : 0, triangles = [];
  if (count && buffer.byteLength >= 84 + count * 50) for (let i = 0; i < count; i++) triangles.push([0, 1, 2].map((k) => [0, 1, 2].map((c) => view.getFloat32(96 + i * 50 + k * 12 + c * 4, true))));
  else {
    const all = [...new TextDecoder().decode(buffer).matchAll(/vertex\s+(\S+)\s+(\S+)\s+(\S+)/g)].map((m) => m.slice(1, 4).map(Number));
    for (let i = 0; i + 2 < all.length; i += 3) triangles.push(all.slice(i, i + 3));
  }
  if (!triangles.length) throw new Error(tr('The selected file contains no geometry.'));
  const floor = triangles.reduce((z, f) => Math.min(z, ...f.map((p) => p[2])), Infinity), name = (p) => `${p[0].toFixed(3)},${p[1].toFixed(3)}`, edges = new Map(), places = new Map();
  for (const f of triangles) if (f.every((p) => p[2] - floor < 1e-3)) for (let k = 0; k < 3; k++) {
    const a = name(f[k]), b = name(f[(k + 1) % 3]);
    places.set(a, f[k].slice(0, 2));
    if (edges.has(`${b}|${a}`)) edges.delete(`${b}|${a}`); else if (a !== b) edges.set(`${a}|${b}`, [a, b]);
  }
  const next = new Map([...edges.values()].map(([a, b]) => [a, b])), loops = [];
  while (next.size) { const start = next.keys().next().value, loop = []; for (let at = start; next.has(at);) { loop.push(places.get(at)); const to = next.get(at); next.delete(at); at = to; } if (loop.length > 2) loops.push(loop); }
  const area = (l) => l.reduce((s, [x, y], i) => { const [u, v] = l[(i + 1) % l.length]; return s + x * v - u * y; }, 0) / 2, sign = Math.sign(area(loops.reduce((a, b) => (Math.abs(area(b)) > Math.abs(area(a)) ? b : a), loops[0] ?? [[0, 0]])));
  const outer = loops.filter((l) => Math.sign(area(l)) === sign);
  if (!outer.length) throw new Error(tr('The selected file contains no geometry.'));
  if (outer.length > 1) throw new Error(tr('The selected file contains several disjoint areas. This is not supported.'));
  const loop = outer[0].filter(([x, y], i, all) => { const [a, b] = all.at(i - 1), [c, d] = all[(i + 1) % all.length]; return Math.abs((x - a) * (d - b) - (y - b) * (c - a)) > 1e-4; }); // corners only
  return sign < 0 ? loop.reverse() : loop;
}

/** The bed from above with its grid of 10, 20, 50 or 100 mm, every fifth line brighter. */
function paint(canvas, points) {
  const size = 300, ratio = devicePixelRatio || 1, c = canvas.getContext('2d'), pad = 10;
  canvas.width = (size + 2 * pad) * ratio; canvas.height = (size + 2 * pad + 24) * ratio;
  c.scale(ratio, ratio); c.translate(pad, pad);
  if (points.length < 3) return;
  const xs = [0, ...points.map((p) => p[0])], ys = [0, ...points.map((p) => p[1])], [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)], f = Math.min(size / (x1 - x0), size / (y1 - y0));
  const X = (x) => size / 2 + (x - (x0 + x1) / 2) * f, Y = (y) => size / 2 - (y - (y0 + y1) / 2) * f, bed = new Path2D();
  points.forEach(([x, y], i) => (i ? bed.lineTo(X(x), Y(y)) : bed.moveTo(X(x), Y(y)))); bed.closePath();
  const px = points.map((p) => p[0]), py = points.map((p) => p[1]), short = Math.min(Math.max(...px) - Math.min(...px), Math.max(...py) - Math.min(...py)), step = short >= 6000 ? 100 : short >= 1200 ? 50 : short >= 600 ? 20 : 10;
  c.fillStyle = '#3E3E3E'; c.fill(bed);
  c.save(); c.clip(bed); c.lineWidth = 1;
  const line = (n, across) => { c.strokeStyle = n % 5 ? '#8D8D8D' : '#A5A5A5'; c.beginPath(); if (across) { c.moveTo(X(x0), Y(n * step)); c.lineTo(X(x1), Y(n * step)); } else { c.moveTo(X(n * step), Y(y0)); c.lineTo(X(n * step), Y(y1)); } c.stroke(); };
  for (const main of [false, true]) { for (let n = Math.ceil(x0 / step); n * step <= x1; n++) if ((n % 5 === 0) === main) line(n, false); for (let n = Math.ceil(y0 / step); n * step <= y1; n++) if ((n % 5 === 0) === main) line(n, true); }
  c.restore(); c.strokeStyle = '#A5A5A5'; c.stroke(bed);
  const axis = (color, dx, dy) => { c.strokeStyle = color; c.lineWidth = 2; c.beginPath(); c.moveTo(X(0), Y(0)); c.lineTo(X(0) + dx, Y(0) + dy); c.stroke(); };
  axis('#FF3C5B', 50, 0); axis('#64C818', 0, -50);
  c.fillStyle = '#2F88E9'; c.beginPath(); c.arc(X(0), Y(0), 3.5, 0, 7); c.fill();
  c.font = '13px sans-serif'; c.fillStyle = '#3E3E3E'; c.fillRect(X(0) + 2, Y(0) - 18, 30, 16); c.fillStyle = '#FFFFFF'; c.fillText('(0,0)', X(0) + 2, Y(0) - 6);
  c.fillStyle = isDark() ? '#EFEFF0' : '#262E30'; c.fillText(fill(tr('1x1 Grid: %d mm'), step), X(Math.min(...px)), Y(Math.min(...py)) + 18);
}

/** Asks for a picture (PNG, SVG) or a model (STL) of a bed and gives it to the engine. Answers its path there; null: none, or it was no good and
 *  that has been told. */
export async function chooseBedFile(kind) {
  const [file] = await chooseFiles(kind === 'model' ? '.stl' : '.png,.svg');
  if (!file) return null;
  if (!(kind === 'model' ? /\.stl$/i : /\.(png|svg)$/i).test(file.name)) { await tellError(tr('Invalid file format.')); return null; }
  if (file.size > MOST_MB * 1024 * 1024) { await tellError(fill(tr('The file exceeds %d MB, please import again.'), MOST_MB)); return null; }
  try { return await addBedFile(file.name, new Uint8Array(await file.arrayBuffer())); } catch (e) { console.warn(e); await tellError(/bad_file|bad_format/.test(e.message) ? tr('Invalid file format.') : friendly(e)); return null; }
}

/** { area: ['0x0', …], texture, model } → [{ scope, key, to }] for the edited printer, or null */
export async function open({ area, texture = '', model = '' }) {
  let points = readArea(area), custom = points;
  const start = shapeOf(points), values = { size: start.size ?? [200, 200], origin: start.origin ?? [0, 0], diameter: start.diameter ?? 200 }, canvas = el('canvas', { class: 'vs-dlg-bed-view', role: 'img', 'aria-label': tr('Bed Shape') });
  const files = { bed_custom_texture: texture, bed_custom_model: model };
  const box = (get, set, axis, min, max, name) => { const node = textInput({ value: String(get()), width: 100, unit: 'mm', icon: axis, label: name, inputmode: 'decimal', 'data-enter': '', parse: (s) => { const n = Number(s.replace(',', '.')); return s.trim() === '' || !Number.isFinite(n) ? undefined : String(Math.max(min, Math.min(max, n))); }, onChange: (v) => { set(Number(v)); update(); } }); return node; };
  const pair = (list, min, max, name) => [0, 1].map((i) => box(() => list[i], (v) => { list[i] = v; }, ['inputbox_x', 'inputbox_y'][i], min, max, `${name} ${'XY'[i]}`));
  const row = (name, tip, ...inside) => el('div', { class: 'vs-dlg-bed-row' }, tooltip(el('span', { class: 'vs-dlg-bed-label' }, `${tr(name)}:`), () => tr(tip)), ...inside);
  const load = button({ label: tr('Load shape from STL...'), type: 'expanded', onClick: async () => {
    const [file] = await chooseFiles('.stl');
    if (file) try { points = custom = outline(await file.arrayBuffer()); update(); } catch (e) { tellError(e.message || tr('Error! Invalid model')); }
  } });
  const settings = { rectangle: [row('Size', 'Size in X and Y of the rectangular plate.', pair(values.size, 0, 214700, tr('Size'))), row('Origin', 'Distance of the 0,0 G-code coordinate from the front left corner of the rectangle.', pair(values.origin, -107350, 107350, tr('Origin')))],
    circle: [row('Diameter', 'Diameter of the print bed. It is assumed that origin (0,0) is located in the center.', box(() => values.diameter, (v) => { values.diameter = v; }, undefined, 0, 214700, tr('Diameter')))], custom: [load] };
  const inside = el('div', { class: 'vs-dlg-bed-settings' }), kind = comboBox({ width: '100%', label: tr('Shape'), value: start.kind, items: [['rectangle', 'Rectangular'], ['circle', 'Circular'], ['custom', 'Custom']].map(([value, label]) => ({ value, label: tr(label) })), onChange: () => { if (kind.value === 'custom') points = custom; draw(); update(); } });
  const draw = () => inside.replaceChildren(...settings[kind.value]);
  function update() {
    if (kind.value === 'rectangle') points = rectangle(values.size, values.origin); else if (kind.value === 'circle') points = circle(values.diameter);
    paint(canvas, points);
  }
  /** Picture and model of the bed: files that the engine keeps with the visitor's presets. */
  const file = (title, key) => {
    const name = el('div', { class: 'vs-dlg-bed-file' }), clear = button({ label: tr('Remove'), type: 'expanded', onClick: () => { files[key] = ''; show(); } }), show = () => { name.textContent = name.title = files[key].split(/[\\/]/).pop() || tr('None'); clear.disabled = !files[key]; };
    show();
    return labeledBox({ title: tr(title), className: 'vs-dlg-bed-files' }, name, button({ label: tr('Load...'), type: 'expanded', onClick: async () => { const path = await chooseBedFile(key === 'bed_custom_model' ? 'model' : 'picture'); if (path) { files[key] = path; show(); } } }), clear);
  };
  draw(); update();
  const dialog = openDialog({ title: tr('Bed Shape'), width: 664, height: 482, padding: false, buttons: ['ok', 'cancel'], className: 'vs-dlg-bed', body: el('div', { class: 'vs-dlg-bed-body' }, el('div', { class: 'vs-dlg-bed-left' }, labeledBox({ title: tr('Shape') }, kind, labeledBox({ title: tr('Settings') }, inside)), file('Texture', 'bed_custom_texture'), file('Model', 'bed_custom_model')), canvas) });
  if (await dialog.closed !== 'ok') return null;
  return [{ scope: 'printer', key: 'printable_area', to: writeArea(points) }, ...Object.entries({ bed_custom_texture: texture, bed_custom_model: model }).filter(([key, was]) => files[key] !== was).map(([key]) => ({ scope: 'printer', key, to: files[key] }))];
}
