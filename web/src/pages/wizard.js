// Setup wizard (07 §8): welcome, printers, filaments, in one window. The program's pages for the login region, stealth mode and the network
// plug-in have nothing to do here (N4). Printers and filaments are the lists of sidebar/choose.js. The engine may still be loading meanwhile.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { on } from '../core/bus.js';
import { filamentCatalogue } from '../core/presets.js';
import { friendly } from '../core/queue.js';
import { filamentsPage, printersPage } from '../sidebar/choose.js';
import { button, dialogButtons, dialogOpen, el, focus, openDialog } from '../ui/index.js';

const LOGO = 'OrcaSlicer_about.png'; // in quotes alone, or the build does not find it
let window_ = null;
const changed = () => S.printerReady && ['printer', 'print', 'filament'].some((scope) => S.es.dirty[scope].changed.length > 0);

/** first: the first start. Its window has no close box, as in the program; Esc leaves it here, somebody may only want to look around. */
export async function open({ first = false } = {}) {
  if (window_ || !S.printers.length || (first && dialogOpen())) return;
  const body = el('div', { class: 'vs-page-wizard' }), handle = window_ = openDialog({ title: tr('Setup Wizard'), body, padding: false, width: 818, height: 652, className: `vs-page-setup ${first ? 'vs-page-first' : ''}`.trim() });
  let moving = 0; // printers chosen here and still being loaded
  const show = (node, buttons, start) => { body.replaceChildren(node, ...(buttons ? [dialogButtons({ buttons, primary: buttons.at(-1).id, tr, onPick: (id, b) => b.onClick() })] : [])); focus(start ?? body.querySelector('.vs-dialog-buttons .vs-button:last-child') ?? handle.box); };
  const welcome = () => {
    const start = button({ label: t('pgStart'), type: 'choice', style: 'confirm', onClick: printers });
    show(el('div', { class: 'vs-page-welcome' }, el('img', { src: `data/images/${LOGO}`, alt: '', width: 184, height: 184 }), el('h2', {}, t('pgWelcome')), el('p', {}, t('pgWelcomeSub')), start), null, start);
  };
  function printers() {
    const page = printersPage();
    show(page.node, [{ id: 'back', label: t('pgBack'), onClick: welcome }, { id: 'next', onClick: async () => {
      if (!page.ready()) return;
      moving++;
      const done = page.apply().catch(console.error).finally(() => { moving--; }); // the lists of the next page do not need the printer itself
      if (changed()) await done; // it asks what becomes of them
      filaments();
    } }], page.focus);
    page.shown();
  }
  async function filaments() {
    show(el('p', { class: 'vs-page-reading', role: 'status' }, t('pgReading')), [{ id: 'back', label: t('pgBack'), onClick: printers }]);
    let page;
    try { page = filamentsPage(await filamentCatalogue()); } catch (e) { body.firstChild.textContent = friendly(e); return; }
    if (window_ !== handle || !body.querySelector('.vs-page-reading')) return; // closed or gone back meanwhile
    show(page.node, [{ id: 'back', label: t('pgBack'), onClick: printers }, { id: 'finish', label: t('pgFinish'), onClick: () => { if (page.ready()) { page.apply(); handle.close('finish'); } } }]);
  }
  welcome();
  const off = on('printer', () => { if (first && !moving) handle.close(); }); // it came another way, with a project for example
  await handle.closed;
  window_ = null; off();
}
define({ id: 'help.wizard', enabled: () => S.printers.length > 0 && S.phase !== 'slicing' && !S.busy, run: () => { open(); return true; } });
