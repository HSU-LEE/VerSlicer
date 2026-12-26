// All plates side by side: bed, grid, picture of the plate, number, name, icons (PartPlate.cpp, 3DBed.cpp; 04 §10).
// Coordinates are mm of the scene; plate n starts at plateOrigin(n).
import * as THREE from 'three';
import { STLLoader } from 'three/examples/jsm/loaders/STLLoader.js';
import { LineMaterial } from 'three/examples/jsm/lines/LineMaterial.js';
import { LineSegments2 } from 'three/examples/jsm/lines/LineSegments2.js';
import { LineSegmentsGeometry } from 'three/examples/jsm/lines/LineSegmentsGeometry.js';
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { isCustomized, isLocked, plateValue } from '../core/plates.js';
import { bedFile } from '../core/own-presets.js';
import { pref } from '../core/prefs.js';
import { hasIcon, iconUrl, isDark, loadIcons } from '../ui/icons.js';
import { mount as mountGround } from './ground.js';
import { modelMaterial } from './materials.js';
import { mount as mountTowers } from './tower.js';
import { view } from './viewport.js';

const GAP = 1.2; // PartPlate.hpp: a fifth of a plate between two
export const columns = (count) => Math.ceil(Math.sqrt(count));
export const gridStep = (short) => (short >= 6000 ? 100 : short >= 1200 ? 50 : short >= 600 ? 20 : 10);

const DEFAULT = [[0, 0], [256, 0], [256, 256], [0, 256]];
/** The plate of the printer: { shape: [[x, y]], x, y, w, d, round, height } */
export function bed() {
  const shape = S.es?.printer.area?.length > 2 ? S.es.printer.area : DEFAULT, xs = shape.map((p) => p[0]), ys = shape.map((p) => p[1]);
  const x = Math.min(...xs), y = Math.min(...ys);
  return { shape, x, y, w: Math.max(...xs) - x, d: Math.max(...ys) - y, round: shape.length > 8, height: S.es?.printer.height ?? 250 };
}
export function originOf(plate, count = S.plates.length, { w, d } = bed()) { const n = columns(count); return [(plate % n) * w * GAP, -Math.floor(plate / n) * d * GAP]; }

/** The buttons right of a plate, from the top. Two-nozzle Bambu printers have one more. */
export const plateIcons = () => ['delete', 'orient', 'arrange', 'lock', 'settings', ...(S.es?.printer.bbl && S.es.printer.nozzles?.length === 2 ? ['grouping'] : []), 'front'];
/** Where the buttons, the number and the name of a plate lie: [x, y, w, h] with x, y at the lower left, relative to the plate. */
export function placesOf(b, nameWidth = 0, icons = plateIcons()) {
  const f = b.d / 200, size = 16 * f, step = 21 * f, right = b.x + b.w + 3 * f, top = b.y + b.d - 3 * f - (b.round ? Math.max(0, (b.d - step * 6) / 2) : 0);
  return { ...Object.fromEntries(icons.map((id, i) => [id, [right, top - i * step - size, size, size]])), number: [right + f, b.y + 4 * f, 11.5 * f, 11 * f], name: [b.x, b.y + b.d + f, nameWidth, 9 * f], rename: [b.x + nameWidth, b.y + b.d + f, 9 * f, 9 * f] };
}
const ICON = { delete: 'plate_close', orient: 'plate_orient', arrange: 'plate_arrange', lock: 'plate_unlocked', settings: 'plate_settings', grouping: 'plate_set_filament_map', front: 'plate_move_front', rename: 'plate_name_edit' };
const fileOf = ({ plate, icon }) => (icon === 'lock' && isLocked(plate) ? 'plate_locked' : icon === 'settings' && isCustomized(plate) ? 'plate_settings_changed' : ICON[icon]);
/** The words of a button on the plate. */
export const iconTip = (icon, plate) => ({
  delete: () => tr('Remove current plate (if not last one)'), orient: () => tr('Auto orient objects on current plate'), arrange: () => tr('Arrange objects on current plate'),
  lock: () => (isLocked(plate) ? tr('Unlock current plate') : tr('Lock current plate')), settings: () => tr('Customize current plate'), grouping: () => tr('Filament grouping'),
  rename: () => tr('Edit current plate name'), front: () => tr('Move plate to the front'),
}[icon]?.() ?? '');

// ---- pictures ------------------------------------------------------------------------------------

const textures = new Map();
const canvasOf = (w, h) => Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.round(w)), height: Math.max(1, Math.round(h)) });
/** An empty texture; colours are times alpha, or the smaller copies would get dark edges. */
function empty() { const t = new THREE.CanvasTexture(canvasOf(1, 1)); t.premultiplyAlpha = true; t.generateMipmaps = false; t.anisotropy = 16; return t; }
/** Puts a picture into it, w by h pixels, and every smaller copy drawn from the picture itself: an SVG stays sharp that way. */
function paper(t, image, w, h) {
  const levels = [];
  for (let k = 1; ; k *= 2) {
    const c = canvasOf(Math.floor(w / k), Math.floor(h / k)), g = c.getContext('2d');
    for (let n = 0; n < (k > 1 ? 2 : 1); n++) g.drawImage(image, 0, 0, c.width, c.height); // twice: thin strokes stay as strong as the desktop's
    levels.push(c);
    if (c.width === 1 && c.height === 1) break;
  }
  t.dispose();
  t.image = levels[0]; t.mipmaps = levels; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
  view.request();
}
/** A picture from an address; the texture fills itself when it has arrived. */
function picture(key, url, w, h) {
  if (textures.has(key)) return textures.get(key);
  const t = empty(), image = new Image();
  textures.set(key, t);
  image.onload = () => paper(t, image, w, h);
  image.onerror = () => textures.delete(key);
  image.src = url;
  return t;
}
const iconPicture = (name, state) => (hasIcon(name) ? picture(`${name}|${state}|${isDark()}`, iconUrl(name, state), 128, 128) : null);
/** An SVG file without a size of its own has none as a picture in some browsers: give it one. */
async function sized(url, w, h) {
  const text = await (await fetch(url)).text();
  return `data:image/svg+xml,${encodeURIComponent(text.replace(/<svg\b([^>]*)>/, (_, own) => {
    const box = /viewBox=/.test(own) ? '' : ` viewBox="0 0 ${Number.parseFloat(/\swidth="([^"]+)"/.exec(own)?.[1] ?? w)} ${Number.parseFloat(/\sheight="([^"]+)"/.exec(own)?.[1] ?? h)}"`;
    return `<svg${own.replace(/\s(width|height|preserveAspectRatio)="[^"]*"/g, '')}${box} width="${Math.round(w)}" height="${Math.round(h)}" preserveAspectRatio="none">`;
  }))}`;
}
function bedPicture(file, w, d) {
  const key = `bed:${file}:${w}x${d}`;
  if (textures.has(key)) return textures.get(key);
  const k = 2048 / Math.max(w, d), url = file.startsWith('blob:') ? file : `data/${file}`, t = empty();
  textures.set(key, t);
  (/\.svg$/i.test(file) ? sized(url, w * k, d * k) : Promise.resolve(url)).then((src) => { const image = new Image(); image.onload = () => paper(t, image, w * k, d * k); image.src = src; }).catch((e) => console.warn('plate picture', e));
  return t;
}
/** Bold words as the desktop writes them on the plate; ratio: width by height of the picture. */
function words(text, heavy = false) {
  const key = `text:${text}:${document.documentElement.lang}`;
  if (textures.has(key)) return textures.get(key);
  const c = document.createElement('canvas'), g = c.getContext('2d'), font = `700 40px ${getComputedStyle(document.documentElement).getPropertyValue('--vs-font')}`;
  g.font = font;
  const m = g.measureText(text), up = 39, down = 10.5;
  c.width = Math.max(1, Math.ceil(m.width)); c.height = Math.ceil(up + down);
  g.font = font; g.fillStyle = '#F2754E'; g.fillText(text, 0, up);
  if (heavy) { g.strokeStyle = '#F2754E'; g.lineWidth = 2.5; g.strokeText(text, 0, up); } // numbers are bolder there
  const t = empty(); // one size, as the desktop has it
  t.image = c; t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
  t.userData.ratio = c.width / c.height;
  textures.set(key, t);
  return t;
}

// ---- the plate-type picture of Bambu printers -----------------------------------------------------

const TYPES = { 'Cool Plate': 'pc', 'Textured Cool Plate': 'pct', 'Engineering Plate': 'ep', 'High Temp Plate': 'pei', 'Textured PEI Plate': 'pte', 'Supertack Plate': 'st' };
const LEFT = { pc: [10, 130, 10, 110], pct: [10, 130, 10, 110], ep: [7.5, 90, 12.5, 150], pei: [7.5, 50, 12.5, 190], pte: [10, 80, 10, 160], st: [9, 70, 12.5, 170] }, FRONT = [74, -10, 148, 12];
// The four printers whose file in resources/profiles/BBL/machine names other pictures or places.
const OTHER = { 'Bambu Lab H2S': { wide: true, bottom: [40, -14.5, 70, 8] }, 'Bambu Lab P2S': { end: 'n' }, 'Bambu Lab X2D': { end: 'n', bottom: [74, -10, 148, 12], middle: [13, 240, 236.12, 10] } };
/** [[file, x, y, w, h]] in mm for a plate type */
export function bedPictures(type, printer, b) {
  const t = TYPES[type], own = OTHER[printer.model] ?? {};
  if (!t) return [];
  if (printer.nozzles.length > 1 || own.wide) {
    if (t === 'pct') return [['orca_bed_pct_left', ...LEFT.pct]];
    const bottom = own.end && own.bottom ? [`bbl_bed_${t}_bottom_${own.end}`, ...own.bottom] : [`bbl_bed_${t}_left_bottom`, 45, -14.5, t === 'st' || t === 'ep' ? 260 : 70, 8];
    return [[`bbl_bed_${t}_middle`, ...(own.middle ?? [57, 300, 236.12, 10])], bottom];
  }
  const front = t === 'pct' ? 'pc' : t, kx = b.w / 256, ky = b.d / 256, fit = ([x, y, w, h]) => [x * kx, y * ky, w * kx, h * ky];
  return [[t === 'pct' ? 'orca_bed_pct_left' : `bbl_bed_${t}_left`, ...fit(LEFT[t])], [`bbl_bed_${front}_bottom${own.end ? `_${own.end}` : ''}`, ...fit(FRONT)]];
}

// ---- drawing --------------------------------------------------------------------------------------

const ORDER = { surface: -30, excluded: -29, grid: -28, picture: -27, icon: -26 };
const flat = (color, opacity = 1) => new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthWrite: false });
// Colour times alpha in the picture, or its smaller copies would get dark edges.
const papered = (map) => new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor });
const ZS = { model: -0.45, surface: -0.03, grid: -0.26, picture: -0.01 };
const group = new THREE.Group(), stuff = []; // stuff: what has to be freed
let model = { url: '', geometry: null }, hovered = null, spots = []; // spots: [{ plate, icon, box }] in the scene
let bottom = [], topOnly = [];
const free = (thing) => { stuff.push(thing); return thing; };

function shapeOf(points) { return free(new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, y]) => new THREE.Vector2(x, y))))); }
/** Corners rounded by 1 mm. */
function rounded(points) {
  if (points.length !== 4) return points;
  const xs = points.map((p) => p[0]), ys = points.map((p) => p[1]), [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  return [[x0 + 1, y0 + 1, 2], [x1 - 1, y0 + 1, 3], [x1 - 1, y1 - 1, 0], [x0 + 1, y1 - 1, 1]].flatMap(([x, y, q]) => Array.from({ length: 8 }, (_, i) => { const a = (q + i / 7) * Math.PI / 2; return [x + Math.cos(a), y + Math.sin(a)]; }));
}
/** The lines of the grid, cut to the shape of the plate: { thin, bold }, flat lists of x, y, 0 */
export function gridLines(b) {
  const step = gridStep(Math.min(b.w, b.d)), thin = [], bold = [];
  const cut = (axis, at) => { // where a line crosses the outline
    const o = 1 - axis, hits = [];
    for (let i = 0; i < b.shape.length; i++) { const p = b.shape[i], q = b.shape[(i + 1) % b.shape.length]; if ((p[axis] <= at) !== (q[axis] <= at)) hits.push(p[o] + (q[o] - p[o]) * (at - p[axis]) / (q[axis] - p[axis])); }
    return hits.sort((m, n) => m - n);
  };
  for (const axis of [0, 1]) {
    const [from, size] = axis ? [b.y, b.d] : [b.x, b.w];
    for (let n = Math.ceil(from / step - 1e-6); n * step <= from + size + 1e-6; n++) {
      const at = Math.min(Math.max(n * step, from + 1e-4), from + size - 1e-4), ends = cut(axis, at), list = n % 5 ? thin : bold;
      for (let i = 0; i + 1 < ends.length; i += 2) list.push(...(axis ? [ends[i], at, 0, ends[i + 1], at, 0] : [at, ends[i], 0, at, ends[i + 1], 0]));
    }
  }
  b.shape.forEach((p, i) => { const q = b.shape[(i + 1) % b.shape.length]; thin.push(p[0], p[1], 0, q[0], q[1], 0); });
  return { thin, bold };
}
function put(mesh, order, z, [x, y], { above = true } = {}) {
  mesh.renderOrder = order; mesh.position.set(x, y, z);
  mesh.userData.above = above;
  group.add(mesh);
  if (above) topOnly.push(mesh);
  return mesh;
}
function quad([x, y, w, h], map, order, [ox, oy], z, options) {
  const m = put(new THREE.Mesh(unit, free(papered(map))), order, z, [ox + x + w / 2, oy + y + h / 2], options);
  m.scale.set(w, h, 1);
  return m;
}
const unit = new THREE.PlaneGeometry(1, 1);

function loadModel() {
  const { vendor, model: name } = S.printer ?? {}, own = S.printers.find((p) => p.vendor === vendor && p.model === name), mine = bedFile(S.cfg.printer?.bed_custom_model), url = mine ?? (own?.bedModel ? `data/${own.bedModel}` : '');
  if (url === model.url) return;
  model.geometry?.dispose();
  model = { url, geometry: null };
  if (!url) return;
  const wanted = model;
  fetch(url).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(`${url}: ${r.status}`)))).then((bytes) => { wanted.geometry = new STLLoader().parse(bytes); if (wanted === model) draw(); }).catch((e) => { console.warn(e); wanted.url = url; });
}

/** Draws all plates anew. */
export function draw() {
  for (const s of stuff.splice(0)) s.dispose();
  group.clear(); spots = []; bottom = []; topOnly = [];
  const b = bed(), dark = isDark(), only = S.tab === 'preview', painting = S.tab === 'prepare' && ['support', 'seam', 'fuzzy', 'color'].includes(S.tool);
  group.visible = !painting && !view.assembly;
  if (!S.es) { view.request(); return; }
  loadModel();
  const lines = gridLines(b), thin = free(new LineSegmentsGeometry().setPositions(lines.thin)), bold = lines.bold.length ? free(new LineSegmentsGeometry().setPositions(lines.bold)) : null;
  const surface = shapeOf(b.shape), excluded = S.es.printer.excluded.length > 2 ? shapeOf(rounded(S.es.printer.excluded)) : null;
  for (let plate = 0; plate < S.plates.length; plate++) {
    const now = plate === S.plate, at = originOf(plate, S.plates.length, b);
    if (only && !now) continue;
    if (now) {
      if (model.geometry) {
        const m = put(new THREE.Mesh(model.geometry, free(modelMaterial({ color: dark ? [0.255, 0.255, 0.283, 1] : [0.3255, 0.337, 0.337, 1], slope: false, free: true }))), 0, ZS.model, [at[0] + b.x + b.w / 2, at[1] + b.y + b.d / 2]);
        m.userData.bed = true;
      } else if (!model.url) put(new THREE.Mesh(surface, free(flat(new THREE.Color(...(dark ? [0.255, 0.255, 0.283] : [0.3255, 0.337, 0.337])).multiplyScalar(0.8)))), ORDER.surface, -0.04, at);
      const mine = bedFile(S.cfg.printer?.bed_custom_texture); // the visitor's own picture takes the place of the printer's
      if (mine) quad([b.x, b.y, b.w, b.d], bedPicture(mine, b.w, b.d), ORDER.picture, at, ZS.picture);
      else if (S.es.printer.bbl) for (const [file, ...box] of bedPictures(plateValue('curr_bed_type', plate) ?? S.es.bed_type, S.es.printer, b)) quad(box, bedPicture(`beds/${file}.svg`, box[2], box[3]), ORDER.picture, at, ZS.picture);
      else {
        const own = S.printers.find((p) => p.vendor === S.printer?.vendor && p.model === S.printer?.model)?.bedTexture;
        if (own) quad([b.x, b.y, b.w, b.d], bedPicture(own, b.w, b.d), ORDER.picture, at, ZS.picture);
      }
    } else put(new THREE.Mesh(surface, free(flat(dark ? '#626269' : '#D1D1D1'))), ORDER.surface, ZS.surface, at);
    if (excluded) put(new THREE.Mesh(excluded, free(flat(new THREE.Color(...(now ? [0.9, 0.86, 0.82] : [0.6, 0.6, 0.6])), now ? 0.7 : 0.3))), ORDER.excluded, ZS.surface, at);
    if (pref('show_plate_gridlines')) for (const [geometry, width] of [[thin, 1], [bold, 2]]) if (geometry) {
      const make = (color, opacity) => free(new LineMaterial({ color, linewidth: width, transparent: true, opacity, depthWrite: false }));
      put(new LineSegments2(geometry, make(now ? (dark ? '#4C4C55' : '#878B88') : dark ? '#6E6E76' : '#E3E3E3', 1)), ORDER.grid, ZS.grid, at);
      const below = put(new LineSegments2(geometry, make('#CCCCCC', 0.4)), ORDER.grid, ZS.grid, at, { above: false });
      below.visible = false; bottom.push(below);
    }
    const name = words(S.plates[plate] || tr('Untitled')), places = placesOf(b, 9 * b.d / 200 * name.userData.ratio);
    quad(places.name, name, ORDER.icon, at, ZS.surface, { above: false });
    quad(places.number, words(String(plate + 1).padStart(2, '0'), true), ORDER.icon, at, ZS.surface, { above: false });
    if (!only) for (const icon of [...plateIcons(), 'rename']) {
      const [x, y, w, h] = places[icon], on = hovered?.plate === plate && hovered.icon === icon, map = iconPicture(fileOf({ plate, icon }), on ? 'hover' : '');
      if (map) quad(places[icon], map, ORDER.icon, at, ZS.surface, { above: false }).userData.icon = `${plate}:${icon}`;
      spots.push({ plate, icon, box: [at[0] + x, at[1] + y, at[0] + x + w, at[1] + y + h] });
    }
  }
  if (pref('show_axes')) {
    const length = 0.1 * Math.max(b.w, b.d, b.height), stick = free(new THREE.CylinderGeometry(length / 75, length / 75, length, 16).translate(0, length / 2, 0).rotateX(Math.PI / 2));
    for (const [color, x, y] of [['#FF3C5B', 0, Math.PI / 2], ['#64C818', -Math.PI / 2, 0], ['#2F88E9', 0, 0]]) { const m = new THREE.Mesh(stick, free(new THREE.MeshBasicMaterial({ color }))); m.rotation.set(x, y, 0); m.position.z = -0.03; group.add(m); }
  }
  group.updateMatrixWorld(true);
  view.request();
}
/** Before each picture: from below only the lines and the icons can be seen. */
export function faceBeds(below) {
  for (const m of topOnly) m.visible = !below;
  for (const m of bottom) m.visible = below;
  for (const m of group.children) if (m.material.map) { m.material.opacity = below ? 0.25 : 1; m.material.color.setScalar(m.material.opacity); }
}

// ---- what is under the pointer ---------------------------------------------------------------------

const inside = (x, y, shape) => { let c = false; for (let i = 0, j = shape.length - 1; i < shape.length; j = i++) if ((shape[i][1] > y) !== (shape[j][1] > y) && x < (shape[j][0] - shape[i][0]) * (y - shape[i][1]) / (shape[j][1] - shape[i][1]) + shape[i][0]) c = !c; return c; };
const ground = new THREE.Plane(new THREE.Vector3(0, 0, 1), 0);
/** A THREE.Ray → { plate, icon, point: Vector3 } or null */
export function hitPlates(ray) {
  const point = group.visible && ray.intersectPlane(ground, new THREE.Vector3());
  if (!point) return null;
  const spot = spots.find(({ box }) => point.x >= box[0] && point.x <= box[2] && point.y >= box[1] && point.y <= box[3]);
  if (spot) return { plate: spot.plate, icon: spot.icon, point };
  const b = bed();
  for (let plate = 0; plate < S.plates.length; plate++) { const [x, y] = originOf(plate, S.plates.length, b); if ((S.tab !== 'preview' || plate === S.plate) && inside(point.x - x, point.y - y, b.shape)) return { plate, icon: null, point }; }
  return null;
}
/** Lights a button on a plate: { plate, icon } or null. */
export function hover(spot) {
  if (spot?.plate === hovered?.plate && spot?.icon === hovered?.icon) return;
  for (const [at, state] of [[hovered, ''], [spot, 'hover']]) if (at?.icon) {
    const mesh = group.children.find((m) => m.userData.icon === `${at.plate}:${at.icon}`), map = iconPicture(fileOf(at), state);
    if (mesh && map) mesh.material.map = map;
  }
  hovered = spot;
  view.request();
}
/** Where a button lies in the window's scene, for tests and the keyboard: [x, y, 0] of its middle. */
export const middleOf = (plate, icon) => { const s = spots.find((o) => o.plate === plate && o.icon === icon); return s ? [(s.box[0] + s.box[2]) / 2, (s.box[1] + s.box[3]) / 2, 0] : null; };

export function mount() {
  view.layer('beds').add(group);
  mountGround(); mountTowers();
  for (const name of ['printer', 'plate', 'job', 'theme', 'tab', 'tool', 'assembly']) on(name, draw);
  on('prefs', ({ key }) => { if (['show_axes', 'show_plate_gridlines', 'language'].includes(key)) draw(); });
  loadIcons()?.then(draw);
  on('font', () => { for (const [k, t] of textures) if (k.startsWith('text:')) { t.dispose(); textures.delete(k); } draw(); });
  draw();
}
