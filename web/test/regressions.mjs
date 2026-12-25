// Defects found in review, each as the shortest way to hit it. Every one printed or lost something wrong.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const engineDir = process.env.VS_ENGINE_DIR ?? path.join(root, 'engine');
const { default: create } = await import(path.join(engineDir, 'verslicer.js'));
const wasmBinary = fs.readFileSync(path.join(engineDir, 'verslicer.wasm'));

async function start(preset, vendor = 'BBL') {
  const m = await create({ wasmBinary, onProgress() {}, print() {}, printErr() {} });
  const call = (name, args = {}) => { const r = JSON.parse(m.call(name, JSON.stringify(args))); if (!r.ok) throw new Error(r.error); return r.result; };
  for (const v of ['OrcaFilamentLibrary', vendor]) for (const [n, c] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, `data/profiles/${v}.json`))))) { const p = `/data/system/${n}`; m.FS.mkdirTree(path.dirname(p)); m.FS.writeFile(p, JSON.stringify(c)); }
  call('load_profiles');
  call('select_printer', { name: preset });
  const filament = (alias) => call('presets').filament.find((f) => f.compatible && f.alias === alias).name;
  const header = (key) => new RegExp(`^; ${key} = (.*)$`, 'm').exec(m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }))?.[1];
  return { m, call, filament, header };
}
const cube = (e, size, extruder, at) => {
  const { object } = e.call('add_shape', { kind: 'cube', size });
  if (extruder > 1) e.call('set_object_options', { object, values: { extruder } });
  if (at) { const o = e.call('objects').objects.find((x) => x.id === object); e.call('transform', { object, instance: o.instances[0].id, offset: [...at, size / 2] }); }
  return object;
};
const slice = (e) => { const r = e.call('slice'); assert.ok(r.done, r.error); return r; };
const wanted = process.argv[2], cases = {
  // The nozzle variant was picked twice, so every spool after the first was printed with the first one's temperature.
  async 'each filament keeps its own temperature and flow'() {
    for (const printer of ['Bambu Lab P1S 0.4 nozzle', 'Bambu Lab X1 Carbon 0.4 nozzle', 'Bambu Lab A1 0.4 nozzle']) {
      const e = await start(printer);
      e.call('set_filament_count', { count: 2 });
      e.call('select_filament', { slot: 1, name: e.filament('Bambu ABS') });
      e.call('set_options', { scope: 'project', values: { curr_bed_type: 'Textured PEI Plate' } });
      cube(e, 20, 2);
      slice(e);
      assert.equal(e.header('nozzle_temperature'), '220,270', printer);
      const [a, b] = e.header('filament_max_volumetric_speed').split(',');
      assert.notEqual(a, b, printer);
      const gcode = e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' });
      assert.match(gcode, /^M10[49] .*S270/m, printer);
    }
  },
  async 'plates survive saving and loading'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const places = [[60, 60], [200, 90], [128, 128], [30, 220]];
    for (let p = 0; p < places.length; p++) {
      if (p) e.call('add_plate');
      if (p === 1) continue; // an empty plate in the middle
      const object = cube(e, 20 + p, 1, places[p]);
      e.call('duplicate', { object, count: 2 });
    }
    const look = () => e.call('objects').objects.map((o) => o.instances.map((i) => [i.plate, ...i.offset.map((v) => Math.round(v))]));
    const before = look();
    for (const args of [{ as_project: true, replace: true }, { as_project: false, keep_plates: true, replace: true }]) {
      e.call('export_3mf', { path: '/work/p.3mf', gcode: false });
      e.call('load_file', { path: '/work/p.3mf', name: 'p.3mf', ...args });
      assert.deepEqual(look(), before);
      assert.equal(e.call('objects').plates.length, 4);
    }
  },
  async 'the prime tower fits for up to six colours'() {
    for (const [printer, vendor, counts] of [['Bambu Lab P1S 0.4 nozzle', 'BBL', [4, 6]], ['Bambu Lab A1 mini 0.4 nozzle', 'BBL', [3, 5]], ['Creality Ender-3 V3 0.4 nozzle', 'Creality', [4]], ['Prusa MK4S 0.4 nozzle', 'Prusa', [5]]]) {
      const e = await start(printer, vendor);
      e.call('set_options', { scope: 'print', values: { enable_prime_tower: true } });
      for (const n of counts) {
        e.call('clear');
        e.call('set_filament_count', { count: n });
        for (let i = 1; i <= n; i++) cube(e, 12, i);
        e.call('arrange');
        const r = slice(e);
        assert.ok(r.wipe_tower, `${printer} ${n}`);
        assert.ok(!r.outside, `${printer}: the tower for ${n} colours leaves the plate`);
      }
    }
  },
  async 'purge volumes follow the colours'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('set_color', { slot: 0, color: '#000000' });
    e.call('set_color', { slot: 1, color: '#FFFFFF' });
    const [, dark, light] = e.call('config', { scope: 'project' }).flush_volumes_matrix.map(Number);
    assert.ok(dark > 500, `black to white: ${dark}`);
    assert.ok(light > 100 && light < 300, `white to black: ${light}`);
    e.call('set_filament_count', { count: 3 });
    assert.equal(e.call('config', { scope: 'project' }).flush_volumes_matrix.map(Number)[1], dark);
  },
  async 'looking at a filament slot changes nothing'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('set_options', { scope: 'filament', values: { nozzle_temperature: 235 }, index: 0 });
    cube(e, 15, 1);
    slice(e);
    e.call('select_filament', { slot: 1 });
    e.call('select_filament', { slot: 0 });
    assert.equal(String(first(e.call('config', { scope: 'filament' }).nozzle_temperature)), '235');
    assert.ok(e.call('objects').sliced);
  },
  async 'a saved filament stays in the slot it was edited in'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    const pla = e.call('state').filaments[0];
    e.call('select_filament', { slot: 1, name: e.filament('Bambu PETG HF') });
    e.call('set_options', { scope: 'filament', values: { nozzle_temperature: 248 }, index: 0 });
    e.call('save_preset', { scope: 'filament', name: 'Mine PETG', slot: 1 });
    assert.deepEqual(e.call('state').filaments, [pla, 'Mine PETG']);
    assert.throws(() => e.call('save_preset', { scope: 'print', name: '0.2/fast' }), /bad_name/);
  },
  async 'the solids of a STEP file stay where they belong'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const box = (x, s) => { const p = [], q = [[0, 0, 0], [s, 0, 0], [s, s, 0], [0, s, 0], [0, 0, s], [s, 0, s], [s, s, s], [0, s, s]]; for (const [a, b, c] of q) p.push(a + x, b, c); return new Float32Array(p); };
    const faces = new Uint32Array([0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]);
    const id = e.m.addMesh('two', box(0, 20), faces, 0, false);
    assert.equal(e.m.addMesh('two', box(40, 10), faces, id, true), id);
    const [o] = e.call('objects').objects;
    assert.equal(o.volumes.length, 2);
    assert.ok(Math.abs(o.instances[0].max[0] - o.instances[0].min[0] - 50) < 0.01);
    assert.deepEqual(slice(e).warnings.filter((w) => /conflict/i.test(w.text)), []);
  },
  async 'arrange keeps off the corner the printer needs'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const object = cube(e, 70);
    e.call('duplicate', { object, count: 8 });
    assert.equal(e.call('arrange').left_out, 1);
  },
  async 'impossible settings for one object are refused'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const object = cube(e, 15);
    assert.throws(() => e.call('set_object_options', { object, values: { layer_height: 0 } }), /invalid value/);
    slice(e);
  },
};
const first = (v) => (Array.isArray(v) ? v[0] : v);
let failed = 0;
for (const [name, run] of Object.entries(cases)) {
  if (wanted && !name.includes(wanted)) continue;
  try { await run(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e.message).slice(0, 400)}`); }
}
console.log(failed ? `${failed} failed` : 'REGRESSIONS OK');
process.exit(failed ? 1 : 0);
