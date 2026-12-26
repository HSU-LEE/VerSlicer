// What the settings about to change will do, in the desktop's sentences (AssistantSettingDescriptions.cpp). Pure but for the language.
import { t, tr } from '../i18n.js';

const num = (v) => Number.parseFloat(String(v)) || 0;
const on = (v) => /^(1|true|on|yes)$/i.test(String(v));

/** rows: [{ key, from, to }] */
export function expectedEffects(rows) {
  let time = false, material = false, sticks = false, stronger = false, faster = false;
  for (const { key, from, to } of rows) {
    if (/brim|bed|first_layer/.test(key) || key === 'initial_layer_print_height') if (num(to) > 0) sticks = material = time = true;
    if (/support/.test(key) && on(to)) material = time = true;
    if (/^(sparse_infill_density|wall_loops|top_shell_layers|bottom_shell_layers)$/.test(key) && num(to) > num(from)) stronger = time = material = true;
    if (key === 'layer_height') { if (num(to) > num(from)) faster = true; } else if (/speed/.test(key)) { if (num(to) > num(from)) faster = true; else if (num(to) < num(from)) time = true; }
  }
  return [
    sticks && tr('The first layer should stick to the bed more reliably.'),
    stronger && tr('The part should be stronger and less brittle.'),
    faster && tr('Print time may be slightly shorter.'),
    time && !faster && tr('Print time may be slightly longer.'),
    material && tr('Filament use may increase slightly.'),
  ].filter(Boolean);
}

/** One sentence per kind of change that was made, as the desktop's assistant sums them up (summarize_applied_changes). */
export function summary(rows, actions = []) {
  const lines = new Set();
  for (const { key, from, to } of rows) {
    if (/brim/.test(key)) lines.add(String(to) === 'no_brim' || (key === 'brim_width' && !num(to)) ? tr('Turned brim off.') : tr('Enabled brim — extra plastic around the bottom for better adhesion.'));
    else if (key === 'enable_support') lines.add(on(to) && !rows.some((r) => r.key === 'support_type' && /^normal/.test(r.to)) ? tr('Enabled tree supports for overhanging parts.') : tr('Print settings updated.'));
    else if (key === 'support_type') continue;
    else if (/speed|acceleration/.test(key)) lines.add(tr('Adjusted print speed.'));
    else if (/sparse_infill|wall_loops|shell_layers/.test(key)) lines.add(num(to) > num(from) ? tr('Adjusted infill and walls to make the part stronger.') : tr('Print settings updated.'));
    else if (/layer_height|layer_print_height/.test(key)) lines.add(tr('Adjusted layer height.'));
    else if (/temp/.test(key)) lines.add(tr('Adjusted print temperature.'));
    else lines.add(tr('Print settings updated.'));
  }
  const done = { rotate: tr('Rotated the selected model.'), orient: tr('Rotated the selected model.'), scale: tr('Resized the model.'), height: tr('Resized the model.'), fit: tr('Resized the model.'), arrange: tr('Re-arranged models on the build plate.'),
    center: tr('Moved the model.'), mirror: tr('Mirrored the model.'), repair: tr('Repaired the mesh.'), delete: tr('Deleted the selected model.'), cut: tr('Modified model geometry.'), copies: t('asCopied') };
  for (const type of actions) if (done[type]) lines.add(done[type]);
  const all = [...lines];
  return all.length > 1 ? all.map((s, i) => `${i + 1}. ${s}`).join('\n') : all[0] ?? '';
}
