// The tree of the object list, of Compare presets, of the zip dialog …, and the table with cells.
import { el, props, px, newId, focus, layers } from './el.js';
import { iconNode } from './icons.js';
import { byKeyboard, longPress, popupOpen, tooltip } from './popup.js';

/* A node: { id, label, icon or icons: [...], children: [...], open = true, bold, title, className, selectable = true, rename }
   rename: true, or the text to begin with when it differs from the label */

/** tree({ nodes, … }) → element
 *  columns:  [{ id, width, cell: (node) => element | string | null, hidden, title }] at the right of the name, centred; title makes a header row
 *  name:     the header of the first column            label: for screen readers
 *  multi, selected: [ids], canSelect(ids) → the ids that may stay selected (called before onSelect)
 *  onSelect(ids), onOpen(id, open), onActivate(id) double click or Enter, onRename(id, text) → false keeps the field,
 *  onMenu(ids, { x, y }, id or null), onKey(event, ids) → true when it was used, asked before the tree's own keys
 *  canDrag(id), canDrop(id, onto), onDrop(id, onto): a row can be dragged onto another one; a finger drags only the selected row
 *  tree.nodes = [...]: draws again; what is open, selected, focused and scrolled stays
 *  tree.fill(nodes, columns): both at once, when the old cells could not draw the old rows any more
 *  tree.selected, tree.select(ids, { reveal, quiet = true }), tree.open(id, open), tree.edit(id), tree.current */
export function tree({ nodes = [], columns = [], name, label, multi = false, selected = [], indent = 18, canSelect, onSelect, onOpen, onActivate, onRename, onMenu, onKey, canDrag, canDrop, onDrop, className = '' } = {}) {
  const id = newId('tree'), folded = new Map(), chosen = new Set(selected);
  let list = nodes, rows = [], current = null, anchor = null, editing = null, clickTimer = 0, pressed = false, waiting = false, dragged = false;
  const body = el('div', { class: 'vs-tree-body', role: 'rowgroup' });
  const head = columns.some((c) => c.title) || name ? el('div', { class: 'vs-tree-head', role: 'row' }) : null;
  const node = el('div', { class: `vs-tree ${className}`.trim(), id, role: 'treegrid', tabindex: '0', 'aria-label': label, 'aria-multiselectable': multi ? 'true' : undefined }, head, body);
  const isOpen = (n) => folded.get(n.id) ?? n.open ?? true;
  const place = (rowId) => rows.findIndex((r) => r.node.id === rowId);

  function draw() {
    waiting = pressed; // new rows between press and click would take the click away
    if (editing || pressed) return; // the field would lose what is typed; the next update comes after it
    const shown = columns.filter((c) => !c.hidden), next = [];
    node.style.setProperty('--vs-columns', `minmax(0, 1fr) ${shown.map((c) => (typeof c.width === 'number' ? `${c.width}px` : c.width ?? '30px')).join(' ')}`);
    head?.replaceChildren(el('span', { role: 'columnheader' }, name ?? ''), ...shown.map((c) => el('span', { role: 'columnheader', class: 'vs-tree-cell' }, c.title ?? '')));
    const walk = (some, level, parent) => { for (const n of some) { const open = n.children?.length ? isOpen(n) : null; next.push({ node: n, level, parent, open }); if (open) walk(n.children, level + 1, n.id); } };
    walk(list, 1, null);
    rows = next.map((r, i) => {
      const n = r.node, text = el('span', { class: 'vs-tree-label' }, n.label);
      const main = el('span', { class: 'vs-tree-name', role: 'gridcell', style: { paddingLeft: px((r.level - 1) * indent) } },
        el('span', { class: `vs-tree-fold ${r.open === null ? '' : r.open ? 'vs-open' : 'vs-closed'}`.trim(), 'aria-hidden': 'true' }), n.icons?.map((x) => iconNode(x, 16)) ?? iconNode(n.icon, 16), text);
      const row = el('div', { class: `vs-tree-row ${n.bold ? 'vs-bold' : ''} ${n.className ?? ''}`.replace(/\s+/g, ' ').trim(), role: 'row', id: `${id}-${i}`, 'aria-level': r.level, 'aria-expanded': r.open === null ? undefined : String(r.open), 'aria-selected': String(chosen.has(n.id)), data: { node: n.id } }, main, shown.map((c) => el('span', { class: 'vs-tree-cell', role: 'gridcell', data: { column: c.id } }, c.cell(n))));
      tooltip(main, n.title ?? (() => (text.scrollWidth > text.clientWidth ? text.textContent : '')));
      return { ...r, row, text };
    });
    const top = node.scrollTop;
    body.replaceChildren(...rows.map((r) => r.row));
    node.scrollTop = top;
    if (current !== null && place(current) < 0) current = null;
    mark();
  }
  function mark() {
    for (const r of rows) { r.row.setAttribute('aria-selected', String(chosen.has(r.node.id))); r.row.classList.toggle('vs-current', r.node.id === current); r.row.classList.toggle('vs-tree-loose', Boolean(canDrag) && chosen.size === 1 && chosen.has(r.node.id) && canDrag(r.node.id)); }
    const i = place(current);
    if (i >= 0) node.setAttribute('aria-activedescendant', rows[i].row.id); else node.removeAttribute('aria-activedescendant');
  }
  function set(ids, { quiet = false, reveal = false } = {}) {
    const old = [...chosen].join('\n');
    chosen.clear();
    for (const i of quiet ? ids : canSelect?.(ids) ?? ids) chosen.add(i);
    if (ids.length && !chosen.has(current)) current = [...chosen].at(-1) ?? current;
    if (reveal) for (const i of chosen) unfold(i);
    mark();
    if (reveal) rows[place([...chosen].at(-1))]?.row.scrollIntoView({ block: 'nearest' });
    if (!quiet && [...chosen].join('\n') !== old) onSelect?.([...chosen]);
  }
  function unfold(target) {
    const path = (some) => { for (const n of some) { if (n.id === target) return []; const below = n.children && path(n.children); if (below) return [n, ...below]; } return null; };
    const closed = (path(list) ?? []).filter((n) => !isOpen(n));
    if (closed.length) { for (const n of closed) folded.set(n.id, true); draw(); }
  }
  function fold(target, open) {
    const r = rows[place(target)];
    if (!r || r.open === null || r.open === open) return;
    folded.set(target, open);
    draw();
    onOpen?.(target, open);
  }
  const range = (a, b) => { const [from, to] = [place(a), place(b)].sort((x, y) => x - y); return rows.slice(Math.max(from, 0), to + 1).filter((r) => r.node.selectable !== false).map((r) => r.node.id); };
  function pick(target, e = {}) {
    if (rows[place(target)]?.node.selectable === false) return;
    current = target;
    if (multi && e.shiftKey && anchor !== null && place(anchor) >= 0) set(range(anchor, target));
    else if (multi && (e.ctrlKey || e.metaKey)) { anchor = target; set(chosen.has(target) ? [...chosen].filter((x) => x !== target) : [...chosen, target]); } else { anchor = target; set([target]); }
    mark();
  }

  function edit(target) {
    const r = rows[place(target)];
    if (!r || editing || !r.node.rename || !onRename) return;
    const before = typeof r.node.rename === 'string' ? r.node.rename : r.node.rename === true ? r.node.label : '';
    const field = el('input', { type: 'text', class: 'vs-tree-field', 'aria-label': r.node.label });
    field.value = before;
    let ending = false; // a box that onRename opens takes the focus, which would end it a second time
    const end = (save) => {
      if (editing !== field || ending) return;
      ending = true;
      if (save && field.value !== before && onRename(target, field.value) === false) { ending = false; field.focus(); return; }
      const had = field === document.activeElement;
      editing = null; field.replaceWith(r.text); draw();
      if (had) focus(node);
    };
    field.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Enter') { e.preventDefault(); end(true); } else if (e.key === 'Escape') { e.preventDefault(); end(false); } });
    field.addEventListener('blur', () => end(true));
    editing = field;
    r.text.replaceWith(field);
    focus(field); field.select();
  }

  const own = (e) => e.target.closest('button, input, a, select, [data-own]'); // things in cells look after themselves
  const release = () => { pressed = false; if (waiting) draw(); };
  body.addEventListener('pointerdown', () => {
    pressed = true;
    const up = () => { for (const type of ['pointerup', 'pointercancel']) removeEventListener(type, up, true); setTimeout(release); }; // the click comes first
    for (const type of ['pointerup', 'pointercancel']) addEventListener(type, up, true);
  });
  // Dragging a row onto another one; Esc or a place where it cannot go ends it.
  if (canDrag) body.addEventListener('pointerdown', (e) => {
    const at = (x, y) => rows.find((r) => r.row === document.elementFromPoint(x, y)?.closest?.('.vs-tree-row')), from = at(e.clientX, e.clientY), id = from?.node.id, finger = e.pointerType !== 'mouse';
    if (!from || e.button || own(e) || editing || (finger ? !(chosen.size === 1 && chosen.has(id)) : chosen.size > 1 && chosen.has(id)) || !canDrag(id)) return;
    let ghost = null, onto = null;
    const aim = (next) => { onto?.row.classList.remove('vs-tree-onto'); onto = next; onto?.row.classList.add('vs-tree-onto'); };
    const move = (m) => {
      if (m.pointerId !== e.pointerId || popupOpen()) return; // a long press opened the menu
      if (!ghost) {
        if (Math.hypot(m.clientX - e.clientX, m.clientY - e.clientY) < 6) return;
        ghost = el('div', { class: 'vs-tree-ghost', 'aria-hidden': 'true' }, from.text.textContent);
        layers().append(ghost);
        node.classList.add('vs-tree-drags');
        if (!chosen.has(id)) pick(id);
      }
      const box = node.getBoundingClientRect(), over = at(m.clientX, m.clientY);
      if (m.clientY < box.top + 16) node.scrollTop -= 8; else if (m.clientY > box.bottom - 16) node.scrollTop += 8;
      aim(over && over.node.id !== id && canDrop(id, over.node.id) ? over : null);
      ghost.classList.toggle('vs-off', !onto);
      ghost.style.translate = `${m.clientX + 12}px ${m.clientY + 8}px`;
    };
    const end = (m) => {
      if (m.type === 'keydown' ? m.key !== 'Escape' : m.pointerId !== e.pointerId) return;
      for (const [type, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end], ['keydown', end]]) removeEventListener(type, fn, true);
      const target = m.type === 'pointerup' && onto?.node.id;
      if (m.type === 'keydown' && ghost) { m.preventDefault(); m.stopPropagation(); }
      aim(null); ghost?.remove(); node.classList.remove('vs-tree-drags');
      if (ghost) { dragged = true; setTimeout(() => { dragged = false; }); } // the click that follows means nothing
      if (target !== false && target !== undefined) onDrop(id, target);
    };
    for (const [type, fn] of [['pointermove', move], ['pointerup', end], ['pointercancel', end], ['keydown', end]]) addEventListener(type, fn, true);
  });
  body.addEventListener('click', (e) => {
    const row = e.target.closest('.vs-tree-row'), target = rows.find((r) => r.row === row)?.node;
    release();
    if (!target || own(e) || dragged) return;
    if (e.target.classList.contains('vs-tree-fold') && e.target.classList.length > 1) { fold(target.id, !isOpen(target)); return; }
    const again = chosen.size === 1 && chosen.has(target.id) && e.target.classList.contains('vs-tree-label') && e.detail === 1 && !e.shiftKey && !e.ctrlKey && !e.metaKey;
    pick(target.id, e);
    clearTimeout(clickTimer);
    if (again) clickTimer = setTimeout(() => { if (node.contains(document.activeElement)) edit(target.id); }, 450); // a click on a selected name renames, a double click does something else; so does whoever went on to another place
  });
  body.addEventListener('dblclick', (e) => {
    const target = rows.find((r) => r.row === e.target.closest('.vs-tree-row'))?.node;
    clearTimeout(clickTimer);
    if (!target || own(e) || (e.target.classList.contains('vs-tree-fold') && e.target.classList.length > 1)) return;
    if (onActivate) onActivate(target.id); else if (target.rename) edit(target.id); else fold(target.id, !isOpen(target));
  });
  function menu(e, x, y, key = false) {
    if (!onMenu || editing) return;
    const target = key ? current : rows.find((r) => r.row === e.target.closest('.vs-tree-row'))?.node.id ?? null;
    if (target !== null && !chosen.has(target)) pick(target);
    const r = (rows[place(target)]?.row ?? node).getBoundingClientRect();
    onMenu([...chosen], key ? { x: r.left + 24, y: r.bottom } : { x, y }, target);
  }
  const hold = longPress(node, menu);
  node.addEventListener('contextmenu', (e) => {
    if (!onMenu || editing) return;
    e.preventDefault();
    if (!hold.down()) menu(e, e.clientX, e.clientY, byKeyboard(e)); // else it is the browser's own long press; ours is under way
  });
  let typed = '', typedAt = 0;
  node.addEventListener('keydown', (e) => {
    if (e.target !== node || e.isComposing) return;
    if (onKey?.(e, [...chosen]) === true) { e.preventDefault(); e.stopPropagation(); return; }
    const i = place(current), r = rows[i], plain = !e.ctrlKey && !e.metaKey && !e.altKey;
    const to = (n, by = 1) => { for (let k = n; k >= 0 && k < rows.length; k += by) if (rows[k].node.selectable !== false) { pick(rows[k].node.id, { shiftKey: e.shiftKey }); rows[k].row.scrollIntoView({ block: 'nearest' }); return; } };
    if (!plain) return;
    if (e.key === 'ArrowDown') to(i + 1); else if (e.key === 'ArrowUp') to(i < 0 ? rows.length - 1 : i - 1, -1);
    else if (e.key === 'Home') to(0); else if (e.key === 'End') to(rows.length - 1, -1);
    else if (e.key === 'ArrowRight' && r) { if (r.open === false) fold(current, true); else if (r.open) to(i + 1); } else if (e.key === 'ArrowLeft' && r) { if (r.open) fold(current, false); else if (r.parent !== null) to(place(r.parent)); }
    else if (e.key === 'Enter' && r) onActivate ? onActivate(current) : r.open !== null && fold(current, !r.open);
    else if ((e.key === 'F2' || e.key === ' ') && r?.node.rename) edit(current);
    else if (e.key.length === 1 && e.key !== ' ') {
      typed = Date.now() - typedAt < 800 ? typed + e.key : e.key; typedAt = Date.now();
      const from = typed.length > 1 ? Math.max(i, 0) : i + 1, found = [...rows.slice(from), ...rows.slice(0, from)].find((x) => x.node.label.toLowerCase().startsWith(typed.toLowerCase()));
      if (!found) return;
      to(place(found.node.id));
    } else return;
    e.preventDefault(); e.stopPropagation();
  });
  node.addEventListener('focus', () => { if (current === null && rows.length) { current = [...chosen].at(-1) ?? rows.find((r) => r.node.selectable !== false)?.node.id ?? null; mark(); } });

  props(node, { nodes: [() => list, (v) => { list = v; draw(); }], columns: [() => columns, (v) => { columns = v; draw(); }], selected: [() => [...chosen], (v) => set(v, { quiet: true })], current: [() => current, (v) => { current = v; mark(); }] });
  Object.assign(node, { fill: (next, cells) => { list = next; columns = cells; draw(); }, select: (ids, how) => set(ids, { quiet: true, ...how }), open: fold, edit });
  draw();
  return node;
}

/** grid({ columns, rows, … }) → element with a table: one cell at a time has the focus, arrow keys go round.
 *  columns: [{ id, title, width, align, sortable, cell: (row) => element | string, title2 }]    rows: [{ id, className, … }]
 *  sort: { id, down }, onSort({ id, down }): the caller sorts;  onCell(rowId, columnId): another cell was chosen
 *  Enter or F2 goes into the cell's control, Esc comes back.  grid.rows, grid.sort, grid.cell = [rowId, columnId] */
export function grid({ columns, rows = [], label, sort = null, onSort, onCell, onKey, header = true, className = '' } = {}) {
  let at = null;
  const head = el('thead', {}), body = el('tbody', {}), table = el('table', { role: 'grid', 'aria-label': label }, el('colgroup', {}, columns.map((c) => el('col', { style: { width: px(c.width) } }))), head, body);
  const node = el('div', { class: `vs-grid ${className}`.trim() }, table);
  const cellOf = ([r, c] = []) => [...body.rows].find((x) => x.dataset.row === String(r))?.cells[columns.findIndex((x) => x.id === c)];
  function drawHead() {
    if (!header) return;
    head.replaceChildren(el('tr', {}, columns.map((c) => el('th', { scope: 'col', data: { column: c.id }, style: { textAlign: c.align } },
      c.sortable ? el('button', { type: 'button', onclick: () => { sort = { id: c.id, down: sort?.id === c.id && !sort.down }; showSort(); onSort?.(sort); } }, c.title, el('span', { 'aria-hidden': 'true' }, '↑↓')) : c.title ?? ''))));
    showSort();
  }
  function showSort() { for (const th of head.querySelectorAll('th')) { if (th.dataset.column === sort?.id) th.setAttribute('aria-sort', sort.down ? 'descending' : 'ascending'); else th.removeAttribute('aria-sort'); } }
  function draw() {
    const had = body.contains(document.activeElement), inside = had && !document.activeElement.matches('td');
    if (inside && document.activeElement.matches('input:not([type=checkbox])')) return; // somebody types
    body.replaceChildren(...rows.map((r) => el('tr', { class: r.className, data: { row: r.id } }, columns.map((c) => el('td', { role: 'gridcell', tabindex: '-1', data: { column: c.id }, style: { textAlign: c.align } }, c.cell ? c.cell(r) : r[c.id] ?? '')))));
    if (at && !cellOf(at)) at = null;
    show();
    if (had && at) focus(cellOf(at));
  }
  function show() {
    for (const td of body.querySelectorAll('td')) { td.tabIndex = -1; td.classList.remove('vs-current'); for (const n of td.querySelectorAll('button, input, [tabindex]')) n.tabIndex = -1; }
    const td = cellOf(at ?? [rows[0]?.id, columns[0].id]);
    if (td) td.tabIndex = 0;
    if (at) td?.classList.add('vs-current');
  }
  function go(td, take = true) {
    if (!td) return;
    const next = [rows.find((r) => String(r.id) === td.parentNode.dataset.row).id, td.dataset.column], other = String(next) !== String(at);
    at = next; show();
    if (take) focus(td);
    if (other) onCell?.(...at);
  }
  body.addEventListener('focusin', (e) => go(e.target.closest('td'), false));
  body.addEventListener('mousedown', (e) => { const td = e.target.closest('td'); if (td && !e.target.closest('button, input, a, [role=combobox]')) { e.preventDefault(); go(td); } });
  body.addEventListener('keydown', (e) => {
    const td = e.target.closest('td'), inside = e.target !== td;
    if (inside) { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); focus(td); } return; }
    if (onKey?.(e, at) === true) { e.preventDefault(); return; }
    const row = td.parentNode, i = td.cellIndex;
    const next = { ArrowLeft: row.cells[i - 1], ArrowRight: row.cells[i + 1], ArrowUp: row.previousElementSibling?.cells[i], ArrowDown: row.nextElementSibling?.cells[i], Home: row.cells[0], End: row.cells[row.cells.length - 1] }[e.key];
    if (next) go(next);
    else if (e.key === 'Enter' || e.key === 'F2') { const n = td.querySelector('input, button, [role=combobox]'); if (!n) return; focus(n); if (n.matches('input[type=text]')) n.select(); } else if (e.key === ' ' && td.querySelector('input[type=checkbox]')) td.querySelector('input[type=checkbox]').click();
    else return;
    e.preventDefault(); e.stopPropagation();
  });
  props(node, { rows: [() => rows, (v) => { rows = v; draw(); }], sort: [() => sort, (v) => { sort = v; showSort(); }], cell: [() => at, (v) => { at = v; show(); }] });
  drawHead(); draw();
  return node;
}
