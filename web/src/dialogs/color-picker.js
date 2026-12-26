// Filament colour: the maker's own colours with their names, or any other one (02 §6.2.1, FilamentPickerDialog.cpp).
import { lang, tr } from '../i18n.js';
import { profileValue } from '../core/presets.js';
import { button, colorField, el, narrow, openDialog, pickColor } from '../ui/index.js';

const same = (a, b) => a.length === b.length && [...a].map((c) => c.toUpperCase()).sort().join() === [...b].map((c) => c.toUpperCase()).sort().join();
/** sidebar/filament-colors.json: filament_id -> [code, 0 one colour | 1 several | 2 gradient, colours, Korean, English], in the program's order. */
export const officialColours = (all, id) => (all[id] ?? []).map(([code, type, colors, ko, en]) => ({ code, gradient: type === 2, colors, name: [ko, en] }));

/** → { colors, gradient }, null when it was cancelled, undefined when nobody knows official colours of this filament. */
export async function open({ name, colors, gradient }) {
  const id = profileValue('filament', name, 'filament_id'), list = officialColours((await import('../sidebar/filament-colors.json')).default, id);
  if (!list.length) return undefined;
  let now = { colors, gradient };
  const demo = el('span', { class: 'vs-side-demo' }), title = el('strong', {}), kind = el('span', { class: 'vs-side-kind' }, name.replace(/\s*@.*$/, ''));
  const draw = () => {
    const known = list.find((c) => same(c.colors, now.colors));
    demo.replaceChildren(colorField({ ...now, width: 50, height: 50 }));
    title.textContent = known ? `${known.name[lang.index]} (${known.code})` : now.colors.length > 1 ? tr('Multiple Color') : now.colors[0] ?? tr('Null Color');
    for (const [i, b] of [...grid.children].entries()) b.setAttribute('aria-pressed', String(list[i] === known));
  };
  const grid = el('div', { class: 'vs-side-official' }, list.map((c) => el('button', { type: 'button', 'aria-pressed': 'false', 'aria-label': c.name[lang.index], title: c.name[lang.index], onclick: () => { now = { colors: c.colors, gradient: c.gradient }; draw(); } }, colorField({ colors: c.colors, gradient: c.gradient, width: 24, height: 24 }))));
  const more = button({ label: `+ ${tr('More Colors')}`, type: 'expanded', onClick: async () => { const c = await pickColor(now.colors[0], { near: more }); if (c) { now = { colors: [c], gradient: false }; draw(); } } });
  const dialog = openDialog({ title: '', className: 'vs-side-picker', padding: false, buttons: ['ok', 'cancel'], primary: 'ok', focus: grid.children[0], body: el('div', { class: 'vs-side-pick' },
    el('div', { class: 'vs-side-picked' }, demo, el('div', {}, el('span', { class: 'vs-side-named' }, title), kind)), el('div', { class: 'vs-line' }, el('span', { class: 'vs-side-kind' }, tr('Official Filament'))), grid, more) });
  dialog.box.setAttribute('aria-label', tr('Select Filament')); dialog.box.removeAttribute('aria-labelledby');
  draw();
  grid.querySelector('[aria-pressed="true"]')?.focus();
  if (!narrow()) { // 10 px beside the sidebar, 80 px under its top
    const r = document.getElementById('sidebar').getBoundingClientRect(), h = dialog.box.offsetHeight;
    Object.assign(dialog.box.style, { position: 'fixed', left: `${Math.min(r.right + 10, innerWidth - dialog.box.offsetWidth - 4)}px`, top: `${Math.max(4, Math.min(r.top + 80, innerHeight - h - 4))}px` });
  }
  // A click beside it does not close it: it flashes.
  dialog.element.addEventListener('pointerdown', (e) => { if (e.target === dialog.element) dialog.box.animate([{ opacity: 1 }, { opacity: 0.47 }], { duration: 100, iterations: 5, easing: 'steps(2, jump-none)' }); });
  return await dialog.closed === 'ok' ? now : null;
}
