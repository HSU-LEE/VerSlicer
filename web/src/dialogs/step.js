// "Step file import parameters": how fine the triangles of a STEP file are (StepMeshDialog.cpp; 06 §14.4). It comes when Preferences ask for it.
import { tr } from '../i18n.js';
import { answer } from '../core/bus.js';
import { pref, setPref } from '../core/prefs.js';
import { countTriangles, stopStep } from '../step.js';
import { checkBox, el, link, openDialog, textInput } from '../ui/index.js';
import { ask } from './ask.js';

/** Answers the question 'step' of core/import.js: { linear, angle, split }, or 'cancel': the file is not opened. */
export async function open({ bytes, linear, angle }) {
  const now = { linear, angle }, count = el('span', { 'aria-live': 'polite', data: { value: 'triangles' } }, '0');
  let counted = '';
  const recount = async () => {
    if (counted === `${now.linear}/${now.angle}`) return;
    const mine = counted = `${now.linear}/${now.angle}`;
    count.textContent = tr('Calculating, please wait...');
    try { const n = await countTriangles(bytes.slice(0), { ...now }); if (mine === counted) count.textContent = String(n); } catch (e) { if (e.code !== 'canceled') { console.warn(e); count.textContent = '0'; } }
  };
  /** A slider and a field for one number. */
  const row = (key, name, { min, max, step, digits, wrong }) => {
    const slider = el('input', { type: 'range', class: 'vs-dlg-step-slider', min, max, step, value: now[key], 'aria-label': tr(name), oninput: () => { now[key] = Number(slider.value); field.value = now[key].toFixed(digits); }, onchange: recount });
    const field = textInput({ value: now[key].toFixed(digits), width: 100, inputmode: 'decimal', name: tr(name), 'data-key': key, onInput: (text) => { const v = Number(text.replace(',', '.')); if (v >= min && v <= max) slider.value = v; }, onChange: async (text) => {
      const v = Number(text.replace(',', '.'));
      if (text.trim() && v >= min && v <= max) { now[key] = v; slider.value = v; recount(); } else { field.value = now[key].toFixed(digits); await ask({ icon: 'warning', title: 'VerSlicer', text: tr(wrong) }); }
    } });
    return el('div', { class: 'vs-dlg-step-row' }, el('span', {}, `${tr(name)}: `), slider, field);
  };
  const split = checkBox({ label: tr('Split compound and compsolid into multiple objects'), checked: pref('is_split_compound') }), never = checkBox({ label: tr("Don't show again") });
  const dialog = openDialog({
    title: tr('Step file import parameters'), className: 'vs-dlg-step', buttons: ['ok', 'cancel'], extra: never, body: [
      el('div', { class: 'vs-dlg-step-tip' }, el('p', {}, tr('Smaller linear and angular deflections result in higher-quality transformations but increase the processing time.')), link({ label: tr('Wiki Guide'), href: 'https://www.orcaslicer.com/wiki/import_export#step' })),
      row('linear', 'Linear Deflection', { min: 0.001, max: 0.1, step: 0.001, digits: 3, wrong: 'Please input a valid value (0.001 < linear deflection < 0.1)' }),
      row('angle', 'Angle Deflection', { min: 0.01, max: 1, step: 0.01, digits: 2, wrong: 'Please input a valid value (0.01 < angle deflection < 1.0)' }),
      split, el('p', {}, `${tr('Number of triangular facets')}: `, count),
    ],
  });
  recount();
  const result = await dialog.closed;
  stopStep();
  if (result !== 'ok') return 'cancel';
  if (never.checked) setPref('enable_step_mesh_setting', false);
  setPref('is_split_compound', split.checked);
  setPref('linear_defletion', now.linear.toFixed(3));
  setPref('angle_defletion', now.angle.toFixed(2));
  return { ...now, split: split.checked };
}
answer('step', open);
