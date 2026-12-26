// Which printers and filaments the lists offer: pages 24 and 23 of the setup wizard (02 §11). Clicking a model ticks it.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { dataUrl } from '../core/engine.js';
import { changePrinter, filamentsOffered, install, offerFilaments, offered } from '../core/presets.js';
import * as createPrinter from '../dialogs/create-printer.js';
import { ask, button, checkBox, el, multiSwitch, narrow, openDialog, textInput } from '../ui/index.js';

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

let open = null;
export async function choosePrinters() {
  if (open || !S.printers.length) return;
  const key = (p) => `${p.vendor}/${p.model}`, ticked = new Set(Object.keys(S.installed)), body = el('div', { class: 'vs-side-models' }), makers = el('div', { class: 'vs-side-makers', hidden: true });
  const blocks = () => {
    const list = vendorsOf(offered(), search.value);
    body.replaceChildren(...list.map(({ id, title, models }) => {
      const count = el('span', { class: 'vs-side-of' }), all = checkBox({ name: t('sdAllOf', { n: title }), onChange: (on) => { for (const p of models) if (on) ticked.add(key(p)); else ticked.delete(key(p)); for (const c of cards) c.show(); tell(); } });
      const tell = () => { const n = models.filter((p) => ticked.has(key(p))).length; count.textContent = `${n} / ${models.length}`; all.checked = n === models.length; all.half = n > 0 && n < models.length; };
      const cards = models.map((p) => {
        const card = el('button', { type: 'button', class: 'vs-side-model', 'aria-pressed': 'false', 'data-model': p.model, onclick: () => { const k = key(p); if (!ticked.delete(k)) ticked.add(k); card.show(); tell(); } },
          el('img', { src: p.cover ? dataUrl(`data/${p.cover}`) : 'data/images/printer_placeholder.png', alt: '', loading: 'lazy' }), el('span', {}, modelName(p)));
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
  blocks();
  open = openDialog({ title: '', body: content, padding: false, width: 818, height: 590, className: 'vs-side-choosedialog', left: 1, primary: 'confirm', focus: narrow() ? opener : body.querySelector('[aria-pressed="true"]') ?? search.input,
    buttons: [{ id: 'create', label: tr('Create'), onClick: () => { createPrinter.open(); return false; } }, { id: 'confirm', label: t('sdAccept'), onClick: () => { if (ticked.size) return true; ask({ icon: 'error', title: tr('Error'), text: t('sdOnePrinter') }); return false; } }, 'cancel'] });
  open.box.setAttribute('aria-label', t('sdPrinters')); open.box.removeAttribute('aria-labelledby');
  body.querySelector('[aria-pressed="true"]')?.scrollIntoView({ block: 'center' });
  const off = on('printer', () => open?.close('done')); // it came another way, with a project for example
  const result = await open.closed;
  open = null; off();
  if (result !== 'confirm') return false;
  const all = offered().filter((p) => ticked.has(key(p))), added = all.filter((p) => !S.installed[key(p)]);
  // The program goes to a new printer, and away from one that is not offered any more (GUI_App::run_wizard). Until that is done, which a
  // question about changed settings can stop, the printer in use stays in the list.
  const now = S.printer && key(S.printer), gone = !now || !ticked.has(now), kept = Object.fromEntries(all.map((p) => [key(p), S.installed[key(p)] ?? p.variants.map((v) => v.nozzle)]));
  install(gone && now ? { ...kept, [now]: S.installed[now] ?? [] } : kept);
  if (!added.length && !gone) return;
  const next = added[0] ?? all[0];
  if (await changePrinter({ vendor: next.vendor, model: next.model }) && gone && now) install(Object.fromEntries(Object.entries(S.installed).filter(([k]) => k !== now)));
}

/** Filaments of this printer by type and maker; the ticked ones are in the lists of the slots. */
export async function chooseFilaments() {
  if (open || !S.printerReady) return;
  const choice = filamentsOffered(), known = new Map(S.presets.filament.filter((p) => choice.has(p.alias)).map((p) => [p.alias, p])), rows = [...known.values()].sort((a, b) => a.alias.localeCompare(b.alias));
  const uniq = (get) => [...new Set(rows.map(get))].filter(Boolean).sort((a, b) => a.localeCompare(b));
  const picked = { type: new Set(uniq((p) => p.type)), vendor: new Set(uniq((p) => p.vendor)) };
  const count = el('span', { class: 'vs-side-of' }), list = el('div', { class: 'vs-side-spools' }), find = textInput({ icon: 'search', placeholder: tr('Search'), label: tr('Search'), width: 190, onInput: () => draw(), 'data-enter': '' });
  const seen = () => { const q = find.value.trim().toLowerCase(); return rows.filter((p) => picked.type.has(p.type) && picked.vendor.has(p.vendor) && p.alias.toLowerCase().includes(q)); };
  const tell = () => { count.textContent = `${rows.filter((p) => choice.get(p.alias)).length} / ${rows.length}`; };
  const draw = () => { const now = seen(); list.replaceChildren(...now.map((p) => checkBox({ label: p.alias, checked: choice.get(p.alias), onChange: (on) => { choice.set(p.alias, on); tell(); } })), ...(now.length ? [] : [el('p', { class: 'vs-side-nothing' }, t('sdNone'))])); tell(); };
  const column = (title, kind) => {
    const values = uniq((p) => p[kind]), boxes = values.map((v) => checkBox({ label: v, checked: true, onChange: (on) => { if (on) picked[kind].add(v); else picked[kind].delete(v); sum(); draw(); } }));
    const all = checkBox({ label: t('sdAll'), checked: true, onChange: (on) => { for (const [i, b] of boxes.entries()) { b.checked = on; if (on) picked[kind].add(values[i]); else picked[kind].delete(values[i]); } draw(); } });
    const sum = () => { all.checked = picked[kind].size === values.length; all.half = picked[kind].size > 0 && !all.checked; };
    return el('div', { class: 'vs-side-column', role: 'group', 'aria-label': title }, el('header', {}, title), el('div', {}, all, boxes));
  };
  const set = (on) => { for (const p of seen()) choice.set(p.alias, on); draw(); };
  const content = el('div', { class: 'vs-side-choose' }, el('div', { class: 'vs-side-choosehead' }, el('span', { class: 'vs-side-choosetitle' }, t('sdFilaments'))),
    el('div', { class: 'vs-side-browser' }, column(t('sdType'), 'type'), column(t('sdVendor'), 'vendor'),
      el('div', { class: 'vs-side-column vs-side-wide' }, el('header', {}, find, count, el('span', { class: 'vs-stretch' }), button({ label: t('sdAll'), style: 'confirm', onClick: () => set(true) }), button({ label: t('sdClear'), onClick: () => set(false) })), list)));
  draw();
  open = openDialog({ title: '', body: content, padding: false, width: 818, height: 590, className: 'vs-side-choosedialog', primary: 'confirm', focus: find.input,
    buttons: [{ id: 'confirm', label: t('sdAccept'), onClick: () => { if ([...choice.values()].some(Boolean)) return true; ask({ icon: 'error', title: tr('Error'), text: t('sdOneFilament') }); return false; } }, 'cancel'] });
  open.box.setAttribute('aria-label', t('sdFilaments')); open.box.removeAttribute('aria-labelledby');
  const result = await open.closed;
  open = null;
  if (result === 'confirm') offerFilaments(choice);
}
