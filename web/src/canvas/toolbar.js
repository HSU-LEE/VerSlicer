// The 9 buttons at the top, how they shrink, tooltips after 500 ms (GLCanvas3D.cpp _init_main_toolbar; 04 §3). The strip is one
// box: main toolbar | tools (gizmobar.js) | assembly view.
import { S, isMac } from '../state.js';
import { tr } from '../i18n.js';
import { define, isChecked, isEnabled, run } from '../core/actions-registry.js';
import { addShape, objectOf, select } from '../core/actions.js';
import { on } from '../core/bus.js';
import { SHAPES } from '../core/commands.js';
import { MAX_PLATES, addCopy, addPlate, arrangeAll, arrangePlate, orientAll } from '../core/plates.js';
import { pref } from '../core/prefs.js';
import { hasPrintable } from '../core/slicing.js';
import { el, icon, narrow, setIcon, tooltip } from '../ui/index.js';
import { arrangeOpen, toggleArrange } from './arrange-panel.js';
import { fitPlates } from './camera.js';
import { canSplit } from './meshes.js';

const C = () => (isMac ? '⌘+' : 'Ctrl+'), shift = () => tr('Shift+');
const ITEMS = [
  ['add.models', 'toolbar_open', () => `${tr('Add')} [${C()}I]`],
  ['plate.add', 'toolbar_add_plate', () => tr('Add plate')],
  ['orient.auto', 'toolbar_orient', () => `${tr('Auto orient all/selected objects')} [Q]\n${tr('Auto orient all objects on current plate')} [${shift()}Q]`],
  ['arrange.panel', 'toolbar_arrange', () => `${tr('Arrange all objects')} [A]\n${tr('Arrange objects on selected plates')} [${shift()}A]`],
  null,
  ['object.add_instance', 'instance_add', () => `${tr('Add instance')} [+]`],
  ['object.remove_instance', 'instance_remove', () => `${tr('Remove instance')} [-]`],
  ['object.split_objects', 'split_objects', () => tr('Split to objects')],
  ['object.split_parts', 'split_parts', () => tr('Split to parts')],
  ['tool.layer_height', 'toolbar_variable_layer_height', () => tr('Variable layer height')],
];

/** Icon size for a canvas this wide (_check_and_update_toolbar_icon_scale): 40, less when the strip would not fit.
 *  tools: buttons in the middle part, corner: the sidebar's button takes room on both sides. */
export function iconSize(width, tools, corner = true, most = 40) {
  const count = 10 + tools + (corner ? 1 : 0), strip = (s) => 48 + 9 * s + tools * (s + 4) + 4 + 8 + s + 8 + s + (corner ? s + 16 : 0);
  if (width >= strip(most) || !width) return most;
  const scale = Math.round((width - (strip(most) - count * most)) / (count * 40) * 100) / 100;
  return Math.max(16, 2 * Math.floor(20 * scale + 1e-9));
}
let strip = null, tools = null;
const buttons = [];

/** A button of the strip: one colour at rest, its own colours under the pointer and while it is pressed. */
export function stripButton({ id, picture, tip, toggle = false, press = () => run(id), ready = () => isEnabled(id), on: down = () => isChecked(id) }) {
  const plain = icon(picture, 40, { mask: true }), full = icon(picture, 40);
  const node = el('button', { type: 'button', class: 'vs-cv-tool', 'data-action': id, onclick: () => { if (node.getAttribute('aria-disabled') !== 'true') press(); } }, plain, full);
  node.draw = () => {
    node.setAttribute('aria-disabled', String(!ready()));
    if (toggle) node.setAttribute('aria-pressed', String(Boolean(down())));
    node.setAttribute('aria-label', tip().split('\n')[0].replace(/:$/, ''));
    for (const n of [plain, full]) if (n.dataset.icon !== picture) setIcon(n, picture);
  };
  tooltip(node, tip, { look: 'canvas' });
  buttons.push(node);
  node.draw();
  return node;
}
/** The middle part, filled by gizmobar.js. */
export const toolPart = () => tools;
export function forget(nodes) { for (const n of nodes) { const i = buttons.indexOf(n); if (i >= 0) buttons.splice(i, 1); } }
export function drawStrip() {
  if (!strip) return;
  strip.hidden = S.tab !== 'prepare';
  for (const b of buttons) b.draw();
  layout();
}
function layout() {
  const width = strip.parentElement.clientWidth;
  if (!width) return;
  const phone = narrow(), count = tools.childElementCount, right = pref('layout.sidebar_side') === 'right', corner = !phone;
  const size = phone ? 36 : iconSize(width, count, corner, 40 * Math.min(100, Number(pref('toolkit_size')) || 100) / 100), side = corner ? size + 16 : 0;
  // GLCanvas3D::get_main_toolbar_offset: in the middle of what the sidebar's button leaves
  const free = (width - side - (52 + 9 * size + count * (size + 4) + 2 * (size + 8))) / 2;
  strip.style.setProperty('--size', `${size}px`);
  strip.style.left = phone ? '0' : `${Math.floor(free < 0 ? (right ? 0 : side) : right ? free : free + side)}px`;
  strip.parentElement.style.setProperty('--strip', `${size + 8}px`);
}

export function mount(host) {
  const line = () => el('span', { class: 'vs-cv-gap', 'aria-hidden': 'true' }, icon('seperator', 40, { width: 20 }));
  tools = el('div', { class: 'vs-cv-part', role: 'group' });
  strip = el('div', { class: 'vs-cv-strip', role: 'toolbar', 'aria-label': tr('Toolbar') },
    el('div', { class: 'vs-cv-part', role: 'group' }, ITEMS.map((i) => (i ? stripButton({ id: i[0], picture: i[1], tip: i[2], toggle: i[0] === 'arrange.panel' || i[0] === 'tool.layer_height', ready: () => (i[0] === 'arrange.panel' ? isEnabled(i[0]) : !arrangeOpen() && isEnabled(i[0])) }) : el('span', { class: 'vs-cv-space' })))),
    line(), tools, line(),
    el('div', { class: 'vs-cv-part', role: 'group' }, stripButton({ id: 'view.assembly', picture: 'toolbar_assemble', tip: () => tr('Assembly View') })));
  host.append(strip);
  // One stop for the Tab key, arrows go from button to button.
  strip.addEventListener('keydown', (e) => {
    const all = [...strip.querySelectorAll('.vs-cv-tool')], to = { ArrowRight: 1, ArrowLeft: -1 }[e.key], i = all.indexOf(document.activeElement);
    if (!to || i < 0) return;
    e.preventDefault(); e.stopPropagation();
    all[(i + to + all.length) % all.length].focus();
  });
  for (const name of ['job', 'state', 'selection', 'tool', 'tab', 'plate', 'printer', 'prefs', 'arrange', 'mode']) on(name, drawStrip);
  new ResizeObserver(layout).observe(host);
  drawStrip();
}

// ---- what they do ----------------------------------------------------------------------------------

const idle = () => S.phase !== 'slicing' && S.printerReady && !S.busy, prepare = () => idle() && S.tab === 'prepare';
const chosen = () => [...new Set(S.selected.map((s) => s.object))];
const options = () => ({ gap: Number(pref('arrange.min_object_distance_fff')), rotate: pref('arrange.enable_rotation_fff') });
define({ id: 'plate.add', enabled: () => idle() && S.plates.length < MAX_PLATES, run: async () => { if (await addPlate()) fitPlates(); } });
define({ id: 'orient.auto', enabled: () => prepare() && S.objects.length > 0, run: () => orientAll({ objects: S.selected.length ? chosen() : undefined }) });
define({ id: 'orient.plate', enabled: () => prepare() && S.objects.length > 0, run: (ctx) => orientAll({ plate: ctx?.plate ?? S.plate }) });
define({ id: 'plate.rotate', enabled: (ctx) => prepare() && S.objects.some((o) => o.instances.some((i) => i.plate === (ctx?.plate ?? S.plate))), run: (ctx) => orientAll({ plate: ctx?.plate ?? S.plate }) });
define({ id: 'arrange.panel', enabled: () => prepare() && S.objects.length > 0, checked: arrangeOpen, run: toggleArrange });
define({ id: 'arrange.all', enabled: () => prepare() && S.objects.length > 0, run: () => arrangeAll(options()) });
define({ id: 'arrange.plate', enabled: () => prepare() && S.objects.length > 0, run: (ctx) => arrangePlate(ctx?.plate ?? S.plate, options()) });
define({ id: 'plate.arrange', enabled: (ctx) => prepare() && hasPrintable(ctx?.plate ?? S.plate), run: (ctx) => arrangePlate(ctx?.plate ?? S.plate, options()) });
const one = () => (prepare() && chosen().length === 1 ? objectOf(chosen()[0]) : null);
const pieces = () => { const o = one(), v = S.selected[0]?.volume; return Boolean(o) && (v ? canSplit(v) : o.volumes.length > 1 || canSplit(o.volumes[0]?.id)); };
const inParts = () => { const o = one(), v = S.selected[0]?.volume; return Boolean(o) && (v ? canSplit(v) : o.volumes.length === 1 && canSplit(o.volumes[0].id)); };
for (const id of ['object.split_objects', 'object.to_objects']) define({ id, enabled: pieces });
for (const id of ['object.split_parts', 'object.to_parts']) define({ id, enabled: inParts });
// What was just added is what is selected, as on the desktop.
define({ id: 'object.add_instance', enabled: () => Boolean(one()), run: async () => { const made = await addCopy(S.selected.at(-1)); if (made) select([made]); return Boolean(made); } });
for (const [kind, label] of SHAPES) define({ id: `shape.${kind}`, run: async () => {
  const old = new Set(S.objects.map((o) => o.id)), ok = await addShape(kind, tr(label)), made = S.objects.find((o) => !old.has(o.id));
  if (ok && made) select([{ object: made.id, instance: made.instances[0].id }]);
  return ok;
} });
