// Tabs, pages and groups of settings, drawn from S.pages and S.options in the mode S.mode (03 §2-9).
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { emit, on } from '../core/bus.js';
import { context, isEnabled, isShown } from '../core/config-rules.js';
import { pref } from '../core/prefs.js';
import { button, checkBox, el, focus, focusables, iconButton, multiSwitch, narrow, staticLine, tabCtrl } from '../ui/index.js';
import * as gcodeEditor from '../dialogs/gcode-editor.js';
import * as bedShape from '../dialogs/bed-shape.js';
import * as ramming from '../dialogs/ramming.js';
import { chosen, commit, modelSource, presetSource } from './commit.js';
import { choosePresets } from './compatible.js';
import { defOf, label, makeField, nameOf, tooltipOf } from './field.js';

const LEVEL = { simple: 0, advanced: 1, expert: 2, develop: 3 };
export const inMode = (key) => (LEVEL[S.options[key]?.mode] ?? 1) <= (LEVEL[S.mode] ?? 1);
/** 'simple', 'advanced', 'expert' or 'develop' → S.mode, event 'mode' */
export function setMode(mode) {
  if (!(mode in LEVEL) || mode === S.mode) return;
  S.mode = mode;
  emit('mode', { mode });
}
const developer = () => { if (pref('developer_mode')) setMode('develop'); else if (S.mode === 'develop') setMode('advanced'); };
on('prefs', ({ key }) => { if (key === 'developer_mode') developer(); });
developer();

// ---- which page of a list is meant -------------------------------------------------------------------

const nozzles = () => [S.cfg.printer.nozzle_diameter ?? ['']].flat().length;
/** The entry of a printer's list for an extruder: some lists hold one value for each kind of nozzle (Standard, High Flow). */
export function extruderIndex(key, extruder) {
  const kinds = [S.cfg.printer.printer_extruder_variant ?? []].flat(), list = S.cfg.printer[key];
  if (!Array.isArray(list) || kinds.length < 2 || list.length !== kinds.length) return extruder;
  const ids = [S.cfg.printer.printer_extruder_id ?? []].flat().map(Number), at = kinds.findIndex((k, i) => (ids[i] ?? extruder + 1) === extruder + 1 && /Standard$/.test(k));
  return at < 0 ? extruder : at;
}
/** The pages of a tab, one for each extruder where the desktop makes several: [{ id, title, page, extruder }] */
export function pagesOf(tab) {
  return S.pages.filter((p) => p.tab === tab).flatMap((page) => {
    if (tab !== 'printer' || page.page !== 'Extruder' || nozzles() < 2) return [{ id: page.page, title: tr(page.page), page, extruder: 0 }];
    const sides = S.es?.printer.bbl && nozzles() === 2 ? [tr('Left Extruder'), tr('Right Extruder')] : null;
    return Array.from({ length: nozzles() }, (_, extruder) => ({ id: `Extruder ${extruder + 1}`, title: sides?.[extruder] ?? `${tr('Extruder')} ${extruder + 1}`, page, extruder }));
  });
}
const variants = () => [S.cfg.filament.filament_extruder_variant ?? []].flat();
const hasVariants = (page) => page.groups.some((g) => g.lines.some((l) => l.index === 'variant'));
let variant = 0; // the kind of nozzle whose filament values are edited

const indexOf = (line, extruder) => (key) => (line.index === 'extruder' ? extruderIndex(key, extruder) : line.index === 'variant' ? Math.min(variant, Math.max(variants().length - 1, 0)) : 0);

// ---- a page -------------------------------------------------------------------------------------------

const PRINTER_KEY = /^filament_(?!ironing)/; // filament_retraction_length overrides retraction_length of the printer, filament_ironing_flow that of the process
/** What stands in a field of Setting Overrides while its check box is off. */
function overridden(key) {
  const scope = PRINTER_KEY.test(key) ? 'printer' : 'print', plain = key.replace(/^filament_/, ''), value = S.cfg[scope][plain];
  return String((Array.isArray(value) ? value[extruderIndex(plain, 0)] ?? value[0] : value) ?? '');
}
const typed = new Map(); // the last value of an override, for the next time its box is ticked

const latin = (text) => !/[ㄱ-힣]/.test(text); // a line of Latin letters is a pixel lower than one of Hangul

/** One line of a group: { node, options, update(c) → shown } */
function buildLine(spec, group, source, extruder, wide) {
  const keys = spec.options, [key] = keys, d = defOf(key), at = indexOf(spec, extruder), bare = group.label_width === 0, area = bare || spec.is_code;
  const fields = keys.map((k) => makeField(k, source, at(k), { height: spec.height, code: spec.is_code, full: spec.full_width && spec.height, lineOf: group.title }));
  const tip = () => (keys.length > 1 ? tooltipOf(key, undefined, { path: spec.path, line: spec.tooltip ?? '' }) : tooltipOf(key, spec.index !== undefined && spec.index !== 0 ? at(key) : undefined, { path: spec.path })), text = spec.label !== undefined ? tr(spec.label) : nameOf(key);
  const name = bare ? null : label(text, key, { path: spec.path, tip });
  let node, extra = null;

  if (bare) { // no column for the label: a row with arrow and pencil, then the box over the whole width
    const pencil = spec.is_code && key !== 'post_process' ? iconButton({ icon: 'edit', title: () => tr('Edit Custom G-code'), name: tr('Edit Custom G-code'), onClick: async () => { const next = await gcodeEditor.open(key, source.value(key, at(key))); if (next !== null) commit(source, key, next, at(key)); } }) : null;
    node = el('div', { class: 'vs-set-block' }, el('div', { class: 'vs-set-tools' }, fields[0].reset, pencil), fields[0].node);
  } else if (keys.length > 1 && !wide) { // one below the other, their own names at the right
    node = el('div', { class: 'vs-set-line vs-set-several' }, name, el('div', { class: 'vs-set-stack' }, fields.map((f) => el('div', { class: 'vs-set-row' }, f.reset, f.node, el('span', { class: 'vs-set-sub' }, nameOf(f.key))))));
  } else if (keys.length > 1) { // side by side, their own names at the left
    node = el('div', { class: 'vs-set-line vs-set-several' }, name, el('div', { class: 'vs-set-side' }, fields.map((f) => el('span', { class: 'vs-set-cell' }, defOf(f.key).label ? el('span', { class: 'vs-set-sub' }, nameOf(f.key)) : null, f.node, f.reset))));
  } else {
    let shown = fields[0].node;
    if (spec.widget) { extra = widget(key, source); shown = extra.node; }
    if (spec.override) {
      const box = checkBox({ name: text, className: 'vs-set-override', onChange: (ticked) => {
        const index = at(key);
        if (ticked) commit(source, key, typed.get(`${key}#${index}`) ?? overridden(key), index);
        else { typed.set(`${key}#${index}`, source.value(key, index)); commit(source, key, 'nil', index); }
      } });
      extra = { update: () => { const c = context(source.cfg(), { index: at(key), tab: source.tab }), length = c.get('filament_retraction_length'); box.checked = source.value(key, at(key)) !== 'nil'; box.disabled = PRINTER_KEY.test(key) && key !== 'filament_retraction_length' && length !== 'nil' && Number(length) <= 0; } };
      node = el('div', { class: 'vs-set-line vs-set-overrides' }, box, name, shown, fields[0].reset);
    } else node = el('div', { class: 'vs-set-line' }, name, wide ? [shown, fields[0].reset] : [fields[0].reset, shown]);
  }
  node.classList.toggle('vs-set-full', Boolean(spec.full_width && spec.height && !bare)); node.classList.toggle('vs-set-area', Boolean(area && !bare));
  node.classList.toggle('vs-set-latin', latin(text));
  node.dataset.line = key;
  for (const f of fields) f.node.closest('.vs-set-cell, .vs-set-row')?.setAttribute('data-option', f.key);
  return {
    node, options: keys, label: name, fields,
    shown: () => source.has(key) && inMode(key) && isShown(key, source.cfg(), { index: at(key), tab: source.tab }),
    changed: () => fields.some((f) => source.has(f.key) && f.changed()),
    update() {
      const cfg = source.cfg();
      for (const f of fields) {
        const c = context(cfg, { index: at(f.key), tab: source.tab }), ghost = spec.override && source.value(f.key, f.index) === 'nil' ? overridden(f.key) : undefined;
        f.index = at(f.key);
        f.update(source.tab !== 'plate' && isEnabled(f.key, cfg, c) && !d.readonly, ghost);
      }
      extra?.update?.();
      name?.classList.toggle('vs-changed', this.changed());
    },
  };
}

/** The lines with a button instead of a field. */
function widget(key, source) {
  const set = (disabled = false) => button({ label: `${tr('Set')} ...`, type: 'parameter', disabled, 'data-key': key, title: () => tooltipOf(key) });
  if (key === 'printable_area') { const b = set(); b.onclick = async () => { const next = await bedShape.open({ area: [source.cfg()[key]].flat(), texture: source.cfg().bed_custom_texture ?? '', model: source.cfg().bed_custom_model ?? '' }); if (next) await source.apply(next); emit('settings', { key }); }; return { node: b }; }
  if (key === 'filament_ramming_parameters') { const b = set(); b.onclick = async () => { const next = await ramming.open(source.value(key, 0)); if (next !== null) commit(source, key, next, 0); }; return { node: b }; }
  // compatible_printers and compatible_prints: "All", or a list to tick
  const b = set(), write = (list) => source.apply([{ scope: source.scope, key, to: list }, ...(list.length ? [{ scope: source.scope, key: `${key}_condition`, to: '' }] : [])]), all = checkBox({ label: tr('All'), big: true, 'data-key': `${key}_all`, onChange: async (on) => { if (on) await write([]); else b.disabled = false; } });
  b.onclick = async () => { const next = await choosePresets(key === 'compatible_printers' ? 'printer' : 'print', [source.cfg()[key] ?? []].flat()); if (next) await write(next); emit('settings', { key }); };
  return { node: el('span', { class: 'vs-set-fits' }, all, b), update() { const none = ![source.cfg()[key] ?? []].flat().length; all.checked = none; b.disabled = none; } };
}

function buildPage({ page, extruder }, source, wide) {
  const node = el('div', { class: `vs-set-page ${wide ? 'vs-set-wide' : ''}`.trim(), 'data-page': page.page });
  const groups = page.groups.map((g) => {
    const lines = [], box = el('section', { class: `vs-set-group ${g.label_width === 15 ? 'vs-set-narrow' : ''}`.trim(), 'data-group': g.title }, g.title ? staticLine({ icon: g.icon || undefined, label: tr(g.title), bold: true, className: latin(tr(g.title)) ? 'vs-set-latin' : '' }) : null);
    for (const spec of g.lines) if (spec.options?.length) { const line = buildLine(spec, g, source, extruder, wide); lines.push(line); box.append(line.node); }
    node.append(box);
    return { box, lines };
  });
  return {
    node, lines: groups.flatMap((g) => g.lines),
    update() { for (const { box, lines } of groups) { let any = false; for (const l of lines) { const on = l.shown(); l.node.hidden = !on; if (on) { any = true; l.update(); } } box.hidden = !any; } },
  };
}

/** What the tabs show of a page, without building it. */
function pageState({ page, extruder }, source) {
  let shown = false, changed = false;
  const cfg = source.cfg(), known = {};
  for (const g of page.groups) for (const l of g.lines) if (l.options?.length) {
    const at = indexOf(l, extruder), [key] = l.options;
    if (!shown && source.has(key) && inMode(key)) { const i = at(key); shown = isShown(key, cfg, known[i] ??= context(cfg, { index: i, tab: source.tab })); }
    if (!changed) changed = l.options.some((k) => source.has(k) && source.changed(k, l.index === undefined ? undefined : at(k)));
  }
  return { shown, changed };
}

// ---- the panel ------------------------------------------------------------------------------------------

const panels = new Set();
/** The tab of settings for what is chosen: 'print' on Global, else 'part', 'object', 'plate'; null: nothing suitable. */
export function currentTab() {
  if (S.scope !== 'objects') return 'print';
  if (S.selKind === 'plate' || !S.selected.length) return S.selKind === 'plate' ? 'plate' : null;
  const parts = chosen('part');
  if (parts.length) return parts.every(({ object, volume }) => { const v = S.objects.find((o) => o.id === object)?.volumes.find((x) => x.id === volume); return v && /^(part|modifier)$/.test(v.type); }) ? 'part' : null;
  return chosen('object').length ? 'object' : null;
}

/** tab: 'print' (in the sidebar: also the pages of what is chosen in the object list), 'filament', 'printer', 'plate', 'object' or 'part';
 *  target: { object, volume } instead of the selection. Answers { update(), close(), show(page) } */
export function mountPages(host, { tab, target, page: first } = {}) {
  const fixed = tab !== 'print' || target ? tab : null, wide = tab === 'filament' || tab === 'printer', sources = {}, built = new Map();
  const strip = el('div', { class: 'vs-set-tabs' }), kinds = el('div', { class: 'vs-set-kinds', hidden: true }), scroll = el('div', { class: 'vs-set-scroll', tabindex: '-1' }), pane = el('div', { class: 'vs-set-pane', 'data-tab': tab }, strip, kinds, scroll);
  let now = null, tabs = null, page = null;
  host.append(pane);
  const sourceOf = (id) => (sources[id] ??= id === 'print' || id === 'filament' || id === 'printer' ? presetSource(id) : id === 'plate' ? plateSource() : modelSource(id, target ? () => [target] : undefined));

  function update() {
    if (!S.pages.length || !S.printerReady || !S.es || pane.closest('[hidden]')) { pane.hidden = !S.printerReady; if (!S.printerReady) return; }
    const id = fixed ?? currentTab();
    pane.hidden = !id;
    if (!id) { now = null; return; }
    const source = sourceOf(id), all = pagesOf(id).map((p) => ({ ...p, ...pageState(p, source) })).filter((p) => p.shown);
    if (id !== now) { now = id; pane.dataset.tab = id; tabs = null; page = null; }
    if (first) { S.page[id] = first; first = null; }
    const at = all.find((p) => p.id === S.page[id]) ?? all[0], list = all.map((p) => ({ id: p.id, label: p.title, changed: p.changed }));
    if (!tabs) { tabs = tabCtrl({ tabs: list, value: at?.id, label: tr('Settings'), onChange: (next) => { S.page[id] = next; update(); scroll.scrollTop = 0; if (narrow() && !wide) pane.scrollIntoView({ block: 'nearest' }); } }); strip.replaceChildren(tabs); }
    else { tabs.tabs = list; if (tabs.value !== at?.id) tabs.value = at?.id; }
    kinds.hidden = !(id === 'filament' && variants().length > 1 && at && hasVariants(at.page));
    if (!kinds.hidden && kinds.dataset.of !== variants().join()) {
      kinds.dataset.of = variants().join();
      kinds.replaceChildren(multiSwitch({ items: variants().map((v, i) => ({ value: i, label: v.replace(/^(Direct Drive|Bowden) /, '$1: ') })), value: Math.min(variant, variants().length - 1), label: tr('Nozzle'), onChange: (i) => { variant = i; update(); } }));
    }
    if (!at) { page = null; scroll.replaceChildren(); return; }
    const key = `${id}/${at.id}/${nozzles()}`;
    if (!built.has(key)) built.set(key, buildPage(at, source, wide));
    if (page !== built.get(key)) { page = built.get(key); scroll.replaceChildren(page.node); }
    page.update();
  }
  let waiting = 0;
  const later = () => { waiting ||= requestAnimationFrame(() => { waiting = 0; if (pane.isConnected) update(); }); };
  const offs = [on('job', update), on('settings', update), on('mode', update), on('selection', later), on('printer', later), on('state', ({ download } = {}) => { if (!download && ((fixed ?? currentTab()) !== now || pane.hidden)) later(); })];
  // Arrow down from the tabs goes into the page (03 §13): Tab does it by itself.
  const panel = { pane, update, close: () => { cancelAnimationFrame(waiting); for (const off of offs) off(); panels.delete(panel); pane.remove(); },
    show: (name) => { S.page[fixed ?? currentTab()] = name; update(); },
    tab: () => fixed ?? currentTab(), line: (key) => page?.lines.find((l) => l.options.includes(key)), scroll };
  panels.add(panel);
  update();
  return panel;
}

/** Settings of a plate. The engine keeps those of a project but cannot change them (E4): what they are is shown, greyed. */
function plateSource() {
  const extra = () => ({ curr_bed_type: S.es?.bed_type, first_layer_sequence_choice: 'Auto', other_layers_sequence_choice: 'Auto' }), base = presetSource('print');
  return { ...base, tab: 'plate', places: () => [], preset: false, cfg: () => ({ ...S.cfg.print, ...extra() }), has: () => true, value: (key) => String(extra()[key] ?? S.cfg.print[key] ?? ''), changed: () => false, apply: async () => false, reset: async () => false };
}

/** Opens the page of a setting and lights it up. Answers false when it is on no page that is open. */
export async function reveal(scope, key, extruder = 0) {
  const has = (t) => pagesOf(t).filter((p) => p.extruder === extruder).find((p) => p.page.groups.some((g) => g.lines.some((l) => l.options?.includes(key))));
  let panel = [...panels].findLast((p) => (scope === 'print' ? !/^(filament|printer)$/.test(p.pane.dataset.tab) : p.pane.dataset.tab === scope));
  if (!panel) return false;
  if (!inMode(key)) setMode(S.options[key].mode);
  if (scope === 'print' && S.scope === 'objects' && !(currentTab() && has(currentTab()))) { S.scope = 'global'; emit('state'); }
  const page = has(panel.tab() ?? 'print') ?? has(scope);
  if (!page) return false;
  panel.show(page.id);
  const line = panel.line(key);
  if (!line || line.node.hidden) return Boolean(line);
  line.node.scrollIntoView({ block: 'center' });
  focus(focusables(line.fields.find((f) => f.key === key).node.parentElement).find((n) => !n.closest('.vs-set-reset, .vs-set-label')) ?? line.node);
  blink(line.label ?? line.node.closest('.vs-set-group').querySelector('.vs-line-text'));
  return true;
}
/** Eleven steps of 300 ms, HighlighterForWx. */
function blink(node) {
  if (!node) return;
  let n = 0;
  clearInterval(node.blinking);
  node.blinking = setInterval(() => { node.classList.toggle('vs-set-lit', n % 2 === 0); if (++n > 10) { clearInterval(node.blinking); node.classList.remove('vs-set-lit'); } }, 300);
}
