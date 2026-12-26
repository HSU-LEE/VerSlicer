// "Set ..." of Compatible printers and Compatible process profiles: a list to tick (03 §11.8). The program's window has no title.
import { S } from '../state.js';
import { checkBox, el, openDialog } from '../ui/index.js';

/** scope: 'printer' or 'print'; chosen: names. Answers the new names, or null. */
export async function choosePresets(scope, chosen) {
  const names = [...new Set([...S.presets[scope].map((p) => p.name), ...chosen])].sort((a, b) => a.localeCompare(b)), picked = new Set(chosen);
  const list = el('div', { class: 'vs-set-ticks', role: 'group' }, names.map((name) => checkBox({ label: name, checked: picked.has(name), onChange: (on) => (on ? picked.add(name) : picked.delete(name)) })));
  const dialog = openDialog({ body: list, buttons: ['ok', 'cancel'], width: 300, className: 'vs-dlg-ticks' });
  list.addEventListener('keydown', (e) => {
    const all = [...list.querySelectorAll('input')], i = all.indexOf(document.activeElement), next = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
    if (all[next]) { e.preventDefault(); all[next].focus(); }
  });
  return await dialog.closed === 'ok' ? names.filter((n) => picked.has(n)) : null;
}
