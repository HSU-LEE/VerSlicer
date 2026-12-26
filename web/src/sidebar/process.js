// Process title bar: Global/Objects (S.scope), mode slider, table, compare (02 §9). settings/preset-bar.js and settings/pages.js follow below it.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { emit, on } from '../core/bus.js';
import * as compare from '../dialogs/compare.js';
import { setMode } from '../settings/pages.js';
import { icon, iconButton, modeSwitch, switchButton, titleBar } from '../ui/index.js';

/** Something in the list has settings of its own: "Objects" is drawn in their colour (ObjectList::has_any_settings). */
const special = (config) => Object.keys(config ?? {}).some((k) => k !== 'extruder');
export const ownSettings = () => S.objects.some((o) => special(o.config) || o.volumes.some((v) => special(v.config)));


export function mount(host) {
  let shown = S.scope, blinking = 0;
  const arrow = icon('tips_arrow', 16, { className: 'vs-side-arrow' });
  const scope = switchButton({ labels: [tr('Global'), tr('Objects')], maxWidth: 120, name: tr('Objects'), className: 'vs-side-scope', 'data-control': 'scope', onChange: (on) => { stop(); S.scope = shown = on ? 'objects' : 'global'; emit('state'); } });
  const mode = modeSwitch({ value: S.mode, onChange: (value) => setMode(value) });
  const tool = (name, title, onClick, action, spoken = title) => iconButton({ icon: name, title, name: spoken, onClick, className: 'vs-side-tool', 'data-control': action });
  const cycle = tool('advanced', tr('Cycle settings visibility'), () => mode.next(), 'mode'), all = tool('table', () => `${tr("View all object's settings")}\n${t('obLater')}`, null, 'table', tr("View all object's settings")), both = tool('compare', tr('Compare presets'), () => compare.open('print'), 'compare');
  host.append(titleBar({ icon: 'process', title: tr('Process'), left: [scope, arrow], className: 'vs-side-title vs-side-process-title' }, cycle, mode, all, both));
  cycle.classList.add('vs-side-near');
  all.disabled = true; // until objects/table.js is built

  function stop() { clearInterval(blinking); arrow.classList.remove('vs-side-on'); }
  /** The program went to the objects by itself: the arrow blinks beside the switch, 11 steps of 300 ms. */
  function blink() {
    let n = 0;
    stop();
    blinking = setInterval(() => { arrow.classList.toggle('vs-side-on', n % 2 === 0); if (++n > 10) stop(); }, 300);
  }
  const draw = () => {
    if (S.scope !== shown) { shown = S.scope; if (shown === 'objects') blink(); else stop(); }
    scope.on = S.scope === 'objects';
    scope.warn = S.scope === 'global' && ownSettings() ? 1 : undefined;
    mode.disabled = S.mode === 'develop';
    if (S.mode !== 'develop') mode.value = S.mode;
  };
  for (const event of ['state', 'job', 'mode']) on(event, draw);
  draw();
}
