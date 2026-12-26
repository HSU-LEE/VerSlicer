// Material settings and Printer settings as windows 750 x 600 (03 §1). No OK button: every change is made at once.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { emit } from '../core/bus.js';
import { settled } from '../core/queue.js';
import { el, openDialog } from '../ui/index.js';
import { mountPages } from './pages.js';
import { mountPresetBar } from './preset-bar.js';
import { mayLeaveFilament } from './temperature.js';

let open = null;
/** scope: 'filament' or 'printer'; page: its English name, 'Cooling'; locked: only this preset. Resolves when the window is closed. */
export async function openWindow(scope, page, { locked = false } = {}) {
  if (!S.printerReady) { emit('needPrinter', {}); return; }
  if (open) { if (open.scope === scope) { if (page) open.pages.show(page); return; } open.handle.close('done'); }
  const body = el('div', { class: `vs-set-window vs-set-window-${scope}` });
  let left = false, leaving = false;
  const handle = openDialog({ title: tr(scope === 'filament' ? 'Material settings' : 'Printer settings'), body, padding: false, resizable: true, width: 748, height: 576, className: 'vs-dlg-settings', focus: body,
    canClose: (result) => {
      if (left || scope !== 'filament' || result === 'done') return true;
      document.activeElement?.blur?.(); // hands over what is typed
      if (!leaving) { leaving = true; settled().then(mayLeaveFilament).then((ok) => { leaving = false; if (ok) { left = true; handle.close(result); } }); }
      return false;
    } });
  const bar = mountPresetBar(body, scope, { locked }), pages = mountPages(body, { tab: scope, page });
  open = { scope, handle, pages };
  await handle.closed;
  if (open?.handle === handle) open = null; // another window can have taken its place
  bar.close(); pages.close();
}
