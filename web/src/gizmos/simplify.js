// Simplify; opens from the menus only (04 §5.19, GLGizmoSimplify.cpp). The engine can only be told how many triangles to keep:
// "Detail level", the wireframe and the live preview need more (E11).
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { objectOf, simplify } from '../core/actions.js';
import { ask, el, im, radioGroup } from '../ui/index.js';
import { run } from '../core/actions-registry.js';
import { gizmo } from './gizmo.js';
import { later } from './panels.js';

let ratio = 50;
const close = () => { if (S.tool === 'simplify') run('tool.simplify'); }; // the same tool again closes it
const chosen = () => { const o = objectOf(S.selected[0]?.object); return o && { object: o, name: o.name, triangles: o.triangles }; };
/** Opens the tool, or says that it takes one part at a time. */
export function openSimplify() {
  if (objectOf(S.selected[0]?.object)?.volumes.length > 1) return ask({ icon: 'info', title: tr('Error'), text: tr('Simplification is currently only allowed when a single part is selected') });
  return run('tool.simplify');
}
function fill(host) {
  const now = chosen();
  if (!now) return;
  const left = el('span', { class: 'vs-giz-left' }), show = () => { left.textContent = tr('%d triangles').replace('%d', Math.round(now.triangles * ratio / 100)); };
  const how = (value, label) => radioGroup({ items: [{ value: 'level', label: tr('Detail level'), disabled: true, title: t('gzLater') }, { value: 'ratio', label: tr('Decimate ratio') }].filter((i) => i.value === value), value: 'ratio', label });
  const go = im.button({ label: tr('Apply'), primary: true, onClick: async () => { go.disabled = true; if (await simplify([now.object.id], ratio / 100)) close(); else go.disabled = false; } });
  show();
  host.replaceChildren(im.panel({ label: tr('Simplify'), className: 'vs-giz-simplify' }, im.text(tr('Simplify'), { bold: true }),
    el('div', { class: 'vs-giz-facts' }, el('span', {}, `${tr('Mesh name')}:`), el('span', {}, now.name), el('span', {}, `${tr('Triangles')}:`), el('span', {}, now.triangles)), im.separator(),
    how('level', tr('Detail level')), how('ratio', tr('Decimate ratio')),
    im.slider({ label: left, name: tr('Decimate ratio'), value: ratio, min: 1, max: 100, step: 1, digits: 0, unit: '%', onInput: (v) => { ratio = v; show(); } }),
    later(im.check({ label: tr('Show wireframe') }), t('gzLater')), im.row(go, im.button({ label: tr('Cancel'), onClick: () => close() }))));
}
let host = null;
export default gizmo({
  id: 'simplify', tooltip: 'Simplify', inBar: () => false, enabled: (selection) => selection.length > 0 && new Set(selection.map((s) => s.object)).size === 1,
  panel(box) { host = box; fill(box); }, refresh() { if (host) fill(host); }, leave() { host = null; }, reason: () => t('gzLater'),
});
