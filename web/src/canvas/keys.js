// Keys while the canvas has the focus, or nothing else that wants them (GLCanvas3D::on_char, on_key; 04 §7).
import * as THREE from 'three';
import { S } from '../state.js';
import { setFilament } from '../core/actions.js';
import { define, pressed, run } from '../core/actions-registry.js';
import { rowsOf } from '../objects/menus.js';
import { dialogOpen, popupOpen } from '../ui/index.js';
import { activeTool, selectTool } from './gizmobar.js';
import { closeArrange } from './arrange-panel.js';
import { dropMoved, moveItems } from './input.js';
import { dropTower, pickTower, pickedTower, shiftTower, towerShift } from './tower.js';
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
  return setFilament(rowsOf(items), slot);
}

/** Arrows: 10 mm, with Shift 1 mm; with Cmd or Ctrl along the screen instead of the axes. */
function arrows(e) {
  if (S.phase === 'slicing') return false; // nothing moves then, as with the mouse
  const way = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1] }[e.key];
  if (!way || (!S.selected.length && pickedTower() === null) || view.assembly) return false;
  const by = e.shiftKey ? 1 : 10, move = new THREE.Vector3(way[0], way[1], 0);
  if (e.ctrlKey || e.metaKey) {
    // The way of the screen as it lies on the plate: seen flat from the front, up and down hardly move anything, as in the program.
    move.copy(view.cam.right.multiplyScalar(way[0]).addScaledVector(view.cam.up, way[1])).setZ(0);
  }
  move.multiplyScalar(by);
  if (pickedTower() !== null) { const [x, y] = towerShift(); shiftTower(x + move.x, y + move.y); settle('Tool Move'); return true; }
  moveItems(S.selected, new THREE.Matrix4().makeTranslation(...move.toArray()));
  settle('Tool Move');
  return true;
}
/** Page Up and Page Down: 45 degrees around the middle. */
function turn(e) {
  const by = { PageUp: 45, PageDown: -45 }[e.key];
  if (!by || S.phase === 'slicing' || !S.selected.length || view.assembly) return false;
  const c = view.boxOf().getCenter(new THREE.Vector3()), M = () => new THREE.Matrix4();
  moveItems(S.selected, M().makeTranslation(c.x, c.y, 0).multiply(M().makeRotationZ(by * Math.PI / 180)).multiply(M().makeTranslation(-c.x, -c.y, 0)));
  settle('Tool Rotate');
  return true;
}
// Holding a key moves at once and is one step of undo when it is let go for a moment, or when something else is done.
let timer = 0, step = '';
function settle(name) { clearTimeout(timer); step = name; timer = setTimeout(flush, 300); }
function flush() { if (!timer) return; clearTimeout(timer); timer = 0; if (pickedTower() !== null) dropTower(step); else dropMoved(step); }

function key(e) {
  if (e.defaultPrevented || !forCanvas(e)) return;
  if (S.phase !== 'slicing' && typeof activeTool()?.key === 'function' && activeTool().key(e)) { e.preventDefault(); return; }
  if (e.key === 'Escape') { e.preventDefault(); if (!closeArrange()) { if (pickedTower() !== null) pickTower(null); else if (S.tool !== 'none') selectTool('none'); else run('edit.deselect'); } return; }
  // Enter and Space belong to the button that has the focus.
  if ((e.key === 'Enter' || e.key === ' ') && e.target.closest?.('button, a')) return;
  if (!e.altKey && (arrows(e) || (!e.ctrlKey && !e.metaKey && turn(e)))) { e.preventDefault(); return; }
  if (!e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && /^(Digit|Numpad)\d$/.test(e.code)) { if (S.tool !== 'color') number(Number(e.code.at(-1))); return; }
  // C is the Cut tool with a selection and the G-code window without; the registry takes the first that is possible.
  if (pressed(e, ['canvas'])) return;
}
export function mount() {
  addEventListener('keydown', (e) => { if (!/^(Shift|Control|Alt|Meta)$/.test(e.key) && (/^Arrow/.test(e.key) ? 'Tool Move' : /^Page/.test(e.key) ? 'Tool Rotate' : '') !== step) flush(); }, true);
  addEventListener('pointerdown', flush, true);
  document.addEventListener('keydown', key);
  define({ id: 'edit.deselect', enabled: () => S.tab === 'prepare' && S.selected.length > 0 });
}
