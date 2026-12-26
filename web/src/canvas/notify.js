// Notifications over the canvas: one stack for everything (NotificationManager.cpp, SlicingProgressNotification.cpp; 04 §13, 07 §13).
// core/ reports through the event 'notice'. What belongs to the plate (object info, models over the edge) is made here too.
import { S } from '../state.js';
import { t, tr, trCount, trLines, trMessage } from '../i18n.js';
import { orient, scaleToFit, select, simplify } from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { clearance } from '../core/clearance.js';
import { undo } from '../core/history.js';
import { arrangePlate, printsByObject, strays } from '../core/plates.js';
import { pref } from '../core/prefs.js';
import { run } from '../core/actions-registry.js';
import { fresh, hasPrintable, slicePreview } from '../core/slicing.js';
import { verdict } from '../core/validation.js';
import { labelOf } from '../settings.js';
import { reveal } from '../settings/pages.js';
import { el, icon } from '../ui/index.js';
import { nextTip } from './tips.js';
import { view } from './viewport.js';

const ORDER = ['progress', 'hint', 'regular', 'info', 'important', 'warning', 'serious', 'error']; // from the bottom
const SECONDS = { regular: 10, info: 10, important: 20 }, HEAD = { warning: 'Warning:', serious: 'Serious warning:', error: 'Error:' };
let stack = null, bar = null;
const shown = new Map(); // id → { notice, node, timer }

/** { id, level: 'regular'|'info'|'important'|'warning'|'serious'|'error', text, link: { text, run }, links: [link], undo, seconds (0: stays), tab: 'prepare'|'preview'|'both', head: another word above the text, alert: words in red after the text, whole: never folded, warn: orange bar }
 *  The same id, or the same text, replaces the one that is there. Answers the id. */
export function notify(notice) {
  const level = ORDER.includes(notice.level) ? notice.level : 'regular', id = notice.id ?? `${level}:${notice.text}`;
  if (!stack) return id;
  const old = shown.get(id), same = old && ['text', 'alert'].every((k) => old.notice[k] === notice[k]) && old.notice.level === level && old.notice.link?.text === notice.link?.text;
  if (same && !old.gone) { clearTimeout(old.timer); start(id, old); return id; }
  dismiss(id);
  // The check before slicing and the engine can say the same words: one box, the one that has a link.
  for (const [other, { notice: n }] of shown) if (n.level === level && n.text.trim() === notice.text.trim()) { if (n.link && !notice.link) return other; dismiss(other); }
  const block = level === 'error' || level === 'serious', links = [notice.link, ...(notice.links ?? []), notice.undo && { text: tr('Undo'), run: typeof notice.undo === 'function' ? notice.undo : undo }].filter(Boolean);
  const words = el('div', { class: 'vs-cv-words' }, HEAD[level] ? `${tr(notice.head ?? HEAD[level])}\n${notice.text.trim()}` : notice.text.trim(), notice.alert ? el('span', { class: 'vs-cv-alert' }, `\n${notice.alert.trim()}`) : null, links.map((l, i) => [i ? '  ' : notice.inline ? ' ' : '\n', el('button', { type: 'button', class: 'vs-cv-link', onclick: () => { if (l.run?.() !== false && !l.stay) dismiss(id); } }, l.text)]));
  const close = el('button', { type: 'button', class: 'vs-cv-x', 'aria-label': tr('Close'), onclick: () => dismiss(id) }, block ? [icon('block_notification_close', 17), icon('block_notification_close', 17, { state: 'hover' })] : [icon('notification_close', 36), icon('notification_close', 36, { state: 'hover' })]);
  const node = el('div', { class: `vs-cv-note vs-cv-${level}${notice.warn ? ' vs-cv-warn' : ''}`, role: block ? 'alert' : 'status', data: { id } }, block ? icon('block_notification_error', 30) : null, words, close);
  const entry = { notice: { ...notice, level }, node, timer: 0 };
  node.addEventListener('pointerenter', () => { clearTimeout(entry.timer); node.classList.remove('vs-cv-out'); });
  node.addEventListener('pointerleave', () => start(id, entry));
  shown.set(id, entry);
  place(entry);
  hideForTab(entry);
  fold(entry);
  start(id, entry);
  return id;
}
export function dismiss(id) { const n = shown.get(id); if (!n) return; clearTimeout(n.timer); n.gone = true; n.node.remove(); shown.delete(id); }
/** Counts down, then fades for two seconds. */
function start(id, entry) {
  const seconds = entry.notice.seconds ?? SECONDS[entry.notice.level] ?? 0;
  entry.node.classList.remove('vs-cv-out');
  if (seconds) entry.timer = setTimeout(() => { entry.node.classList.add('vs-cv-out'); entry.timer = setTimeout(() => dismiss(id), 2000); }, seconds * 1000);
}
/** Lowest first in the box, which is drawn from the bottom up; the newest of a level is above the older ones. */
function place(entry) {
  const rank = (l) => ORDER.indexOf(l), after = [...shown.values()].filter((n) => n !== entry && n.node.parentNode && rank(n.notice.level) <= rank(entry.notice.level)).map((n) => n.node);
  const at = [...stack.children].filter((c) => after.includes(c) || c === bar?.node).at(-1);
  if (at) at.after(entry.node); else stack.prepend(entry.node);
}
const besideSlider = () => stack.classList.toggle('vs-cv-beside', S.tab === 'preview' && Boolean(S.results[S.plate]));
const hideForTab = ({ notice, node }) => { node.hidden = notice.tab === 'prepare' ? S.tab !== 'prepare' : notice.tab === 'preview' ? S.tab !== 'preview' : false; };
/** More than 6 lines: two are shown and "More". Four to six can be made smaller. */
function fold(entry, small) {
  const { node, notice } = entry, words = node.querySelector('.vs-cv-words'), block = ['error', 'serious'].includes(notice.level);
  const line = Number.parseFloat(getComputedStyle(words).lineHeight) || 15, lines = Math.round(words.scrollHeight / line);
  for (const b of node.querySelectorAll('.vs-cv-min, .vs-cv-more')) b.remove();
  const less = small ?? (lines > 6 && !notice.whole);
  node.classList.toggle('vs-cv-folded', less);
  if (less) node.append(el('button', { type: 'button', class: 'vs-cv-more vs-cv-link', onclick: () => { fold(entry, false); stack.scrollTop += node.getBoundingClientRect().top - stack.getBoundingClientRect().top; } }, tr('More'))); // its first line and the cross
  else if (!block && lines > 3) { node.append(el('button', { type: 'button', class: 'vs-cv-min', 'aria-label': tr('Collapse'), onclick: () => fold(entry, true) }, icon('notification_minimalize', 17), icon('notification_minimalize', 17, { state: 'hover' }))); }
  node.classList.toggle('vs-cv-tall', !block && !less && lines > 3);
}

// ---- slicing ---------------------------------------------------------------------------------------

let ending = 0;
/** state: 'run' | 'done' | 'cancelled' | '' */
function progress(state) {
  clearTimeout(ending);
  bar?.node.remove();
  bar = null;
  if (!state) return;
  const words = el('div', { class: 'vs-cv-doing' }), line = el('div', { class: 'vs-cv-bar', role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-label': tr('Slicing') }, el('span')), percent = el('div', { class: 'vs-cv-percent' });
  const press = (name, label, action) => el('button', { type: 'button', class: 'vs-cv-stop', 'aria-label': label, ...(name === 'notification_cancel' && { 'data-action': 'slice.cancel' }), onclick: action }, icon(name, 38), icon(name, 38, { state: 'hover' }));
  const top = state === 'run' ? [el('div', { class: 'vs-cv-column' }, words, line, percent), press('notification_cancel', tr('Cancel'), () => run('slice.cancel'))]
    : [state === 'done' ? icon('notification_slicing_complete', 38) : null, el('div', { class: 'vs-cv-said' }, state === 'done' ? tr('Slice ok.') : tr('Slicing Canceled')), press('notification_close', tr('Close'), () => progress(''))];
  const tips = el('div', { class: 'vs-cv-tips' }), node = el('div', { class: `vs-cv-note vs-cv-progress vs-cv-${state}`, role: 'status', 'aria-live': 'off' }, el('div', { class: 'vs-cv-top' }, top), tips);
  bar = { node, state, words, line, percent };
  if (pref('show_daily_tips')) tipPart(tips);
  stack.prepend(node);
  if (state === 'run') step(); else ending = setTimeout(() => { node.classList.add('vs-cv-out'); ending = setTimeout(() => progress(''), 2000); }, 3000);
  if (state !== 'run') { node.addEventListener('pointerenter', () => { clearTimeout(ending); node.classList.remove('vs-cv-out'); }); node.addEventListener('pointerleave', () => { if (bar?.node === node) ending = setTimeout(() => progress(''), 3000); }); }
}
function step() {
  if (bar?.state !== 'run') return;
  const { percent, text } = S.progress;
  bar.words.textContent = text ? `${tr('Slicing')}${tr(' plate %1%:').replace('%1%', S.plate + 1)}${trMessage(text).replace(/\.*$/, '.')}` : `${tr('Slicing')}...`; // PartPlate::update_slice_context
  bar.line.setAttribute('aria-valuenow', Math.round(percent));
  bar.line.firstChild.style.width = `${percent}%`;
  bar.percent.textContent = `${Math.floor(percent)}%`;
}
let tipsOpen = false;
/** "Daily Tips", closed at first; open: headline, text, link to the wiki, back and forth. */
async function tipPart(host, by = 0) {
  const toggle = (label, name) => el('button', { type: 'button', class: 'vs-cv-tiphead', 'aria-expanded': String(tipsOpen), onclick: () => { tipsOpen = !tipsOpen; tipPart(host); } }, label, icon(name, 16, { mask: true, width: 14 }));
  if (!tipsOpen) { host.replaceChildren(toggle(tr('Daily Tips'), 'notification_expand')); return; }
  const tip = await nextTip(by);
  if (!tip || !host.isConnected) return;
  const go = (name, n, label) => el('button', { type: 'button', class: 'vs-cv-go', 'aria-label': label, onclick: () => tipPart(host, n) }, icon(name, 24, { mask: true }));
  host.replaceChildren(el('div', { class: 'vs-cv-tip' }, el('b', {}, tip.title), el('p', {}, tip.text), tip.url ? el('a', { href: tip.url, target: '_blank', rel: 'noopener' }, tr('Wiki')) : null),
    el('div', { class: 'vs-cv-tipfoot' }, toggle(tr('Collapse'), 'notification_collapse'), el('span', {}, `${tip.index + 1}/${tip.count}`), go('notification_arrow_left', -1, t('cvTipBack')), go('notification_arrow_right', 1, t('cvTipNext'))));
}

// ---- what the plate has to say -----------------------------------------------------------------------

const six = (n) => String(Number(Number(n).toPrecision(6)));
const fill = (text, ...values) => values.reduce((s, v, i) => s.replace(`%${i + 1}%`, v), tr(text));
/** The words about the selection (Plater::show_object_info), or null: { text, alert, open } */
export function infoOf(selected, objects, { inches = false, boxOf = null, volumeOf = null } = {}) {
  const k = inches ? 1 / 25.4 : 1, parts = selected.filter((s) => s.volume);
  if (!selected.length) return null;
  if (selected.length > 1) {
    const ids = new Set(selected.map((s) => s.object)), only = ids.size === 1 && !parts.length && objects.find((o) => o.id === selected[0].object);
    if (only && only.instances.length === selected.length) return null; // all copies of one object: the desktop says nothing
    return { text: parts.length ? fill('Number of currently selected parts: %1%\n', parts.length) : fill('Number of currently selected objects: %1%\n', selected.length) };
  }
  const [s] = selected, o = objects.find((x) => x.id === s.object), i = o?.instances.find((x) => x.id === s.instance), v = s.volume && o?.volumes.find((x) => x.id === s.volume);
  if (!i || (s.volume && !v)) return null;
  const box = boxOf?.(s) ?? { min: i.min, max: i.max }, size = box.max.map((m, a) => six((m - box.min[a]) * k)), cubic = six((v ? volumeOf?.(s) ?? 0 : o.volume_mm3) * k ** 3);
  const lines = [v ? fill('Part name: %1%\n', v.name) : fill('Object name: %1%\n', o.name), fill(inches ? 'Size: %1% x %2% x %3% in\n' : 'Size: %1% x %2% x %3% mm\n', ...size), fill(inches ? 'Volume: %1% in³\n' : 'Volume: %1% mm³\n', cubic), fill('Triangles: %1%\n', v ? v.triangles : o.triangles)];
  const open = v ? 0 : o.open_edges;
  return { text: lines.map((l) => l.trim()).join('\n'), open, alert: open ? `${trCount('Error: %1$d non-manifold edge.', 'Error: %1$d non-manifold edges.', open)}\n${tr('Tips:')}\n${tr('Use "Fix Model" to repair the mesh.')}` : '' };
}
/** Volume of a part in mm³ from its triangles. */
function partVolume({ object, instance, volume }) {
  const m = view.part(object, instance, volume), g = m?.geometry;
  if (!g) return 0;
  const p = g.attributes.position.array, n = g.index.array;
  let sum = 0;
  for (let i = 0; i < n.length; i += 3) { const [a, b, c] = [n[i] * 3, n[i + 1] * 3, n[i + 2] * 3]; sum += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]); }
  return Math.abs(sum / 6 * m.matrixWorld.determinant());
}
function aboutSelection() {
  const inches = pref('use_inches') === '1' || pref('use_inches') === true;
  const info = S.tab === 'prepare' && !view.assembly ? infoOf(S.selected, S.objects, { inches, boxOf: (s) => { if (!s.volume) return null; const b = view.boxOf([s]); return b.isEmpty() ? null : { min: b.min.toArray(), max: b.max.toArray() }; }, volumeOf: partVolume }) : null;
  if (!info) { dismiss('object-info'); return; }
  notify({ id: 'object-info', level: 'info', seconds: 0, tab: 'prepare', text: info.text, alert: info.alert, warn: Boolean(info.open), inline: true, link: info.open ? { text: tr(' (Repair)').trim(), run: () => { run('object.fix'); } } : undefined });
}
const jump = (name, plate = S.plate) => { const items = S.objects.filter((o) => o.name === name).flatMap((o) => o.instances.filter((i) => i.plate === plate).map((i) => ({ object: o.id, instance: i.id }))); if (items.length) select(items.slice(0, 1)); return false; };
let said = '';
/** Closed by the visitor it stays away until something is changed, as in the program. */
function aboutPlate(changed) {
  const names = S.printerReady ? strays() : [], words = names.join('\n'), closed = words === said && !shown.has('outside') && !changed;
  said = words;
  if (!names.length) dismiss('outside');
  else if (!closed) notify({ id: 'outside', level: 'error', tab: 'prepare', text: `${tr('Following objects are laid over the boundary of plate or exceeds the height limit:\n')}${names.join('\n')}\n${tr('Please solve the problem by moving it totally on or off the plate, and confirming that the height is within the build volume.\n')}` });
  const big = S.objects.filter((o) => o.triangles > 1e6 && !told.has(o.id));
  for (const o of big) { told.add(o.id); notify({ id: `big:${o.id}`, level: 'info', seconds: 0, tab: 'prepare', text: tr('Processing model \'%1%\' with more than 1M triangles could be slow. It is highly recommended to simplify the model.').replace('%1%', o.name), link: { text: tr('Simplify model'), run: () => { jump(o.name); run('object.simplify'); } } }); }
}
const told = new Set();
/** Printing by object: what the print head would run into, and the advice of the program (Plater::config_change_notification). */
let collided = '', warned = '', advised = null, unprinted = null;
function aboutOrder(changed) {
  const found = S.printerReady && S.phase !== 'error' ? verdict() : null, wrong = found?.error, errors = (S.printerReady && clearance()?.errors) || [], words = errors.map((e) => e.text).join('\n') || (wrong ? trLines(wrong.text) : ''), closed = words === collided && !shown.has('validate') && !changed, on = S.printerReady && S.objects.length > 0 && printsByObject(), key = on ? S.plate : null;
  const waits = !found && !errors.length && S.phase === 'idle' && S.printerReady && hasPrintable() && !fresh(); // the engine is being asked: what is there stays until it has answered
  if (waits) { if (changed) collided = warned = ''; } else {
    collided = words;
    if (!words) dismiss('validate');
    else if (!closed) notify({ id: 'validate', level: 'error', tab: 'prepare', text: words, whole: true, inline: true, links: errors.length ? [toModel(errors[0])] : leads(wrong) });
    aboutWarning(found?.warning, changed);
  }
  if (!on) dismiss('by-object');
  else if (advised !== key) notify({ id: 'by-object', level: 'info', seconds: 0, tab: 'prepare', text: tr('Print By Object: \nSuggest to use auto-arrange to avoid collisions when printing.') });
  advised = key;
}
const toModel = ({ name, object, instance = S.objects.find((o) => o.id === object)?.instances[0]?.id }) => ({ text: `${tr('Jump to')} [${name}]`, stay: true, run: () => select([{ object, instance }]) });
/** Where a complaint of the engine leads: to a model or to a setting. */
const leads = ({ objects, key }) => (objects.length ? [toModel(objects[0])] : key && S.defs[key] ? [{ text: `${tr('Jump to')} [${labelOf(key)}]`, stay: true, run: () => { reveal(S.defs[key].scope, key); } }] : []);
/** What the program warns of before slicing (Plater::priv::process_validation_warning). */
function aboutWarning(warning, changed) {
  const words = warning ? trLines(warning.text) : '', closed = words === warned && !shown.has('validate-warning') && !changed;
  warned = words;
  if (!words) dismiss('validate-warning'); else if (!closed) notify({ id: 'validate-warning', level: 'warning', head: 'WARNING:', seconds: 0, tab: 'prepare', text: words, inline: true, links: leads(warning) });
}
/** Models that stood completely beside the plate are not in the G-code: said once for each slice. */
function aboutLeftOut() {
  const r = fresh(), left = r?.summary.left_out ?? [];
  if (!left.length) { dismiss('left-out'); unprinted = null; return; }
  if (r === unprinted) return;
  unprinted = r;
  const names = [...new Set(left.map((l) => l.name))], plate = S.plate;
  notify({ id: 'left-out', level: 'warning', seconds: 0, tab: 'preview', text: `${t('cvLeftOut')}\n${names.join('\n')}`, link: { text: `${tr('Jump to')} [${names[0]}]`, run: () => { emit('goto', { tab: 'prepare' }); return jump(names[0], plate); } } });
}

/** Why it could not be sliced, with a way out: where it is, and what would help. */
function aboutError() {
  if (S.phase !== 'error' || !S.error) { dismiss('slice-error'); return; }
  const { message, code, key, objects, plate } = S.error, named = [objects ?? []].flat().map((o) => (typeof o === 'string' ? S.objects.find((x) => x.name === o) : S.objects.find((x) => x.id === o))).filter(Boolean), names = [...new Set(named.map((o) => o.name))];
  if (code === 'canceled') return;
  const text = {
    outside_bed: () => `${tr('Following objects are laid over the boundary of plate or exceeds the height limit:\n')}${names.join('\n')}\n${tr('Please solve the problem by moving it totally on or off the plate, and confirming that the height is within the build volume.\n')}`,
    empty_plate: () => t('errEmpty'), out_of_memory: () => t('errMemory'), crashed: () => t('errCrash'), filament_missing: () => t('filamentMissing'), empty_first_layer: () => t('errEdge', { n: names.join(', ') }),
  }[code]?.() ?? trLines(message);
  const copies = named.flatMap((o) => o.instances.filter((i) => i.plate === plate).map((i) => ({ object: o.id, instance: i.id }))), ids = [...new Set(named.map((o) => o.id))];
  const fixes = { outside_bed: [['fixArrange', () => arrangePlate(plate)], ['fitBed', () => scaleToFit(copies)]], out_of_memory: [['fixSimplify', () => simplify()]], empty_first_layer: [['autoFlat', () => orient(ids)]] }[code] ?? [];
  const links = names.map((n) => ({ text: `${tr('Jump to')} [${n}]`, run: () => { emit('goto', { tab: 'prepare' }); return jump(n, plate); } }));
  if (key && S.defs[key]) links.push({ text: `${tr('Jump to')} [${labelOf(key)}]`, run: () => { reveal(S.defs[key].scope, key); return false; } });
  for (const [label, fix] of fixes) links.push({ text: t(label), run: () => { fix().then((ok) => { if (ok) slicePreview(); }); } });
  notify({ id: 'slice-error', level: 'error', tab: code === 'outside_bed' ? 'preview' : 'both', text, links, whole: true }); // its links are the way out
}

export function mount(host) {
  stack = el('div', { class: 'vs-cv-notes' });
  host.append(stack);
  // Warnings and errors of core/ about one action go by themselves; those about a state are taken away when it is over.
  on('notice', (n) => notify(/^(warning|error)$/.test(n.level) && !n.id && n.seconds === undefined ? { ...n, seconds: n.level === 'error' ? 40 : 20 } : n));
  on('job', () => dismiss('plate-info'));
  on('project', () => { for (const id of [...shown.keys()]) dismiss(id); });
  for (const name of ['selection', 'job', 'tab', 'assembly']) on(name, aboutSelection);
  for (const name of ['job', 'plate', 'printer', 'state']) on(name, () => { aboutPlate(name === 'job'); aboutOrder(name === 'job'); aboutLeftOut(); });
  on('tab', () => { for (const n of shown.values()) hideForTab(n); });
  for (const name of ['tab', 'plate', 'result', 'job']) on(name, besideSlider);
  on('prefs', ({ key }) => { if (key === 'use_inches') aboutSelection(); });
  let phase = 'idle', got = false;
  on('result', () => { got = true; });
  on('slicing', () => { phase = 'slicing'; got = false; dismiss('slice-error'); progress('run'); });
  on('progress', () => { if (bar?.state !== 'run') progress('run'); step(); });
  let blind = false;
  on('state', () => {
    if (S.noWebgl && S.engineReady && !blind) { blind = true; notify({ id: 'no-webgl', level: 'warning', text: `${t('noglT')} ${t('noglD')}` }); } // the words of the program have come
    if (phase === 'slicing' && S.phase !== 'slicing') { progress(S.phase === 'error' ? '' : got ? 'done' : 'cancelled'); }
    if (phase !== S.phase || S.phase === 'error') aboutError();
    phase = S.phase;
  });
}
