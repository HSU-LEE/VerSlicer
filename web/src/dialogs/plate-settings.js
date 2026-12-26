// Plate Settings and Edit Plate Name (PlateSettingsDialog.cpp, PlateNameEditDialog; 04 §10.3, §10.4), and the actions of the buttons on a plate.
// Only the name can be changed yet: for the rest the engine has no command (E4), so it is shown greyed and says why.
import { S } from '../state.js';
import { t, tr } from '../i18n.js';
import { define } from '../core/actions-registry.js';
import { MAX_PLATES, isLocked, lockPlate, movePlateToFront, removePlate, renamePlate } from '../core/plates.js';
import { comboBox, el, openDialog, textInput } from '../ui/index.js';
import * as filamentMap from './filament-map.js';

const row = (label, field) => el('label', { class: 'vs-cv-field' }, el('span', {}, label), field);
const nameField = (plate) => textInput({ value: S.plates[plate] ?? '', width: 240, maxlength: 250, 'aria-label': tr('Plate name') });
const save = (plate, name) => (name === S.plates[plate] ? true : renamePlate(plate, name));

/** Edit Plate Name; the answer is true when it was changed. */
export async function editName(plate = S.plate) {
  const name = nameField(plate), result = await openDialog({ title: tr('Edit Plate Name'), className: 'vs-cv-platename', body: row(tr('Plate name'), name), buttons: ['ok', 'cancel'] }).closed;
  return result === 'ok' && save(plate, name.input.value.trim());
}
/** Plate Settings */
export async function open(plate = S.plate) {
  const name = nameField(plate), fixed = (label) => comboBox({ items: [{ value: '', label }], value: '', width: 240, disabled: true });
  const rows = [row(tr('Plate name'), name), row(tr('Bed type'), fixed(tr('Same as Global Plate Type'))), row(tr('Print sequence'), fixed(tr('Same as Global Print Sequence'))), row(tr('Spiral vase'), fixed(tr('Same as Global'))),
    row(tr('First layer filament sequence'), fixed(tr('Auto'))), row(tr('Other layer filament sequence'), fixed(tr('Auto'))), el('p', { class: 'vs-cv-hint' }, t('cvPlateOwn'))];
  const result = await openDialog({ title: tr('Plate Settings'), className: 'vs-cv-plateset', width: 650, body: el('div', { class: 'vs-cv-fields' }, rows), buttons: ['ok', 'cancel'] }).closed;
  return result === 'ok' && save(plate, name.input.value.trim());
}

const idle = () => S.phase !== 'slicing' && S.printerReady && !S.busy && S.tab === 'prepare', of = (ctx) => ctx?.plate ?? S.plate;
define({ id: 'plate.rename', enabled: idle, run: (ctx) => editName(of(ctx)) });
define({ id: 'plate.settings', enabled: idle, run: (ctx) => open(of(ctx)) });
define({ id: 'plate.lock', enabled: (ctx) => idle() && !isLocked(of(ctx)), run: (ctx) => lockPlate(of(ctx), true) });
define({ id: 'plate.unlock', enabled: (ctx) => idle() && isLocked(of(ctx)), run: (ctx) => lockPlate(of(ctx), false) });
define({ id: 'plate.front', enabled: (ctx) => idle() && of(ctx) > 0 && S.plates.length <= MAX_PLATES, run: (ctx) => movePlateToFront(of(ctx)) });
define({ id: 'plate.delete', enabled: () => idle() && S.plates.length > 1, run: (ctx) => removePlate(of(ctx)) });
export const groupFilaments = () => filamentMap.open();
