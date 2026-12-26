// One setting: label, control, unit, reset arrow, tooltip (03 §4-8). Reads and writes through a source of commit.js.
import { S, first } from '../state.js';
import { t, tr } from '../i18n.js';
import { emit } from '../core/bus.js';
import { parentValues, reservedTags, fill, setExtruders, slotType } from '../core/config-checks.js';
import { choices, isOn } from '../core/config-rules.js';
import { ask, checkBox, closePopups, colorField, comboBox, contextMenu, el, focus, iconButton, pickColor, showTooltip, spinInput, textArea, textInput, tooltip } from '../ui/index.js';
import { commit, commitTyped, isListed, modelSource, partOf, presetSource, tellError } from './commit.js';

const WIKI = 'https://www.orcaslicer.com/wiki/';
const sequence = (label) => ({ type: 'enum', label, values: ['Auto', 'Customize'], labels: ['Auto', 'Customize'] });
/** Settings the engine does not list: made up by the program's pages, or those of a plate. */
const MORE = { extruders_count: { type: 'int', label: 'Extruders', tooltip: 'Number of extruders of the printer.', min: 1, max: 16, unit: '' }, first_layer_sequence_choice: sequence('First layer filament sequence'), other_layers_sequence_choice: sequence('Other layers filament sequence') };
export const defOf = (key) => S.defs[key] ?? MORE[key] ?? { type: 'string', label: key };
/** The name of a setting: in search and tables the long one. */
export const nameOf = (key, long = false) => { const d = defOf(key); return tr((long ? d.full_label || d.label : d.label || (d.full_label ?? '')) || ''); };

// ---- tooltip --------------------------------------------------------------------------------------

let parents = { name: null, values: {} };
/** The process this one comes from: its values are what a tooltip calls the default. Read once per preset, when the engine is free. */
function parentPrint() {
  const name = S.es?.print, own = S.presets.print.find((p) => p.name === name)?.user;
  if (!own) return S.base.print;
  if (parents.name !== name) { parents = { name, values: {} }; if (S.phase !== 'slicing') parentValues('print').then((values) => { parents = { name, values }; }).catch(() => { parents.name = null; }); }
  return parents.values;
}
/** Field.cpp get_formatted_tooltip_text */
export function tooltipOf(key, index, { path, line } = {}) {
  const d = defOf(key), unit = tr(d.unit ?? ''), parts = [];
  if (path) parts.push(`${WIKI}${path}`);
  if (line) return [...parts, tr(line)].filter(Boolean).join('\n\n');
  parts.push(tr(d.tooltip ?? ''), `${tr('parameter name')}: ${key}${index === undefined ? '' : `[${index}]`}`);
  const value = String(first(parentPrint()[key]) ?? '');
  if (d.scope === 'print' && key in parentPrint() && /^(float|int|percent|float_or_percent|bool|string)$/.test(d.type)) {
    if (/^(bool|string)$/.test(d.type)) parts.push(`${tr('Default')}: ${d.type === 'bool' ? isOn(value) : value || tr('Empty string')}`);
    else {
      const side = value.endsWith('%') ? '%' : d.unit === 'layers' ? ` ${unit}` : tr((d.unit ?? '').replace(' or %', '')), range = d.min !== undefined && d.max !== undefined;
      parts.push(`${tr('Default')}: ${value.replace('%', '')}${side}${range ? `\n${tr('Range')}: [${d.min}${side}, ${d.max}${side}]` : ''}`);
    }
  }
  return parts.filter(Boolean).join('\n\n');
}

// ---- controls -------------------------------------------------------------------------------------

/** Icon and type of every filament in use, with "Default" in front where the desktop has it. */
function filamentRows(withDefault) {
  const rows = (S.es?.filaments ?? []).map((_, i) => ({ value: String(i + 1), label: slotType(i + 1) || tr('Filament'), icon: () => colorField({ colors: [S.es.colors[i] ?? '#FFFFFF'], text: String(i + 1), width: 20, height: 20 }) }));
  return withDefault ? [{ value: '0', label: tr('Default') }, ...rows] : rows;
}
/** Pictures of the patterns: S.options names them, but the build puts only icons into icons.json that src/ names in quotes. */
const PATTERNS = new Set(['param_3dhoneycomb', 'param_adaptivecubic', 'param_alignedrectilinear', 'param_archimedeanchords', 'param_concentric', 'param_crosshatch', 'param_crosszag', 'param_cubic', 'param_grid', 'param_gyroid', 'param_hilbertcurve', 'param_hollow', 'param_honeycomb', 'param_lateral-honeycomb', 'param_lateral-lattice', 'param_lightning', 'param_line', 'param_lockedzag', 'param_monotonic', 'param_monotonicline', 'param_octagramspiral', 'param_quartercubic', 'param_rectilinear', 'param_rectilinear-grid', 'param_rectilinear_interlaced', 'param_supportcubic', 'param_tpmsd', 'param_tpmsfk', 'param_tri-hexagon', 'param_triangles', 'param_zigzag']);
/** Rows of a list with fixed values. */
export function enumRows(key, source, index) {
  const d = defOf(key), icons = S.options[key]?.value_icons, some = source && choices(key, source.cfg(), { index, tab: source.tab });
  return (d.values ?? []).map((value, i) => ({ value, label: tr(d.labels?.[i] || value), icon: PATTERNS.has(icons?.[i]) ? icons[i] : undefined })).filter((r) => !some || some.includes(r.value));
}
const decimals = (key, text) => (key === 'best_object_pos' && text !== '' ? Number(text).toFixed(2) : text);

/** The control alone. Answers { node, update(value, { mixed, disabled }) } */
function control(key, source, index, { height, code, full, lineOf }) {
  const d = defOf(key), kind = S.options[key]?.control ?? '', unit = tr(d.unit ?? ''), name = nameOf(key), tip = () => tooltipOf(key, kindIndex(key, index)) + (source.tab === 'plate' ? `\n\n${t('stPlate')}` : ''), take = (v) => commit(source, key, v, index), typed = (text) => { commitTyped(source, key, text, index); return text; };
  const plain = (node, set) => ({ node, update: (value, { mixed, disabled }) => { set(value, mixed); node.disabled = disabled; } });

  if (kind === 'check box') { const node = checkBox({ name, title: tip, onChange: (on) => take(on ? '1' : '0') }); return plain(node, (v, mixed) => { node.checked = isOn(v); node.half = mixed; }); }
  if (kind.startsWith('filament list')) {
    const node = comboBox({ items: () => filamentRows(kind.includes('Default')), label: name, title: tip, iconSize: 20, onChange: (v) => take(v) });
    return plain(node, (v) => { node.items = () => filamentRows(kind.includes('Default')); node.value = String(v); });
  }
  if (kind === 'combo') {
    const icons = Boolean(S.options[key]?.value_icons), node = comboBox({ items: () => enumRows(key, source, index), label: name, title: tip, iconSize: icons ? 24 : 16, onChange: (v) => take(v) });
    return plain(node, (v, mixed) => { node.items = () => enumRows(key, source, index); node.value = mixed ? undefined : v; });
  }
  if (kind === 'editable combo') {
    const strip = (v) => String(v).replace(/%$/, (sign) => (/^percent/.test(d.type) ? '' : sign));
    const node = comboBox({ items: enumRows(key), label: name, title: tip, editable: true, onChange: (v, item) => (item ? take(v) : typed(v)) });
    if (unit) node.append(el('span', { class: 'vs-unit' }, unit));
    return plain(node, (v) => { node.value = strip(v); });
  }
  if (kind === 'spin') {
    const node = spinInput({ min: d.min, max: d.max, unit, label: name, title: tip, onChange: (v) => (key === 'extruders_count' ? setExtruders(v) : take(String(v))) });
    node.input.setAttribute('data-enter', '');
    return plain(node, (v, mixed) => { if (mixed) node.input.value = ''; else node.value = Number.parseFloat(v) || 0; });
  }
  if (kind.startsWith('two text boxes')) {
    const boxes = ['inputbox_x', 'inputbox_y'].map((picture, axis) => textInput({ icon: picture, unit, label: `${name} ${'XY'[axis]}`, title: tip, parse: (s) => { const n = Number(s.replace(',', '.')); if (s.trim() === '' || !Number.isFinite(n)) { tellError(tr('Invalid numeric.')); return undefined; } return String(n); }, onChange: () => commit(source, key, boxes.map((b) => Number(b.value)).join(d.type === 'point' ? ',' : 'x'), index) }));
    for (const b of boxes) b.input.setAttribute('data-enter', '');
    const node = el('span', { class: 'vs-set-pair' }, boxes);
    return { node, update(value, { disabled }) { const [x = '', y = ''] = String(value).split(/[x,]/).map((s) => s.trim()); boxes[0].value = decimals(key, x); boxes[1].value = decimals(key, y); for (const b of boxes) b.disabled = disabled; } };
  }
  if (kind.startsWith('multi-line') || key === 'filename_format') {
    const node = textArea({ width: '100%', height: height ? height * 10 : 48, label: name || tr(lineOf ?? ''), title: key === 'post_process' ? () => t('stScripts') : tip, onChange: (text) => {
      const tags = code && /gcode/.test(key) ? reservedTags(text) : [];
      if (tags.length) tellTags(tags, lineOf);
      commit(source, key, key === 'post_process' ? (text ? text.split('\n') : []) : text, index);
    } });
    return plain(node, (v) => { if (document.activeElement !== node || node.dataset.sent === v) node.value = v; });
  }
  if (kind === 'colour picker') {
    const swatch = el('span', { class: 'vs-set-swatch' }), node = el('button', { type: 'button', class: 'vs-set-color', 'aria-label': name, onclick: async () => { const next = await pickColor(/^#/.test(now) ? now : '#FFFFFF', { near: node }); if (next) take(next); } }, swatch);
    let now = '';
    node.addEventListener('contextmenu', (e) => { e.preventDefault(); if (now && !node.disabled) take(''); }); // the program clears it without a menu
    tooltip(node, tip);
    return { node, update(value, { disabled }) { now = value; swatch.style.background = /^#/.test(value) ? value : ''; swatch.classList.toggle('vs-set-none', !/^#/.test(value)); node.disabled = disabled; } };
  }
  const strip = (v) => (/^percent/.test(d.type) ? String(v).replace(/%$/, '') : v);
  const node = textInput({ unit, label: name, title: tip, width: full ? '100%' : 120, inputmode: /^(float|int|percent)/.test(d.type) ? 'decimal' : undefined, 'data-enter': '', onChange: typed });
  return plain(node, (v) => { node.value = v === 'nil' ? '' : strip(v); });
}
/** The entry a field edits, undefined when it holds the whole list. */
const kindIndex = (key, index) => (isListed(key) && key !== 'post_process' ? index : undefined);
function tellTags(tags, title) {
  const lines = `:\n${tags.map((tag) => `;${tag}\n`).join('')}`, text = tags.length > 1 ? 'Following lines %s contain reserved keywords.\nPlease remove them, or will beat G-code visualization and printing time estimation.' : 'Following line %s contains reserved keywords.\nPlease remove it, or will beat G-code visualization and printing time estimation.';
  ask({ icon: 'warning', title: `${tr('Reserved keywords found')} ${tr(title ?? '')}`.trim(), text: fill(tr(text), lines) });
}

// ---- reset arrow, label ----------------------------------------------------------------------------

/** The arrow of a value, an empty place while there is nothing to put back. */
export function resetButton(source, onClick) {
  const node = iconButton({ icon: source.preset ? 'undo' : 'lock_normal', className: 'vs-set-reset', title: () => tr(source.preset ? 'Click to drop current modify and reset to saved value.' : 'Click to reset current value and attach to the global value.'), name: tr('Reset'), onClick });
  node.update = (on) => { node.classList.toggle('vs-set-on', on); node.tabIndex = on ? 0 : -1; if (on) node.removeAttribute('aria-hidden'); else node.setAttribute('aria-hidden', 'true'); };
  return node;
}
/** Before a button that was pressed goes away: without the focus somewhere the window would not hear Esc any more. next: where the keyboard goes on. */
export function keepFocus(node, next) {
  if (node !== document.activeElement) return;
  const place = node.closest('.vs-dialog, .vs-set-scroll');
  if (next && node.matches(':focus-visible')) focus(next); else place?.focus({ preventScroll: true });
}
/** Asks the assistant about a setting, with the words of Assistant/AssistantSettingExplain.cpp. */
async function explain(key) {
  const { say } = await import('../assistant/panel.js'); // not at the top: the assistant needs the settings too
  return say(`Explain the setting "${nameOf(key, true)}" (${key}) in plain words: what it does, what happens if I raise or lower it, and whether my current value suits the model on the plate.`);
}
/** The name at the left. path: page of the manual; the label is a link then. */
export function label(text, key, { path, tip, htmlFor } = {}) {
  const node = el(path ? 'a' : 'span', { class: 'vs-set-label', ...(path && { href: `${WIKI}${path}`, target: '_blank', rel: 'noopener', tabindex: '-1' }), ...(htmlFor && { 'data-for': htmlFor }) }, text);
  tooltip(node, tip);
  node.addEventListener('click', (e) => { if (matchMedia('(pointer: coarse)').matches) { e.preventDefault(); showTooltip(node); } }); // a finger cannot hover: the explanation first, it names the address
  contextMenu(node, () => [{ label: tr('Explain with AI'), run: () => explain(key) }]);
  return node;
}

// ---- a setting --------------------------------------------------------------------------------------

/** One value with its control and arrow: { node, reset, key, index, update(enabled, ghost) }. ghost: what an unset override shows. */
export function makeField(key, source, index = 0, options = {}) {
  const c = control(key, source, index, options), reset = resetButton(source, async () => { closePopups(); await source.reset(key, isIndexed(key) ? index : undefined); emit('settings', { key }); });
  c.node.dataset.key = key;
  c.node.dataset.scope = source.scope;
  return {
    node: c.node, reset, key, index,
    changed: () => source.changed(key, isIndexed(key) ? index : undefined),
    update(enabled = true, ghost) {
      const has = source.has(key), value = has ? source.value(key, index) : '';
      c.update(ghost ?? value, { mixed: has && source.mixed(key), disabled: !enabled });
      const on = source.preset ? this.changed() : source.own(key);
      if (!on) keepFocus(reset, c.node.input ?? c.node);
      reset.update(on);
    },
  };
}
const isIndexed = (key) => kindIndex(key, 0) !== undefined;

/** A single setting outside the pages, e.g. in a table: label, control and arrow in one element.
 *  scope: 'print', 'filament', 'printer'; target: { object, volume } for the settings of one object or part */
export function field({ key, scope = 'print', index = 0, target }) {
  const source = target ? modelSource(target.volume ? 'part' : 'object', () => [target]) : presetSource(scope), f = makeField(key, source, index);
  const node = el('span', { class: 'vs-set-single' }, f.node, f.reset);
  node.update = () => f.update();
  f.update();
  return node;
}
/** Text of a value as the tables of changes and of Compare presets write it: true, false, N/A, the name of a choice. */
export function showValue(key, value, index = 0) {
  const d = defOf(key), v = value === undefined ? undefined : partOf(key, value, index);
  if (v === undefined || v === 'nil' || (Array.isArray(value) && !value.length && d.type !== 'strings')) return tr('N/A');
  if (/^bool/.test(d.type)) return isOn(v) ? 'true' : 'false';
  if (/^enum/.test(d.type)) return tr(d.labels?.[d.values?.indexOf(String(v))] ?? String(v));
  return String(v);
}
