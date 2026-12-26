// The dark window at the right: what the colours mean, how much of it there is, and how long it takes (05 §2, GCodeViewer.cpp:3036).
import { S } from '../state.js';
import { on } from '../core/bus.js';
import { run } from '../core/actions-registry.js';
import { pref } from '../core/prefs.js';
import { t, tr } from '../i18n.js';
import { el, icon, narrow, popup, setIcon } from '../ui/index.js';
import { OPTIONS, TYPES, shortTime, typeOf, usageOf } from './data.js';
import { fold, now, setType, toggle, toView } from './current.js';

const P = S.preview, bold = (text, attributes = {}) => el('b', attributes, text);
let box, bar, body, foldButton, combo;

const hex = (color) => (Array.isArray(color) ? `rgb(${color.join()})` : color);
const inches = () => pref('use_inches') === '1';
const metres = (m) => (inches() ? m * 1000 / 25.4 : m).toFixed(2), grams = (g) => (inches() ? g / 28.3495 : g).toFixed(2);
const units = () => (inches() ? ['in', 'oz'] : ['m', 'g']);
/** 1.22 m   3.70 g, on one line or two. */
export const amount = ([m, g], glue) => { const [l, w] = units(); return `${metres(m)} ${l}${glue}${grams(g)} ${w}`; };

export const cost = (...summaries) => summaries.reduce((n, s) => n + s.cost, 0).toFixed(2);

/** A line "Cost: 0.29", and a heading with a rule under it. */
export const line = (...cells) => el('div', { class: 'vs-pv-line' }, cells.map((c) => el('span', {}, c)));
export const title = (text, kind = '') => el('div', { class: `vs-pv-title ${kind}`.trim() }, bold(text));
/** A row with an eye: one button over the whole width. */
function eyeRow({ color, cells, on: visible, onClick, name }) {
  return el('button', { type: 'button', role: 'switch', 'aria-checked': String(visible), 'aria-label': name, class: `vs-pv-row vs-pv-act${color ? '' : ' vs-pv-plain'}`, data: { row: name }, onclick: onClick },
    color && el('i', { style: { background: hex(color) } }), cells.map((c) => el('span', {}, c)), icon(visible ? 'im_visible' : 'im_hidden', 16, { className: 'vs-pv-eye' }));
}
const optionRow = (o, cells = []) => eyeRow({ color: o.color, cells: [tr(o.name), ...cells], on: P.options.has(o.id), name: o.id, onClick: () => toggle('options', o.id) });

function lineTypes({ summary, roles, options }) {
  const total = summary.time, part = (s) => { const f = total > 0 ? s / total : 0; return f <= 0 ? '0' : f > 0.001 ? (f * 100).toFixed(1) : '<0.1'; }, time = (s) => (s > 0 ? shortTime(s) : ''), [l, w] = units();
  return el('div', { class: 'vs-pv-table vs-pv-types' }, el('div', { class: 'vs-pv-head' }, bold(tr('Line Type')), bold(tr('Time')), bold('%'), bold(tr('Usage'), { class: 'vs-pv-wide' })),
    roles.map(([id, name, color]) => { const r = summary.roles.find((x) => x.role === id) ?? { time: 0, m: 0, g: 0 }; return eyeRow({ color, cells: [tr(name), time(r.time), part(r.time), `${metres(r.m)}${l}`, `${grams(r.g)}${w}`], on: !P.hidden.has(id), name: String(id), onClick: () => toggle('hidden', id) }); }),
    options.map((o) => optionRow(o, o.id === 'travel' ? [time(summary.types[8] ?? 0), part(summary.types[8] ?? 0)] : [])));
}
/** Model, Support, Flushed, Tower and Total per filament: also in "All Plates", there without the row with their sums. */
export function filamentTable(rows, sum, colors, sums = rows.length > 1) {
  const columns = [['model', 'Model'], ['support', 'Support'], ['flush', 'Flushed'], ['tower', 'Tower']].filter(([k]) => k === 'model' || sum[k][0] > 0), many = columns.length > 1;
  if (many) columns.push(['total', 'Total']);
  const cells = (r) => columns.map(([k]) => el('span', {}, amount(r[k], many ? '\n' : '    ')));
  return el('div', { class: 'vs-pv-table vs-pv-filaments', style: { '--columns': String(columns.length) } }, el('div', { class: 'vs-pv-head' }, bold(tr('Filament')), columns.map(([, name]) => bold(tr(name)))),
    rows.map((r) => el('div', { class: 'vs-pv-row' }, el('i', { style: { background: hex(colors[r.extruder]) } }), el('span', {}, String(r.extruder + 1)), cells(r))),
    sums && [el('hr'), el('div', { class: 'vs-pv-row vs-pv-sum' }, el('span', {}, tr('Total')), cells(sum))]);
}
const range = (id, paths) => [title(tr(typeOf(id).title)), el('div', { class: 'vs-pv-rows' }, paths.range(id, P).rows().map(([v, color]) => el('div', { class: 'vs-pv-row' }, el('i', { style: { background: color } }), el('span', {}, v.toFixed(typeOf(id).digits)))))];

/** Pauses and other G-code on the layer slider: at which layer, and after how long. */
function ownGcode({ ends }) {
  if (!now.ticks.length) return null;
  const name = { pause: 'Pause', template: 'Template', tool_change: 'Tool Change', custom: 'Custom' };
  return el('div', { class: 'vs-pv-own' }, el('div', { class: 'vs-pv-head' }, ['Custom G-code', 'Layer', 'Time'].map((x) => bold(tr(x)))),
    now.ticks.map((t) => [tr(name[t.type] ?? 'Unknown'), String(t.layer + 1), shortTime(t.layer ? ends[t.layer - 1] : 0)].map((x) => el('span', {}, x))));
}
/** What a G-code file says about itself. */
function fileSettings({ summary, filaments }) {
  if (S.project.only !== 'gcode') return null;
  const names = summary.filament_names ?? [], rows = [[tr('Printer'), summary.printer], [tr('Print settings'), summary.print], ...filaments.map((n) => [filaments.length > 1 ? `${tr('Filament')} ${n + 1}` : tr('Filament'), names[n]])].filter(([, v]) => v);
  return [title(tr('Settings'), 'vs-pv-options'), el('div', { class: 'vs-pv-times' }, rows.map(([a, b]) => [el('span', {}, `${a}:`), el('span', {}, b)]))];
}

function times({ summary }, usage) {
  const types = P.type === 'FeatureType', rows = [], prepare = summary.prepare_time;
  if (types) {
    const rest = [0, 1].map((i) => usage.sum.total[i] - usage.sum.support[i] - usage.sum.flush[i] - usage.sum.tower[i]);
    rows.push([tr('Total Filament'), amount(usage.sum.total, '\u2003')], [tr('Model Filament'), amount(rest, '\u2003')], [tr('Cost'), cost(summary)]);
  }
  if (prepare) rows.push([tr('Prepare time'), shortTime(prepare)]);
  rows.push([tr('Model printing time'), shortTime(summary.time - prepare)], [tr('Total time'), shortTime(summary.time)]);
  return [title(tr(types ? 'Total Estimation' : 'Time Estimation'), 'vs-pv-when'), el('div', { class: 'vs-pv-times' }, rows.map(([a, b]) => [el('span', {}, `${a}:`), el('span', {}, b.split('\u2003').map((x) => el('span', {}, x)))]))];
}
function content(paths) {
  const { summary } = paths, usage = usageOf(summary), options = title(tr('Options'), 'vs-pv-options');
  const out = [];
  if (P.type === 'FeatureType') out.push(lineTypes(paths));
  else if (P.type === 'Summary') out.push(line(`${tr('Total')}:`, amount(usage.sum.total, ' / ')), line(`${tr('Cost')}:`, cost(summary)), line(`${tr('Total time')}:`, shortTime(summary.time)));
  else if (P.type === 'ColorPrint') out.push(filamentTable(usage.rows, usage.sum, paths.colors), line(`${tr('Filament change times')}:`, String(summary.filament_changes)), line(`${tr('Tool changes')}:`, String(summary.extruder_changes)), line(`${tr('Cost')}:`, cost(summary)));
  else {
    out.push(range(P.type, paths));
    if (typeOf(P.type).speed) out.push(options, el('div', { class: 'vs-pv-rows' }, eyeRow({ cells: [tr('Travel')], on: P.options.has('travel'), name: 'travel', onClick: () => toggle('options', 'travel') })));
  }
  out.push(P.type === 'FeatureType' && fileSettings(paths), ownGcode(paths), times(paths, usage));
  if (P.type === 'ColorPrint') out.push(options, el('div', { class: 'vs-pv-rows' }, OPTIONS.filter((o) => paths.options.includes(o)).map((o) => optionRow(o))));
  return out;
}

let list = null;
/** The 16 view types: a list of its own, in the look of the window. */
function openTypes() {
  if (list) { list.close(); return; }
  const rows = TYPES.map((type) => el('div', { role: 'option', id: `vs-pv-type-${type.id}`, 'aria-selected': String(type.id === P.type), onclick: () => { pick(type.id); toView(); }, onpointermove: () => mark(TYPES.indexOf(type)) }, tr(type.name)));
  let at = TYPES.findIndex((type) => type.id === P.type);
  const node = el('div', { class: 'vs-pv-list', role: 'listbox', tabindex: '-1', 'aria-label': t('pvType') }, rows);
  const mark = (k) => { at = (k + rows.length) % rows.length; rows.forEach((r, i) => r.classList.toggle('vs-pv-over', i === at)); combo.setAttribute('aria-activedescendant', rows[at].id); };
  const pick = (id) => { list.close({ focus: true }); setType(id); };
  list = popup(node, { below: combo, gap: 1, onClose: () => { list = null; combo.setAttribute('aria-expanded', 'false'); combo.removeAttribute('aria-activedescendant'); } });
  if (!narrow()) node.style.width = `${combo.offsetWidth}px`;
  combo.setAttribute('aria-expanded', 'true');
  combo.focus({ preventScroll: true });
  const key = (e) => {
    if (!list) { combo.removeEventListener('keydown', key); return; }
    const move = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (move !== undefined) mark(move); else if (e.key === 'Enter' || e.key === ' ') pick(TYPES[at].id); else if (e.key === 'Tab') { list.close(); return; } else return;
    e.preventDefault(); e.stopPropagation();
  };
  combo.addEventListener('keydown', key);
}

/** Height of the window in the canvas: the G-code window hangs below. */
export const legendHeight = () => (box.hidden ? 0 : P.folded ? 39 : box.offsetHeight);
function draw() {
  const { paths } = now;
  box.hidden = !paths || S.tab !== 'preview' || P.stats;
  if (box.hidden) { list?.close(); return; }
  setIcon(foldButton.firstChild, P.folded ? 'im_unfold' : 'im_fold');
  foldButton.setAttribute('aria-expanded', String(!P.folded));
  foldButton.setAttribute('aria-label', t(P.folded ? 'pvUnfold' : 'pvFold'));
  combo.lastChild.textContent = tr(typeOf(P.type).name);
  const width = box.offsetWidth, focused = body.contains(document.activeElement) && document.activeElement.dataset.row, top = box.scrollTop;
  box.style.width = '';
  body.replaceChildren(bold(tr('Slicing results'), { class: 'vs-pv-name' }), ...(P.folded ? [] : content(paths)).flat(9).filter(Boolean));
  const own = body.querySelector('.vs-pv-own'); // 20 px behind the longest word of the first column
  if (own) { own.style.setProperty('--first', 'max-content'); const wide = Math.max(...[...own.querySelectorAll('b:first-child, span:nth-child(3n + 2)')].map((n) => { const r = document.createRange(); r.selectNodeContents(n); return r.getBoundingClientRect().width; })); own.style.setProperty('--first', `${Math.ceil(wide) + 20}px`); }
  // The totals stay in sight; in a low window only the rows above them scroll.
  const when = body.querySelector('.vs-pv-when');
  if (when) { const rest = [when]; while (rest.at(-1).nextElementSibling) rest.push(rest.at(-1).nextElementSibling); body.append(el('div', { class: 'vs-pv-foot' }, rest)); }
  box.classList.toggle('vs-pv-folded', P.folded);
  if (P.folded && width && !narrow()) box.style.width = `${width}px`; // it keeps its width
  box.classList.toggle('vs-pv-scroll', !P.folded && box.scrollHeight > box.clientHeight + 1);
  box.scrollTop = top;
  if (focused) body.querySelector(`[data-row="${focused}"]`)?.focus({ preventScroll: true });
}
export function mount(host) {
  foldButton = el('button', { type: 'button', class: 'vs-pv-tool', onclick: () => fold() }, icon('im_fold', 16));
  const code = el('button', { type: 'button', class: 'vs-pv-tool', 'aria-label': tr('G-code'), data: { action: 'view.gcode_window' }, onclick: () => { const covered = narrow() && !P.folded; if (covered) fold(true); if (!covered || !pref('show_gcode_window')) run('view.gcode_window'); } }, icon('im_code', 16));
  combo = el('button', { type: 'button', class: 'vs-pv-combo', role: 'combobox', 'aria-haspopup': 'listbox', 'aria-expanded': 'false', 'aria-label': t('pvType'), onclick: openTypes, onkeydown: (e) => { if (!list && ['ArrowDown', 'ArrowUp'].includes(e.key)) { e.preventDefault(); openTypes(); } } }, el('span'));
  bar = el('div', { class: 'vs-pv-bar' }, foldButton, code, combo);
  body = el('div', { class: 'vs-pv-body' });
  box = el('section', { class: 'vs-pv-dark vs-pv-legend', 'aria-label': tr('Slicing results'), hidden: true }, bar, body);
  host.append(box);
  if (narrow()) P.folded = true;
  on('preview', ({ what }) => { if (what === 'result' || what === 'type' || what === 'visible' || what === 'fold' || what === 'stats' || what === 'ticks') draw(); });
  on('tab', draw);
  on('prefs', ({ key }) => { if (key === 'use_inches') draw(); });
  addEventListener('resize', draw);
}
