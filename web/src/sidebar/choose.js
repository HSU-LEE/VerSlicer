// Which printers and filaments the lists offer: pages 24 and 23 of the setup wizard (02 §11). Clicking a model ticks it.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { emit, on } from '../core/bus.js';
import { dataUrl } from '../core/engine.js';
import { changePrinter, defaultFilaments, filamentCatalogue, filamentGroups, install, offerFilaments, offered } from '../core/presets.js';
import { friendly } from '../core/queue.js';
import * as createFilament from '../dialogs/create-filament.js';
import * as createPrinter from '../dialogs/create-printer.js';
import { ask, button, checkBox, dropDown, el, iconButton, multiSwitch, narrow, openDialog, textInput } from '../ui/index.js';

const TITLES = { BBL: 'Bambu Lab', Custom: 'Custom Printer' };
/** As the page of the program writes them: without the maker's name in front. */
export const modelName = (p) => {
  const maker = p.vendor === 'BBL' ? 'Bambu Lab' : p.vendor;
  return (p.model.toLowerCase().startsWith(`${maker.toLowerCase()} `) ? p.model.slice(maker.length) : p.model).trim() || p.model;
};
/** The makers in the order of the page: Custom first, then by name; only models that have every word. */
export function vendorsOf(printers, query = '') {
  const words = query.toLowerCase().match(/\S+/g) ?? [], by = new Map();
  for (const p of [...printers].sort((a, b) => a.vendor.localeCompare(b.vendor))) if (words.every((w) => `${p.model}\0${p.vendor}`.toLowerCase().includes(w))) by.set(p.vendor, [...by.get(p.vendor) ?? [], p]);
  return [...by].sort(([a], [b]) => Number(b === 'Custom') - Number(a === 'Custom')).map(([id, models]) => ({ id, title: TITLES[id] ?? id, models }));
}

/** Pages 21 and 24, their content: { node, focus, shown() once it is in the page, ready() asks for a printer when none is ticked,
 *  apply() → false when the visitor stayed with the old printer }. pages/wizard.js has it too. */
export function printersPage() {
  const key = (p) => `${p.vendor}/${p.model}`, ticked = new Set(Object.keys(S.installed)), body = el('div', { class: 'vs-side-models' }), makers = el('div', { class: 'vs-side-makers', hidden: true });
  // The "?" of a card tells its nozzles; a finger that touches it does not tick the card.
  const mark = (p) => { const sizes = p.variants.map((v) => v.nozzle).join(' · '), node = el('span', { class: 'vs-side-ask', 'aria-label': `${tr('Nozzle')} ${sizes}` }, '?'), about = el('span', { class: 'vs-side-about', 'aria-hidden': 'true' }, el('b', {}, tr('Nozzle')), sizes); node.addEventListener('click', (e) => e.stopPropagation()); return [node, about]; };
  const blocks = () => {
    const list = vendorsOf(offered(), search.value);
    body.replaceChildren(...list.map(({ id, title, models }) => {
      const count = el('span', { class: 'vs-side-of' }), all = checkBox({ name: t('sdAllOf', { n: title }), onChange: (on) => { for (const p of models) if (on) ticked.add(key(p)); else ticked.delete(key(p)); for (const c of cards) c.show(); tell(); } });
      const tell = () => { const n = models.filter((p) => ticked.has(key(p))).length; count.textContent = `${n} / ${models.length}`; all.checked = n === models.length; all.half = n > 0 && n < models.length; };
      const cards = models.map((p) => {
        const card = el('button', { type: 'button', class: 'vs-side-model', 'aria-pressed': 'false', 'data-model': p.model, onclick: () => { const k = key(p); if (!ticked.delete(k)) ticked.add(k); card.show(); tell(); } },
          el('img', { src: p.cover ? dataUrl(`data/${p.cover}`) : 'data/images/printer_placeholder.png', alt: '', loading: 'lazy' }), el('span', {}, modelName(p)), mark(p));
        card.show = () => card.setAttribute('aria-pressed', String(ticked.has(key(p))));
        card.show();
        return card;
      });
      tell();
      return el('section', { 'data-vendor': id }, el('header', {}, el('strong', {}, title), count, all), el('div', { class: 'vs-side-area' }, cards));
    }), ...(list.length ? [] : [el('p', { class: 'vs-side-nothing' }, t('sdNone'))]));
    makers.replaceChildren(el('strong', {}, t('sdVendors')), ...list.map(({ id, title }) => el('button', { type: 'button', onclick: () => { side(false); body.querySelector(`[data-vendor="${CSS.escape(id)}"]`)?.scrollIntoView({ block: 'start' }); } }, title)));
  };
  const side = (on) => { makers.hidden = !on; opener.setAttribute('aria-expanded', String(on)); };
  const opener = el('button', { type: 'button', class: 'vs-side-square vs-side-list', 'aria-label': t('sdVendors'), 'aria-expanded': 'false', onclick: () => side(makers.hidden) });
  const search = textInput({ icon: 'search', placeholder: `${tr('Search')}...`, label: tr('Search'), width: '100%', onInput: blocks, 'data-enter': '' });
  const looks = multiSwitch({ value: 'cover', label: '', className: 'vs-side-looks', items: [['list', 'sdList'], ['compact', 'sdSmall'], ['cover', 'sdLarge']].map(([value, title]) => ({ value, label: '', title: t(title) })), onChange: (v) => { body.dataset.look = v; } });
  [...looks.children].forEach((b, i) => { b.classList.add(`vs-side-look${i}`); b.setAttribute('aria-label', t(['sdList', 'sdSmall', 'sdLarge'][i])); });
  body.dataset.look = 'cover';
  const head = el('div', { class: 'vs-side-choosehead' }, opener, el('div', { class: 'vs-side-find' }, search), el('span', { class: 'vs-side-choosetitle' }, t('sdPrinters')), looks);
  const content = el('div', { class: 'vs-side-choose' }, head, body, makers);
  content.addEventListener('pointerdown', (e) => { if (!makers.hidden && !makers.contains(e.target) && !opener.contains(e.target)) side(false); });
  // Typing goes to the search from anywhere; empty, it folds up again when the list is scrolled.
  content.addEventListener('keydown', (e) => { if (e.key.length === 1 && e.key !== ' ' && !e.ctrlKey && !e.metaKey && !e.altKey && e.target !== search.input) search.input.focus(); });
  body.addEventListener('wheel', () => { if (document.activeElement === search.input && !search.value) search.input.blur(); }, { passive: true });
  blocks();
  const ready = () => { if (ticked.size) return true; ask({ icon: 'error', title: tr('Error'), text: t('sdOnePrinter') }); return false; };
  return { node: content, focus: narrow() ? opener : body.querySelector('[aria-pressed="true"]') ?? search.input, shown: () => body.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'center' }), ready, apply: () => applyPrinters(ticked, key) };
}
async function applyPrinters(ticked, key) {
  const all = offered().filter((p) => ticked.has(key(p))), added = all.filter((p) => !S.installed[key(p)]);
  // The program goes to a new printer, and away from one that is not offered any more (GUI_App::run_wizard). Until that is done, which a
  // question about changed settings can stop, the printer in use stays in the list.
  const now = S.printer && key(S.printer), gone = !now || !ticked.has(now), kept = Object.fromEntries(all.map((p) => [key(p), S.installed[key(p)] ?? p.variants.map((v) => v.nozzle)]));
  install(gone && now ? { ...kept, [now]: S.installed[now] ?? [] } : kept);
  if (!added.length && !gone) return;
  const next = added[0] ?? all[0];
  if (await changePrinter({ vendor: next.vendor, model: next.model }) && gone && now) install(Object.fromEntries(Object.entries(S.installed).filter(([k]) => k !== now)));
}

let open = null;
export async function choosePrinters() {
  if (open || !S.printers.length) return;
  const page = printersPage();
  open = openDialog({ title: '', body: page.node, padding: false, width: 818, height: 590, className: 'vs-side-choosedialog', left: 1, primary: 'confirm', focus: page.focus,
    buttons: [{ id: 'create', label: tr('Create'), onClick: () => { createPrinter.open(); return false; } }, { id: 'confirm', label: t('sdAccept'), onClick: page.ready }, 'cancel'] });
  open.box.setAttribute('aria-label', t('sdPrinters')); open.box.removeAttribute('aria-labelledby');
  page.shown();
  const off = on('printer', () => open?.close('done')); // it came another way, with a project for example
  const result = await open.closed;
  open = null; off();
  return result === 'confirm' ? page.apply() : false;
}

const PRIORITY = ['pla', 'abs', 'pet', 'tpu', 'pc'];
/** The types in the order of the page: these five first, the others as they come. */
export const typesOf = (rows) => { const all = [...new Set(rows.map((r) => r.type))], place = (t) => { const i = PRIORITY.indexOf(t.toLowerCase()); return i < 0 ? PRIORITY.length : i; }; return all.sort((a, b) => place(a) - place(b)); };
/** The visitor's own filaments, for the second page: [{ id, name }] by name (WebGuideDialog.cpp update_custom_filaments) */
export const ownFilaments = () => [...filamentGroups()].filter(([, list]) => list.some((p) => !p.inherits)).map(([id, list]) => ({ id, name: list.find((p) => !p.inherits).name.split(' @')[0] })).sort((a, b) => (a.name < b.name ? -1 : 1));

/** Filaments of all ticked printers by printer, type and maker; the ticked ones are in the lists of the slots. */
export async function chooseFilaments({ own = false } = {}) {
  if (open || !S.printerReady) return;
  open = {}; // reading the lists of another maker can take a moment
  let page;
  try { page = filamentsPage(await filamentCatalogue(), { own, leave: (next) => { open.close('done'); next(); } }); } catch (e) { open = null; emit('notice', { level: 'error', text: friendly(e) }); return; }
  open = openDialog({ title: '', body: page.node, padding: false, width: 818, height: 577, className: 'vs-side-choosedialog', primary: 'confirm', focus: page.focus,
    buttons: [{ id: 'confirm', label: t('sdAccept'), onClick: page.ready }, 'cancel'] });
  open.box.setAttribute('aria-label', t('sdFilaments')); open.box.removeAttribute('aria-labelledby');
  const off = on('job', ({ what }) => { if (what.includes('presets')) page.drawMine(); });
  const result = await open.closed;
  open = null; off();
  if (result === 'confirm') page.apply();
}
/** Pages 22 and 23, their content: { node, focus, ready() asks when nothing is ticked, apply(), drawMine() }. leave(next): page 23 goes to the
 *  window of an own filament, which the program closes it for; without it, on page 22, there are no own ones. */
export function filamentsPage({ printers, rows }, { own = false, leave } = {}) {
  const vendors = [...new Set(rows.map((r) => r.vendor))], types = typesOf(rows);
  const picked = { printer: new Set(printers), type: new Set(types), vendor: new Set(vendors) }, count = el('span', { class: 'vs-side-of', role: 'status' }), list = el('div', { class: 'vs-side-spools' }), empty = () => el('p', { class: 'vs-side-nothing' }, t('sdNoItems'));
  /** Hidden by the columns, or by the filter. */
  const fits = (r) => picked.type.has(r.type) && picked.vendor.has(r.vendor) && (!r.models || [...picked.printer].some((m) => r.models.has(m)));
  const passes = (r) => { const q = find.value.trim().toLowerCase(); return q === '::checked' ? r.on : q === '::unchecked' ? !r.on : r.name.toLowerCase().includes(q); };
  const tell = () => { const n = shown.length; count.textContent = `${rows.filter((r) => r.on).length} / ${rows.length}${n < rows.length ? ` [${n}]` : ''}`; mode.textContent = t(find.value.trim() ? 'sdFiltered' : 'sdVisible'); };
  let shown = [];
  const draw = () => { shown = rows.filter((r) => fits(r) && passes(r)); list.replaceChildren(...(shown.length ? shown.map((r) => checkBox({ label: r.name, checked: r.on, title: r.name, onChange: (on) => { r.on = on; tell(); } })) : [empty()])); tell(); };
  const search = (label, onInput, className = '') => textInput({ icon: className ? undefined : 'search', placeholder: label, label, width: '100%', height: 30, type: 'search', className: `vs-side-seek ${className}`.trim(), onInput, 'data-enter': '' });
  const column = (label, kind, values) => {
    const boxes = values.map((v) => checkBox({ label: v, checked: true, title: v, onChange: (on) => { if (on) picked[kind].add(v); else picked[kind].delete(v); whole.checked = picked[kind].size === values.length; draw(); } }));
    const whole = checkBox({ label: t('sdAll'), checked: true, onChange: (on) => { for (const [i, b] of boxes.entries()) { b.checked = on; if (on) picked[kind].add(values[i]); else picked[kind].delete(values[i]); } draw(); } }), none = empty();
    none.hidden = values.length > 0;
    const seek = search(label, (text) => { let n = 0; for (const [i, b] of boxes.entries()) { b.hidden = !values[i].toLowerCase().includes(text.trim().toLowerCase()); if (!b.hidden) n++; } whole.hidden = !n; none.hidden = n > 0; });
    return el('div', { class: 'vs-side-column', role: 'group', 'aria-label': label }, el('header', {}, seek), el('div', {}, whole, boxes, none));
  };
  const find = search(t('sdFilter'), () => draw(), 'vs-side-filter'), mode = el('span', { class: 'vs-side-mode' }), set = (on) => { for (const r of shown) r.on = on; draw(); };
  const only = button({ label: '', icon: 'drop_down', iconSize: 16, className: 'vs-side-only', 'aria-label': t('sdOnly'), 'aria-haspopup': 'listbox', onClick: () => dropDown({ anchor: only, label: t('sdOnly'), items: [{ value: '::checked', label: t('sdChecked') }, { value: '::unchecked', label: t('sdUnchecked') }], onPick: ({ value }) => { find.value = value; draw(); find.input.focus(); } }) });
  const small = (label, style, onClick) => button({ label, style, type: 'window', onClick });
  const system = el('div', { class: 'vs-side-browser', id: 'vs-side-system', role: 'tabpanel' }, column(tr('Printer'), 'printer', printers), column(t('sdType'), 'type', types), column(t('sdVendor'), 'vendor', vendors),
    el('div', { class: 'vs-side-column vs-side-wide' }, el('header', {}, find, only, count, el('span', { class: 'vs-stretch' }), mode, small(t('sdAll'), 'confirm', () => set(true)), small(t('sdClear'), 'regular', () => set(false))), list));
  const mine = el('div', { class: 'vs-side-mine' }), custom = el('div', { class: 'vs-side-custom', id: 'vs-side-custom', role: 'tabpanel' }, small(t('sdNew'), 'confirm', () => leave(() => createFilament.open())), mine);
  const drawMine = () => mine.replaceChildren(...ownFilaments().map((f) => el('div', { class: 'vs-side-own' }, el('span', { title: f.name }, f.name), iconButton({ icon: 'edit', size: 20, name: `${tr('Edit')} ${f.name}`, onClick: () => leave(() => createFilament.edit(f.id)) }))));
  drawMine();
  const pages = { system, custom }, tab = (id, label) => el('button', { type: 'button', role: 'tab', 'aria-controls': `vs-side-${id}`, 'data-tab': id, onclick: () => show(id) }, label), tabs = el('div', { class: 'vs-side-choosetabs', role: 'tablist' }, tab('system', t('sdSystem')), tab('custom', t('sdCustom')));
  const show = (id) => { for (const [key, page] of Object.entries(pages)) page.hidden = key !== id; for (const b of tabs.children) { b.setAttribute('aria-selected', String(b.dataset.tab === id)); b.tabIndex = b.dataset.tab === id ? 0 : -1; } };
  tabs.addEventListener('keydown', (e) => { if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return; e.preventDefault(); const other = [...tabs.children].find((b) => b.tabIndex < 0); other.click(); other.focus(); });
  show(own ? 'custom' : 'system');
  draw();
  const usual = async () => { if (await ask({ icon: 'error', title: tr('Error'), text: `${t('sdOneFilament')}\n${t('sdDefault')}`, buttons: ['yes', 'no'] }) === 'yes') { defaultFilaments(rows); draw(); } };
  const head = leave ? [tabs] : [el('div', { class: 'vs-side-choosehead' }, el('span', { class: 'vs-side-choosetitle' }, t('sdFilaments')))];
  return { node: el('div', { class: 'vs-side-choose vs-side-choosing' }, head, system, leave ? custom : null), focus: leave ? tabs.querySelector('[aria-selected="true"]') : null, drawMine,
    ready: () => { if (rows.some((r) => r.on)) return true; usual(); return false; }, apply: () => offerFilaments(new Map(rows.map((r) => [r.name, r.on]))) };
}
