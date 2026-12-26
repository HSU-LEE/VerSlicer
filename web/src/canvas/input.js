// Mouse, wheel, touch and the selection rectangle on the 3D view (GLCanvas3D::on_mouse; 04 §6). The open tool is asked first.
// Selects through core/actions.js; a drag moves the drawn copies and tells the engine once, at its end.
import * as THREE from 'three';
import { S } from '../state.js';
import { get, run } from '../core/actions-registry.js';
import { objectOf, select } from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { dropCopies, plateUnder, selectPlate } from '../core/plates.js';
import { pref } from '../core/prefs.js';
import { settled } from '../core/queue.js';
import { el, openMenu } from '../ui/index.js';
import { closeArrange } from './arrange-panel.js';
import { cameraNow, orbit, pan, zoom } from './camera.js';
import * as assembly from './assembly.js';
import { activeTool, selectTool } from './gizmobar.js';
import { groupFilaments } from '../dialogs/plate-settings.js';
import { menuFor } from '../objects/menus.js';
import { placeParts } from '../gizmos/selection.js';
import { drawRectangle } from './overlays.js';
import { hover, iconTip } from './plates.js';
import { dropTower, pickTower, pickedTower, shiftTower } from './tower.js';
import { view } from './viewport.js';

const PAINTING = ['support', 'seam', 'fuzzy', 'color'], RAD = 0.8 * Math.PI / 180; // TRACKBALLSIZE
const locked = () => S.phase === 'slicing' || S.tab !== 'prepare';
const swapped = () => pref('swap_mouse_buttons'), touchpad = () => pref('camera_navigation_style') === '1';

// ---- moving copies -----------------------------------------------------------------------------------

// What the pointer or the arrows move: key → { object, instance, volume, plate, by (matrix of the scene), start, now (matrices of the drawing) }.
// sent: on its way to the engine. Any change draws all models anew from what the engine last said; hold() puts these back.
const moving = new Map(), sent = new Map();
const keyOf = ({ instance, volume }) => (volume ? `part ${volume}` : instance); // a part is moved in all copies of its object
const nodeOf = ({ object, instance, volume }) => (volume ? view.part(object, instance, volume) : view.instance(object, instance));
function show(m) {
  if (!m.volume) { const g = view.instance(m.object, m.instance); g?.matrix.copy(m.now); g?.updateMatrixWorld(true); return; }
  for (const i of objectOf(m.object)?.instances ?? []) for (const node of view.instance(m.object, i.id)?.children ?? []) if (node.userData.volume === m.volume || node.userData.paint === m.volume) { node.matrix.copy(m.now); node.updateMatrixWorld(true); }
}
function push(m) {
  if (!m.volume) { m.now.multiplyMatrices(m.by, m.start); return; }
  const up = view.instance(m.object, m.instance).matrix;
  m.now.copy(up).invert().multiply(m.by).multiply(up).multiply(m.start);
}
function hold() {
  for (const m of sent.values()) if (nodeOf(m)) show(m);
  for (const m of moving.values()) { const node = nodeOf(m); if (node) { m.start.copy(node.matrix); push(m); show(m); } }
}
/** Moves copies or parts on the screen by a matrix of the scene. */
export function moveItems(items, by, fromStart = false) {
  for (const item of new Map(items.map((i) => [keyOf(i), i])).values()) {
    const node = nodeOf(item), key = keyOf(item);
    if (!node) continue;
    if (!moving.has(key)) moving.set(key, { ...item, plate: node.userData.plate, by: new THREE.Matrix4(), start: node.matrix.clone(), now: new THREE.Matrix4() });
    const m = moving.get(key);
    if (fromStart) m.by.copy(by); else m.by.premultiply(by);
    push(m); show(m);
  }
  view.moved();
}
/** Tells the engine where they stand now; a copy that left its plate for another one goes there. */
export async function dropMoved(name = 'Move Object') {
  const all = [...moving.entries()].filter(([, m]) => nodeOf(m)), origins = S.plates.map((_, n) => view.plateOrigin(n));
  moving.clear();
  if (!all.length) return false;
  const parts = all.flatMap(([, m]) => (m.volume ? [{ object: m.object, volume: m.volume, matrix: m.now }] : [])), copies = all.filter(([, m]) => !m.volume).map(([, { object, instance, plate, start, now }]) => {
    const box = view.boxOf([{ object, instance }]), to = plateUnder({ min: box.min.toArray(), max: box.max.toArray() }, Math.max(0, plate), origins), [x, y] = origins[to];
    const matrix = new THREE.Matrix4().makeTranslation(-x, -y, 0).multiply(now).elements;
    // Seen from the side a drag also lifts it or pushes it into the plate: in the air it falls back, sunk it stays, with a bit above the plate.
    if (box.max.z < 0.05) matrix[14] += 0.05 - box.max.z;
    return { object, instance, plate: to, matrix, sunk: box.min.z < -0.001 && matrix[14] < start.elements[14] };
  });
  for (const [key, m] of all) sent.set(key, m);
  const ok = parts.length ? await placeParts(name, parts) : await dropCopies(name, copies);
  for (const [key, m] of all) if (sent.get(key) === m) sent.delete(key);
  view.refresh();
  return ok;
}
function putBack() { for (const m of moving.values()) { m.now.copy(m.start); show(m); } moving.clear(); view.moved(); }

// ---- selecting -----------------------------------------------------------------------------------------

const same = (a, b) => a.object === b.object && a.instance === b.instance && (a.volume ?? 0) === (b.volume ?? 0);
/** What a press on a model selects. part: with Alt, more: with Cmd or Ctrl, modifier: it is no solid part, and is always taken alone */
export function pickItem(selected, hit, { part = false, more = false, modifier = false } = {}) {
  const item = { object: hit.object, instance: hit.instance, ...((part || modifier) && { volume: hit.volume }) }, whole = selected.some((s) => s.object === item.object && s.instance === item.instance && !s.volume), held = selected.some((s) => same(s, item));
  if (modifier && !part && !more && held) return selected;
  if (item.volume) return !more ? [item] : held ? selected.filter((s) => !same(s, item)) : [...selected.filter((s) => s.volume && s.object === item.object && s.instance === item.instance), item];
  if (more) return held ? selected.filter((s) => !same(s, item)) : [...selected.filter((s) => !s.volume), item];
  return whole || selected.some((s) => s.volume && s.volume === hit.volume && s.instance === hit.instance) ? selected : [item];
}
/** All parts of a copy, or the only one, are the copy itself (Selection::update_type). parts: how many the object has */
export const wholeOf = (items, parts) => (items[0]?.volume && items.length === parts ? [{ object: items[0].object, instance: items[0].instance }] : items);
/** Modifiers, blockers and the like. */
const isModifier = ({ object, volume }) => Boolean(volume) && objectOf(object)?.volumes.find((v) => v.id === volume)?.type !== 'part';
/** Copies whose box on the screen meets a rectangle. */
function inside(a, b) {
  const [x0, x1] = [Math.min(a[0], b[0]), Math.max(a[0], b[0])], [y0, y1] = [Math.min(a[1], b[1]), Math.max(a[1], b[1])], out = [];
  for (const o of S.objects) for (const i of o.instances) {
    const box = view.boxOf([{ object: o.id, instance: i.id }]);
    if (box.isEmpty()) continue;
    const at = Array.from({ length: 8 }, (_, n) => view.project([n & 1 ? box.max.x : box.min.x, n & 2 ? box.max.y : box.min.y, n & 4 ? box.max.z : box.min.z])), xs = at.map((p) => p[0]), ys = at.map((p) => p[1]);
    if (Math.max(...xs) < x0 || Math.min(...xs) > x1 || Math.max(...ys) < y0 || Math.min(...ys) > y1) continue;
    out.push({ object: o.id, instance: i.id });
  }
  return out;
}
const ICONS = { delete: 'plate.delete', orient: 'plate.rotate', arrange: 'plate.arrange', lock: 'plate.lock', settings: 'plate.settings', rename: 'plate.rename', front: 'plate.front' };
/** A press on a button of a plate: that plate becomes the current one first, except for deleting and locking. */
async function pressIcon({ plate, icon }) {
  const id = icon === 'lock' ? (get('plate.unlock').enabled({ plate }) ? 'plate.unlock' : 'plate.lock') : ICONS[icon];
  if (!['delete', 'lock', 'front'].includes(icon) && plate !== S.plate) await selectPlate(plate);
  if (icon === 'grouping') groupFilaments(); else run(id, { plate });
}
/** The menu of a place, from objects/menus.js. */
function menu(e, hit) {
  const parts = S.selected.some((s) => s.volume), kind = view.assembly ? 'assembly' : hit?.object == null ? (hit ? 'plate' : 'empty') : S.selected.length > 1 ? 'several' : parts ? 'part' : 'object', ctx = { plate: hit?.plate ?? S.plate, hit };
  const items = menuFor(kind, ctx);
  if (items.length) openMenu(items, { x: e.clientX, y: e.clientY }, { ctx });
}

// ---- the middle to turn around ---------------------------------------------------------------------------

function pivot(onScreen) {
  const cam = cameraNow();
  if (onScreen) { const r = view.ray(cam.width / 2, cam.height / 2), p = r.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3()); return p ?? cam.target.clone(); }
  if (S.tab !== 'preview') {
    const box = view.boxOf(S.selected.length ? S.selected : S.objects.flatMap((o) => o.instances.filter((i) => i.plate === S.plate).map((i) => ({ object: o.id, instance: i.id }))));
    if (!box.isEmpty()) return box.getCenter(new THREE.Vector3());
  }
  return view.bedBox().getCenter(new THREE.Vector3());
}

export function mount(canvas) {
  canvas.tabIndex = 0;
  const at = (e) => { const r = canvas.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const give = (type, e) => (locked() ? false : activeTool()?.pointer(type, e, view.pick(...at(e), { parts: true })) ?? false);
  let act = null, spot = null; // act: what the pressed button does
  const fingers = new Map();
  let pinch = null, long = 0;
  const spread = () => { const [a, b] = [...fingers.values()]; return { d: Math.hypot(a[0] - b[0], a[1] - b[1]), x: (a[0] + b[0]) / 2, y: (a[1] + b[1]) / 2 }; };

  const tip = el('div', { class: 'vs-cv-icontip', role: 'tooltip', hidden: true });
  canvas.parentElement.append(tip);

  const down = (e) => {
    canvas.focus({ preventScroll: true });
    const p = at(e), touch = e.pointerType === 'touch';
    if (touch) {
      fingers.set(e.pointerId, p);
      if (fingers.size === 2) { cancel(e); clearTimeout(long); pinch = spread(); return; }
      if (fingers.size > 2) return;
      clearTimeout(long);
      long = setTimeout(() => { if (act && !act.moved && !act.tool) { cancel(e); rightClick(e, p); act = null; } }, 500);
    }
    if (act) return;
    canvas.setPointerCapture(e.pointerId);
    const mod = e.ctrlKey || e.metaKey;
    const took = e.button === 0 && give('down', e);
    if (took) { act = { kind: 'tool', tool: true, start: p }; view.controls.enabled = false; if (took.wait !== undefined) later(act, e, took.wait); return; }
    if (e.button === 2 && !locked() && activeTool() && give('down', e)) { act = { kind: 'tool', tool: true, start: p }; return; } // painting blocks with the right button
    if (closeArrange()) { act = { kind: 'none', start: p }; return; }
    const pans = e.button === 1 || e.button === (swapped() ? 0 : 2), hit = locked() ? null : view.pick(...p, { parts: S.tool !== 'cut' });
    if (e.button === 0 && e.shiftKey && !locked() && !view.assembly && !['cut', ...PAINTING].includes(S.tool)) { act = { kind: 'rectangle', start: p, more: mod }; return; }
    if (e.button === 0 && hit?.tower !== undefined && !mod && !['cut', ...PAINTING].includes(S.tool)) { const free = pickedTower() === hit.tower; pickTower(hit.tower); act = { kind: 'tower', hit, start: p, last: p, free, onModel: true }; return; }
    if (e.button === 0 && hit?.object != null && !PAINTING.includes(S.tool) && !(mod && activeTool())) {
      const before = S.selected, next = wholeOf(pickItem(before, hit, { part: e.altKey || assembly.takesParts(), more: mod, modifier: isModifier(hit) }), objectOf(hit.object)?.volumes.length), had = next === before;
      if (!had) select(next);
      const holds = next.some((s) => s.object === hit.object && s.instance === hit.instance && (!s.volume || s.volume === hit.volume));
      act = { kind: view.assembly ? 'orbit' : holds ? 'move' : 'none', items: next, hit, start: p, last: p, free: had, onModel: true, around: view.assembly ? pivot(false) : null };
      return;
    }
    act = { kind: pans ? 'pan' : 'orbit', button: e.button, start: p, last: p, hit, around: pans ? null : mod ? pivot(true) : pivot(false) };
  };
  /** A handle was pressed while the last change is still on its way, as after typing a number: the drag begins when it has arrived. */
  async function later(mine, e, id) {
    while (S.working) await settled();
    if (act === mine && (locked() || !activeTool()?.pointer('down', e, null, id))) act = { kind: 'none', start: mine.start };
  }
  const cancel = (e) => {
    if (act?.tool) activeTool()?.pointer('cancel', e, null);
    if (act?.kind === 'move' && act.moved) putBack();
    if (act?.kind === 'tower') dropTower('', true);
    drawRectangle();
    view.controls.enabled = true;
    act = null;
  };
  const move = (e) => {
    const p = at(e);
    if (fingers.has(e.pointerId)) fingers.set(e.pointerId, p);
    if (pinch && fingers.size >= 2) {
      const now = spread();
      pan(now.x - pinch.x, now.y - pinch.y);
      if (pinch.d > 10 && now.d > 10) zoom((1 - pinch.d / now.d) * 10, [now.x, now.y]);
      pinch = now;
      return;
    }
    if (!act) {
      if (e.pointerType === 'touch') return;
      if (touchpad() && last) { const [dx, dy] = [p[0] - last[0], p[1] - last[1]]; if (e.altKey && !e.shiftKey) orbit(dx * speed(), dy * speed(), pivot(false)); else if (e.shiftKey && !e.altKey) pan(dx, dy); }
      last = p;
      if (!give('move', e)) over(e, p);
      return;
    }
    if (act.tool) { give('move', e); return; }
    const far = Math.hypot(p[0] - act.start[0], p[1] - act.start[1]);
    if (!act.moved && far < (e.pointerType === 'touch' ? 8 : /^(move|tower)$/.test(act.kind) && !act.free ? 5 : 1)) return;
    if (!act.moved) { act.moved = true; clearTimeout(long); spotAt(null); }
    if (/^(move|tower)$/.test(act.kind) && e.pointerType === 'touch' && !act.free) { act.kind = 'orbit'; act.around = pivot(false); } // a finger moves only what was selected before
    if (act.kind === 'move' || act.kind === 'tower') { drag(p); return; }
    if (act.kind === 'rectangle') { drawRectangle(act.start, p); return; }
    if (act.kind === 'none') return;
    const dx = p[0] - act.last[0], dy = p[1] - act.last[1];
    if (act.kind === 'pan') pan(dx, dy);
    if (act.kind === 'orbit') orbit(dx * speed(), dy * speed(), act.around, !PAINTING.includes(S.tool) && !view.assembly);
    act.last = p;
  };
  let last = null;
  const speed = () => RAD * (Number(pref('camera_orbit_mult')) || 1);
  /** The copies follow the pointer at the height where they were taken; seen exactly from the side, in the plane of the screen. */
  function drag(p) {
    const cam = cameraNow(), from = new THREE.Vector3(...act.hit.point), ray = view.ray(...p), side = Math.abs(cam.back.z) < 1e-4;
    const to = ray.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(side ? cam.back : new THREE.Vector3(0, 0, 1), from), new THREE.Vector3());
    if (!to) return;
    to.sub(from);
    if (act.kind === 'tower') shiftTower(to.x, to.y); else moveItems(act.items, new THREE.Matrix4().makeTranslation(...to.toArray()), true);
  }
  function spotAt(next) { spot = next; hover(next); tip.hidden = !next; tip.textContent = next ? iconTip(next.icon, next.plate) : ''; }
  function over(e, p) {
    if (S.tab !== 'prepare') { if (spot) spotAt(null); return; }
    const hit = view.pick(...p), next = hit?.icon ? { plate: hit.plate, icon: hit.icon } : null;
    if (next?.icon !== spot?.icon || next?.plate !== spot?.plate) spotAt(next);
    if (next) { tip.style.left = `${Math.min(p[0], cameraNow().width - tip.offsetWidth - 3)}px`; tip.style.top = `${p[1] + 24}px`; }
    if (!S.selected.length && pickedTower() === null && S.tool !== 'none' && S.tool !== 'text') selectTool('none');
  }
  const rightClick = (e, p) => {
    if (locked() || activeTool()) return;
    const hit = view.pick(...p, { parts: true });
    if (hit?.tower !== undefined) return; // it has no menu
    if (hit?.object != null) { const modifier = isModifier(hit); if (modifier || !S.selected.some((s) => s.object === hit.object && s.instance === hit.instance)) select(pickItem(S.selected, hit, { modifier })); } else {
      if (S.selected.length) select([]);
      if (hit && hit.plate !== S.plate) selectPlate(hit.plate);
    }
    menu(e, hit);
  };
  const up = async (e) => {
    clearTimeout(long);
    fingers.delete(e.pointerId);
    if (pinch) { pinch = fingers.size > 1 ? spread() : fingers.size ? pinch : null; act = null; return; } // of three fingers two others can be left
    const was = act, p = at(e);
    act = null;
    view.controls.enabled = true;
    if (!was) return;
    if (was.tool) { give('up', e); return; }
    if (was.kind === 'rectangle') {
      drawRectangle();
      if (!was.moved) return;
      const got = inside(was.start, p), old = was.more ? S.selected.filter((s) => !s.volume) : [];
      if (got.length || !was.more) select([...old, ...got.filter((g) => !old.some((s) => same(s, g)))]);
      return;
    }
    if (was.moved) { if (was.kind === 'move') { if (S.phase === 'slicing') putBack(); else await dropMoved('Move Object'); } if (was.kind === 'tower') await dropTower('Move Object', S.phase === 'slicing'); return; }
    if (was.kind === 'none' || was.onModel) return;
    if (e.button === 2 || (was.button === 2)) { rightClick(e, p); return; }
    if (e.button || locked()) return;
    const hit = view.pick(...p);
    if (hit?.object != null || S.tool === 'layer_height') return; // its panel stays, and its object chosen (GLCanvas3D.cpp:4667)
    pickTower(null);
    if (hit?.icon) { pressIcon(hit); if (S.selected.length) select([]); return; }
    if (!(e.ctrlKey || e.metaKey) || !hit) { if (S.selected.length) select([]); if (S.tool !== 'none') selectTool('none'); }
    if (hit && !view.assembly && hit.plate !== S.plate) selectPlate(hit.plate);
  };
  // Esc, Delete or another tab in the middle of a drag: it counts for nothing.
  const stop = () => { if (/^(rectangle|move)$/.test(act?.kind)) { const { start } = act; cancel(); act = { kind: 'none', start }; } };
  on('selection', stop); on('tab', stop);
  for (const name of ['tab', 'job']) on(name, () => { if (spot) spotAt(null); }); // its button can be gone
  view.held = hold;
  canvas.addEventListener('pointerdown', down);
  canvas.addEventListener('pointermove', move);
  canvas.addEventListener('pointerup', up);
  canvas.addEventListener('pointercancel', (e) => { clearTimeout(long); fingers.delete(e.pointerId); if (!fingers.size) pinch = null; cancel(e); });
  canvas.addEventListener('pointerleave', () => { last = null; if (!act && spot) spotAt(null); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  // The keyboard's menu key: the menu of the selection, or of the plate.
  canvas.addEventListener('keydown', (e) => {
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault();
    const s = S.selected[0], box = view.boxOf(), c = box.isEmpty() ? view.bedBox().getCenter(new THREE.Vector3()) : box.getCenter(new THREE.Vector3()), [x, y] = view.project(c.toArray()), r = canvas.getBoundingClientRect();
    menu({ clientX: r.left + x, clientY: r.top + y }, s ? { ...s, plate: S.plate } : { object: null, plate: S.plate });
  });
  canvas.addEventListener('dblclick', (e) => {
    if (S.tab !== 'prepare') return;
    const hit = view.pick(...at(e));
    S.scope = hit?.object != null ? 'objects' : 'global'; // sidebar/process.js shows it and lets its arrow blink
    emit('state');
  });
  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    if (e.buttons & 4) return;
    if (assembly.wheel(e) || (!locked() && activeTool()?.wheel(e))) return;
    // Pinching on a trackpad arrives as a wheel with ctrlKey and small steps.
    const step = e.deltaMode === 1 ? e.deltaY / 3 : e.deltaMode === 2 ? e.deltaY : e.deltaY / 100, by = (e.ctrlKey && !e.metaKey && Math.abs(e.deltaY) < 50 ? e.deltaY / 10 : step) * (pref('reverse_mouse_wheel_zoom') ? 1 : -1);
    zoom(by, pref('zoom_to_mouse') ? at(e) : undefined);
  }, { passive: false });
}
