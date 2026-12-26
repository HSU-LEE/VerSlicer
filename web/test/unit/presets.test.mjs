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

test('any slot can go, also with painted models, as long as each nozzle keeps one', () => {
  const nozzles = S.es.printer.nozzles;
  S.es.filaments = ['A', 'B', 'C']; S.objects = [{ volumes: [{ painted: { color: true } }] }];
  assert.equal(p.canRemove(), true);
  S.es.printer.nozzles = [0.4, 0.4]; S.es.filaments = ['A', 'B'];
  assert.equal(p.canRemove(), false);
  S.es.printer.nozzles = nozzles; S.es.filaments = ['A'];
  assert.equal(p.canRemove(), false);
});
test('the filament window: every filament for the ticked printers, one row for all presets of a name', async () => {
  const { typesOf, ownFilaments } = await import('../../src/sidebar/choose.js'), old = [...engine.vendors], fila = (name, vendor, type, printers) => ({ type: 'filament', name, instantiation: 'true', filament_vendor: [vendor], filament_type: [type], ...(printers && { compatible_printers: printers }) });
  engine.vendors.clear();
  engine.vendors.set('OrcaFilamentLibrary', { a: fila('eSUN PLA @System', 'eSUN', 'PLA'), b: fila('Generic TPU @System', 'Generic', 'TPU') });
  engine.vendors.set('BBL', { m: { type: 'machine_model', name: 'Bambu Lab P1S', default_materials: 'Bambu ABS @BBL P1S' }, n: { type: 'machine_model', name: 'Bambu Lab A1', default_materials: 'Bambu PLA @BBL A1' },
    a: fila('Bambu ABS @BBL P1S', 'Bambu Lab', 'ABS', ['Bambu Lab P1S 0.4 nozzle']), b: fila('Bambu ABS @BBL A1M', 'Bambu Lab', 'ABS', ['Bambu Lab A1 mini 0.4 nozzle']), c: fila('Bambu PLA @BBL A1', 'Bambu Lab', 'PLA', ['Bambu Lab A1 0.4 nozzle']), d: fila('Generic TPU @BBL', 'Generic', 'TPU', ['Bambu Lab P1S 0.4 nozzle']), e: { ...fila('Hidden @base', 'Bambu Lab', 'PLA'), instantiation: 'false' } });
  S.installed = { 'BBL/Bambu Lab P1S': ['0.4'], 'BBL/Bambu Lab A1 mini': ['0.4'] }; S.presets.filament = []; p.offerFilaments(new Map([['Bambu ABS', undefined]]));
  const { printers, rows } = await p.filamentCatalogue();
  assert.deepEqual(printers, ['Bambu Lab P1S', 'Bambu Lab A1 mini']);
  assert.deepEqual(rows.map((r) => [r.name, r.models && [...r.models].sort().join()]), [['Generic TPU', null], ['Bambu ABS', 'Bambu Lab A1 mini,Bambu Lab P1S'], ['eSUN PLA', null]], 'Generic first; nothing for the A1, which is not ticked');
  assert.deepEqual(rows.filter((r) => r.on).map((r) => r.name), ['Bambu ABS', 'eSUN PLA'], 'the usual ones of the printers, and what was ticked before');
  p.defaultFilaments(rows);
  assert.deepEqual(rows.filter((r) => r.on).map((r) => r.name), ['Bambu ABS']);
  assert.deepEqual(typesOf([{ type: 'ASA' }, { type: 'PC' }, { type: 'ABS' }, { type: 'PLA' }]), ['PLA', 'ABS', 'PC', 'ASA']);
  p.readOwn({ '/data/user/web/filament/base/m.json': '{"name":"Mine PLA @P1S","inherits":"","filament_id":["P123"]}', '/data/user/web/filament/n.json': '{"name":"Mine PLA @A1","inherits":"Mine PLA @P1S","filament_id":["P123"]}', '/data/user/web/filament/c.json': '{"name":"Copy","inherits":"Bambu ABS @BBL P1S"}' });
  assert.deepEqual(ownFilaments(), [{ id: 'P123', name: 'Mine PLA' }], 'a copy of a preset of the program is no filament of its own');
  engine.vendors.clear(); for (const [id, files] of old) engine.vendors.set(id, files);
});
test('several colours of a slot', () => {
  Object.assign(S.es, { colors: ['#112233', '#445566'], multi_colors: [['#112233', '#AABBCC'], ['#445566']], gradients: [true, false] });
  assert.deepEqual(p.slotColours(0), { colors: ['#112233', '#AABBCC'], gradient: true });
  assert.deepEqual(p.slotColours(1), { colors: ['#445566'], gradient: false });
});
test('a printer the visitor has made, and presets of a bundle, in the lists', () => {
  p.readOwn({ '/data/user/default/machine/base/My One.json': '{"name":"My One 0.4 nozzle","printer_model":"My One","printer_variant":"0.4"}', '/data/user/default/machine/base/My One 6.json': '{"name":"My One 0.6 nozzle","printer_model":"My One","printer_variant":"0.6"}', '/data/user/default/machine/base/P5.json': '{"name":"Bambu Lab P1S 0.5 nozzle","printer_model":"Bambu Lab P1S","printer_variant":"0.5"}',
    '/data/user/default/_local/77/machine/Other.json': '{"name":"Other","printer_model":"Other one","printer_variant":"0.4"}', '/data/user/default/_local/77/bundle_metadata.json': '{"name":"From a friend"}', '/data/user/default/beds/bed.stl': new Uint8Array(3) });
  assert.deepEqual(p.printerItems().slice(0, 6).map((i) => i.label), ['User presets', 'Bambu Lab P1S 0.5 nozzle', 'My One 0.4 nozzle', 'My One 0.6 nozzle', 'Bundle presets', 'From a friend']);
  assert.deepEqual(p.printerItems()[5].items.map((i) => [i.label, i.value, i.target.model]), [['Other', '_local/77/Other', 'Other one']]);
  assert.deepEqual(p.entryOf('', 'My One').variants.map((v) => v.nozzle), ['0.4', '0.6']);
  const before = S.printer;
  S.printer = { vendor: '', model: 'My One', preset: 'My One 0.4 nozzle' };
  assert.equal(p.nozzlePreset('0.6'), 'My One 0.6 nozzle'); assert.equal(p.printerValue(), 'My One 0.4 nozzle');
  S.printer = { ...before, model: 'Bambu Lab P1S' };
  assert.equal(p.nozzlePreset('0.5'), 'Bambu Lab P1S 0.5 nozzle', 'a nozzle made for a printer of the program');
  S.printer = before; p.readOwn({});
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
  const { leastOf, raw, shown } = await import('../../src/dialogs/flush.js');
  assert.deepEqual([leastOf({ least: [48, 63] }, ['0'], 0), leastOf({ least: [48] }, ['0', '1'], 1), leastOf({ least: [70] }, undefined, 0)], [26, 48, 26]);
  assert.deepEqual([shown(123, 0.3), raw(37, 0.3), raw(5, 0), shown(9e5, 1)], [37, 123, 0, 20000]);
});
test("the colours of the picker are the program's", async () => {
  const { officialColours } = await import('../../src/dialogs/color-picker.js'), ours = JSON.parse(fs.readFileSync(new URL('web/src/sidebar/filament-colors.json', root), 'utf8'));
  const { data } = JSON.parse(fs.readFileSync(new URL('resources/profiles/BBL/filament/filaments_color_codes.json', root), 'utf8'));
  const line = (id, code, ko, en, colors) => [id, code, ko, en, ...colors.map((c) => c.replace(/^(#.{6})FF$/, '$1')).sort()].join();
  assert.deepEqual(Object.keys(ours).flatMap((id) => officialColours(ours, id).map((c) => line(id, c.code, ...c.name, c.colors))).sort(), data.map((c) => line(c.fila_id, c.fila_color_code, c.fila_color_name.ko, c.fila_color_name.en, c.fila_color)).sort(), 'make sidebar/filament-colors.json again from filaments_color_codes.json');
});
