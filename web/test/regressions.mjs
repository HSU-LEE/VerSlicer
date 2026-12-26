// Defects found in review, each as the shortest way to hit it. Every one printed or lost something wrong.
import { buildSegments } from '../src/toolpaths.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
// 3MF files are ZIP archives: python reads and writes them, node has no such tool of its own.
const python = (script, input) => { const r = spawnSync('python3', ['-I', '-c', script], { input, maxBuffer: 1 << 28 }); assert.equal(r.status, 0, String(r.stderr)); return r.stdout; };
const unzip = async (bytes, name) => python(`import sys,io,zipfile;sys.stdout.buffer.write(zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read())).read(${JSON.stringify(name)}))`, bytes).toString();
async function rezip(bytes, edits, added) {
  const files = { ...added };
  for (const [name, edit] of Object.entries(edits)) files[name] = edit(await unzip(bytes, name));
  return new Uint8Array(python(`import sys,io,json,zipfile
new=json.loads(${JSON.stringify(JSON.stringify(files))})
old=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()));out=io.BytesIO()
with zipfile.ZipFile(out,'w',zipfile.ZIP_DEFLATED) as z:
  for n in old.namelist():
    if n not in new: z.writestr(n,old.read(n))
  for n,t in new.items(): z.writestr(n,t)
sys.stdout.buffer.write(out.getvalue())`, bytes));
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
  async 'every brand heats its own plate and uses its own profile'() {
    for (const [printer, vendor, bed] of [['Prusa MK4S 0.4 nozzle', 'Prusa', 60], ['Voron 2.4 350 0.4 nozzle', 'Voron', 55], ['Snapmaker U1 (0.4 nozzle)', 'Snapmaker', 55], ['Creality Ender-3 V3 0.4 nozzle', 'Creality', 55], ['Anycubic Kobra X 0.4 nozzle', 'Anycubic', null]]) {
      const e = await start(printer, vendor);
      assert.notEqual(e.call('state').print, 'Default Setting', printer);
      cube(e, 10, 1);
      slice(e);
      if (bed) assert.equal(e.header('hot_plate_temp_initial_layer') && Number(first(e.header('hot_plate_temp_initial_layer').split(','))), bed, printer);
      const heat = Math.max(...[...e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }).split('EXECUTABLE_BLOCK_START').at(-1).matchAll(/^(?:M1[49]0 .*?S|.*\bBED=)(\d+)/gm)].map((m) => Number(m[1])));
      if (bed) assert.equal(heat, bed, `${printer} heats to ${heat}`);
    }
  },
  async 'the prime tower has room for its cone and keeps off small excluded areas'() {
    for (const [printer, vendor] of [['Sovol SV06 0.4 nozzle', 'Sovol'], ['Elegoo Neptune 3 Pro 0.4 nozzle', 'Elegoo'], ['Qidi X-Max 4 0.4 nozzle', 'Qidi'], ['Snapmaker A250 Dual (0.4 nozzle)', 'Snapmaker']]) {
      const e = await start(printer, vendor);
      e.call('set_filament_count', { count: 2 });
      e.call('set_options', { scope: 'print', values: { enable_prime_tower: true } });
      for (const extruder of [1, 2]) { const object = cube(e, 20, extruder), [o] = e.call('objects').objects.filter((x) => x.id === object); e.call('transform', { object, instance: o.instances[0].id, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 3, 0, 0, 0, 30, 1] }); }
      e.call('arrange');
      const r = slice(e);
      assert.ok(r.wipe_tower && !r.outside, printer);
      assert.deepEqual(r.warnings.filter((w) => /tower|conflict/.test(w.text)), [], printer);
    }
  },
  async 'never more filaments than tools'() {
    const e = await start('Snapmaker U1 (0.4 nozzle)', 'Snapmaker');
    assert.equal(e.call('state').printer.max_filaments, 4);
    e.call('set_filament_count', { count: 5 });
    assert.equal(e.call('state').filaments.length, 4);
  },
  async 'a smooth timelapse with one filament does not stop the engine'() {
    const e = await start('Creality Ender-3 V3 0.4 nozzle', 'Creality');
    e.call('set_filament_count', { count: 2 });
    e.call('set_options', { scope: 'print', values: { enable_prime_tower: true, timelapse_type: '1' } });
    cube(e, 15, 1);
    slice(e);
  },
  async 'a print one nozzle cannot reach is not offered'() {
    const e = await start('Bambu Lab H2D 0.4 nozzle');
    const object = cube(e, 20), [o] = e.call('objects').objects;
    e.call('transform', { object, instance: o.instances[0].id, matrix: [17, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 175, 160, 10, 1] });
    const r = slice(e);
    assert.ok(r.outside);
    assert.ok(r.warnings.some((w) => w.text === 'nozzle_cannot_reach'));
  },
  async 'the print file names its printer and filaments'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    cube(e, 15, 1);
    slice(e);
    e.call('export_3mf', { path: '/work/out.gcode.3mf', gcode: true });
    const info = await unzip(e.m.FS.readFile('/work/out.gcode.3mf'), 'Metadata/slice_info.config');
    assert.match(info, /printer_model_id" value="C12"/);
    assert.match(info, /tray_info_idx="GFA00"/);
  },
  async 'a project keeps its own filaments, purge volumes, pauses and plate settings'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('select_filament', { slot: 1, name: e.filament('Bambu PETG HF') });
    e.call('set_options', { scope: 'filament', values: { nozzle_temperature: 262 }, index: 0 });
    e.call('save_preset', { scope: 'filament', name: 'Only here', slot: 1 });
    e.call('set_options', { scope: 'project', values: { flush_volumes_matrix: '0,111,222,0', flush_multiplier: '0.5', curr_bed_type: 'Textured PEI Plate' } });
    cube(e, 15, 1); e.call('add_plate'); cube(e, 25, 2);
    e.call('export_3mf', { path: '/work/own.3mf', gcode: false });
    // As another program writes it: plate 1 on another plate type with a pause, plate 2 by object and as a vase.
    const file = await rezip(e.m.FS.readFile('/work/own.3mf'), {
      'Metadata/model_settings.config': (t) => { let n = 0; return t.replace(/<plate>\s*<metadata key="plater_id"[^>]*>/g, (m) => m + (n++ ? '<metadata key="spiral_mode" value="true"/><metadata key="print_sequence" value="by object"/>' : '<metadata key="bed_type" value="High Temp Plate"/>')); },
    }, { 'Metadata/custom_gcode_per_layer.xml': '<?xml version="1.0" encoding="utf-8"?>\n<custom_gcodes_per_layer><plate><plate_info id="1"/><layer top_z="10.2" type="1" extruder="1" color="" extra="magnet" gcode="M400 U1"/><mode value="MultiAsSingle"/></plate></custom_gcodes_per_layer>' });
    const f = await start('Bambu Lab P1S 0.4 nozzle'); // where "Only here" is unknown
    let bytes = file;
    for (let trip = 0; trip < 3; trip++) {
      f.m.FS.writeFile('/work/own.3mf', bytes);
      const info = f.call('load_file', { path: '/work/own.3mf', name: 'own.3mf', as_project: true, replace: true, restore: trip > 0 });
      assert.equal(info.pauses, 1, `trip ${trip}`);
      assert.equal(f.call('state').filaments[1], 'Only here(own.3mf)');
      assert.deepEqual(f.call('config', { scope: 'project' }).flush_volumes_matrix.map(Number), [0, 111, 222, 0]);
      f.call('export_3mf', { path: '/work/own.3mf', gcode: false });
      bytes = f.m.FS.readFile('/work/own.3mf');
    }
    f.call('set_plate', { plate: 0 });
    slice(f);
    assert.equal(f.header('curr_bed_type'), 'High Temp Plate');
    assert.match(f.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }), /^M400 U1/m);
    f.call('set_plate', { plate: 1 });
    slice(f);
    assert.deepEqual([f.header('spiral_mode'), f.header('print_sequence')], ['1', 'by object']);
    f.call('set_options', { scope: 'print', values: { spiral_mode: false } });
    slice(f);
    assert.equal(f.header('spiral_mode'), '0', 'what the visitor sets wins');
    assert.match(f.header('nozzle_temperature'), /,262$/);
  },
  async 'only new models are arranged, and what does not fit stands beside the plate'() {
    const e = await start('Bambu Lab A1 mini 0.4 nozzle');
    const placed = cube(e, 20, 1, [30, 140]), big = [cube(e, 100), cube(e, 100)];
    const r = e.call('arrange', { only: big }), at = (id) => e.call('objects').objects.find((o) => o.id === id).instances[0];
    assert.deepEqual(at(placed).offset.map(Math.round), [30, 140, 10]);
    assert.equal(r.left_out, 1);
    assert.equal(big.filter((id) => at(id).min[0] >= 180).length, 1);
    // one after the other, as files are opened
    const f = await start('Bambu Lab A1 mini 0.4 nozzle'), left = [];
    for (const size of [100, 100, 100]) left.push(f.call('arrange', { only: [cube(f, size)] }).left_out);
    assert.deepEqual(left, [0, 1, 1]);
  },
  async 'binary STL files are recognised by their size'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
    for (const size of [10, 12, 20, 40, 60]) {
      const b = Buffer.alloc(84 + 50 * faces.length);
      b.writeUInt32LE(faces.length, 80);
      faces.forEach((t, i) => t.forEach((c, k) => corners[c].forEach((v, j) => b.writeFloatLE(v * size, 84 + 50 * i + 12 + 12 * k + 4 * j))));
      e.m.FS.writeFile('/work/b.stl', b);
      assert.equal(e.call('load_file', { path: '/work/b.stl', name: 'b.stl' }).ids.length, 1, `${size} mm`);
    }
  },
  async 'G-code settings can be edited and kept'() {
    const e = await start('Creality CR-10 Max 0.4 nozzle', 'Creality'), text = (scope, key) => first(e.call('config', { scope })[key]);
    cube(e, 15, 1);
    slice(e);
    const body = () => e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }).split('\n; CONFIG_BLOCK_START')[0].split('\n').filter((l) => !/generated by|time/i.test(l)).join('\n'), before = body();
    const code = text('printer', 'machine_start_gcode');
    assert.ok(code.split('\n').length > 10, 'line breaks are line breaks');
    e.call('set_options', { scope: 'printer', values: { machine_start_gcode: code } });
    slice(e);
    assert.equal(body(), before);
    e.call('set_options', { scope: 'printer', values: { machine_start_gcode: `${code}\nM106 P3 S50` } });
    const mine = 'M106 P3 S201 ; fan, "chamber"\nM117 a; b';
    e.call('set_options', { scope: 'filament', values: { filament_start_gcode: mine }, index: 0 });
    // as the page keeps and restores it
    for (const [scope, key] of [['printer', 'machine_start_gcode'], ['filament', 'filament_start_gcode']]) e.call('set_options', { scope, values: { [key]: e.call('config', { scope })[key] } });
    assert.equal(text('filament', 'filament_start_gcode'), mine);
    slice(e);
    for (const line of [/^G28/m, /^M109/m, /^M106 P3 S50$/m, /^M106 P3 S201 ; fan, "chamber"$/m]) assert.match(body(), line);
  },
  async 'two nozzles: the tower stands where both get to'() {
    for (const printer of ['Bambu Lab H2D 0.4 nozzle', 'Bambu Lab H2D Pro 0.4 nozzle', 'Bambu Lab X2D 0.4 nozzle']) {
      const e = await start(printer);
      e.call('set_filament_count', { count: 2 });
      cube(e, 20, 1, [150, 150]); cube(e, 20, 2, [190, 150]);
      const r = slice(e);
      assert.ok(r.wipe_tower && !r.outside, `${printer}: ${r.warnings.map((w) => w.text)}`);
    }
  },
  async 'going from one nozzle to two and back'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    for (const name of ['Bambu Lab H2D 0.4 nozzle', 'Bambu Lab H2S 0.4 nozzle', 'Bambu Lab X2D 0.4 nozzle', 'Bambu Lab P1S 0.4 nozzle']) {
      const s = e.call('select_printer', { name }), n = s.filaments.length;
      assert.equal(e.call('config', { scope: 'project' }).flush_volumes_matrix.length, n * n * s.printer.nozzles.length, name);
      e.call('clear');
      cube(e, 15, 1, [150, 150]);
      slice(e);
    }
  },
  async 'a frame around the plate leaves the plate usable'() {
    const e = await start('Anycubic Kobra 3 0.4 nozzle', 'Anycubic');
    const ids = [1, 2, 1].map((x) => cube(e, 20, x));
    e.call('set_filament_count', { count: 2 });
    assert.equal(e.call('arrange', { only: ids }).left_out, 0);
    e.call('set_object_options', { object: ids[1], values: { extruder: 2 } });
    e.call('set_options', { scope: 'print', values: { enable_prime_tower: true } });
    const r = slice(e);
    assert.ok(r.wipe_tower && !r.outside);
    assert.deepEqual(r.warnings.filter((w) => /tower|conflict/.test(w.text)), []);
  },
  async 'a job on the second filament gets its temperatures'() {
    for (const [printer, vendor, type] of [['Prusa MK4S 0.4 nozzle', 'Prusa', 'ABS'], ['Prusa CORE One L 0.4 nozzle', 'Prusa', 'PETG'], ['Raise3D Pro3 0.4 nozzle (Dual)', 'Raise3D', 'PETG'], ['Anker M5 0.4 nozzle', 'Anker', 'ABS'], ['Lulzbot Taz 6 0.5 nozzle', 'Lulzbot', 'ABS'], ['Lulzbot Taz 4 or 5 0.5 nozzle', 'Lulzbot', 'ABS'], ['Raise3D Pro3 0.4 nozzle (Right)', 'Raise3D', 'PETG'], ['Raise3D Pro3 Plus 0.4 nozzle (Left)', 'Raise3D', 'PETG'], ['Anycubic Kobra X 0.4 nozzle', 'Anycubic', 'PETG']])
      for (const slot of [1, 2]) {
        const e = await start(printer, vendor);
        e.call('set_filament_count', { count: 2 });
        const other = e.call('presets').filament.find((f) => f.compatible && f.type === type);
        e.call('select_filament', { slot: slot - 1, name: other.name });
        cube(e, 15, slot);
        slice(e);
        const temperature = (key) => Number(e.header(key).split(',')[slot - 1]);
        const gcode = e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }), at = gcode.search(/^;\s*(LAYER_CHANGE|CHANGE_LAYER)/m);
        const heat = (part, codes) => [...part.matchAll(new RegExp(`^(?:${codes}) (?:T(\\d) )?[SR](\\d+)`, 'gm'))].filter((m) => m[1] === undefined || Number(m[1]) === slot - 1 || !/Raise3D/.test(printer)).map((m) => Number(m[2]));
        if (/Kobra X/.test(printer)) { assert.match(gcode.slice(0, at), new RegExp(`=${temperature('nozzle_temperature_initial_layer')}\\b`), printer); continue; } // its own start macro
        assert.equal(heat(gcode.slice(0, at), 'M104|M109').at(-1), temperature('nozzle_temperature_initial_layer'), `${printer}, slot ${slot}: nozzle`);
        assert.equal(heat(gcode.slice(0, at), 'M140|M190').at(-1), temperature('hot_plate_temp_initial_layer'), `${printer}, slot ${slot}: bed`);
      }
  },
  async 'a colour change on the Kobra X'() {
    const e = await start('Anycubic Kobra X 0.4 nozzle', 'Anycubic');
    e.call('set_filament_count', { count: 2 });
    cube(e, 15, 1, [60, 60]); cube(e, 15, 2, [120, 60]);
    assert.ok(slice(e).filament_changes > 0);
  },
  async 'what a project set for a plate goes where it belongs'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    cube(e, 15, 1); e.call('add_plate'); cube(e, 25, 1); // beside its plate, and nearer to the next one
    e.call('add_plate'); const far = cube(e, 40, 1, [300, 128]);
    e.call('transform', { object: far, instance: e.call('objects').objects.find((o) => o.id === far).instances[0].id, plate: 0 });
    e.call('set_options', { scope: 'print', values: { spiral_mode: true, enable_support: false } });
    e.call('export_3mf', { path: '/work/p.3mf', gcode: false });
    let n = 0;
    const file = await rezip(e.m.FS.readFile('/work/p.3mf'), { 'Metadata/model_settings.config': (t) => t.replace(/<plate>\s*<metadata key="plater_id"[^>]*>/g, (m) => m + (n++ === 1 ? '<metadata key="spiral_mode" value="false"/><metadata key="bed_type" value="Textured PEI Plate"/>' : '')) });
    const f = await start('Bambu Lab P1S 0.4 nozzle'), where = () => f.call('objects').objects.map((o) => o.instances.map((i) => i.plate));
    const open = (more) => { f.m.FS.writeFile('/work/p.3mf', file); return f.call('load_file', { path: '/work/p.3mf', name: 'p.3mf', as_project: true, replace: true, ...more }); };
    open({ restore: true, plates_of: [[0], [1], [0]] });
    assert.deepEqual(where(), [[0], [1], [0]]);
    f.call('set_options', { scope: 'print', values: { spiral_mode: true }, keep_plates: true });
    f.call('set_plate', { plate: 1 });
    slice(f);
    assert.deepEqual([f.header('spiral_mode'), f.header('curr_bed_type')], ['0', 'Textured PEI Plate']);
    f.call('select_printer', { name: 'Bambu Lab A1 mini 0.4 nozzle' });
    assert.notEqual(f.call('state').bed_type, 'Textured PEI Plate');
    open();
    f.call('set_plate', { plate: 1 });
    for (const o of f.call('objects').objects.slice(1)) f.call('remove', { object: o.id, instance: o.instances[0].id });
    cube(f, 10, 1);
    slice(f);
    assert.equal(f.header('spiral_mode'), '1', 'the next model on this plate is printed as the job says');
  },
  async 'filaments from a project survive a look at another brand'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_options', { scope: 'project', values: { curr_bed_type: 'Textured PEI Plate' } });
    e.call('set_filament_count', { count: 2 });
    e.call('select_filament', { slot: 1 });
    e.call('set_options', { scope: 'filament', values: { nozzle_temperature: 227 }, index: 0 });
    e.call('save_preset', { scope: 'filament', name: 'Theirs', slot: 1 });
    cube(e, 15, 2);
    e.call('export_3mf', { path: '/work/t.3mf', gcode: false });
    const f = await start('Bambu Lab P1S 0.4 nozzle');
    f.m.FS.writeFile('/work/t.3mf', e.m.FS.readFile('/work/t.3mf'));
    f.call('load_file', { path: '/work/t.3mf', name: 't.3mf', as_project: true, replace: true });
    f.call('snapshot');
    for (const [n, c] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'data/profiles/Prusa.json'))))) { const p = `/data/system/${n}`; f.m.FS.mkdirTree(path.dirname(p)); f.m.FS.writeFile(p, JSON.stringify(c)); }
    f.call('load_profiles');
    f.call('select_printer', { name: 'Prusa MK4S 0.4 nozzle' });
    f.call('undo');
    slice(f);
    assert.match(f.header('nozzle_temperature'), /,227$/);
  },
  async 'an unused second filament does not heat the bed'() {
    const e = await start('Raise3D Pro3 0.4 nozzle (Dual)', 'Raise3D');
    e.call('set_filament_count', { count: 2 });
    e.call('select_filament', { slot: 1, name: e.call('presets').filament.find((f) => f.compatible && f.type === 'ABS').name });
    cube(e, 15, 1);
    slice(e);
    const beds = [...e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' }).matchAll(/^M1[49]0 S(\d+)/gm)].map((m) => Number(m[1]));
    assert.ok(Math.max(...beds) < 70, beds.join());
  },
  async 'deleting a preset leaves the others selected'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    const [pla] = e.call('state').filaments, print = e.call('state').print, abs = e.filament('Generic ABS');
    e.call('select_filament', { slot: 1, name: abs });
    e.call('save_preset', { scope: 'filament', name: 'A mine', slot: 1 });
    e.call('save_preset', { scope: 'print', name: '0.10 mine' });
    e.call('select_print', { name: print });
    e.call('select_filament', { slot: 0, name: pla });
    e.call('set_options', { scope: 'print', values: { wall_loops: 5 } });
    assert.equal(e.call('delete_preset', { scope: 'print', name: '0.10 mine' }).changed, false);
    assert.equal(e.call('state').print, print);
    assert.deepEqual(e.call('state').dirty.print.changed, ['wall_loops']);
    e.call('reset_options', { scope: 'print' });
    assert.equal(e.call('state').print, print);
    const now = e.call('delete_preset', { scope: 'filament', name: 'A mine' });
    assert.deepEqual([now.changed, now.filament, now.filaments], [true, pla, [pla, abs]]);
  },
  async 'a model on its edge is named'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), object = cube(e, 30, 1), [o] = e.call('objects').objects;
    e.call('transform', { object, instance: o.instances[0].id, rotation: [Math.PI / 6, 0, 0] });
    const r = e.call('slice');
    assert.deepEqual([r.done, r.error, r.objects], [false, 'empty_first_layer', ['cube']]);
  },
  async 'every setting survives being read and written back'() {
    for (const printer of ['Bambu Lab H2D 0.4 nozzle', 'Bambu Lab P1S 0.4 nozzle']) {
      const e = await start(printer);
      cube(e, 15, 1, [150, 150]);
      for (const scope of ['printer', 'print', 'filament']) {
        const before = e.call('config', { scope });
        for (const [key, value] of Object.entries(before)) try { e.call('set_options', { scope, values: { [key]: value }, force: true }); } catch (error) { assert.fail(`${key}: ${error.message}`); }
        assert.deepEqual(e.call('config', { scope }), before, `${printer} ${scope}`);
      }
      slice(e);
    }
  },
  async 'the preview shows the layers of the G-code'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const count = (what) => {
      slice(e);
      const { zs } = buildSegments(e.m.toolpaths()), gcode = e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' });
      assert.equal(zs.length, Number(/^; total layer number: (\d+)/m.exec(gcode)[1]), what);
      return [...zs];
    };
    cube(e, 20, 1, [80, 80]);
    const zs = count('plain');
    assert.equal(zs.length, 100); assert.ok(Math.abs(zs[0] - 0.2) < 1e-3 && Math.abs(zs.at(-1) - 20) < 1e-3);
    e.call('set_options', { scope: 'print', values: { spiral_mode: true, enable_support: false } });
    count('vase');
    e.call('reset_options', { scope: 'print' });
    cube(e, 10, 1, [180, 180]);
    e.call('set_options', { scope: 'print', values: { print_sequence: 'by object' } });
    count('one model after the other');
  },
  // A change of one copy lifted and lowered all copies of its object by what that one needed.
  async 'each copy stands on the plate by itself'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), object = cube(e, 20), get = () => e.call('objects').objects[0];
    const [a] = get().instances, { added: [b, c] } = e.call('duplicate', { object, count: 2 }), low = () => get().instances.map((i) => Math.round(i.min[2] * 1000) / 1000 + 0);
    const tall = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 2, 0, 60, 60, 10, 1], turned = [1, 0, 0, 0, 0, Math.SQRT1_2, Math.SQRT1_2, 0, 0, -Math.SQRT1_2, Math.SQRT1_2, 0, 60, 60, 10, 1];
    for (const matrix of [tall, turned]) { e.call('transform', { object, instance: b, matrix }); assert.deepEqual(low(), [0, 0, 0]); }
    // One that a project has sunk into the plate stays there, until it is put down on purpose.
    const at = get().instances[2].offset;
    e.call('transform', { object, instance: c, offset: [at[0], at[1], at[2] - 5], drop: false });
    e.call('transform', { object, instance: c, offset: [at[0] - 40, at[1], at[2] - 5] });
    e.call('transform', { object, instance: b, matrix: tall });
    assert.deepEqual(low(), [0, 0, -5]);
    e.m.FS.writeFile('/work/sunk.3mf', (e.call('export_3mf', { path: '/work/sunk.3mf', gcode: false }), e.m.FS.readFile('/work/sunk.3mf')));
    e.call('transform', { object, instance: c });
    assert.deepEqual(low(), [0, 0, 0]);
    // Laid on a side: the others follow, each with its own turn on the plate.
    e.call('transform', { object, instance: b, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 60, 60, 10, 1] });
    e.call('transform', { object, instance: a.id, rotation: [0, 0, Math.PI / 6] });
    e.call('lay_flat', { object, instance: b, normal: [0, 1, 0] });
    assert.deepEqual([low(), get().instances.map((i) => Math.round(i.max[2]))], [[0, 0, 0], [20, 20, 20]]);
    const z = get().instances.map((i) => [i.matrix[2], i.matrix[6], i.matrix[10]].map((v) => Math.abs(Math.round(v)) + 0).join()); // which way was up
    assert.equal(new Set(z).size, 1);
    // Only one copy is sunk in a project with a single one: it is read as it was saved.
    const one = await start('Bambu Lab P1S 0.4 nozzle'), alone = cube(one, 20), i = one.call('objects').objects[0].instances[0];
    one.call('transform', { object: alone, instance: i.id, offset: [i.offset[0], i.offset[1], 4], drop: false });
    one.call('export_3mf', { path: '/work/one.3mf', gcode: false });
    one.call('load_file', { path: '/work/one.3mf', name: 'one.3mf', as_project: true, replace: true });
    assert.equal(Math.round(one.call('objects').objects[0].instances[0].min[2]), -6);
  },
  async 'a broken 3MF is an error and not the end of the engine; the name of a single plate is read'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    cube(e, 20);
    e.call('rename_plate', { plate: 0, name: 'A & "한"' });
    e.call('export_3mf', { path: '/work/a.3mf', gcode: false });
    const bytes = e.m.FS.readFile('/work/a.3mf'), open = (data) => { e.m.FS.writeFile('/work/b.3mf', data); return e.call('load_file', { path: '/work/b.3mf', name: 'b.3mf', as_project: true, replace: true }); };
    const model = await rezip(bytes, { '3D/3dmodel.model': (xml) => xml.slice(0, xml.length / 2) });
    for (const data of [bytes.slice(0, bytes.length * 0.7), new Uint8Array(100), new Uint8Array(0), model]) assert.throws(() => open(data), /^Error: /);
    e.call('rename_plate', { plate: 0, name: '' });
    open(bytes);
    assert.deepEqual(e.call('objects').plates, ['A & "한"']);
  },
  async 'undo to a preset that was deleted ends on its parent, with the old values'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), { print } = e.call('state');
    for (const [scope, key, value] of [['printer', 'printable_height', '200'], ['print', 'wall_loops', '7']]) {
      e.call('set_options', { scope, values: { [key]: value } });
      e.call('save_preset', { scope, name: `Mine ${scope}` });
    }
    e.call('snapshot', { name: 'Cube' });
    cube(e, 20);
    for (const scope of ['print', 'printer']) e.call('delete_preset', { scope, name: `Mine ${scope}` });
    e.call('undo');
    const now = e.call('state');
    assert.deepEqual([e.call('objects').objects.length, now.printer.name, now.print], [0, 'Bambu Lab P1S 0.4 nozzle', print]);
    assert.deepEqual([e.call('config', { scope: 'printer' }).printable_height, e.call('config', { scope: 'print' }).wall_loops], ['200', '7']);
    const changed = Object.values(now.dirty).flatMap((d) => d.changed).filter((k) => !/_settings_id$/.test(k));
    assert.deepEqual(changed.sort(), ['printable_height', 'wall_loops']);
  },
  async 'numbers are numbers, and there can be more than 200 copies'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), put = (key, value, scope = 'print') => () => e.call('set_options', { scope, values: { [key]: value } });
    for (const [key, value, scope] of [['wall_loops', '1e3'], ['wall_loops', '3 walls'], ['outer_wall_speed', '60mm'], ['sparse_infill_density', '1 5%'], ['nozzle_temperature', '2l0', 'filament']]) assert.throws(put(key, value, scope), /Invalid value/, value);
    for (const [key, value, scope] of [['wall_loops', '3'], ['outer_wall_speed', '60.5'], ['sparse_infill_density', '15%'], ['outer_wall_line_width', '110%'], ['nozzle_temperature', ['215'], 'filament']]) put(key, value, scope)();
    const object = cube(e, 1);
    assert.equal(e.call('duplicate', { object, count: 299 }).added.length, 299);
  },
  async 'the summary counts the time of the printer and tells model, support, flushing and tower apart'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('set_options', { scope: 'print', values: { enable_support: '1', support_type: 'normal(auto)' } });
    cube(e, 20, 2, [100, 100]);
    const { object } = e.call('add_shape', { kind: 'sphere', size: 20 }), [ball] = e.call('objects').objects.find((o) => o.id === object).instances;
    e.call('transform', { object, instance: ball.id, offset: [150, 150, 10] });
    const plain = slice(e), near = (a, b, by) => assert.ok(Math.abs(a - b) <= by, `${a} is not ${b}`);
    for (const f of plain.filaments) for (const k of [0, 1]) near(['model', 'support', 'flush', 'tower'].reduce((n, key) => n + f[key][k], 0), [f.m, f.g][k], 0.01 * [f.m, f.g][k]);
    const [one, two] = plain.filaments;
    assert.ok(one.support[0] > 0 && one.flush[1] > 0 && one.tower[1] > 0 && two.tower[1] > 0, JSON.stringify(plain.filaments.map((f) => [f.support, f.flush, f.tower])));
    e.call('set_options', { scope: 'printer', values: { time_cost: '10' } });
    const paid = slice(e);
    near(paid.cost, plain.cost + paid.time / 360, 0.001);
    assert.equal(paid.extruder_changes, 0);
  },
};
const first = (v) => (Array.isArray(v) ? v[0] : v);
let failed = 0;
const shard = /^(\d+)\/(\d+)$/.exec(wanted ?? ''); // "2/3": the second third
for (const [i, [name, run]] of Object.entries(cases).entries()) {
  if (shard ? i % shard[2] !== shard[1] - 1 : wanted && !name.includes(wanted)) continue;
  try { await run(); console.log(`ok   ${name}`); } catch (e) { failed++; console.log(`FAIL ${name}: ${String(e.message).slice(0, 400)}`); }
}
console.log(failed ? `${failed} failed` : 'REGRESSIONS OK');
process.exit(failed ? 1 : 0);
