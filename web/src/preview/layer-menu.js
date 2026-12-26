// The menu on the plus of the layer slider and its two small windows: pause, own G-code, template, filament change at the layer
// of the active thumb, and "Jump to Layer" (05 §4.4-4.8, IMSlider.cpp:1172-1470).
import { S } from '../state.js';
import { canChangeFilament, firstFilament, isSequential } from '../core/plate-gcode.js';
import { t, tr } from '../i18n.js';
import { el, narrow, popup, tooltip } from '../ui/index.js';
import { activeLayer, lastLayer, moveActive, now, setTick, tickAt, toView } from './current.js';

let menu = null, more = null, dialog = null, host = null;
export const menuHost = (node) => { host = node; };
export const closeMenu = () => menu?.close();
export const menuOpen = () => Boolean(menu);
const printerCode = (key) => String([S.cfg.printer[key]].flat()[0] ?? '');
const colors = () => (S.es?.colors ?? []).map((c) => c.slice(0, 7));

/** What a tick is called on the slider and in the legend, and what it says under the pointer. */
export const nameOf = ({ type }) => tr({ pause: 'Pause', custom: 'Custom', template: 'Template' }[type] ?? 'Color');
export const wordsOf = ({ type, extra }) => ({ pause: `${tr('Pause:')} "${printerCode('machine_pause_gcode')}"`, custom: `${tr('Custom G-code:')} "${extra}"`, template: `${tr('Custom Template:')} "${printerCode('template_custom_gcode')}"`, tool_change: tr('Change Filament') })[type] ?? '';

const add = (name, tick) => setTick(name, activeLayer(), { extruder: firstFilament(), ...tick });
/** Takes away what is at a layer. */
export const removeTick = (tick) => setTick(REMOVE[tick.type] ?? 'Delete', tick.layer, null);
const REMOVE = { pause: 'Delete Pause', custom: 'Delete Custom G-code', template: 'Delete Custom Template', tool_change: 'Delete Filament Change' };

const row = (text, tip, run) => tooltip(el('button', { type: 'button', role: 'menuitem', tabindex: '-1', 'aria-disabled': run ? null : 'true', onclick: () => { if (run) { closeMenu(); toView(); run(); } } }, tr(text)), tip && (() => tr(tip)), { look: 'canvas', delay: 0 });
/** "Change Filament" with the list of the filaments at its side; on a phone the list unfolds under it. */
function filaments() {
  const can = canChangeFilament(), layer = activeLayer();
  const pick = (extruder) => { closeMenu(); toView(); setTick('Change Filament', layer, { type: 'tool_change', extruder, color: S.es.colors[extruder - 1] }); };
  const rows = () => colors().map((color, n) => tooltip(el('button', { type: 'button', role: 'menuitem', tabindex: '-1', class: 'vs-pv-spool', onclick: () => pick(n + 1) }, `${tr('Filament ')}${n + 1}`, el('i', { style: { background: color } })), () => tr('Change filament at the beginning of this layer.'), { look: 'canvas', delay: 0 }));
  const open = (focus) => {
    if (!can || more) return;
    node.setAttribute('aria-expanded', 'true');
    const list = rows();
    if (narrow()) { const box = el('div', { role: 'group', class: 'vs-pv-under' }, list); node.after(box); more = { close() { box.remove(); more = null; node.setAttribute('aria-expanded', 'false'); } }; menu.place(); return; }
    more = popup(el('div', { class: 'vs-pv-menu vs-pv-sub', role: 'menu', 'aria-label': tr('Change Filament'), onkeydown: (e) => { if (e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); more.close(); node.focus(); } else step(e, list); } }, list), { right: node, dy: -4, sheet: false, onClose: () => { more = null; node.setAttribute('aria-expanded', 'false'); } });
    if (focus) list[0].focus({ preventScroll: true });
  };
  const node = el('button', { type: 'button', role: 'menuitem', tabindex: '-1', class: 'vs-pv-more', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-disabled': can ? null : 'true', onclick: () => { if (more && narrow()) more.close(); else open(false); }, onpointerenter: (e) => { if (e.pointerType !== 'touch') open(false); }, onkeydown: (e) => { if (['ArrowRight', 'Enter', ' '].includes(e.key)) { e.preventDefault(); e.stopPropagation(); open(true); } } }, tr('Change Filament'));
  return node;
}
/** Up and down inside a menu. */
function step(e, rows) {
  const to = { ArrowDown: rows.indexOf(document.activeElement) + 1, ArrowUp: rows.indexOf(document.activeElement) - 1, Home: 0, End: rows.length - 1 }[e.key];
  if (to === undefined) return;
  rows.at(to % rows.length).focus({ preventScroll: true });
  e.preventDefault(); e.stopPropagation();
}
function entries() {
  const tick = tickAt(activeLayer()), free = !isSequential(), many = colors().length > 1, template = printerCode('template_custom_gcode');
  if (!tick) return [
    row('Add Pause', 'Insert a pause command at the beginning of this layer.', free && (() => add('Add Pause', { type: 'pause' }))),
    row('Add Custom G-code', 'Insert custom G-code at the beginning of this layer.', free && (() => writeCode('Add Custom G-code'))),
    template && row('Add Custom Template', 'Insert template custom G-code at the beginning of this layer.', free && (() => add('Add Custom Template', { type: 'template', color: S.es.colors[firstFilament() - 1] }))),
    row('Jump to Layer', '', jump), many && filaments()];
  const remove = row(REMOVE[tick.type] ?? 'Delete', '', () => removeTick(tick));
  return { pause: [remove], custom: [row('Edit Custom G-code', '', () => writeCode('Edit Custom G-code', tick.extra)), remove], template: template ? [remove] : [], tool_change: many ? [filaments(), remove] : [] }[tick.type] ?? [];
}
/** thumb: the element of the active thumb. Not for a G-code file: there is nothing to slice (GCodeViewer.cpp:1425). */
export function openMenu(thumb) {
  if (!now.paths || S.project.only || menu) return;
  const rows = entries().filter(Boolean), r = thumb.getBoundingClientRect();
  if (!rows.length) return;
  const node = el('div', { class: 'vs-pv-menu', role: 'menu', tabindex: '-1', 'aria-label': t('pvMenu'), onkeydown: (e) => step(e, [...node.querySelectorAll('button')]) }, rows);
  for (const other of rows) if (!other.classList.contains('vs-pv-more')) other.addEventListener('pointerenter', (e) => { if (e.pointerType !== 'touch') more?.close(); });
  menu = popup(node, { at: { x: innerWidth, y: r.top + r.height / 2 }, onClose: () => { more?.close(); menu = null; } });
  node.focus({ preventScroll: true });
}

// ---- the two windows -------------------------------------------------------------------------------

/** In the middle of the canvas, which is dimmed meanwhile. field: what is typed into; good(): it can be taken; lines: Enter makes a new line */
function ask({ name, text, field, good, take, lines = false }) {
  if (dialog) return;
  const back = document.activeElement, veil = el('div', { class: 'vs-pv-veil' });
  const close = () => { veil.remove(); dialog = null; if (back?.isConnected && back !== document.body) back.focus({ preventScroll: true }); else toView(); }, go = () => { if (good()) { close(); take(); } };
  const ok = el('button', { type: 'button', class: 'vs-pv-ok', disabled: !good(), onclick: go }, tr('OK')), cancel = el('button', { type: 'button', onclick: close }, tr('Cancel'));
  field.setAttribute('aria-label', text);
  field.addEventListener('input', () => { ok.disabled = !good(); });
  veil.append(el('div', { class: `vs-pv-ask ${lines ? 'vs-pv-write' : 'vs-pv-jump'}`, role: 'dialog', 'aria-modal': 'true', 'aria-label': tr(name), onkeydown: (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') close(); else if (e.key === 'Enter' && document.activeElement === field && !lines) go(); else if (e.key === 'Tab') { const all = [field, ok, cancel].filter((n) => !n.disabled); all[(all.indexOf(document.activeElement) + (e.shiftKey ? all.length - 1 : 1)) % all.length].focus(); } else { e.stopPropagation(); return; }
    e.preventDefault(); e.stopPropagation();
  } }, el('h2', {}, tr(name)), el('div', {}, el('p', {}, text), field, el('div', { class: 'vs-pv-buttons' }, ok, cancel))));
  dialog = veil;
  host.append(veil);
  field.focus();
}
/** "Jump to Layer" */
export function jump() {
  if (!now.paths) return;
  const max = lastLayer() + 1, field = el('input', { inputmode: 'numeric', autocomplete: 'off' });
  ask({ name: 'Jump to Layer', text: `${tr('Please enter the layer number')} (1 - ${max}):`, field, good: () => /^\d+$/.test(field.value) && field.value >= 1 && Number(field.value) <= max, take: () => moveActive(Number(field.value) - 1) });
}
const MOST = 1023, bytes = (text) => new TextEncoder().encode(text).length; // the program's field holds so many
/** "Custom G-code": the text for the layer of the active thumb. */
function writeCode(name, text = '') {
  const layer = activeLayer(), field = el('textarea', { spellcheck: 'false', autocapitalize: 'off', autocomplete: 'off' });
  field.value = text;
  field.addEventListener('input', () => { if (bytes(field.value) > MOST) { let v = field.value; while (bytes(v) > MOST) v = v.slice(0, -1); field.value = v; } });
  ask({ name: 'Custom G-code', text: tr('Enter Custom G-code used on current layer:'), field, lines: true, good: () => field.value.length > 0, take: () => setTick(name, layer, { type: 'custom', extruder: firstFilament(), extra: field.value }) });
}
