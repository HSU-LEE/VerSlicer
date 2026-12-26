// Height ranges of an object: the panel under the list and the two planes in the 3D view (GUI_ObjectLayers.cpp; 06 §11).
import * as THREE from 'three';
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import * as act from '../core/actions.js';
import { emit, on } from '../core/bus.js';
import { tellError } from '../settings/commit.js';
import { el, focus, iconButton, textInput } from '../ui/index.js';
import { view } from '../canvas/viewport.js';

let panel = null, drawn = '', edited = null; // edited: { range, end }: the field with the focus, 'from' or 'to'

/** What a field was given: a number of 0 or more, comma and point alike; undefined with a message for anything else. */
export function readHeight(text, tell = tellError) {
  const v = text.trim().replace(',', '.'), n = v === '.' ? 0 : Number(v);
  if (v !== '' && Number.isFinite(n) && n >= 0) return n;
  tell(tr('Invalid numeric.'));
  return undefined;
}
/** The range after another value at one end, or null when that is refused: a lower end above the upper one moves that up, half a millimetre. */
export const withEnd = ([from, to], end, v) => (end === 'from' ? [v, v < to ? to : v + 0.5] : v <= from ? null : [from, v]);

const short = (v) => String(Math.round(v * 1000) / 1000);
function field(object, range, end) {
  const now = range[end === 'from' ? 0 : 1], name = `${tr('Height Range')} ${short(range[0])}-${short(range[1])}, ${end === 'from' ? 'Min' : 'Max'}`;
  const node = textInput({ value: short(now), width: '100%', height: 34, label: name, inputmode: 'decimal', parse: (text) => {
    const v = readHeight(text), next = v === undefined ? null : withEnd(range, end, v);
    if (!next) return undefined;
    if (S.phase === 'slicing') { emit('notice', { level: 'info', text: t('whileSlicing') }); return undefined; }
    act.moveRange(object, range, next).then((ok) => { if (!ok) { drawn = ''; draw(); } });
    return short(v);
  } });
  node.input.addEventListener('focus', () => { edited = { range, end }; planes(); });
  node.input.addEventListener('blur', () => { edited = null; planes(); });
  node.input.addEventListener('keydown', (e) => { if (e.key === 'Escape') { node.input.value = short(now); node.input.blur(); e.stopPropagation(); } });
  return node;
}
function line(object, range, buttons) {
  const press = (name, title, action) => iconButton({ icon: name, title: () => tr(title), name: tr(title), className: 'vs-obj-range-button', disabled: S.phase === 'slicing', onClick: action });
  return [el('span', { class: 'vs-obj-range-word' }, tr('Height Range')), field(object, range, 'from'), el('span', {}, tr('to')), field(object, range, 'to'),
    el('span', { class: 'vs-obj-range-end' }, tr('mm'), buttons && [press('delete', 'Remove height range', () => act.removeRanges(object, [range])), press('add', 'Add height range', () => act.addRange(object, range))])];
}
function draw() {
  const layers = S.scope === 'objects' ? act.chosenLayers() : null, list = !layers ? [] : layers.root ? act.rangesOf(layers.object).map((r) => [r.from, r.to]) : layers.ranges.length === 1 ? layers.ranges : [];
  const now = JSON.stringify([layers?.object, layers?.root, list, S.phase === 'slicing']);
  if (now !== drawn) {
    // The field that had the focus, by its number: its line is drawn anew.
    const at = [...panel.querySelectorAll('input')].indexOf(document.activeElement);
    drawn = now;
    panel.hidden = !list.length;
    panel.replaceChildren(...list.flatMap((range) => line(layers.object, range, layers.root)).flat(2));
    if (at >= 0) { const next = panel.querySelectorAll('input')[at]; if (next) focus(next); }
  }
  planes();
}

const SOLID = { color: '#00AE42', opacity: 1 }, CLEAR = { color: '#CCCCCC', opacity: 0.5 };
/** Two planes around the model at the ends of the chosen range; the one whose field has the focus is green. */
function planes() {
  const group = view.layer('ranges'), layers = S.tab === 'prepare' && S.scope === 'objects' && !view.assembly ? act.chosenLayers() : null, range = layers && (edited?.range ?? (layers.ranges.length === 1 ? layers.ranges[0] : null));
  for (const m of group.children) { m.geometry.dispose(); m.material.dispose(); }
  const had = group.children.length;
  group.clear();
  const box = range && view.boxOf();
  if (!box || box.isEmpty()) { if (had) view.request(); return; }
  const w = box.max.x - box.min.x + 20, d = box.max.y - box.min.y + 20;
  for (const [n, z] of range.entries()) {
    const look = edited?.end === (n ? 'to' : 'from') ? SOLID : CLEAR, plane = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ ...look, transparent: look.opacity < 1, side: THREE.DoubleSide, depthWrite: look.opacity === 1 }));
    plane.position.set((box.min.x + box.max.x) / 2, (box.min.y + box.max.y) / 2, z);
    plane.raycast = () => {};
    group.add(plane);
  }
  view.request();
}

export function mount(host) {
  panel = el('div', { class: 'vs-obj-ranges', hidden: true });
  host.append(panel);
  for (const event of ['selection', 'job', 'state', 'tab']) on(event, draw);
  on('models', planes);
}
