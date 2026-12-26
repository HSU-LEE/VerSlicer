// What the preview shows, worked out of a slicing result: no DOM, no WebGL (05 §2-7; libvgcode and GCodeViewer.cpp).
// Moves are counted as the engine sends them. Move i is the way from point i-1 to point i, options are points.
import { MOVE, buildSegments } from '../toolpaths.js';

/** Line types in the order of the legend: [id of ExtrusionRole, name, colour]. */
export const ROLES = [
  [0, 'Undefined', '#E6B3B3'], [1, 'Inner wall', '#FFE64D'], [2, 'Outer wall', '#FF7D38'], [3, 'Overhang wall', '#1F1FFF'], [4, 'Sparse infill', '#B03029'],
  [5, 'Internal solid infill', '#9654CC'], [6, 'Top surface', '#F04040'], [8, 'Ironing', '#FF8C69'], [9, 'Bridge', '#4D80BA'], [11, 'Gap infill', '#FFFFFF'],
  [12, 'Skirt', '#00876E'], [14, 'Support', '#00FF00'], [15, 'Support interface', '#008000'], [17, 'Prime tower', '#B3E3AB'], [18, 'Custom', '#5ED194'],
  [7, 'Bottom surface', '#665CC7'], [10, 'Internal Bridge', '#4D80BA'], [13, 'Brim', '#003B6E'], [16, 'Support transition', '#004000'], [19, 'Multiple', '#808080'],
];
export const CUSTOM = 18;
/** What is no extrusion: { id, type of move, name, colour }, in the order of the legend. */
export const OPTIONS = [
  { id: 'travel', move: MOVE.travel, name: 'Travel', color: '#38489B' }, { id: 'wipe', move: MOVE.wipe, name: 'Wipe', color: '#FFFF00' },
  { id: 'retract', move: MOVE.retract, name: 'Retract', color: '#CD22D6' }, { id: 'unretract', move: MOVE.unretract, name: 'Unretract', color: '#49ADCF' },
  { id: 'seams', move: MOVE.seam, name: 'Seams', color: '#E6E6E6' }, { id: 'changes', move: 4, name: 'Filament Changes', color: '#C1BE63' },
];
export const optionOf = (type) => OPTIONS.find((o) => o.move === type) ?? null;
/** View types in the order of the list. title: the line above the colours; digits: of the values; speed: travel and wipe take part. */
export const TYPES = [
  { id: 'Summary', name: 'Summary' }, { id: 'FeatureType', name: 'Line Type' }, { id: 'ColorPrint', name: 'Filament' },
  { id: 'Speed', name: 'Speed', title: 'Speed (mm/s)', digits: 0, speed: true }, { id: 'ActualSpeed', name: 'Actual Speed', title: 'Actual Speed (mm/s)', digits: 0, speed: true },
  { id: 'Acceleration', name: 'Acceleration', title: 'Acceleration (mm/s²)', digits: 0, speed: true }, { id: 'Jerk', name: 'Jerk', title: 'Jerk (mm/s)', digits: 1, speed: true },
  { id: 'Height', name: 'Layer Height', title: 'Layer Height (mm)', digits: 2 }, { id: 'Width', name: 'Line Width', title: 'Line Width (mm)', digits: 2 },
  { id: 'Flow', name: 'Flow', title: 'Volumetric flow rate (mm³/s)', digits: 2 }, { id: 'ActualFlow', name: 'Actual Flow', title: 'Actual volumetric flow rate (mm³/s)', digits: 2 },
  { id: 'LayerTime', name: 'Layer Time', title: 'Layer Time', digits: 1 }, { id: 'LayerTimeLog', name: 'Layer Time (log)', title: 'Layer Time (log)', digits: 1, log: true },
  { id: 'Fan', name: 'Fan Speed', title: 'Fan Speed (%)', digits: 0 }, { id: 'Temperature', name: 'Temperature', title: 'Temperature (°C)', digits: 0 },
  { id: 'Advance', name: 'Pressure Advance', title: 'Pressure Advance', digits: 3 },
];
export const typeOf = (id) => TYPES.find((t) => t.id === id);
/** Low to high. */
export const PALETTE = ['#0B2C7A', '#135985', '#1C8891', '#04D60F', '#AAF200', '#FCF903', '#F5CE0A', '#E38820', '#D16830', '#C2523C', '#942616'];
export const GREY = '#404040'; // layers below while stepping, and layers with a pause

export const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) || 0);
/** A filament's colour as it is drawn: never quite black, or nobody would see the paths. */
export const filamentRgb = (hex) => rgb(hex ?? '#808080').map((v) => Math.max(48, v));
const RAMP = PALETTE.map(rgb), STEPS = PALETTE.length - 1;

/** Smallest, largest and number of different values; more than two are the same as many. */
export class Range {
  constructor(log = false) { this.log = log; this.min = Infinity; this.max = -Infinity; this.count = 0; }
  add(v) {
    if (v !== this.min && v !== this.max) this.count++;
    if (v < this.min) this.min = v;
    if (v > this.max) this.max = v;
  }
  get step() { return this.log ? (this.min > 0 ? Math.log(this.max / this.min) / STEPS : 0) : (this.max - this.min) / STEPS; }
  /** What the legend lists, highest first: [[value, colour], …]. */
  rows() {
    if (!this.count) return [];
    if (this.count === 1) return [[this.min, PALETTE[0]]];
    if (this.count === 2) return [[this.max, PALETTE[STEPS]], [this.min, PALETTE[0]]];
    const { step } = this;
    return PALETTE.map((color, i) => [this.log && this.min > 0 ? Math.exp(Math.log(this.min) + i * step) : this.min + i * step, color]).reverse();
  }
  /** Writes the colour of a value into out at `at`. */
  color(v, out, at = 0) {
    const { step, min } = this, x = Math.min(this.max, Math.max(min, v));
    const t = step > 0 ? (this.log ? Math.log(x / min) : x - min) / step : 0, i = Math.min(STEPS, Math.floor(t)), a = RAMP[i], b = RAMP[Math.min(STEPS, i + 1)], f = t - i;
    for (let c = 0; c < 3; c++) out[at + c] = a[c] + (b[c] - a[c]) * f;
  }
}
/** Two digits behind the point, for small values two that count (ViewerImpl.cpp round_to_bin). */
export function round(v) {
  let scale = 100;
  for (let limit = 0.095; v < limit && scale < 1e6; limit /= 10) scale *= 10;
  return Math.floor(v * scale + 0.5) / scale;
}

/** The layer of a height, or -1 above the last one (IMSlider::get_tick_from_value). */
export const layerOf = (zs, z) => zs.findIndex((v) => v >= z - 1e-4);

// ---- times -----------------------------------------------------------------------------------------

const parts = (seconds) => { const s = Math.max(0, seconds); return [Math.floor(s / 86400), Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, Math.floor(s % 60)]; };
/** 1d2h3m, 2h3m, 3m4s, 4s, <1s, 0s: from an hour on in full minutes. */
export function shortTime(seconds) {
  const whole = seconds >= 3600 ? Math.floor((Math.floor(seconds) + 30) / 60) * 60 : seconds, [d, h, m, s] = parts(whole);
  return d ? `${d}d${h}h${m}m` : h ? `${h}h${m}m` : m ? `${m}m${s}s` : s ? `${s}s` : seconds > 0 ? '<1s' : '0s';
}
/** 1h 2m 3s; below a second 0.123456s. */
export function longTime(seconds, gap = ' ') {
  const [d, h, m, s] = parts(seconds);
  if (seconds <= 1) return `${seconds.toFixed(6)}s`;
  return [[d, 'd'], [h, 'h'], [m, 'm'], [s, 's']].slice(d ? 0 : h ? 1 : m ? 2 : 3).map(([v, unit]) => v + unit).join(gap);
}
/** The tooltip of the layer slider: 1h2m3s, from a day on without seconds. */
export const layerTime = (seconds) => (seconds >= 86400 ? shortTime(seconds) : seconds < 1 ? '<1s' : longTime(Math.max(1.001, seconds), ''));

// ---- the G-code text -------------------------------------------------------------------------------

/** Where each line ends. pause() is awaited now and then, so that the page stays alive. */
export async function readGcode(bytes, pause = () => null) {
  let lines = new Uint32Array(1 << 16), count = 0, stop = 16_000_000;
  for (let from = 0; from < bytes.length;) {
    const at = bytes.indexOf(10, from), to = at < 0 ? bytes.length : at + 1;
    if (count === lines.length) { const more = new Uint32Array(count * 2); more.set(lines); lines = more; }
    lines[count++] = from = to;
    if (from > stop) { stop = from + 16_000_000; await pause(); }
  }
  return { bytes, lines: lines.slice(0, count) };
}
/** A line of the G-code window: { command, parameters, comment }, cut to 55 characters (GCodeViewer.cpp:735). */
export function splitLine(text) {
  const line = text.length > 55 ? `${text.slice(0, 52)}...` : text, words = line.split(/;+/), [command, ...rest] = words[0].split(/ +/);
  return { command, parameters: rest.length ? ` ${rest.join(' ')}` : '', comment: words.length > 1 ? `;${words.at(-1)}` : '' };
}
/** The number of the first line and the lines around the one that is shown; numbers start with 1. */
export function lineWindow(gcode, current, count) {
  const total = gcode.lines.length, decoder = new TextDecoder(), out = [];
  const to = Math.min(total, Math.max(1, current - (count >> 1)) + count - 1), from = Math.max(1, to - count + 1);
  for (let k = from; k <= to; k++) out.push([k, splitLine(decoder.decode(gcode.bytes.subarray(k > 1 ? gcode.lines[k - 2] : 0, gcode.lines[k - 1])).replace(/\r?\n$/, ''))]);
  return out;
}

// ---- paths -----------------------------------------------------------------------------------------

export class Paths {
  /** result: of core/slicing.js; colors: of the filaments, a G-code file has its own. gcode is given later, when readGcode() is done. */
  constructor({ moves, summary }, colors) {
    Object.assign(this, { moves, summary, colors: (summary.colors?.length ? summary.colors : colors).map(filamentRgb), gcode: null, ranges: new Map() });
    const { type, role, layer, time } = moves, n = type.length;
    this.segments = buildSegments(moves);
    this.zs = this.segments.zs;
    const layers = this.zs.length, kinds = new Set(), roles = new Set(), filaments = new Set();
    this.start = new Uint32Array(layers + 1).fill(n); // first move of each layer
    this.times = new Float64Array(layers);
    this.paused = new Uint8Array(layers); // with a pause or own G-code: grey in the filament view (ViewerImpl.cpp:1541)
    for (let i = n - 1; i > 0; i--) {
      const l = Math.min(layers - 1, layer[i]);
      if (l < 0) break;
      this.start[l] = i;
      this.times[l] += time[i];
      kinds.add(type[i]);
      if (type[i] === MOVE.extrude) { roles.add(role[i]); filaments.add(moves.extruder[i]); }
      if (type[i] === 6 || type[i] === 7) this.paused[l] = 1;
    }
    for (let l = layers - 1; l >= 0; l--) if (this.start[l] === n) this.start[l] = this.start[l + 1];
    this.ends = this.times.slice();
    for (let l = 1; l < layers; l++) this.ends[l] += this.ends[l - 1];
    this.roles = ROLES.filter(([id]) => roles.has(id));
    this.options = OPTIONS.filter((o) => kinds.has(o.move));
    this.filaments = [...filaments].sort((a, b) => a - b);
  }
  /** The colour a move has in the views of the filament. */
  filamentColor(i) { return this.colors[this.moves.extruder[i]] ?? this.colors[0]; }
  get layerCount() { return this.zs.length; }
  isExtrusion(i) { return this.moves.type[i] === MOVE.extrude; }
  /** mm³ per mm: the engine sends it multiplied by the speed. */
  area(i) { const v = this.moves.feed[i]; return v > 0 ? this.moves.flow[i] / v : 0; }
  /** The speed the nozzle has when move i begins. Where it stands still the engine sends the speed asked for. */
  arriving(i) { const { type, feed } = this.moves; return type[i - 1] < MOVE.travel || Math.abs(feed[i - 1] - (this.moves.feedrate?.[i - 1] ?? -1)) < 1e-3 ? 0 : feed[i - 1]; }
  /** shown: { hidden: Set of role ids, options: Set of option ids } */
  isVisible(i, shown) { return this.isExtrusion(i) ? !shown.hidden.has(this.moves.role[i]) : shown.options.has(optionOf(this.moves.type[i])?.id); }
  /** The value a view type colours by. */
  value(type, i) {
    const { moves } = this;
    switch (type) {
      case 'Speed': return moves.feedrate[i];
      case 'ActualSpeed': return moves.feed[i];
      case 'Acceleration': return moves.acceleration[i];
      case 'Jerk': return moves.jerk[i];
      case 'Height': return moves.height[i];
      case 'Width': return moves.width[i];
      case 'Flow': return this.area(i) * moves.feedrate[i];
      case 'ActualFlow': return moves.flow[i];
      case 'LayerTime': case 'LayerTimeLog': return this.times[Math.min(this.layerCount - 1, moves.layer[i])];
      case 'Fan': return moves.fan[i];
      case 'Temperature': return moves.temp[i];
      case 'Advance': return moves.pressure_advance[i];
      default: return 0;
    }
  }
  /** Whether a move goes on where the one before ended, as the same path. */
  goesOn(i) { const { type, role } = this.moves; return type[i - 1] === type[i] && (type[i] !== MOVE.extrude || (role[i - 1] === role[i] && Math.abs(this.area(i - 1) - this.area(i)) < 1e-4)); }
  range(id, shown) {
    const type = typeOf(id), custom = !shown.hidden.has(CUSTOM), key = `${id} ${type.speed ? shown.options.has('travel') : ''} ${type.speed ? shown.options.has('wipe') : ''} ${custom}`;
    if (this.ranges.has(key)) return this.ranges.get(key);
    const range = new Range(type.log), exact = type.speed || id === 'Advance', skipCustom = !custom && ['Width', 'Flow', 'ActualFlow'].includes(id), { type: kind, role } = this.moves;
    if (id.startsWith('LayerTime')) for (const t of this.times) range.add(t);
    else for (let i = 1; i < kind.length; i++) {
      const solid = kind[i] === MOVE.extrude;
      if (solid ? skipCustom && role[i] === CUSTOM : !(type.speed && ((kind[i] === MOVE.travel && shown.options.has('travel')) || (kind[i] === MOVE.wipe && shown.options.has('wipe'))))) continue;
      const v = this.value(id, i);
      range.add(exact ? v : round(v));
      if (id === 'ActualSpeed' && !this.goesOn(i)) range.add(this.arriving(i)); // a path begins with the speed the nozzle arrives at
      if (id === 'ActualFlow' && !this.goesOn(i)) range.add(round(this.area(i) * this.arriving(i)));
    }
    this.ranges.set(key, range);
    return range;
  }
  /** The steps of the moves slider for a range of layers: { first, ends }. A step is a line of the G-code in the top layer, ends[k] its last move. */
  steps(low, high, shown) {
    const { line } = this.moves, none = { first: 0, ends: new Uint32Array(0) };
    if (!this.layerCount) return none;
    let first = this.start[low], last = this.start[high + 1] - 1, top = Math.max(this.start[high], 1);
    while (first <= last && !this.isVisible(first, shown)) first++;
    if (first > last) return none;
    while (last > first && !this.isVisible(last, shown)) last--;
    while (top < last && !this.isVisible(top, shown)) top++;
    if (top > last) top = last;
    if (top > first || optionOf(this.moves.type[top]) === null || this.moves.type[top] >= MOVE.travel) top = Math.max(0, top - 1); // from where the first line starts
    const ends = [];
    for (let i = top; i <= last; i++) if (ends.length && line[i] === line[ends.at(-1)]) ends[ends.length - 1] = i; else ends.push(i);
    return { first, ends: Uint32Array.from(ends) };
  }
  /** Seconds from the start to the end of a move. */
  timeAt(i) {
    const { time, layer } = this.moves, l = Math.min(this.layerCount - 1, layer[i]);
    let t = l > 0 ? this.ends[l - 1] : 0;
    for (let k = this.start[l]; k <= i; k++) t += time[k];
    return t;
  }
  /** Actual speed along the line a move belongs to: [{ at: mm, speed, inner }]; equal speeds in a row are one (GCodeViewer.cpp:1620). */
  profile(i) {
    const { line, pos, feed, type } = this.moves, n = line.length;
    let from = i, to = i;
    while (from > 0 && line[--from] === line[i]);
    while (to < n - 1 && line[to + 1] === line[i] && type[to + 1] !== MOVE.seam) to++;
    const points = [];
    let way = 0;
    for (let k = from; k <= to; k++) {
      const d = k > from ? Math.hypot(pos[3 * k] - pos[3 * k - 3], pos[3 * k + 1] - pos[3 * k - 2], pos[3 * k + 2] - pos[3 * k - 1]) : 0;
      way += d;
      if (k === from || d > 1e-4) points.push({ at: way, speed: feed[k], inner: k > from && k < to });
    }
    const same = (a, b) => Math.round(a.speed * 10) === Math.round(b.speed * 10);
    return points.filter((p, k) => k === 0 || k === points.length - 1 || !same(p, points[k - 1]) || !same(p, points[k + 1]));
  }
}
const KINDS = ['model', 'support', 'flush', 'tower', 'total'];
export const sum = (rows) => Object.fromEntries(KINDS.map((k) => [k, [0, 1].map((i) => rows.reduce((n, r) => n + r[k][i], 0))]));
/** Per filament { extruder, model, support, flush, tower, total: [m, g] } and their sum, as the engine counted them. */
export function usageOf(summary) {
  const rows = summary.filaments.map(({ extruder, m, g, model, support, flush, tower }) => ({ extruder, model, support, flush, tower, total: [m, g] }));
  return { rows, sum: sum(rows) };
}
/** The rows of several plates, one for each filament. */
export function sumByFilament(usages) {
  const out = new Map();
  for (const { rows } of usages) for (const r of rows) { const known = out.get(r.extruder); out.set(r.extruder, known ? { extruder: r.extruder, ...sum([known, r]) } : r); }
  return [...out.values()].sort((a, b) => a.extruder - b.extruder);
}
