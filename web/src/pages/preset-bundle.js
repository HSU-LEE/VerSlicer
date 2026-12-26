// Preset Bundle (PresetBundleDialog.cpp, resources/web/dialog/PresetBundleDialog; PLAN 10.2): the bundles above, what is in the chosen one
// below. Subscribed bundles and their updates come from an account (N4), so there are only those imported from files.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { on } from '../core/bus.js';
import { readBundles, removeBundle } from '../core/own-presets.js';
import { friendly } from '../core/queue.js';
import { ask, button, contextMenu, el, openDialog } from '../ui/index.js';

let handle = null;
export async function open() {
  if (handle) return;
  let list = [], chosen = null;
  const top = el('div', { class: 'vs-page-bundlerows', role: 'listbox', 'aria-label': tr('Preset Bundle') }), bottom = el('div', { class: 'vs-page-bundlerows', role: 'list' });
  const table = (names, kind, rows) => el('section', { class: `vs-page-bundles ${kind}` }, el('header', {}, names.map((n) => el('span', {}, n))), rows);
  const drop = async (id) => { if (await ask({ title: t('pgBundleDelete'), text: t('pgBundleAsk'), buttons: ['yes', 'no'] }) === 'yes') try { await removeBundle(id); } catch (e) { ask({ icon: 'error', title: tr('Error'), text: friendly(e) }); } };
  const pick = (id, take) => { chosen = id; show(); if (take) top.querySelector('[aria-selected="true"]')?.focus(); };
  function show() {
    const had = top.contains(document.activeElement);
    if (!list.some((b) => b.id === chosen)) chosen = list[0]?.id ?? null;
    top.replaceChildren(...(list.length ? list.map((b) => {
      const row = el('div', { role: 'option', tabindex: b.id === chosen ? '0' : '-1', 'aria-selected': String(b.id === chosen), 'data-bundle': b.id, onclick: () => pick(b.id, true) }, [b.name, t('pgBundleLocal'), b.version ?? '', ''].map((v) => el('span', { title: v }, v)));
      contextMenu(row, () => { pick(b.id); return [{ label: t('pgBundleDelete'), enabled: !S.busy && S.phase !== 'slicing', run: () => drop(b.id) }]; });
      return row;
    }) : [el('p', {}, t('pgBundleNone'))]));
    const b = list.find((x) => x.id === chosen);
    bottom.replaceChildren(...[['Printer', b?.printers], ['Filament', b?.filaments], ['Process', b?.presets]].flatMap(([type, names = []]) => names.map((n) => el('div', { role: 'listitem' }, el('span', { title: n }, n), el('span', {}, tr(type))))));
    if (had) (top.querySelector('[aria-selected="true"]') ?? handle.box).focus(); // a bundle that is gone takes no focus along
  }
  top.addEventListener('keydown', (e) => {
    const at = list.findIndex((b) => b.id === chosen), to = { ArrowUp: at - 1, ArrowDown: at + 1, Home: 0, End: list.length - 1 }[e.key];
    if (to !== undefined) { e.preventDefault(); if (list[to]) pick(list[to].id, true); } else if (e.key === 'Delete' && chosen) { e.preventDefault(); drop(chosen); }
  });
  const read = async () => { list = await readBundles(); show(); };
  try { await read(); } catch (e) { ask({ icon: 'error', title: tr('Error'), text: friendly(e) }); return; }
  handle = openDialog({ title: tr('Preset Bundle'), padding: false, width: 818, height: 590, className: 'vs-page-bundle', buttons: [{ id: 'close', label: tr('Close'), style: 'regular' }],
    body: [button({ label: tr('Refresh'), type: 'choice', style: 'confirm', onClick: read }), table([tr('Name'), tr('Type'), tr('Version'), tr('Update')], 'vs-page-four', top), table([tr('Name'), tr('Type')], 'vs-page-two', bottom)] });
  const off = on('job', ({ what }) => { if (what.includes('presets')) read().catch(console.error); });
  await handle.closed;
  handle = null; off();
}
define({ id: 'file.preset_bundle', enabled: () => S.printerReady && S.phase !== 'slicing', run: () => { open(); return true; } });
