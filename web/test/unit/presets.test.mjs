import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { S, engine } = await ready(), p = await import('../../src/core/presets.js'), { setPref } = await import('../../src/core/prefs.js');
const root = new URL('../../../', import.meta.url), labels = (items) => items.map((i) => (i.split ? `[${i.label}]` : i.items ? `${i.label} > ${i.items.map((s) => s.label).join(', ')}` : i.label));

const variants = (model, ...sizes) => sizes.map((nozzle) => ({ nozzle, preset: `${model} ${nozzle} nozzle` }));
S.printers = [{ vendor: 'BBL', model: 'Bambu Lab P1S', variants: variants('Bambu Lab P1S', '0.4', '0.2', '0.6') }, { vendor: 'BBL', model: 'Bambu Lab A1 mini', variants: variants('Bambu Lab A1 mini', '0.4', '0.6') }, { vendor: 'BBL', model: 'Bambu Lab A1', variants: variants('Bambu Lab A1', '0.4') }, { vendor: 'Prusa', model: 'MK4S', variants: variants('MK4S', '0.5') }];
S.printer = { vendor: 'BBL', model: 'Bambu Lab P1S', preset: 'Bambu Lab P1S 0.6 nozzle' };
S.es.printer.nozzles = [0.6];
S.defs.curr_bed_type = { values: ['Cool Plate', 'Engineering Plate', 'High Temp Plate'], labels: ['Smooth Cool Plate', 'Engineering Plate', 'Smooth High Temp Plate'] };
engine.vendors.set('BBL', {
  a: { type: 'machine_model', name: 'Bambu Lab P1S', not_support_bed_type: 'Smooth Cool Plate;Cool Plate', default_materials: 'Bambu PLA Basic @BBL X1C;Generic PLA @BBL X1C;Bambu ABS @BBL X1C;Bambu PETG HF @BBL X1C' },
  b: { type: 'filament', name: 'Bambu PLA Basic @base', filament_id: 'GFA00' }, c: { type: 'filament', name: 'Bambu PLA Basic @BBL X1C', inherits: 'Bambu PLA Basic @base' }, d: { type: 'filament', name: 'Generic PLA @BBL X1C', default_filament_colour: ['#26a69a'] },
  e: { type: 'filament', name: 'fdm_filament_pla', nozzle_temperature: ['210'] }, f: { type: 'filament', name: 'Own PLA', inherits: 'fdm_filament_pla' },
});
const spool = (name, vendor, type, more) => ({ name, alias: name.replace(/ @.*/, ''), vendor, type, compatible: true, user: false, ...more });

test('the printer list: own ones, then one row for each ticked model', () => {
  p.install({ 'Prusa/MK4S': ['0.5'], 'BBL/Bambu Lab P1S': ['0.4'], 'BBL/Bambu Lab A1 mini': ['0.4'], 'BBL/Bambu Lab A1': ['0.4'], 'Gone/X': ['0.4'] });
  p.readOwn({ '/data/user/web/machine/my.json': '{"name":"my P1S","inherits":"Bambu Lab P1S 0.4 nozzle"}', '/data/user/web/machine/B.json': '{"name":"Big","inherits":"MK4S 0.5 nozzle"}', '/data/user/web/filament/x.json': '{"name":"X","inherits":"Bambu PLA Basic @BBL X1C"}' });
  assert.deepEqual(labels(p.printerItems()), ['[User presets]', 'Big', 'my P1S', '[System presets]', 'Bambu Lab A1', 'Bambu Lab A1 mini', 'Bambu Lab P1S', 'MK4S']);
  assert.equal(p.printerValue(), 'BBL/Bambu Lab P1S');
  S.es.dirty.printer.changed = ['nozzle_type'];
  assert.ok(labels(p.printerItems()).includes('* Bambu Lab P1S'));
  S.es.dirty.printer.changed = [];
  assert.equal(p.profileValue('filament', 'X', 'filament_id'), 'GFA00', 'an own preset has the values of its parent');
});
test('another model keeps the nozzle when it has that size', () => {
  assert.equal(p.samePreset('BBL', 'Bambu Lab A1 mini'), 'Bambu Lab A1 mini 0.6 nozzle');
  assert.equal(p.samePreset('BBL', 'Bambu Lab A1'), 'Bambu Lab A1 0.4 nozzle');
  assert.deepEqual(labels(p.nozzleItems()), ['0.2', '0.4', '0.6']);
  assert.equal(p.nozzlePreset('0.8'), null);
});
test('plates the model does not take are left out by their label', () => assert.deepEqual(p.bedItems().map((b) => b.value), ['Engineering Plate', 'High Temp Plate']));

test('the filament list: own ones, then a second list for each maker', () => {
  S.presets = { print: [], printer: [], filament: [spool('eSUN PLA @BBL', 'eSUN', 'PLA'), spool('Generic PLA @BBL X1C', 'Generic', 'PLA'), spool('Bambu ABS @BBL X1C', 'Bambu Lab', 'ABS'), spool('Bambu PLA Basic @BBL X1C', 'Bambu Lab', 'PLA'), spool('Bambu PETG HF @BBL X1C', 'Bambu Lab', 'PETG'), spool('Bambu PLA Basic @BBL A1', 'Bambu Lab', 'PLA', { compatible: false }), spool('zeta', 'Bambu Lab', 'PLA', { user: true }), spool('Alpha', '', 'ABS', { user: true })] };
  S.es.filaments = ['Bambu ABS @BBL X1C'];
  assert.deepEqual(labels(p.filamentItems(0)), ['[User presets]', 'Alpha', 'zeta', '[System presets]', 'Bambu > Bambu PLA Basic, Bambu PETG HF, Bambu ABS', 'Generic > Generic PLA']);
  assert.equal(typeof p.filamentItems(0).at(-1).items[0].icon, 'function', 'a preset with a colour of its own shows it');
  assert.equal(p.filamentColour('Generic PLA @BBL X1C'), '#26A69A');
  p.offerFilaments(new Map([['eSUN PLA', true], ['Generic PLA', false], ['Bambu ABS', false]]));
  assert.deepEqual(labels(p.filamentItems(0)).slice(4), ['Bambu > Bambu PLA Basic, Bambu PETG HF, Bambu ABS', 'eSUN > eSUN PLA'], 'the chosen one always stays');
  setPref('group_filament_presets', '2');
  assert.deepEqual(labels(p.filamentItems(0)).slice(0, 3), ['[User presets]', 'ABS > Alpha', 'PLA > zeta']);
  setPref('group_filament_presets', '1');
});

test('a preset inherits from those of its own maker', () => {
  engine.vendors.set('OrcaFilamentLibrary', { a: { type: 'filament', name: 'fdm_filament_pla', nozzle_temperature: ['220'] }, b: { type: 'filament', name: 'Generic PLA @System', inherits: 'fdm_filament_pla' } });
  assert.deepEqual(['Generic PLA @System', 'Own PLA'].map((n) => p.profileValue('filament', n, 'nozzle_temperature')[0]), ['220', '210']);
});

test('taking a slot out', () => {
  assert.deepEqual(p.withoutSlot(['0', '12', '13', '21', '0', '23', '31', '32', '0', 'a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'], 3, 1), ['0', '13', '31', '0', 'a', 'c', 'g', 'i']);
  S.es.filaments = ['A', 'B', 'C']; S.objects = [{ volumes: [{ painted: { color: true } }] }];
  assert.deepEqual([0, 1, 2].map(p.canRemove), [false, false, true]);
  S.objects = [{ volumes: [{ painted: {} }] }];
  assert.deepEqual([0, 1, 2].map(p.canRemove), [true, true, true]);
  S.es.filaments = ['A'];
  assert.equal(p.canRemove(0), false);
});
test('several colours of a slot', () => {
  S.es.colors = ['#112233', '#445566'];
  S.cfg.project = { filament_multi_colour: ['#112233 #AABBCC', '#000000 #FFFFFF'], filament_colour_type: ['0', '1'] };
  assert.deepEqual(p.slotColours(0), { colors: ['#112233', '#AABBCC'], gradient: true });
  assert.deepEqual(p.slotColours(1), { colors: ['#445566'], gradient: false }, 'left over from another colour');
});

test('AMS pictures: two big ones or four small ones on a page', async () => {
  const { amsPage } = await import('../../src/sidebar/nozzles.js');
  assert.deepEqual(amsPage([0, 0], 0), { shown: [], pages: 1 });
  assert.deepEqual(amsPage([1, 3], 0), { shown: [4, 1, 1], pages: 2 });
  assert.deepEqual(amsPage([1, 3], 5), { shown: [1], pages: 2 });
});
test('the page for choosing printers', async () => {
  const { modelName, vendorsOf } = await import('../../src/sidebar/choose.js'), all = [...S.printers, { vendor: 'Custom', model: 'Generic Klipper Printer' }];
  assert.deepEqual(vendorsOf(all).map((v) => v.title), ['Custom Printer', 'Bambu Lab', 'Prusa']);
  assert.deepEqual(vendorsOf(all, 'mini bbl').flatMap((v) => v.models.map(modelName)), ['A1 mini']);
});
test('flush volumes are shown times the multiplier', async () => {
  const { raw, shown } = await import('../../src/dialogs/flush.js');
  assert.deepEqual([shown(123, 0.3), raw(37, 0.3), raw(5, 0), shown(9e5, 1)], [37, 123, 0, 20000]);
});
test("the colours of the picker are the program's", async () => {
  const { officialColours } = await import('../../src/dialogs/color-picker.js'), ours = JSON.parse(fs.readFileSync(new URL('web/src/sidebar/filament-colors.json', root), 'utf8'));
  const { data } = JSON.parse(fs.readFileSync(new URL('resources/profiles/BBL/filament/filaments_color_codes.json', root), 'utf8'));
  const line = (id, code, ko, en, colors) => [id, code, ko, en, ...colors.map((c) => c.replace(/^(#.{6})FF$/, '$1')).sort()].join();
  assert.deepEqual(Object.keys(ours).flatMap((id) => officialColours(ours, id).map((c) => line(id, c.code, ...c.name, c.colors))).sort(), data.map((c) => line(c.fila_id, c.fila_color_code, c.fila_color_name.ko, c.fila_color_name.en, c.fila_color)).sort(), 'make sidebar/filament-colors.json again from filaments_color_codes.json');
});
