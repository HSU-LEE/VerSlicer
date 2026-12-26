// The 14 tools in the middle of the strip at the top; the only writer of S.tool, emits 'tool' { id } (GLGizmosManager.cpp; 04 §4).
// The tools themselves are in gizmos/all.js.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { define, get, keyText } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { TOOLS, tool } from '../gizmos/all.js';
import { el, narrow } from '../ui/index.js';
import { closeArrange } from './arrange-panel.js';
import { pan } from './camera.js';
import { drawStrip, forget, stripButton, toolPart } from './toolbar.js';
import { view } from './viewport.js';

let panel = null, open = null, shown = '';
const context = () => ({ view, selection: S.selected });
/** The open tool, or null. canvas/input.js hands it the pointer, the wheel and the keys first. */
export const activeTool = () => open;
/** Whether a tool can be opened now. */
export const canUse = (t) => t.built && S.tab === 'prepare' && S.phase !== 'slicing' && t.enabled(S.selected);

function redraw() {
  const group = view.layer('gizmo');
  group.clear();
  open?.draw(group);
  view.request();
}
/** The same tool again, or 'none', closes it. */
export function selectTool(id) {
  const next = id === S.tool ? null : tool(id) ?? null;
  if (next && !canUse(next)) return;
  if (!next && !open) return;
  closeArrange();
  open?.leave();
  open = next;
  S.tool = open?.id ?? 'none';
  panel.replaceChildren();
  open?.enter(context());
  open?.panel(panel);
  panel.hidden = !open || !panel.childNodes.length;
  redraw();
  emit('tool', { id: S.tool });
  place();
  uncover();
}
/** On a phone the panel is a sheet over the lower half: the model goes to the middle of what is left. */
function uncover() {
  const box = narrow() && !panel.hidden && view.canvas ? view.selectionBox() : null;
  if (!box) return;
  const top = view.canvas.getBoundingClientRect().top, end = panel.getBoundingClientRect().top - top, size = box.getSize(box.min.clone());
  const rows = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => view.project([box.min.x + (i & 1 ? size.x : 0), box.min.y + (i & 2 ? size.y : 0), box.min.z + (i & 4 ? size.z : 0)])[1]), low = Math.max(...rows), high = Math.min(...rows);
  if (low <= end - 10) return;
  const start = Math.max(50, (document.querySelector('.vs-cv-notes')?.getBoundingClientRect().bottom ?? 0) - top); // under the strip and the notifications
  pan(0, start + Math.max(10, (end - start - (low - high)) / 2) - high);
}
/** Right under the button of the tool, pushed to the left when it would leave the canvas. */
function place() {
  if (panel.hidden) return;
  const button = panel.parentElement.querySelector(`.vs-cv-tool[data-action="tool.${S.tool}"]`), host = panel.parentElement.getBoundingClientRect();
  panel.classList.toggle('vs-cv-sheet', narrow());
  if (narrow()) { panel.style.left = ''; return; }
  const from = button ? button.getBoundingClientRect().left - host.left : host.width / 2;
  panel.style.left = `${Math.round(Math.max(0, Math.min(from, host.width - panel.offsetWidth)))}px`;
}
function draw() {
  const inBar = TOOLS.filter((t) => t.inBar()), now = inBar.map((t) => t.id).join();
  if (now === shown) return;
  shown = now;
  const part = toolPart();
  forget([...part.children]);
  part.replaceChildren(...inBar.map((t) => stripButton({
    id: `tool.${t.id}`, picture: t.icon, toggle: true, ready: () => canUse(t), on: () => S.tool === t.id, press: () => selectTool(t.id),
    tip: () => { const why = canUse(t) ? '' : t.reason?.() ?? '', key = keyText(get(`tool.${t.id}`)); return `${tr(t.tooltip)}${why ? `:\n${why}` : ''}${key ? ` [${key}]` : ''}`; },
  })));
  drawStrip();
}
export function mount(host) {
  panel = el('div', { id: 'gizmo-panel', hidden: true });
  host.append(panel);
  for (const t of TOOLS) define({ id: `tool.${t.id}`, enabled: () => canUse(t), checked: () => S.tool === t.id, run: () => selectTool(t.id) });
  draw();
  // The model or the selection is another one: the tool shows the new numbers, or closes.
  const refresh = () => { draw(); if (!open) return; if (canUse(open)) { open.refresh(context()); redraw(); place(); } else selectTool('none'); };
  for (const name of ['selection', 'job', 'plate', 'tab', 'slicing', 'printer']) on(name, refresh);
  new ResizeObserver(place).observe(host);
  new ResizeObserver(place).observe(panel);
}
