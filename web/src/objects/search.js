// Object search: the box over the object list and its list of 380 x 400 (06 §1.1, Search.cpp:826). Role F.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { el, focus, newId, popup, textInput } from '../ui/index.js';

/** Every row of the tree as "Plate 1:Benchy:Generic-Cube": [{ id, text }] */
export const paths = (nodes, above = '') => nodes.flatMap((n) => { const text = above ? `${above}:${n.label}` : n.label; return [{ id: n.id, text }, ...paths(n.children ?? [], text)]; });
/** The rows with the words, upper and lower case alike; hits: [from, to] of each place. */
export function matches(rows, words) {
  const w = words.toLowerCase();
  if (!w) return rows.map((r) => ({ ...r, hits: [] }));
  return rows.flatMap((r) => { const low = r.text.toLowerCase(), hits = []; for (let i = low.indexOf(w); i >= 0; i = low.indexOf(w, i + w.length)) hits.push([i, i + w.length]); return hits.length ? [{ ...r, hits }] : []; });
}

/** nodes(): the rows of the tree; onPick(id): one was chosen. */
export function mount(host, { nodes, onPick }) {
  let open = null, list = null, at = -1;
  const id = newId('found'), hint = () => tr('Search plate, object and part.');
  const box = textInput({ icon: 'search', placeholder: hint(), width: '100%', height: 35, className: 'vs-obj-search', 'aria-label': hint(), role: 'combobox', 'aria-expanded': 'false', 'aria-controls': id, autocomplete: 'off', 'data-control': 'object-search', onInput: () => draw() });
  host.append(box);
  const bold = ({ text, hits }) => { const out = []; let from = 0; for (const [a, b] of hits) { out.push(text.slice(from, a), el('b', {}, text.slice(a, b))); from = b; } return [...out, text.slice(from)]; };
  const mark = (n) => { const all = list?.querySelectorAll('[role=option]') ?? []; at = Math.max(-1, Math.min(n, all.length - 1)); all.forEach((r, i) => r.setAttribute('aria-selected', String(i === at))); all[at]?.scrollIntoView({ block: 'nearest' }); if (all[at]) box.input.setAttribute('aria-activedescendant', all[at].id); else box.input.removeAttribute('aria-activedescendant'); };
  const pick = (row) => { close(); onPick(row); };
  function close() { open?.close(); }
  function draw() {
    if (!open) show();
    list?.replaceChildren(...matches(paths(nodes()), box.input.value).map((r, i) => el('div', { role: 'option', id: `${id}-${i}`, 'aria-selected': 'false', title: r.text, onclick: () => pick(r.id) }, bold(r))));
    mark(-1);
  }
  function show() {
    if (open) return;
    list = el('div', { class: 'vs-obj-found', role: 'listbox', id, 'aria-label': hint() });
    list.addEventListener('pointerdown', (e) => e.preventDefault()); // the field keeps the focus
    open = popup(list, { below: box, gap: 0, keep: box, sheet: false, onClose: () => { open = null; list = null; box.input.setAttribute('aria-expanded', 'false'); box.input.value = ''; } });
    box.input.setAttribute('aria-expanded', 'true');
  }
  for (const event of ['focus', 'click']) box.input.addEventListener(event, () => { if (!open) { show(); draw(); } }); // a click opens it again after Esc
  box.input.addEventListener('blur', () => close());
  box.input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') mark(at + 1); else if (e.key === 'ArrowUp') mark(at - 1); else if (e.key === 'Enter') { list?.children[Math.max(0, at)]?.click(); box.input.blur(); } else return;
    e.preventDefault(); e.stopPropagation();
  });
  define({ id: 'search.objects', enabled: () => S.scope === 'objects' && (S.tab === 'prepare' || S.tab === 'preview'), run: () => { focus(box.input); box.input.select(); } });
  return { words: () => { box.input.placeholder = hint(); } };
}
