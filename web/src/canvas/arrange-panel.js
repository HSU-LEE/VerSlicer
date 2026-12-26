// The Arrange options under their button (GLCanvas3D::_render_arrange_menu; 04 §3.3); values: arrange.* of core/prefs.js.
// Printing by object has a spacing and turning of its own: arrangeKeys() of core/plates.js.
import { S } from '../state.js';
import { tr } from '../i18n.js';
import { run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { arrangeKeys, scansFirstLayer } from '../core/plates.js';
import { DEFAULTS, pref, setPref } from '../core/prefs.js';
import { im, narrow } from '../ui/index.js';

let host = null, panel = null, shown = null; // shown: the preferences the panel edits
export const arrangeOpen = () => Boolean(panel);
export function closeArrange() {
  if (!panel) return false;
  panel.remove(); panel = null;
  emit('arrange');
  return true;
}
export function toggleArrange() {
  if (closeArrange()) return;
  if (S.tool !== 'none') run(`tool.${S.tool}`); // a tool and this panel exclude each other
  draw();
  emit('arrange');
}
function draw() {
  panel?.remove();
  const keys = shown = arrangeKeys(), rotate = Boolean(pref(keys.rotate));
  const box = (key, label, more = {}) => im.check({ label, checked: Boolean(pref(keys[key])), onChange: (v) => { setPref(keys[key], v); if (key === 'rotate') { if (v) setPref(keys.align, false); draw(); } }, ...more });
  panel = im.panel({ label: tr('Arrange options'), className: 'vs-cv-arrange', id: 'arrange-panel' },
    im.slider({ label: tr('Spacing'), value: Number(pref(keys.gap)), min: 0, max: 100, step: 0.01, width: 87, onChange: (v) => setPref(keys.gap, String(v)) }),
    im.text(tr('0 means auto spacing.')), im.separator(),
    box('rotate', tr('Auto rotate for arrangement')), box('multi', tr('Allow multiple materials on same plate')),
    ...(scansFirstLayer() ? [box('avoid', tr('Avoid extrusion calibration region'))] : []),
    box('align', tr('Align to Y axis'), { disabled: rotate }), im.separator(),
    im.row(im.button({ label: tr('Arrange'), onClick: () => run('arrange.all') }), im.button({ label: tr('Reset'), onClick: () => {
      for (const k of Object.values(keys)) setPref(k, DEFAULTS[k]);
      setPref(keys.align, [S.cfg.printer.printer_structure].flat()[0] === 'i3');
      draw();
    } })));
  host.append(panel);
  place();
}
function place() {
  if (!panel) return;
  panel.classList.toggle('vs-cv-sheet', narrow());
  const button = host.querySelector('[data-action="arrange.panel"]'), a = button?.getBoundingClientRect(), h = host.getBoundingClientRect();
  panel.style.left = narrow() || !a ? '' : `${Math.round(Math.max(0, Math.min(a.left - h.left - 1, h.width - panel.offsetWidth)))}px`;
}
export function mount(at) {
  host = at;
  on('tab', closeArrange);
  on('slicing', closeArrange);
  on('printer', () => { if (panel) draw(); });
  on('job', () => { if (panel && arrangeKeys().gap !== shown.gap) draw(); }); // another order of printing
  new ResizeObserver(place).observe(host);
}
