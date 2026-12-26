// Keys while the canvas has the focus, or nothing else that wants them (GLCanvas3D::on_char, on_key; 04 §7).
import * as THREE from 'three';
import { S } from '../state.js';
import { define, pressed, run } from '../core/actions-registry.js';
import { applyToObject } from '../core/options.js';
import { change } from '../core/queue.js';
import { engine } from '../core/engine.js';
import { dialogOpen, popupOpen } from '../ui/index.js';
import { activeTool, selectTool } from './gizmobar.js';
import { closeArrange } from './arrange-panel.js';
import { dropMoved, moveItems } from './input.js';
import { view } from './viewport.js';

const TYPING = 'input, textarea, select, [contenteditable]';
/** Whether a key press is meant for the canvas: it has the focus, or nothing has. */
export const forCanvas = (e) => S.tab === 'prepare' && !dialogOpen() && !popupOpen() && !e.isComposing && !e.target.matches?.(TYPING) && (e.target === document.body || e.target === document.documentElement || Boolean(e.target.closest?.('#stage')));

let waiting = 0;
/** Digits choose the filament; after a 1 half a second is left for a second digit: 10 to 16. The answer is the number, or null while it waits. */
export function digit(n, first, count) {
  if (first) { const both = 10 + n; return both <= 16 && both <= count ? both : n; }
  return n === 1 && count >= 10 ? null : n;
}
let first = false;
function number(n) {
  const count = S.es?.filaments.length ?? 1, got = digit(n, first, count);
  clearTimeout(waiting);
  if (got === null) { first = true; waiting = setTimeout(() => { first = false; paintAs(1); }, 500); return; }
  first = false;
  paintAs(got);
}
/** Gives the selection another filament. 0: the one of the object, for parts. */
export async function paintAs(slot) {
  const items = S.selected, count = S.es?.filaments.length ?? 1;
  if (!items.length || slot > count || (!slot && !items[0].volume)) return false;
  const seen = new Set(), all = items.filter((i) => { const k = `${i.object}:${i.volume ?? ''}`; return !seen.has(k) && seen.add(k); }).map((i) => [S.objects.find((o) => o.id === i.object), i.volume]).filter(([o]) => o);
  if (all.length === 1) return applyToObject(all[0][0], { extruder: slot || null }, all[0][1]);
  return change('Change Filaments', async () => { for (const [o, volume] of all) await engine.call('set_object_options', { object: o.id, ...(volume && { volume }), values: { extruder: slot } }); }, { config: false });
}

/** Arrows: 10 mm, with Shift 1 mm; with Cmd or Ctrl along the screen instead of the axes. */
function arrows(e) {
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!way || !S.selected.length || view.assembly) return false;
  const by = e.shiftKey ? 1 : 10, move = new THREE.Vector3(way[0], way[1], 0);
  if (e.ctrlKey || e.metaKey) {
    const flat = (v) => v.setZ(0).normalize(), right = flat(view.cam.right), up = flat(Math.abs(view.cam.back.z) > 0.999 ? view.cam.up : view.cam.back.negate());
    move.copy(right.multiplyScalar(way[0]).addScaledVector(up, way[1]));
  }
  moveItems(S.selected, new THREE.Matrix4().makeTranslation(...move.multiplyScalar(by).toArray()));
  settle('Tool Move');
  return true;
}
/** Page Up and Page Down: 45 degrees around the middle. */
function turn(e) {
  const by = { PageUp: 45, PageDown: -45 }[e.key];
  if (!by || !S.selected.length || view.assembly) return false;
  const c = view.boxOf().getCenter(new THREE.Vector3()), M = () => new THREE.Matrix4();
  moveItems(S.selected, M().makeTranslation(c.x, c.y, 0).multiply(M().makeRotationZ(by * Math.PI / 180)).multiply(M().makeTranslation(-c.x, -c.y, 0)));
  settle('Tool Rotate');
  return true;
}
// Holding a key moves at once and is one step of undo when it is let go for a moment.
let timer = 0;
function settle(name) { clearTimeout(timer); timer = setTimeout(() => dropMoved(name), 300); }

function key(e) {
  if (e.defaultPrevented || !forCanvas(e)) return;
  if (S.phase !== 'slicing' && typeof activeTool()?.key === 'function' && activeTool().key(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape') { e.preventDefault(); if (!closeArrange()) { if (S.tool !== 'none') selectTool('none'); else run('edit.deselect'); } return; }
  // Enter and Space belong to the button that has the focus.
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, a')) return;
  if (!e.altKey && (arrows(e) || (!e.ctrlKey && !e.metaKey && turn(e)))) { e.preventDefault(); return; }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^(Digit|Numpad)\d$/.test(e.code)) { if (S.tool !== 'color') number(Number(e.code.at(-1))); return; }
  // C is the Cut tool with a selection and the G-code window without; the registry takes the first that is possible.
  if (pressed(e, ['canvas'])) return;
}
export function mount() {
  document.addEventListener('keydown', key);
  define({ id: 'edit.deselect', enabled: () => S.tab === 'prepare' && S.selected.length > 0 });
}
