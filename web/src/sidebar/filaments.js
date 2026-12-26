// Filament title bar and slots in two columns (02 §6).
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { on } from '../core/bus.js';
import { pref } from '../core/prefs.js';
import { addFilament, canRemove, chooseFilament, editSlot, filamentItems, flushDefaults, maxFilaments, profileValue, removeFilament, setFilamentColor, slotColours } from '../core/presets.js';
import * as picker from '../dialogs/color-picker.js';
import * as flush from '../dialogs/flush.js';
import { openWindow } from '../settings/window.js';
import { button, colorField, comboBox, el, icon, iconButton, openMenu, pickColor, titleBar } from '../ui/index.js';
import { chooseFilaments } from './choose.js';
import { command, free, notConnected } from './printer.js';

export const swatch = (slot, size = 18, more = {}) => { const { colors, gradient } = slotColours(slot); return colorField({ colors, gradient, text: String(slot + 1), width: size, height: size, ...more }); };
export const shortName = (name) => S.presets.filament.find((p) => p.name === name)?.alias ?? name;

/** "Bambu" at the front is drawn as its sign. */
function words(slot, node, item) {
  const sign = item.label.startsWith('Bambu ');
  node()?.classList.toggle('vs-side-sign', sign);
  return sign ? item.label.slice(6) : item.label;
}
function hint(name) {
  const notes = [profileValue('filament', name, 'filament_notes') ?? ''].flat().join('\n').trim();
  return notes ? `${name}\n${notes.length > 200 ? `${notes.slice(0, 197)}...` : notes}` : name;
}

export function mount(host) {
  const tool = (name, title, control, onClick, near) => iconButton({ icon: name, title, 'data-control': control, onClick, className: `vs-side-tool ${near ? 'vs-side-near' : ''}`.trim() });
  const volumes = button({ label: tr('Flushing volumes'), type: 'compact', className: 'vs-side-flush', 'data-control': 'flush', onClick: () => flush.open() });
  const less = tool('delete_filament', tr('Remove last filament'), 'filament-remove', () => removeFilament(), true);
  const more = tool('add_filament', () => (S.es?.filaments.length >= maxFilaments() ? t('sdFull', { n: maxFilaments() }) : tr('Add one filament')), 'filament-add', () => addFilament());
  more.setAttribute('aria-label', tr('Add one filament'));
  const ams = tool('ams_fila_sync', tr('Synchronize filament list from AMS'), 'ams-sync', () => notConnected()), gear = tool('settings', tr('Set filaments to use'), 'filaments', () => chooseFilaments());
  const rows = el('div', { class: 'vs-side-slots' });
  host.append(titleBar({ icon: 'filament', title: tr('Filament'), className: 'vs-side-title', onToggle: (open) => { rows.hidden = !open; } }, volumes, less, more, ams, gear), rows);

  function menu(slot, node) {
    const can = canRemove();
    openMenu([
      { label: tr('Edit'), run: async () => { if (await editSlot(slot)) openWindow('filament'); } },
      { label: tr('Delete'), enabled: can, run: () => removeFilament(slot) },
      { label: tr('Merge with'), enabled: can, items: S.es.filaments.flatMap((name, other) => (other === slot ? [] : [{ label: shortName(name), icon: () => swatch(other, 22), run: () => removeFilament(slot, other) }])) },
    ], node, { gap: 14, label: t('sdFilamentNo', { n: slot + 1 }) });
  }
  async function colour(slot, node) {
    const { colors, gradient } = slotColours(slot), name = S.es.filaments[slot];
    if (/^Bambu/.test(shortName(name))) { const got = await picker.open({ slot, name, colors, gradient, near: node }); if (got !== undefined) return got && setFilamentColor(slot, got.colors, got.gradient); }
    const got = await pickColor(colors[0], { near: node });
    if (got) await setFilamentColor(slot, got);
    return null;
  }
  function makeRow(slot) {
    const name = t('sdFilamentNo', { n: slot + 1 });
    let list = null;
    list = comboBox({ label: name, width: '100%', maxWidth: 'double', className: 'vs-side-filament', 'data-control': `filament-${slot}`, title: () => hint(S.es.filaments[slot]),
      text: (item) => words(slot, () => list, item),
      items: () => [...filamentItems(slot, (c) => colorField({ colors: [c], width: 16, height: 16 })), command('Add/Remove filaments', () => chooseFilaments())],
      onChange: async (value) => { await chooseFilament(slot, value); last = ''; draw(); } });
    list.querySelector('.vs-combo-icon').after(icon('BambuStudioBlack', 14, { className: 'vs-side-brand' }));
    const dots = iconButton({ icon: 'menu_filament', title: tr('Click to edit preset'), 'data-control': `filament-menu-${slot}`, onClick: () => menu(slot, dots) });
    const row = el('div', { class: 'vs-side-slot' }, list, dots);
    /** The square; the number stays, the colours change. */
    row.paint = () => {
      const look = JSON.stringify(slotColours(slot));
      if (look === row.look) return;
      const old = row.square, focused = old === document.activeElement;
      row.look = look;
      row.square = swatch(slot, 18, { title: tr('Click to select filament color'), name, onClick: () => colour(slot, row.square), 'data-control': `filament-colour-${slot}` });
      if (old) old.replaceWith(row.square); else row.prepend(row.square);
      if (focused) row.square.focus();
    };
    row.list = list;
    return row;
  }

  /** Orange while the volumes are those of the program. */
  const usual = (yes) => { volumes.setStyle(yes ? 'confirm' : 'regular'); volumes.classList.toggle('vs-side-changed', !yes); };
  let last = '';
  function draw() {
    const names = S.printerReady ? S.es.filaments : [], ready = free(), changed = names.length && S.es.dirty.filament.changed.length > 0;
    const now = JSON.stringify([names, ready, S.phase, S.slot, changed, S.es?.multi_colors, S.es?.gradients, S.es?.colors, S.cfg.project?.flush_multiplier, S.cfg.project?.flush_volumes_matrix, pref('filaments_area_preferred_count'), S.presets.filament.length, S.es?.printer.max_filaments]);
    if (now === last) return;
    last = now;
    while (rows.children.length > names.length) rows.lastChild.remove();
    while (rows.children.length < names.length) rows.append(makeRow(rows.children.length));
    for (const [slot, row] of [...rows.children].entries()) { row.paint(); row.list.value = names[slot]; row.list.disabled = !ready; }
    rows.style.setProperty('--vs-side-rows', Math.ceil(Math.max(8, Math.min(99, Number(pref('filaments_area_preferred_count')) || 10)) / 2));
    rows.classList.toggle('vs-side-one', names.length === 1);
    volumes.hidden = names.length < 2; less.hidden = !names.length || !canRemove();
    const plain = (S.cfg.project?.flush_multiplier ?? []).every((v) => Number(v) === 1);
    usual(plain);
    // Without a multiplier the volumes themselves decide (is_flush_config_modified).
    if (plain && names.length > 1 && S.phase !== 'slicing') flushDefaults().then((d) => { if (d && now === last) usual(d.nozzles.flatMap((n) => n.matrix).every((v, i) => Math.round(v) === Math.round(Number(S.cfg.project.flush_volumes_matrix[i])))); });
    less.disabled = !ready; volumes.disabled = !ready || S.phase === 'slicing'; // it needs the engine
    more.disabled = !ready || !names.length || names.length >= maxFilaments();
  }
  for (const event of ['state', 'job', 'printer', 'prefs']) on(event, draw);
  draw();
}
