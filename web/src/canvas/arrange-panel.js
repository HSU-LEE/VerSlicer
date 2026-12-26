// The Arrange options under their button (GLCanvas3D::_render_arrange_menu; 04 §3.3); values: arrange.* of core/prefs.js.
// "Allow multiple materials", "Avoid extrusion calibration region" and "Align to Y axis" are kept but need E7 to do something.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { run } from '../core/actions-registry.js';
import { emit, on } from '../core/bus.js';
import { DEFAULTS, pref, setPref } from '../core/prefs.js';
import { im, narrow } from '../ui/index.js';

let host = null, panel = null;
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
/** The engine does not take these three yet (E7). */
const LATER = () => ({ disabled: true, title: t('obLater') });
const KEYS = { gap: 'arrange.min_object_distance_fff', rotate: 'arrange.enable_rotation_fff', multi: 'arrange.allow_multi_materials_on_same_plate', avoid: 'arrange.avoid_extrusion_cali_region', align: 'arrange.align_to_y_axis' };
function draw() {
  panel?.remove();
  const scanner = S.es?.printer.bbl && ['1', true].includes([S.cfg.printer.scan_first_layer].flat()[0]), rotate = pref(KEYS.rotate);
  const box = (key, label, more = {}) => im.check({ label, checked: Boolean(pref(KEYS[key])), onChange: (v) => { setPref(KEYS[key], v); if (key === 'rotate') { if (v) setPref(KEYS.align, false); draw(); } }, ...more });
  panel = im.panel({ label: tr('Arrange options'), className: 'vs-cv-arrange', id: 'arrange-panel' },
    im.slider({ label: tr('Spacing'), value: Number(pref(KEYS.gap)), min: 0, max: 100, step: 0.01, width: 87, onChange: (v) => setPref(KEYS.gap, String(v)) }),
    im.text(tr('0 means auto spacing.')), im.separator(),
    box('rotate', tr('Auto rotate for arrangement')), box('multi', tr('Allow multiple materials on same plate'), LATER()),
    ...(scanner ? [box('avoid', tr('Avoid extrusion calibration region'), LATER())] : []),
    box('align', tr('Align to Y axis'), LATER()), im.separator(),
    im.row(im.button({ label: tr('Arrange'), onClick: () => run('arrange.all') }), im.button({ label: tr('Reset'), onClick: () => {
      for (const k of Object.values(KEYS)) setPref(k, DEFAULTS[k]);
      setPref(KEYS.align, [S.cfg.printer.printer_structure].flat()[0] === 'i3');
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
  new ResizeObserver(place).observe(host);
}
