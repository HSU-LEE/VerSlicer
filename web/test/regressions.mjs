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

let memory; // of the engine that grew last
const grow = WebAssembly.Memory.prototype.grow;
WebAssembly.Memory.prototype.grow = function (pages) { memory = this; return grow.call(this, pages); };

async function start(preset, vendor = 'BBL', options = {}) {
  memory = undefined;
  const m = await create({ wasmBinary, onProgress() {}, print() {}, printErr() {}, ...options });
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
const gcodeOf = (e) => e.m.FS.readFile('/work/plate.gcode', { encoding: 'utf8' });
const objectOf = (e, id) => e.call('objects').objects.find((o) => o.id === id);
// Where the outer walls are: smallest and largest x and y of one kind of line.
const spread = (gcode, role = 'Outer wall') => {
  const b = { x0: 1e9, x1: -1e9, y0: 1e9, y1: -1e9 }; let on = false, x = 0, y = 0;
  for (const l of gcode.split('\n')) {
    const type = /^; ?(?:FEATURE|TYPE): ?(.*)/.exec(l); if (type) { on = type[1].toLowerCase() === role.toLowerCase(); continue; }
    if (!/^G[123] /.test(l)) continue;
    x = Number(/ X([-\d.]+)/.exec(l)?.[1] ?? x); y = Number(/ Y([-\d.]+)/.exec(l)?.[1] ?? y);
    if (on && / E\.?[\d]/.test(l) && / [XY]/.test(l)) { b.x0 = Math.min(b.x0, x); b.x1 = Math.max(b.x1, x); b.y0 = Math.min(b.y0, y); b.y1 = Math.max(b.y1, y); }
  }
  return b;
};
// The models in a G-code file, each copy once.
const printed = (gcode) => [...new Set([...gcode.matchAll(/^; start printing object, unique label id: (\d+)$/gm)].map((m) => m[1]))];
// No two models touch on a plate, and none leaves it.
const apart = (e, plate, count, gap = 0) => {
  const boxes = e.call('objects').objects.flatMap((o) => o.instances.filter((i) => i.plate === plate));
  assert.equal(boxes.length, count, `copies on plate ${plate}`);
  for (const [n, a] of boxes.entries()) for (const b of boxes.slice(n + 1)) assert.ok(a.max[0] + gap <= b.min[0] + 0.01 || b.max[0] + gap <= a.min[0] + 0.01 || a.max[1] + gap <= b.min[1] + 0.01 || b.max[1] + gap <= a.min[1] + 0.01, `two models closer than ${gap} mm on plate ${plate}`);
  return boxes;
};
const near = (a, b, by, what) => assert.ok(Math.abs(a - b) <= by, `${what ?? ''} ${a} is not ${b}`);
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
    // beside the last plate, not on the next one
    f.call('add_plate'); f.call('add_plate'); cube(f, 20); f.call('set_plate', { plate: 0 });
    const more = [cube(f, 100), cube(f, 90)];
    assert.equal(f.call('arrange', { only: more }).left_out, 2);
    const [a, b] = more.map((id) => objectOf(f, id).instances[0]); // three plates: 0 and 1 above, 2 below, the free place right of it
    assert.deepEqual([a.plate, b.plate, a.min[0] >= 180 * 1.2 - 0.01, b.min[0] >= a.max[0] || a.min[0] >= b.max[0], a.min[1] > 0 && a.max[1] < 180], [2, 2, true, true, true]);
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
  // ---- stage 3: spec/ENGINE-3.md ----
  async 'a model beside the plate is left out and the others are printed'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const alone = cube(e, 20, 1, [100, 100]);
    slice(e);
    const only = spread(gcodeOf(e)), time = slice(e).time;
    const far = cube(e, 100, 1, [-90, 128]); // taller too: it must not count for anything
    const r = slice(e);
    assert.deepEqual(r.left_out.map((x) => [x.object, x.name]), [[far, 'cube']]);
    assert.deepEqual(spread(gcodeOf(e)), only);
    near(r.time, time, 1);
    const [i] = objectOf(e, far).instances;
    e.call('transform', { object: far, instance: i.id, offset: [40, 128, 50] }); // across the edge
    const no = e.call('slice');
    assert.deepEqual([no.done, no.error, no.objects], [false, 'outside_bed', ['cube']]);
    e.call('transform', { object: far, instance: i.id, offset: [-90, 128, 50] });
    e.call('remove', { object: alone });
    assert.equal(e.call('slice').error, 'outside_bed', 'nothing on the plate at all');
    // one copy in, one out
    const two = cube(e, 20, 1, [100, 100]);
    const { added } = e.call('duplicate', { object: two });
    e.call('transform', { object: two, instance: added[0], offset: [-50, 100, 10] });
    assert.deepEqual(slice(e).left_out.map((x) => x.object).sort(), [two, far].sort());
    assert.deepEqual(spread(gcodeOf(e)), only);
    e.call('export_3mf', { path: '/work/o.gcode.3mf', gcode: true });
    assert.equal(JSON.parse(await unzip(e.m.FS.readFile('/work/o.gcode.3mf'), 'Metadata/plate_1.json')).bbox_objects.length, 1);
  },
  async 'settings of one plate'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    cube(e, 20, 1, [50, 60]); cube(e, 20, 2, [180, 180]);
    e.call('add_plate');
    const vase = cube(e, 20, 1, [60, 60]);
    const set = (plate, values) => e.call('plate_config', { plate, values });
    let c = set(0, { curr_bed_type: 'Textured PEI Plate', print_sequence: 'by object', first_layer_print_sequence: [2, 1] });
    assert.deepEqual([c.values.curr_bed_type, c.effective.print_sequence, c.filaments], ['Textured PEI Plate', 'by object', [1, 2]]);
    c = set(1, { spiral_mode: true });
    assert.deepEqual([c.effective.spiral_mode, c.effective.print_sequence, c.filaments], ['1', 'by layer', [1]]);
    assert.equal(objectOf(e, vase).config.wall_loops, '1', 'the model gets the values of a vase');
    e.call('set_options', { scope: 'print', values: { print_sequence: 'by layer', spiral_mode: false } }); // the job does not win over what was set for the plate
    e.call('set_plate', { plate: 0 }); slice(e);
    assert.deepEqual([e.header('curr_bed_type'), e.header('print_sequence'), e.header('spiral_mode')], ['Textured PEI Plate', 'by object', '0']);
    e.call('set_plate', { plate: 1 }); slice(e);
    assert.notEqual(e.header('curr_bed_type'), 'Textured PEI Plate');
    assert.equal(e.header('spiral_mode'), '1');
    assert.ok(!/FEATURE: Inner wall/.test(gcodeOf(e)));
    // the order of filaments on the first layer
    const order = (first) => { set(0, { print_sequence: null, first_layer_print_sequence: first }); e.call('set_plate', { plate: 0 }); slice(e); const g = gcodeOf(e).split('EXECUTABLE_BLOCK_START')[1]; return [...g.slice(g.indexOf('; CHANGE_LAYER')).matchAll(/^; filament start gcode|^T([01])$/gm)].map((m) => m[1]).filter(Boolean)[0]; };
    assert.notEqual(order([1, 2]), order([2, 1]));
    assert.throws(() => set(0, { first_layer_print_sequence: [2, 2] }), /bad_order/);
    assert.throws(() => set(0, { wall_loops: 3 }), /does not belong/);
    assert.deepEqual(Object.keys(set(0, { first_layer_print_sequence: null, curr_bed_type: null }).values), []);
    set(0, { other_layers_print_sequence: [2, 100, 2, 1], other_layers_print_sequence_nums: 1 });
    // through a file
    e.call('lock_plate', { plate: 1, locked: true });
    e.call('export_3mf', { path: '/work/s.3mf' });
    e.call('load_file', { path: '/work/s.3mf', name: 's.3mf', as_project: true, replace: true });
    const info = e.call('objects').plate_info;
    assert.deepEqual(info.map((p) => p.locked), [false, true]);
    assert.deepEqual([info[0].values.other_layers_print_sequence, info[1].values.spiral_mode], [['2', '100', '2', '1'], '1']);
    // a plate keeps what was set for it when its last model goes
    set(1, { spiral_mode: null, print_sequence: 'by object' });
    e.call('remove', { object: e.call('objects').objects.at(-1).id });
    assert.equal(e.call('objects').plate_info[1].values.print_sequence, 'by object');
    assert.ok(e.call('objects').plate_info[1].locked);
  },
  async 'pauses, G-code and filament changes at a height'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    cube(e, 20, 1, [100, 100]);
    const { items } = e.call('plate_gcode', { items: [{ z: 12, type: 'tool_change', extruder: 2 }, { z: 4, type: 'pause', extra: 'magnet' }, { z: 8, type: 'custom', extra: 'M117 half; "way"\nM118 b' }] });
    assert.deepEqual(items.map((i) => [i.z, i.type]), [[4, 'pause'], [8, 'custom'], [12, 'tool_change']]);
    assert.match(items[2].color, /^#/);
    assert.deepEqual(e.call('plate_config').filaments, [1, 2]);
    const look = () => {
      slice(e);
      let z = 0; const at = {};
      for (const l of gcodeOf(e).split('EXECUTABLE_BLOCK_START')[1].split('\n')) { z = Number(/^; Z_HEIGHT: ([\d.]+)/.exec(l)?.[1] ?? z); if (/^M400 U1/.test(l)) at.pause ??= z; if (l === 'M117 half; "way"') at.custom ??= z; if (l === 'T1' && z > 1) at.tool ??= z; }
      return at;
    };
    const there = look();
    near(there.pause, 4, 0.21, 'pause'); near(there.custom, 8, 0.21, 'custom'); near(there.tool, 12, 0.21, 'filament');
    e.call('export_3mf', { path: '/work/g.3mf' });
    e.call('load_file', { path: '/work/g.3mf', name: 'g.3mf', as_project: true, replace: true });
    assert.deepEqual(e.call('plate_gcode').items.map((i) => [i.z, i.type, i.extra]), items.map((i) => [i.z, i.type, i.type === 'tool_change' ? e.call('plate_gcode').items[2].extra : i.extra]));
    assert.deepEqual(look(), there);
    e.call('plate_gcode', { items: [] });
    assert.deepEqual(look(), {});
    assert.throws(() => e.call('plate_gcode', { items: [{ z: 0, type: 'pause' }] }), /bad_height/);
    assert.throws(() => e.call('plate_gcode', { items: [{ z: 3, type: 'tool_change', extruder: 3 }] }), /slot/);
  },
  async 'plates are copied, moved and deleted'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const a = cube(e, 20, 1, [60, 60]);
    e.call('duplicate', { object: a });
    e.call('rename_plate', { plate: 0, name: 'one' });
    slice(e); const first1 = spread(gcodeOf(e));
    const { plate, made } = e.call('duplicate_plate', { plate: 0 });
    assert.deepEqual([plate, made.length, made[0].from, e.call('objects').plate], [1, 1, a, 0]);
    e.call('set_object_options', { object: made[0].object, values: { wall_loops: 5 } }); // a copy of its own
    e.call('set_plate', { plate: 1 }); slice(e);
    assert.deepEqual(spread(gcodeOf(e)), first1);
    // only the copies on that plate
    e.call('transform', { object: a, instance: objectOf(e, a).instances[1].id, plate: 1 });
    assert.equal(objectOf(e, e.call('duplicate_plate', { plate: 0 }).made[0].object).instances.length, 1);
    // order
    e.call('plate_config', { plate: 2, values: { print_sequence: 'by object' } });
    e.call('set_plate', { plate: 1 }); slice(e);
    const before = e.call('objects').objects.map((o) => o.instances.map((i) => i.plate));
    const { order } = e.call('move_plate', { plate: 2, to: 0 });
    assert.deepEqual(order, [1, 2, 0]);
    let now = e.call('objects');
    assert.deepEqual([now.plate, now.plates, now.plate_info[0].values.print_sequence], [0, ['', 'one', ''], 'by object']);
    assert.deepEqual(now.objects.map((o) => o.instances.map((i) => i.plate)), before.map((x) => x.map((p) => order[p])));
    e.call('set_plate', { plate: 2 });
    assert.ok(e.call('objects').sliced, 'the result went with its plate');
    e.call('move_plate', { plate: 0, to: 2 });
    assert.deepEqual(e.call('objects').objects.map((o) => o.instances.map((i) => i.plate)), before);
    // the models stay beside the last plate and come back with a new one
    const places = () => e.call('objects').objects.map((o) => o.instances.map((i) => [i.plate, ...i.offset.map(Math.round)]));
    const was = places();
    e.call('set_plate', { plate: 1 });
    const { plate: cur, kept } = e.call('remove_plate', { plate: 2, keep_objects: true });
    assert.deepEqual([cur, kept.length], [1, 1]);
    assert.equal(e.call('objects').objects.length, 3);
    e.call('set_plate', { plate: 1 });
    assert.equal(slice(e).left_out.length, 1);
    const { adopted } = e.call('add_plate', { adopt: true });
    assert.equal(adopted.length, 1);
    assert.deepEqual(places(), was);
    // a copy of a plate comes where they stand, too
    e.call('remove_plate', { plate: 2, keep_objects: true });
    const copies = e.call('duplicate_plate', { plate: 0 }).made;
    assert.deepEqual(places().slice(0, 3), was);
    for (const { object } of copies) e.call('remove', { object });
    e.call('set_plate', { plate: 2 });
    assert.equal(e.call('remove_plate', { plate: 0 }).plate, 1);
    assert.deepEqual(e.call('objects').objects.map((o) => o.instances.map((i) => i.plate)), [[0], [0, 0], [1]]);
  },
  async 'the prime tower is where it was put'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    cube(e, 20, 1, [60, 60]);
    assert.equal(e.call('prime_tower').shown, false);
    cube(e, 20, 2, [110, 60]);
    let t = e.call('prime_tower');
    assert.ok(t.shown && t.auto && !t.sliced && t.width > 5 && t.depth > 5 && t.height === 20);
    slice(e);
    const found = e.call('prime_tower');
    assert.ok(found.sliced); near(found.x, t.x, 15); near(found.y, t.y, 15);
    const where = () => spread(gcodeOf(e), 'Prime tower');
    let b = where(); near((b.x0 + b.x1) / 2, found.x + found.width / 2, 3, 'x'); near((b.y0 + b.y1) / 2, found.y + found.depth / 2, 3, 'y');
    t = e.call('prime_tower', { x: 30, y: 150 });
    assert.deepEqual([t.x, t.y, t.auto], [30, 150, false]);
    slice(e); b = where();
    t = e.call('prime_tower');
    near((b.x0 + b.x1) / 2, 30 + t.width / 2, 3, 'x'); near((b.y0 + b.y1) / 2, 150 + t.depth / 2, 3, 'y');
    t = e.call('prime_tower', { x: 400, y: -20 }); // kept on the plate
    assert.ok(t.x + t.width < 256 && t.y > 0);
    assert.ok(!slice(e).outside);
    e.call('add_plate'); cube(e, 20, 1, [60, 60]); cube(e, 20, 2, [110, 60]);
    e.call('prime_tower', { plate: 0, x: 30, y: 150 });
    e.call('prime_tower', { plate: 1, x: 90, y: 100 });
    e.call('export_3mf', { path: '/work/t.3mf' });
    const kept = JSON.parse(await unzip(e.m.FS.readFile('/work/t.3mf'), 'Metadata/project_settings.config'));
    assert.deepEqual([kept.wipe_tower_x.map(Number), kept.wipe_tower_y.map(Number)], [[30, 90], [150, 100]]);
    e.call('load_file', { path: '/work/t.3mf', name: 't.3mf', as_project: true, replace: true });
    t = e.call('prime_tower', { plate: 1 });
    assert.deepEqual([t.x, t.y], [90, 100]);
    assert.ok(e.call('prime_tower', { plate: 1, x: null, y: null }).auto);
  },
  async 'clone, copy and paste make models of their own'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const a = cube(e, 20, 1, [100, 100]);
    e.call('set_object_options', { object: a, values: { wall_loops: 5 } });
    const { made } = e.call('clone', { items: [{ object: a }], count: 8 });
    assert.equal(made.length, 8);
    assert.equal(new Set([a, ...made.map((x) => x.object)]).size, 9);
    apart(e, 0, 9, 0.9);
    e.call('set_object_options', { object: made[0].object, values: { wall_loops: 2 } });
    assert.deepEqual([a, made[1].object].map((id) => objectOf(e, id).config.wall_loops), ['5', '5']);
    slice(e);
    assert.equal(printed(gcodeOf(e)).length, 9);
    // a group stays a group, on another plate
    const f = await start('Bambu Lab P1S 0.4 nozzle');
    const x = cube(f, 20, 1, [60, 60]), y = cube(f, 30, 1, [100, 70]);
    const { added } = f.call('duplicate', { object: x });
    f.call('transform', { object: x, instance: added[0], offset: [60, 100, 10] });
    assert.deepEqual(f.call('copy', { items: [{ object: x }, { object: y }] }), { kind: 'objects', count: 2 });
    const way = (p, q) => q.map((v, n) => Math.round((v - p[n]) * 100) / 100);
    const group = (ids) => { const [p, q] = ids.map((id) => objectOf(f, id).instances.map((i) => i.offset)); return [way(p[0], p[1]), way(p[0], q[0])]; };
    let one = f.call('paste');
    assert.deepEqual(group(one.made.map((m) => m.object)), group([x, y]));
    apart(f, 0, 6, 0);
    f.call('remove', { object: x }); // the clipboard does not depend on it
    f.call('add_plate');
    one = f.call('paste');
    apart(f, 1, 3, 0);
    slice(f);
    assert.equal(printed(gcodeOf(f)).length, 3);
    // one copy only
    f.call('clear');
    assert.throws(() => f.call('copy', { items: [{ object: 1 }] }), /No such object/);
    f.call('paste');
    assert.equal(f.call('objects').objects.length, 2, 'the clipboard outlives the job');
  },
  async 'copy and paste of parts'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const a = cube(e, 20, 1, [60, 60]), b = cube(e, 40, 1, [150, 150]);
    const { volume } = e.call('add_shape', { object: a, kind: 'cube', size: 10, type: 'negative', name: 'hole' });
    assert.deepEqual(e.call('copy', { items: [{ object: a, volume }] }), { kind: 'parts', count: 1 });
    let { made } = e.call('paste', { object: a });
    assert.deepEqual(made.map((m) => m.object), [a]);
    assert.notEqual(made[0].volume, volume);
    made = [...made, ...e.call('paste', { object: b }).made];
    const [va, vb] = [objectOf(e, a).volumes, objectOf(e, b).volumes];
    assert.deepEqual(va.map((v) => v.type), ['part', 'negative', 'negative']);
    assert.deepEqual(va[2].matrix, va[1].matrix, 'in the same model at the same place');
    assert.deepEqual(vb.map((v) => v.name), ['cube', 'hole']);
    assert.equal(new Set([...va, ...vb].map((v) => v.id)).size, 5);
    assert.throws(() => e.call('copy', { items: [{ object: a, volume }, { object: b }] }), /mixed/);
    // The hole is in the print: less plastic than without it.
    e.call('set_options', { scope: 'print', values: { sparse_infill_density: '100%' } });
    const grams = slice(e).grams;
    for (const v of va.slice(1)) e.call('remove', { object: a, volume: v.id });
    assert.ok(slice(e).grams > grams);
  },
  async 'a plate is filled with copies'() {
    for (const [printer, size, instances, least] of [['Bambu Lab P1S 0.4 nozzle', 60, false, 8], ['Bambu Lab P1S 0.4 nozzle', 18, true, 80], ['Prusa MK4S 0.4 nozzle', 60, true, 6]]) {
      const e = await start(printer, /Prusa/.test(printer) ? 'Prusa' : 'BBL');
      const a = cube(e, size, 1, [100, 100]), other = cube(e, 20, 1, [30, 180]);
      const was = objectOf(e, other).instances[0].offset;
      const r = e.call('fill_bed', { object: a, instances });
      assert.ok(r.added >= least - 1, `${printer} ${size}: ${r.added}`);
      assert.deepEqual(objectOf(e, other).instances[0].offset, was);
      apart(e, 0, r.added + 2, 0.5);
      assert.equal(e.call('objects').objects.length, instances ? 2 : r.added + 2);
      const s = slice(e);
      assert.deepEqual([s.outside, s.left_out], [false, []]);
      assert.equal(e.call('fill_bed', { object: a, instances }).added < 3, true, 'it is full');
    }
  },
  async 'copies become objects, and objects one model'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    const a = cube(e, 20, 1, [60, 60]);
    const { added } = e.call('duplicate', { object: a, count: 3 });
    const places = () => e.call('objects').objects.flatMap((o) => o.instances.map((i) => i.offset.map(Math.round).join())).sort();
    const was = places();
    let { made } = e.call('instances_to_objects', { object: a, instances: [added[1]] });
    assert.deepEqual([made.length, objectOf(e, a).instances.length], [1, 3]);
    ({ made } = e.call('instances_to_objects', { object: a }));
    assert.deepEqual([made.length, e.call('objects').objects.length], [2, 4]);
    assert.deepEqual(places(), was);
    // assemble: they stay where they are, each with its own filament
    e.call('clear');
    const x = cube(e, 20, 1, [60, 60]), y = cube(e, 30, 2, [100, 70]);
    e.call('set_object_options', { object: y, values: { sparse_infill_density: '40%' } });
    e.call('transform', { object: y, instance: objectOf(e, y).instances[0].id, rotation: [0, 0, Math.PI / 6] });
    slice(e); const before = spread(gcodeOf(e));
    const box = (list) => [0, 1, 2].flatMap((k) => [Math.min(...list.map((i) => i.min[k])), Math.max(...list.map((i) => i.max[k]))].map((v) => Math.round(v * 100) / 100));
    const all = box(e.call('objects').objects.flatMap((o) => o.instances));
    const { object } = e.call('assemble', { items: [{ object: x }, { object: y }], name: 'Both' });
    const [o, ...none] = e.call('objects').objects;
    assert.deepEqual([o.id, o.name, none.length, o.volumes.map((v) => v.extruder), o.config.sparse_infill_density], [object, 'Both', 0, [1, 2], '40%']);
    assert.deepEqual(box(o.instances), all);
    slice(e); const after = spread(gcodeOf(e));
    for (const k of ['x0', 'x1', 'y0', 'y1']) near(after[k], before[k], 0.06, k);
    assert.equal(printed(gcodeOf(e)).length, 1);
    assert.throws(() => e.call('assemble', { items: [{ object }] }), /one_model/);
  },
  async 'a file becomes a part of a model'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    // two files drawn in one space: a plate of 40 x 40 x 10 and a pin of 10 x 10 x 30 in its corner
    const box = (size, at) => { const { object } = e.call('add_shape', { kind: 'cube', size: 10 }); const id = objectOf(e, object).instances[0].id; e.call('transform', { object, instance: id, scale: size.map((s) => s / 10), offset: at, drop: false }); e.call('export_stl', { object, path: `/work/${size.join('x')}.stl` }); e.call('remove', { object }); return `/work/${size.join('x')}.stl`; };
    const base = box([40, 40, 10], [20, 20, 5]), pin = box([10, 10, 30], [5, 5, 15]);
    const load = () => e.call('load_file', { path: base, name: '40x40x10.stl', replace: true }).ids[0];
    let object = load();
    const { volume } = e.call('add_part_file', { object, type: 'part', path: pin, name: 'pin.stl' });
    let o = objectOf(e, object);
    assert.deepEqual(o.volumes.map((v) => [v.name, v.type]), [['40x40x10.stl', 'part'], ['pin.stl', 'part']]);
    const [i] = o.instances, size = i.max.map((v, k) => Math.round(v - i.min[k]));
    assert.deepEqual(size, [40, 40, 30]);
    near(o.volumes[1].matrix[12] - o.volumes[0].matrix[12], -15, 0.01, 'x of the pin');
    const layers = slice(e).layers;
    assert.equal(layers, 150);
    e.call('remove', { object, volume });
    object = load();
    e.call('add_part_file', { object, type: 'negative', path: pin, name: 'pin.stl' });
    o = objectOf(e, object);
    assert.equal(o.volumes[1].type, 'negative');
    e.call('set_options', { scope: 'print', values: { sparse_infill_density: '100%' } });
    const hole = slice(e).grams;
    load();
    assert.ok(slice(e).grams > hole);
    assert.throws(() => e.call('add_part_file', { object: 5, path: pin }), /No such object/);
  },
  async 'steps have names, and a step of the models leaves the settings alone'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const state = () => [e.call('objects').objects.length, e.call('config', { scope: 'print' }).wall_loops];
    e.call('snapshot', { name: 'Add Cube', scope: 'model', selection: [] });
    const a = cube(e, 20);
    e.call('set_options', { scope: 'print', values: { wall_loops: 4 } }); // no step: like the desktop
    e.call('snapshot', { name: 'Clone', scope: 'model', selection: [{ object: a }] });
    e.call('clone', { items: [{ object: a }] });
    e.call('snapshot', { name: 'Change Printer' });
    e.call('select_printer', { name: 'Bambu Lab A1 mini 0.4 nozzle' });
    assert.deepEqual(e.call('history'), { undo: ['Change Printer', 'Clone', 'Add Cube'], redo: [], tool: false });
    assert.deepEqual(e.call('undo', { details: true, selection: 'S' }), { done: true, name: 'Change Printer', selection: null, scope: 'all' });
    assert.equal(e.call('state').printer.name, 'Bambu Lab P1S 0.4 nozzle');
    assert.deepEqual(state(), [2, '4']);
    assert.deepEqual(e.call('undo', { details: true }), { done: true, name: 'Clone', selection: [{ object: a }], scope: 'model' });
    assert.deepEqual(state(), [1, '4']);
    assert.equal(e.call('undo'), true);
    assert.deepEqual(state(), [0, '4']);
    assert.equal(e.call('undo'), false);
    assert.deepEqual(e.call('history'), { undo: [], redo: ['Add Cube', 'Clone', 'Change Printer'], tool: false });
    assert.equal(e.call('redo', { steps: 3, details: true }).selection, 'S');
    assert.equal(e.call('state').printer.name, 'Bambu Lab A1 mini 0.4 nozzle');
    e.call('undo', { steps: 2 });
    assert.deepEqual([state(), e.call('history').undo], [[1, '4'], ['Add Cube']]);
    slice(e); // what came back can be printed
    assert.equal(e.header('wall_loops'), '4');
    // a step of the models never names a filament that has gone
    e.call('set_filament_count', { count: 3 });
    e.call('set_object_options', { object: a, values: { extruder: 3 } });
    e.call('snapshot', { name: 'x', scope: 'model' });
    e.call('set_filament_count', { count: 1 });
    e.call('undo');
    assert.equal(objectOf(e, a).extruder, 1);
    slice(e);
  },
  async 'a tool has steps of its own and is one step of the job'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('snapshot', { name: 'Add Cube', scope: 'model' });
    const object = cube(e, 20), [o] = e.call('objects').objects, volume = o.volumes[0].id, instance = o.instances[0].id;
    e.call('undo'); e.call('redo');
    const stroke = (face) => { e.call('snapshot', { name: 'Paint', scope: 'model' }); e.call('paint', { object, volume, instance, kind: 'support', state: 1, shape: 'fill', angle: 1, strokes: [{ face, point: [0, 0, 0], eye: [0, 0, 100] }] }); };
    const faces = () => e.m.painted(object, volume, 'support', 1).indices.length / 3;
    e.call('begin_tool');
    assert.deepEqual(e.call('history'), { undo: [], redo: [], tool: true });
    stroke(0); const one = faces(); stroke(6);
    assert.ok(faces() > one && one > 0);
    e.call('undo');
    assert.equal(faces(), one);
    assert.deepEqual(e.call('end_tool', { name: 'Support painting' }), { changed: true });
    assert.deepEqual(e.call('history').undo, ['Support painting', 'Add Cube']);
    e.call('undo');
    assert.equal(faces(), 0);
    e.call('redo');
    assert.equal(faces(), one);
    e.call('undo');
    // nothing done, and given up
    e.call('begin_tool'); stroke(0); e.call('undo');
    assert.deepEqual(e.call('end_tool', { name: 'n' }), { changed: false });
    e.call('begin_tool'); stroke(0);
    e.call('end_tool', { cancel: true });
    assert.equal(faces(), 0);
    assert.deepEqual(e.call('history'), { undo: ['Add Cube'], redo: ['Support painting'], tool: false });
    assert.throws(() => e.call('end_tool'), /no_tool/);
  },
  async 'a filament is taken out everywhere'() {
    const make = async () => {
      const e = await start('Bambu Lab P1S 0.4 nozzle');
      e.call('set_filament_count', { count: 4 });
      for (const [slot, alias] of [[1, 'Bambu PETG HF'], [2, 'Bambu PLA Matte'], [3, 'Bambu PLA Silk']]) e.call('select_filament', { slot, name: e.filament(alias) });
      ['#000000', '#FF0000', '#00FF00', '#FFFFFF'].forEach((color, slot) => e.call('set_color', { slot, color }));
      const ids = [1, 2, 3, 4].map((f, n) => cube(e, 20, f, [60 + 30 * n, 60]));
      const o = objectOf(e, ids[3]);
      for (const [face, state] of [[0, 2], [2, 3], [4, 4]]) e.call('paint', { object: ids[3], volume: o.volumes[0].id, instance: o.instances[0].id, kind: 'color', state, shape: 'fill', angle: 1, strokes: [{ face, point: [0, 0, 0], eye: [0, 0, 100] }] });
      e.call('set_object_options', { object: ids[0], values: { support_filament: 2, support_interface_filament: 3 } });
      e.call('set_options', { scope: 'print', values: { support_filament: 3, support_interface_filament: 2 } });
      e.call('plate_config', { values: { first_layer_print_sequence: [4, 2, 3, 1] } });
      e.call('plate_gcode', { items: [{ z: 5, type: 'tool_change', extruder: 2 }, { z: 9, type: 'tool_change', extruder: 4 }] });
      const paint = () => [1, 2, 3, 4].map((s) => e.m.painted(ids[3], o.volumes[0].id, 'color', s).indices.length / 3);
      return { e, ids, paint };
    };
    const { e, ids, paint } = await make(), matrix = e.call('config', { scope: 'project' }).flush_volumes_matrix.map(Number), names = e.call('state').filaments, painted = paint();
    assert.ok(painted.slice(1).every((n) => n > 0));
    let s = e.call('remove_filament', { slot: 1 });
    assert.deepEqual(s.filaments, [names[0], names[2], names[3]]);
    assert.deepEqual(s.colors, ['#000000', '#00FF00', '#FFFFFF']);
    assert.deepEqual(e.call('config', { scope: 'project' }).flush_volumes_matrix.map(Number), matrix.filter((_, k) => k % 4 !== 1 && Math.floor(k / 4) !== 1));
    assert.deepEqual(ids.map((id) => objectOf(e, id).extruder), [1, 1, 2, 3]);
    assert.deepEqual(paint(), [0, painted[2], painted[3], 0]);
    assert.deepEqual([objectOf(e, ids[0]).config.support_filament, objectOf(e, ids[0]).config.support_interface_filament], [undefined, '2']);
    const c = e.call('config', { scope: 'print' });
    assert.deepEqual([c.support_filament, c.support_interface_filament], ['2', '0']);
    assert.deepEqual(e.call('plate_config').values.first_layer_print_sequence, ['3', '2', '1']);
    assert.deepEqual(e.call('plate_gcode').items.map((i) => i.extruder), [3]);
    slice(e);
    assert.equal(e.header('filament_colour'), '#000000;#00FF00;#FFFFFF');
    assert.equal(slice(e).filaments.length, 3);
    // The same job made with three filaments from the start prints the same.
    const both = [];
    for (const taken of [true, false]) {
      const g = await start('Bambu Lab P1S 0.4 nozzle');
      g.call('set_filament_count', { count: taken ? 3 : 2 });
      if (taken) g.call('set_color', { slot: 1, color: '#FF0000' });
      g.call('set_color', { slot: taken ? 2 : 1, color: '#00FF00' });
      cube(g, 20, 1, [60, 60]); cube(g, 20, taken ? 3 : 2, [120, 60]);
      if (taken) g.call('remove_filament', { slot: 1 });
      slice(g);
      both.push(gcodeOf(g).split('EXECUTABLE_BLOCK_START')[1].replace(/unique label id: \d+|^M624.*|^M73.*/gm, ''));
    }
    assert.ok(both[0] === both[1]);
    // merged with another one
    const f = await make();
    s = f.e.call('remove_filament', { slot: 1, into: 3 });
    assert.deepEqual(f.ids.map((id) => objectOf(f.e, id).extruder), [1, 3, 2, 3]);
    assert.deepEqual(f.paint(), [0, painted[2], painted[1] + painted[3], 0]);
    assert.deepEqual([objectOf(f.e, f.ids[0]).config.support_filament, f.e.call('plate_gcode').items.map((i) => i.extruder)], [undefined, [3, 3]]);
    assert.throws(() => f.e.call('remove_filament', { slot: 3 }), /slot/);
    for (let n = 0; n < 2; n++) f.e.call('remove_filament', { slot: 0 });
    assert.throws(() => f.e.call('remove_filament', { slot: 0 }), /last_filament/);
    slice(f.e);
    // two nozzles keep two spools
    const h = await start('Bambu Lab H2D 0.4 nozzle');
    h.call('set_filament_count', { count: 3 });
    assert.equal(h.call('remove_filament', { slot: 0 }).filaments.length, 2);
    assert.throws(() => h.call('remove_filament', { slot: 0 }), /last_filament/);
    assert.deepEqual([h.call('state').filaments.length, h.call('state').colors.length], [2, 2]);
    cube(h, 20, 2);
    slice(h);
  },
  async 'arranging over all plates'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const flat = (e, size) => { const object = cube(e, size); e.call('transform', { object, instance: objectOf(e, object).instances[0].id, scale: [1, 1, 2 / size] }); return object; };
    for (let n = 0; n < 9; n++) flat(e, 80);
    let r = e.call('arrange', { all_plates: true });
    assert.deepEqual([r.left_out, r.plates, r.plate], [0, 2, 0]);
    const on = (e) => { const c = {}; for (const o of e.call('objects').objects) for (const i of o.instances) c[i.plate] = (c[i.plate] ?? 0) + 1; return c; };
    assert.deepEqual(on(e), { 0: 8, 1: 1 });
    for (const p of [0, 1]) { apart(e, p, on(e)[p], 1); e.call('set_plate', { plate: p }); assert.deepEqual(slice(e).left_out, []); }
    // spacing; what is locked stays, and new plates come at the end
    e.call('lock_plate', { plate: 1, locked: true });
    const stays = apart(e, 1, 1)[0].offset;
    r = e.call('arrange', { all_plates: true, gap: 12 });
    assert.deepEqual(on(e), { 0: 4, 1: 1, 2: 4 });
    assert.deepEqual(apart(e, 1, 1)[0].offset, stays);
    apart(e, 0, 4, 12); apart(e, 2, 4, 12);
    assert.equal(e.call('arrange', { all_plates: false, multi_material: true }).locked, true, 'the current plate is the locked one');
    e.call('lock_plate', { plate: 1, locked: false });
    // what waits beside the plate stays there when only the plate is arranged, and comes in with all of them
    const { kept } = e.call('remove_plate', { plate: 0, keep_objects: true });
    assert.equal(kept.length, 4);
    const waiting = kept.map((x) => objectOf(e, x.object).instances[0].offset);
    e.call('set_plate', { plate: 1 });
    e.call('arrange', { all_plates: false });
    assert.deepEqual(kept.map((x) => objectOf(e, x.object).instances[0].offset), waiting);
    const extra = flat(e, 30);
    assert.ok(e.call('fill_bed', { object: extra }).added > 5, 'they take no room either');
    for (const o of e.call('objects').objects.filter((x) => x.instances[0].max[0] - x.instances[0].min[0] < 40)) e.call('remove', { object: o.id });
    // too big for any plate: beside the last one, and the others are printed
    const big = flat(e, 300);
    r = e.call('arrange', { all_plates: true });
    assert.deepEqual([r.left_out, r.names, r.plates], [1, ['cube'], 2]);
    assert.ok(objectOf(e, big).instances[0].min[0] >= 256 || objectOf(e, big).instances[0].max[1] <= 0);
    for (const plate of [0, 1]) { e.call('set_plate', { plate }); const s = slice(e); assert.equal(s.left_out.length, plate); }
    // one material on a plate
    const f = await start('Bambu Lab P1S 0.4 nozzle');
    f.call('set_filament_count', { count: 2 });
    for (const x of [1, 2, 1, 2]) cube(f, 20, x);
    f.call('arrange', { all_plates: true, multi_material: false });
    const by = {}; for (const o of f.call('objects').objects) (by[o.instances[0].plate] ??= []).push(o.extruder);
    assert.deepEqual(Object.values(by).map((x) => new Set(x).size), [1, 1]);
    f.call('arrange', { all_plates: true, multi_material: true });
    assert.equal(f.call('objects').plates.length, 1);
    const s = slice(f);
    assert.ok(s.wipe_tower && !s.outside);
    assert.deepEqual(s.warnings.filter((w) => /tower|conflict/.test(w.text)), []);
    // along the y axis
    const g = await start('Bambu Lab P1S 0.4 nozzle'), long = cube(g, 20, 1, [100, 100]), [i] = objectOf(g, long).instances;
    g.call('transform', { object: long, instance: i.id, scale: [5, 1, 1] });
    g.call('arrange', { align_y: true });
    let [b] = objectOf(g, long).instances;
    near(b.max[1] - b.min[1], 100, 0.1); near(b.max[0] - b.min[0], 20, 0.1);
    // away from the strip where the printer calibrates
    g.call('clear');
    for (let n = 0; n < 9; n++) flat(g, 70);
    const low = (avoid_region) => { g.call('arrange', { all_plates: false, avoid_region }); return g.call('objects').objects.filter((o) => o.instances[0].plate === 0 && o.instances[0].min[1] < 15 && o.instances[0].max[1] > 0 && o.instances[0].min[0] < 240 && o.instances[0].min[0] >= 0).length; };
    if (g.call('config', { scope: 'printer' }).scan_first_layer === '1') assert.equal(low(true), 0);
  },
  async 'the marks of the object list, its order, and models in the air'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const a = cube(e, 20, 1, [40, 100]), b = cube(e, 20, 1, [130, 100]), c = cube(e, 20, 1, [220, 100]);
    let o = objectOf(e, a);
    assert.deepEqual([o.repaired, o.is_cut, o.variable_height, o.height_ranges, o.volumes[0].splittable, o.volumes[0].is_text, o.volumes[0].is_svg, o.volumes[0].is_connector, o.instances[0].auto_drop, o.instances[0].sinking], [0, false, false, 0, false, false, false, false, true, false]);
    // order: the list is the order of printing
    e.call('set_options', { scope: 'print', values: { print_sequence: 'by object' } });
    [a, b, c].forEach((object, n) => e.call('rename', { object, name: 'abc'[n] }));
    const order = () => { slice(e); return [...new Set([...gcodeOf(e).matchAll(/^; printing object (\w+)/gm)].map((m) => m[1]))].join(''); };
    assert.equal(order(), 'abc');
    e.call('reorder', { object: c, to: 0 });
    assert.deepEqual(e.call('objects').objects.map((x) => x.name).join(''), 'cab');
    assert.equal(order(), 'cab');
    assert.throws(() => e.call('reorder', { object: c, to: 3 }), /bad_place/);
    const parts = ['x', 'y'].map((name) => e.call('add_shape', { object: a, kind: 'cube', size: 5, type: 'part', name }).volume);
    e.call('add_shape', { object: a, kind: 'cube', size: 5, type: 'modifier', name: 'm' });
    e.call('reorder', { object: a, volume: parts[1], to: 0 });
    assert.deepEqual(objectOf(e, a).volumes.map((v) => v.name), ['y', 'a', 'x', 'm'].map((n) => (n === 'a' ? 'cube' : n)));
    assert.throws(() => e.call('reorder', { object: a, volume: parts[0], to: 3 }), /bad_place/);
    // in the air
    e.call('set_options', { scope: 'print', values: { print_sequence: 'by layer', enable_support: true } });
    e.call('clear');
    const d = cube(e, 20, 1, [60, 60]), [i] = objectOf(e, d).instances;
    cube(e, 20, 1, [120, 60]);
    e.call('transform', { object: d, instance: i.id, auto_drop: false, offset: [60, 60, 20] });
    assert.deepEqual([objectOf(e, d).instances[0].min[2], objectOf(e, d).instances[0].auto_drop], [10, false]);
    e.call('export_3mf', { path: '/work/a.3mf' });
    e.call('load_file', { path: '/work/a.3mf', name: 'a.3mf', as_project: true, replace: true });
    o = e.call('objects').objects[0];
    assert.deepEqual([Math.round(o.instances[0].min[2]), o.instances[0].auto_drop], [10, false]);
    slice(e);
    assert.equal(Math.max(...[...gcodeOf(e).matchAll(/^; Z_HEIGHT: ([\d.]+)/gm)].map((m) => Number(m[1]))), 30);
    e.call('transform', { object: o.id, instance: o.instances[0].id, auto_drop: true });
    assert.equal(Math.round(objectOf(e, o.id).instances[0].min[2]), 0);
    e.call('transform', { object: o.id, instance: o.instances[0].id, offset: [60, 60, 5], drop: false });
    assert.ok(objectOf(e, o.id).instances[0].sinking);
    // two cubes in one mesh
    const two = e.call('assemble', { items: e.call('objects').objects.map((x) => ({ object: x.id })) }).object;
    e.call('export_stl', { object: two, path: '/work/two.stl' });
    const { ids } = e.call('load_file', { path: '/work/two.stl', name: 'two.stl', replace: true });
    assert.ok(objectOf(e, ids[0]).volumes[0].splittable);
  },
  async 'one file with the G-code of all plates, and G-code opened again'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('set_color', { slot: 1, color: '#123456' });
    cube(e, 20, 1, [60, 60]); cube(e, 20, 2, [110, 60]);
    e.call('add_plate'); cube(e, 30, 2, [100, 100]); e.call('add_plate'); cube(e, 10, 1);
    e.call('rename_plate', { plate: 1, name: 'second' });
    const plates = [], results = [];
    for (const plate of [0, 1]) {
      e.call('set_plate', { plate });
      results.push(slice(e)); e.m.FS.writeFile(`/work/p${plate}.gcode`, gcodeOf(e)); plates.push({ plate, gcode: `/work/p${plate}.gcode` });
    }
    e.call('set_plate', { plate: 2 }); // the engine holds no result any more, only the light records
    e.call('rename', { object: e.call('objects').objects[0].id, name: 'x' });
    assert.throws(() => e.call('export_3mf', { path: '/work/no.3mf', plates: [2] }), /not_sliced/);
    e.call('export_3mf', { path: '/work/all.gcode.3mf', plates });
    const file = e.m.FS.readFile('/work/all.gcode.3mf');
    for (const plate of [0, 1]) assert.equal(await unzip(file, `Metadata/plate_${plate + 1}.gcode`), e.m.FS.readFile(`/work/p${plate}.gcode`, { encoding: 'utf8' }));
    const info = await unzip(file, 'Metadata/slice_info.config');
    assert.deepEqual([...info.matchAll(/key="index" value="(\d)"/g)].map((m) => m[1]), ['1', '2']);
    assert.deepEqual([...info.matchAll(/key="prediction" value="(\d+)"/g)].map((m) => Number(m[1])), results.map((r) => Math.floor(r.time)));
    assert.deepEqual([...info.matchAll(/<filament id="(\d)"[^>]*color="(#\w+)"/g)].map((m) => m[1]), ['1', '2', '2']);
    assert.match(await unzip(file, 'Metadata/model_settings.config'), /plater_name" value="second"[\s\S]*gcode_file" value="Metadata\/plate_2.gcode"/);
    assert.equal(JSON.parse(await unzip(file, 'Metadata/plate_1.json')).bbox_objects.length, 3);
    // open them again: the same numbers and the same paths as after slicing
    for (const plate of [0, 1]) {
      const r = e.call('load_gcode', { path: '/work/all.gcode.3mf', name: 'all.gcode.3mf', plate }), was = results[plate];
      assert.deepEqual([r.plates, r.plate, r.layers, r.moves, r.wipe_tower, r.filament_changes], [[0, 1], plate, was.layers, was.moves, was.wipe_tower, was.filament_changes]);
      near(r.time, was.time, 0.5, 'time'); near(r.grams, was.grams, 0.01, 'weight');
      assert.deepEqual([r.printer, r.print, r.colors[1]], ['Bambu Lab P1S 0.4 nozzle', '0.20mm Standard @BBL X1C', '#123456']);
      assert.equal(e.m.toolpaths().type.length, was.moves);
    }
    assert.equal(e.call('objects').sliced, false);
    assert.equal(e.call('load_gcode', { path: '/work/p1.gcode' }).moves, results[1].moves);
    e.m.FS.writeFile('/work/bad.gcode', 'hello');
    assert.throws(() => e.call('load_gcode', { path: '/work/bad.gcode' }), /no_gcode/);
    assert.throws(() => e.call('load_gcode', { path: '/work/all.gcode.3mf', plate: 2 }), /no_gcode/);
    e.call('set_plate', { plate: 0 });
    near(slice(e).time, results[0].time, 0.5); // and slicing goes on
    // another brand's G-code
    const f = await start('Prusa MK4S 0.4 nozzle', 'Prusa');
    cube(f, 20, 1); const p = slice(f); f.m.FS.writeFile('/work/prusa.gcode', gcodeOf(f));
    e.m.FS.writeFile('/work/prusa.gcode', f.m.FS.readFile('/work/prusa.gcode'));
    const r = e.call('load_gcode', { path: '/work/prusa.gcode' });
    near(r.time, p.time, 0.5); assert.deepEqual([r.moves, r.layers], [p.moves, p.layers]);
    slice(e);
  },
  async 'separate values for the preview, and where the filament goes'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    const a = cube(e, 20, 1, [60, 60]); cube(e, 20, 2, [110, 60]);
    e.call('transform', { object: a, instance: objectOf(e, a).instances[0].id, auto_drop: false, offset: [60, 60, 20] });
    e.call('set_options', { scope: 'print', values: { enable_support: true, inner_wall_speed: 123, inner_wall_acceleration: 3210, sparse_infill_acceleration: 2222 } });
    const r = slice(e), t = e.m.toolpaths(), v = e.m.toolpathValues('feedrate,actual_feedrate,flow,actual_flow,acceleration,jerk,pressure_advance,color,layer_duration,nonsense');
    assert.deepEqual(Object.keys(v).sort(), ['acceleration', 'actual_feedrate', 'actual_flow', 'color', 'feedrate', 'flow', 'jerk', 'layer_duration', 'pressure_advance']);
    assert.ok(Object.values(v).every((x) => x.length === r.moves));
    const inner = [...t.role.keys()].filter((i) => t.type[i] === 10 && t.role[i] === 1 && t.pos[3 * i + 2] > 1 && t.pos[3 * i + 2] < 9); // walls of the second cube
    assert.ok(inner.length > 100);
    assert.equal(Math.max(...inner.map((i) => Math.round(v.feedrate[i]))), 123);
    assert.ok(inner.every((i) => Math.round(v.acceleration[i]) === 3210));
    assert.ok(inner.every((i) => v.actual_feedrate[i] <= v.feedrate[i] + 0.01) && inner.some((i) => v.actual_feedrate[i] < v.feedrate[i] - 1));
    assert.ok(inner.every((i) => Math.abs(v.actual_flow[i] - t.flow[i]) < 0.01));
    for (const f of r.filaments) near(f.model[1] + f.support[1] + f.flush[1] + f.tower[1], f.g, 0.02, `filament ${f.extruder}`);
    assert.ok(r.filaments.some((f) => f.support[1] > 0) && r.filaments.every((f) => f.model[1] > 1 && f.tower[1] > 0.5) && r.filaments.some((f) => f.flush[1] > 0));
    assert.equal(r.extruder_changes, 0);
    // a conflict says between what and where
    e.call('clear');
    const x = cube(e, 20, 1, [60, 60]), y = cube(e, 20, 1, [70, 60]);
    const hit = slice(e).warnings.find((w) => w.kind === 'conflict');
    assert.deepEqual(hit.objects.map((o) => o.object).sort(), [x, y].sort());
    assert.equal(hit.height, 0, 'from the first layer on');
    const f = await start('Bambu Lab H2D 0.4 nozzle');
    const wide = cube(f, 20), [o] = f.call('objects').objects;
    f.call('transform', { object: wide, instance: o.instances[0].id, matrix: [17, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 175, 160, 10, 1] });
    const w = slice(f).warnings.find((n) => n.text === 'nozzle_cannot_reach');
    assert.deepEqual(w.nozzles.flatMap((n) => n.objects.map((m) => m.object)), [wide]);
  },
  async 'meshes are written without what negative parts take away'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    const a = cube(e, 20, 1, [60, 60]), b = cube(e, 10, 1, [100, 60]);
    e.call('add_shape', { object: a, kind: 'cube', size: 10, type: 'negative' });
    const read = (path) => { const [id] = e.call('load_file', { path, name: path }).ids, o = objectOf(e, id); e.call('remove', { object: id }); return [Math.round(o.volume_mm3), ...o.instances[0].max.map((v, k) => Math.round(v - o.instances[0].min[k]))]; };
    let r = e.call('export_mesh', { items: [{ object: a }], path: '/work/m.stl' });
    assert.ok(r.subtracted);
    assert.deepEqual(read(r.path), [7000, 20, 20, 20]);
    r = e.call('export_mesh', { path: '/work/all.stl' });
    assert.deepEqual(read(r.path), [8000, 55, 20, 20]);
    for (const bits of [0, 16]) {
      r = e.call('export_mesh', { items: [{ object: a }], path: '/work/m.drc', format: 'drc', bits });
      assert.deepEqual(read(r.path), [7000, 20, 20, 20], `Draco with ${bits} bits`);
    }
    const { added } = e.call('duplicate', { object: b });
    assert.deepEqual(read(e.call('export_mesh', { items: [{ object: b, instance: added[0] }], path: '/work/one.stl' }).path), [1000, 10, 10, 10]);
    assert.equal(read(e.call('export_mesh', { items: [{ object: b }], path: '/work/two.stl' }).path)[0], 2000);
    assert.throws(() => e.call('export_mesh', { path: '/work/m.obj', format: 'obj' }), /Unknown format/);
    // a plain 3MF: the meshes stand in the one model file
    e.call('export_3mf', { path: '/work/plain.3mf', generic: true });
    assert.ok((await unzip(e.m.FS.readFile('/work/plain.3mf'), '3D/3dmodel.model')).split('<triangle ').length > 24);
    const n = e.call('objects').objects.length;
    assert.equal(e.call('load_file', { path: '/work/plain.3mf', name: 'plain.3mf', replace: true }).ids.length, n);
  },
  async 'opening a file tells what is in it'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    cube(e, 20);
    e.call('set_options', { scope: 'printer', values: { machine_start_gcode: 'G28 ; mine' } });
    e.call('export_3mf', { path: '/work/k.3mf' });
    const open = (bytes, more = {}) => { e.m.FS.writeFile('/work/k.3mf', bytes); return e.call('load_file', { path: '/work/k.3mf', name: 'k.3mf', as_project: true, replace: true, ...more }); };
    const plain = e.m.FS.readFile('/work/k.3mf');
    let r = open(plain);
    assert.deepEqual([r.kind, r.unknown_keys, r.replaced, r.invalid, r.own_presets, r.changed_gcode, r.zero_volume], ['project', [], [], [], [], ['machine_start_gcode'], 0]);
    assert.match(r.application, /^(BambuStudio|Verslicer)-/i); assert.match(r.file_version, /^\d+\.\d+/);
    const other = await rezip(plain, { 'Metadata/project_settings.config': (t) => { const c = JSON.parse(t); c.future_thing = '1'; c.seam_position = 'somewhere'; c.printer_settings_id = 'My machine'; c.wall_loops = '-4'; return JSON.stringify(c); }, '3D/3dmodel.model': (t) => t.replace(/(name="Application">)[^<]*/, '$1BambuStudio-09.01.00.00') });
    r = open(other);
    assert.deepEqual([r.application, r.unknown_keys, r.replaced.map((x) => [x.key, x.from]), r.own_presets, r.invalid.map((x) => x.key)], ['BambuStudio-09.01.00.00', ['future_thing'], [['seam_position', 'somewhere']], ['My machine'], ['wall_loops']]);
    assert.equal(open(await rezip(plain, { 'Metadata/project_settings.config': () => '{}' })).kind, 'geometry');
    // models without volume are dropped
    const obj = (name, zs) => { let n = 0, text = ''; for (const [z, h] of zs) { text += `o part${n}\n`; for (const c of [[0, 0, 0], [10, 0, 0], [10, 10, 0], [0, 10, 0], [0, 0, 1], [10, 0, 1], [10, 10, 1], [0, 10, 1]]) text += `v ${c[0] + 20 * n} ${c[1]} ${z + c[2] * h}\n`; for (const f of [[1, 3, 2], [1, 4, 3], [5, 6, 7], [5, 7, 8], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 4, 8], [3, 8, 7], [4, 1, 5], [4, 5, 8]]) text += `f ${f.map((i) => i + 8 * n).join(' ')}\n`; n++; } e.m.FS.writeFile(`/work/${name}`, text); return { path: `/work/${name}`, name, replace: true }; };
    r = e.call('load_file', obj('one.obj', [[0, 10]]));
    assert.deepEqual([r.kind, r.zero_volume, r.multipart], ['model', 0, false]);
    assert.throws(() => e.call('load_file', obj('flat.obj', [[0, 0]])), /no_model_in_file/);
    // several models at different heights: the page asks, and opens it again as one
    const part = (id, x, z, s) => `<object id="${id}"><mesh><vertices>${[[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map(([a, b, c]) => `<vertex><coordinates><x>${x + s * a}</x><y>${s * b}</y><z>${z + s * c}</z></coordinates></vertex>`).join('')}</vertices><volume>${[[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].map(([a, b, c]) => `<triangle><v1>${a}</v1><v2>${b}</v2><v3>${c}</v3></triangle>`).join('')}</volume></mesh></object>`;
    const amf = { path: '/work/two.amf', name: 'two.amf', replace: true };
    e.m.FS.writeFile(amf.path, `<?xml version="1.0"?><amf unit="millimeter">${part(1, 0, 0, 20)}${part(2, 20, 10, 10)}</amf>`);
    r = e.call('load_file', amf);
    assert.deepEqual([r.multipart, r.ids.length], [true, 2]);
    r = e.call('load_file', { ...amf, single_object: true });
    const [o] = e.call('objects').objects;
    assert.deepEqual([r.ids.length, o.volumes.length, o.instances[0].max.map((v, k) => Math.round(v - o.instances[0].min[k]))], [1, 2, [30, 20, 20]]);
  },
  async 'height ranges and layers of different height'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    const object = cube(e, 20, 1, [100, 100]);
    const heights = () => { slice(e); const zs = [...new Set([...gcodeOf(e).matchAll(/^; Z_HEIGHT: ([\d.]+)/gm)].map((m) => Number(m[1])))].sort((a, b) => a - b); return zs.map((z, k) => [z, Math.round((z - (zs[k - 1] ?? 0)) * 1000) / 1000]); };
    let r = e.call('height_ranges', { object });
    assert.deepEqual([r.ranges, r.layer_height, Math.round(r.height)], [[], 0.2, 20]);
    r = e.call('height_ranges', { object, ranges: [{ from: 5, to: 10, config: { layer_height: 0.1, wall_loops: 5 } }, { from: 12, to: 14, config: { extruder: 2 } }] });
    assert.deepEqual(r.ranges.map((x) => [x.from, x.to, x.config]), [[5, 10, { layer_height: '0.1', extruder: '0', wall_loops: '5' }], [12, 14, { layer_height: '0.2', extruder: '2' }]]);
    assert.equal(objectOf(e, object).height_ranges, 2);
    let h = heights();
    for (const [z, d] of h) if (z > 5.2 && z < 9.9) near(d, 0.1, 0.011, `at ${z}`); else if (z < 5 || z > 10.3) near(d, 0.2, 0.011, `at ${z}`);
    let z = 0; const tools = [];
    for (const l of gcodeOf(e).split('EXECUTABLE_BLOCK_START')[1].split('\n')) { z = Number(/^; Z_HEIGHT: ([\d.]+)/.exec(l)?.[1] ?? z); if (/^T[01]$/.test(l) && z > 1) tools.push([l, Math.round(z)]); }
    assert.deepEqual([tools[0], tools.at(-1)], [['T1', 12], ['T0', 14]]);
    e.call('export_3mf', { path: '/work/h.3mf' });
    const [id] = e.call('load_file', { path: '/work/h.3mf', name: 'h.3mf', as_project: true, replace: true }).ids;
    assert.deepEqual(e.call('height_ranges', { object: id }).ranges, r.ranges);
    for (const [ranges, why] of [[[{ from: 3, to: 3 }], /bad_range/], [[{ from: 0, to: 5, config: { layer_height: 0 } }], /bad_layer_height/], [[{ from: 0, to: 5, config: { extruder: 7 } }], /slot/]]) assert.throws(() => e.call('height_ranges', { object: id, ranges }), why);
    // Ranges may lie on one another, the lower one counts there; and heights beyond the limits of the nozzle are taken, as in the program.
    r = e.call('height_ranges', { object: id, ranges: [{ from: 2, to: 8, config: { layer_height: 0.3 } }, { from: 4, to: 12, config: { layer_height: 0.1 } }] });
    assert.deepEqual([r.max, r.ranges.map((x) => [x.from, x.to])], [0.28, [[2, 8], [4, 12]]]);
    h = heights();
    for (const [z, d] of h) if (z > 2.4 && z < 7.9) near(d, 0.3, 0.011, `at ${z}`); else if (z > 8.4 && z < 11.9) near(d, 0.1, 0.011, `at ${z}`);
    e.call('height_ranges', { object: id, ranges: [] });
    assert.equal(slice(e).layers, 100);
    // variable layer height, on a ball
    e.call('clear');
    const ball = e.call('add_shape', { kind: 'sphere', size: 30 }).object;
    let p = e.call('layer_profile', { object: ball });
    assert.deepEqual([p.variable, p.layer_height, p.layers.length], [false, 0.2, 150]);
    p = e.call('layer_profile', { object: ball, adaptive: 0.5 });
    assert.ok(p.variable && objectOf(e, ball).variable_height);
    const steps = (list) => list.map((v, k) => Math.round((v - (list[k - 1] ?? 0)) * 1000) / 1000);
    assert.ok(new Set(steps(p.layers)).size > 5);
    h = heights();
    assert.ok(p.layers.length - h.length <= 1, 'the last one can be above the ball and empty');
    h.forEach(([top], k) => near(top, p.layers[k], 0.006, `layer ${k}`));
    assert.ok(h.every(([, d]) => d >= p.min - 0.01 && d <= p.max + 0.01));
    const jump = (q) => Math.max(...steps(q.layers).slice(2).map((d, k, all) => (k ? Math.abs(d - all[k - 1]) : 0)));
    const smooth = e.call('layer_profile', { object: ball, smooth: { radius: 10 } });
    assert.ok(jump(smooth) <= jump(p));
    // by hand: thinner around the middle
    e.call('layer_profile', { object: ball, reset: true });
    for (let k = 0; k < 10; k++) p = e.call('layer_profile', { object: ball, edit: { z: 15, action: 'decrease', strength: 0.01, band: 4 } });
    const at = (q, height) => steps(q.layers)[q.layers.findIndex((v) => v >= height)];
    assert.ok(at(p, 15) < 0.15); near(at(p, 25), 0.2, 0.001);
    const kept = e.call('layer_profile', { object: ball, values: p.profile });
    assert.deepEqual(kept.layers, p.layers);
    assert.throws(() => e.call('layer_profile', { object: ball, values: [0, 0.2, 5, 0.2] }), /bad_profile/);
    e.call('export_3mf', { path: '/work/v.3mf' });
    const again = e.call('load_file', { path: '/work/v.3mf', name: 'v.3mf', as_project: true, replace: true }).ids[0];
    assert.equal(e.call('layer_profile', { object: again }).layers.length, p.layers.length);
    p = e.call('layer_profile', { object: again, reset: true });
    assert.deepEqual([p.variable, slice(e).layers], [false, 150]);
  },
  // ---- E13: presets ------------------------------------------------------------------------------
  async 'presets say where they come from'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), all = e.call('presets');
    const basic = all.filament.find((p) => p.name === 'Bambu PLA Basic @BBL P1S 0.4 nozzle') ?? all.filament.find((p) => p.compatible && p.alias === 'Bambu PLA Basic');
    assert.deepEqual([basic.filament_id, basic.inherits, basic.project, basic.user], ['GFA00', '', false, false]);
    assert.match(basic.default_filament_colour, /^(#[0-9A-F]{6}([0-9A-F]{2})?)?$/i);
    assert.equal(all.printer.find((p) => p.name === 'Bambu Lab P1S 0.4 nozzle').variant, '0.4');
    const parent = e.call('state').print;
    e.call('set_options', { scope: 'print', values: { wall_loops: 5 } });
    e.call('save_preset', { scope: 'print', name: 'Mine' });
    const mine = e.call('presets').print.find((p) => p.name === 'Mine');
    assert.deepEqual([mine.inherits, mine.user, mine.project], [parent, true, false]);
    // the values of any preset; the chosen one as it is now
    e.call('set_options', { scope: 'print', values: { wall_loops: 6 } });
    assert.equal(e.call('preset_values', { scope: 'print', name: 'Mine' }).values.wall_loops, '6');
    const saved = e.call('preset_values', { scope: 'print', name: 'Mine', saved: true });
    assert.deepEqual([saved.values.wall_loops, saved.parent], ['5', parent]);
    const other = e.call('preset_values', { scope: 'print', name: parent });
    assert.equal(other.values.wall_loops, '2');
    assert.equal(e.call('state').print, 'Mine');
    assert.throws(() => e.call('preset_values', { scope: 'print', name: 'nothing' }), /No such preset/);
    assert.equal(e.call('definitions').wall_loops.mode, 'simple');
    assert.ok(Object.values(e.call('definitions')).some((d) => d.mode === 'develop'));
  },
  async 'a preset is saved without its parent or inside the project'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), parent = e.call('state').print;
    const file = (p) => { try { return JSON.parse(e.m.FS.readFile(p, { encoding: 'utf8' })); } catch { return null; } };
    e.call('set_options', { scope: 'print', values: { wall_loops: 4 } });
    e.call('save_preset', { scope: 'print', name: 'With' });
    assert.equal(file('/data/user/default/process/With.json').inherits, parent);
    assert.equal(file('/data/user/default/process/With.json').top_shell_layers, undefined, 'only what differs');
    e.call('save_preset', { scope: 'print', name: 'Free', detach: true });
    assert.equal(file('/data/user/default/process/base/Free.json').inherits || '', '');
    assert.ok(file('/data/user/default/process/base/Free.json').top_shell_layers, 'all values');
    assert.deepEqual(e.call('state').dirty.print.changed, []);
    // one that is there loses its parent, and its file moves
    e.call('select_print', { name: 'With' });
    e.call('save_preset', { scope: 'print', name: 'With', detach: true });
    assert.equal(file('/data/user/default/process/With.json'), null);
    assert.ok(file('/data/user/default/process/base/With.json'));
    assert.equal(e.call('presets').print.filter((p) => p.name === 'With').length, 1);
    // a filament of the library fits every printer; a copy of it only this one
    const generic = e.call('presets').filament.find((p) => p.compatible && p.name.endsWith('@System'));
    if (generic) {
      e.call('select_filament', { slot: 0, name: generic.name });
      e.call('save_preset', { scope: 'filament', name: 'My generic' });
      assert.deepEqual(e.call('presets').filament.find((p) => p.name === 'My generic').compatible_printers, ['Bambu Lab P1S 0.4 nozzle']);
    }
    // in the project: no file, but in the 3MF, and there again after opening
    e.call('select_print', { name: parent });
    e.call('set_options', { scope: 'print', values: { wall_loops: 7 } });
    e.call('save_preset', { scope: 'print', name: 'In project', in_project: true });
    assert.ok(e.call('presets').print.find((p) => p.name === 'In project').project);
    assert.equal(file('/data/user/default/process/In project.json'), null);
    cube(e, 20);
    e.call('export_3mf', { path: '/work/p.3mf' });
    const inside = await unzip(e.m.FS.readFile('/work/p.3mf'), 'Metadata/process_settings_1.config');
    assert.equal(JSON.parse(inside).name, 'In project');
    e.call('clear', { project: true });
    assert.ok(!e.call('presets').print.some((p) => p.name === 'In project'));
    assert.equal(e.call('state').print, parent);
    e.call('load_file', { path: '/work/p.3mf', name: 'p.3mf', as_project: true, replace: true });
    const back = e.call('presets').print.filter((p) => /In project/.test(p.name));
    assert.deepEqual(back.map((p) => [p.name, p.project]), [['In project', true]]);
    assert.equal(e.call('state').print, 'In project');
    assert.equal(e.call('config', { scope: 'print' }).wall_loops, '7');
    e.call('select_print', { name: parent }); // no longer changed: the values are the preset's own
    e.call('select_print', { name: 'In project' });
    slice(e);
    assert.equal(e.header('wall_loops'), '7');
  },
  async 'presets go out and come in as files and bundles'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_options', { scope: 'print', values: { wall_loops: 4 } });
    e.call('save_preset', { scope: 'print', name: 'My process' });
    e.call('set_options', { scope: 'filament', values: { nozzle_temperature: ['231'] } });
    e.call('save_preset', { scope: 'filament', name: 'My PLA' });
    e.call('set_options', { scope: 'printer', values: { printable_height: 200, print_host: '10.0.0.7', printhost_apikey: 'secret' } });
    e.call('save_preset', { scope: 'printer', name: 'My P1S' });
    const list = e.call('export_list', { printers: ['Bambu Lab P1S 0.4 nozzle'] });
    const mine = list.printers.find((p) => p.name === 'My P1S');
    assert.ok(mine.user && mine.processes.includes('My process') && mine.filaments.includes('My PLA'), JSON.stringify(list));
    assert.ok(list.filaments.some((f) => f.presets.includes('My PLA')));
    assert.deepEqual(e.call('state').printer.name, 'My P1S', 'looking changes nothing');
    const out = e.call('export_presets', { kind: 'printer_bundle', name: 'My P1S', path: '/work/My P1S.orca_printer' });
    assert.deepEqual(out.files.sort(), ['bundle_structure.json', 'filament/My PLA.json', 'printer/My P1S.json', 'process/My process.json']);
    const bytes = e.m.FS.readFile('/work/My P1S.orca_printer'), printer = JSON.parse(await unzip(bytes, 'printer/My P1S.json'));
    assert.deepEqual([printer.printhost_apikey, printer.print_host, printer.printable_height], [undefined, undefined, '200'], 'the key of the print server stays here');
    const zip = e.call('export_presets', { kind: 'processes', names: ['Bambu Lab P1S 0.4 nozzle'], path: '/work/p.zip' });
    assert.deepEqual(zip.files, ['My process.json']);
    assert.ok(e.call('export_presets', { kind: 'filament_bundle', name: list.filaments[0].name, path: '/work/f.orca_filament' }).files.length === 2);
    // on another computer
    const f = await start('Bambu Lab P1S 0.4 nozzle');
    f.m.FS.writeFile('/work/My P1S.orca_printer', bytes); f.m.FS.writeFile('/work/p.zip', e.m.FS.readFile('/work/p.zip'));
    let r = f.call('import_presets', { paths: ['/work/p.zip'], check: true });
    assert.deepEqual(r.presets.map((p) => [p.name, p.scope, p.exists, p.problem]), [['My process', 'print', false, '']]);
    assert.ok(!f.call('presets').print.some((p) => p.name === 'My process'));
    r = f.call('import_presets', { paths: ['/work/p.zip'] });
    assert.deepEqual([r.count, r.presets[0].imported], [1, true]);
    f.call('select_print', { name: 'My process' });
    assert.equal(f.call('config', { scope: 'print' }).wall_loops, '4');
    // again: it is there now
    r = f.call('import_presets', { paths: ['/work/p.zip'] });
    assert.deepEqual([r.count, r.kept, r.presets[0].exists, r.presets[0].imported], [0, ['My process'], true, false]);
    r = f.call('import_presets', { paths: ['/work/p.zip'], overwrite: ['My process'] });
    assert.deepEqual([r.count, r.kept], [1, []]);
    r = f.call('import_presets', { paths: ['/work/My P1S.orca_printer'] });
    assert.equal(r.count, 3, JSON.stringify(r.presets));
    const [bundle] = f.call('bundles');
    assert.deepEqual([bundle.type, bundle.printers, bundle.filaments, bundle.presets], ['Local', ['My P1S'], ['My PLA'], ['My process']]);
    f.call('load_profiles'); // as after a new start
    f.call('select_printer', { name: 'Bambu Lab P1S 0.4 nozzle' });
    assert.equal(f.call('bundles').length, 1);
    const inBundle = f.call('presets').filament.find((p) => p.bundle === bundle.id);
    assert.equal(inBundle.alias.includes('_local'), false, inBundle.alias);
    f.call('select_filament', { slot: 0, name: inBundle.name });
    assert.equal(f.call('config', { scope: 'filament' }).nozzle_temperature[0], '231');
    const now = f.call('remove_bundle', { id: bundle.id });
    assert.ok(now.changed && !now.filaments[0].includes('_local'), now.filaments[0]);
    assert.deepEqual(f.call('bundles'), []);
    assert.ok(!f.call('presets').filament.some((p) => p.bundle));
    f.m.FS.writeFile('/work/x.json', '{"name":"x"}');
    assert.equal(f.call('import_presets', { paths: ['/work/x.json'] }).presets[0].problem, 'not_a_preset');
    f.m.FS.writeFile('/work/y.json', JSON.stringify({ name: 'y', version: '2.0.0.0', print_settings_id: 'y', inherits: 'nobody' }));
    assert.equal(f.call('import_presets', { paths: ['/work/y.json'] }).presets[0].problem, 'no_parent');
    f.m.FS.writeFile('/work/z.zip', new Uint8Array(100));
    assert.throws(() => f.call('import_presets', { paths: ['/work/z.zip'] }), /bad_file/);
  },
  async 'a printer of its own can be made and prints'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_options', { scope: 'print', values: { wall_loops: 9 } }); // not saved: has to be there afterwards
    const base = { vendor: 'BBL', model: 'Bambu Lab P1S', variant: '0.4' };
    const from = e.call('printer_base', base);
    assert.equal(from.printer, 'Bambu Lab P1S 0.4 nozzle');
    assert.ok(from.filaments.length > 20 && from.processes.length > 3);
    const pla = from.filaments.find((f) => /^Bambu PLA Basic/.test(f.name)).name, std = from.processes.find((p) => /^0.20mm Standard/.test(p.name)).name;
    const args = { ...base, new_vendor: 'My;Shop ', new_model: 'One', nozzle: '0.6', size: [220, 210], origin: [10, 0], height: 180, filaments: [pla], processes: [std] };
    const plan = e.call('create_printer', { ...args, check: true });
    assert.deepEqual([plan.created, plan.printer, plan.model, plan.exists], [false, 'MyShop One 0.6 nozzle', 'MyShop One', { printer: false, presets: [] }]);
    assert.ok(!e.call('presets').printer.some((p) => p.name === plan.printer));
    const made = e.call('create_printer', args);
    assert.ok(made.created);
    assert.deepEqual([e.call('state').printer.name, e.call('config', { scope: 'print' }).wall_loops], ['Bambu Lab P1S 0.4 nozzle', '9']);
    const list = e.call('presets').printer.find((p) => p.name === made.printer);
    assert.deepEqual([list.user, list.inherits, list.model, list.variant], [true, '', 'MyShop One', '0.6']);
    // the second time it says what is there
    assert.deepEqual(e.call('create_printer', args).exists, { printer: true, presets: [...made.filaments, ...made.processes] });
    assert.ok(e.call('create_printer', { ...args, overwrite: true }).created);
    e.call('load_profiles'); // after a new start
    const s = e.call('select_printer', { name: made.printer });
    assert.deepEqual([s.printer.area, s.printer.height, s.printer.nozzles], [[[-10, 0], [210, 0], [210, 210], [-10, 210]], 180, [0.6]]);
    assert.deepEqual([s.print, s.filaments], [made.processes[0], [made.filaments[0]]]);
    cube(e, 20);
    // It is no printer of the program's any more: then the G-code between layers has to reset the filament, as for every other one.
    e.call('set_options', { scope: 'printer', values: { layer_change_gcode: `G92 E0\n${e.call('config', { scope: 'printer' }).layer_change_gcode}` } });
    slice(e);
    assert.equal(e.header('printer_model'), 'MyShop One'); assert.equal(e.header('nozzle_diameter'), '0.6');
    const w = spread(gcodeOf(e)); assert.ok(w.x0 > -10 && w.x1 < 210);
    // from the templates, with values that go with the nozzle
    const t = e.call('printer_base', { ...base, template: true });
    assert.deepEqual(t.processes.map((p) => p.name), ['process template']);
    const tm = e.call('create_printer', { ...args, new_model: 'Two', nozzle: '0,8', template: true, filaments: [t.filaments.find((f) => f.type === 'PLA').name], processes: ['process template'] });
    assert.equal(tm.printer, 'MyShop Two 0.8 nozzle');
    const p = e.call('preset_values', { scope: 'print', name: tm.processes[0] }).values;
    assert.deepEqual([p.layer_height, p.line_width, p.wall_loops, p.top_shell_layers], ['0.4', '0.8', '2', '5']);
    // another nozzle for a printer that is there
    const n = e.call('create_printer', { ...base, printer: 'MyShop One', nozzle: '0.4', filaments: [pla], processes: [std] });
    assert.equal(n.printer, 'MyShop One 0.4 nozzle');
    assert.equal(e.call('preset_values', { scope: 'printer', name: n.printer }).values.printable_height, '180');
    // and a printer of the visitor as the base
    assert.equal(e.call('printer_base', { vendor: 'Custom', model: 'MyShop One', variant: '0.6' }).printer, made.printer);
    for (const [change, error] of [[{ nozzle: 'x' }, 'bad_nozzle'], [{ new_model: ' ;' }, 'empty_name'], [{ size: [0, 5] }, 'bad_area'], [{ filaments: [], new_model: 'Q' }, 'no_filament'], [{ vendor: 'Nobody' }, 'no_vendor'], [{ new_vendor: 'Bambu Lab', new_model: 'P1S' }, 'system_name']])
      assert.throws(() => e.call('create_printer', { ...args, ...change }), new RegExp(error));
  },
  async 'a printer of another maker is a base without being loaded'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    for (const [n, c] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, 'data/profiles/Creality.json'))))) { const p = `/data/system/${n}`; e.m.FS.mkdirTree(path.dirname(p)); e.m.FS.writeFile(p, JSON.stringify(c)); }
    const from = e.call('printer_base', { vendor: 'Creality', model: 'Creality K1', variant: '0.4' });
    assert.ok(from.filaments.length && from.processes.length, JSON.stringify([from.filaments.length, from.processes.length]));
    const made = e.call('create_printer', { vendor: 'Creality', model: 'Creality K1', variant: '0.4', new_vendor: 'A', new_model: 'B', nozzle: '0.4', size: [200, 200], filaments: [from.filaments[0].name], processes: [from.processes[0].name] });
    const s = e.call('select_printer', { name: made.printer });
    assert.equal(s.printer.name, 'A B 0.4 nozzle');
    cube(e, 15); slice(e);
  },
  async 'a filament of its own can be made'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), printers = ['Bambu Lab P1S 0.4 nozzle', 'Bambu Lab P1S 0.6 nozzle'];
    const bases = e.call('filament_bases', { type: 'PETG', printers });
    assert.ok(bases.types.includes('PLA') && bases.types.includes('PETG'));
    const basic = bases.filaments.find((f) => /PETG/.test(f.name) && f.from.length >= 2);
    assert.deepEqual(basic.from.map((f) => f.printer), printers);
    assert.equal(bases.printers[0].printer, printers[0]);
    const args = { vendor: 'Any', type: 'PETG', serial: 'Shiny', from: basic.from };
    const made = e.call('create_filament', args);
    assert.deepEqual([made.created, made.name, made.presets], [true, 'Any PETG Shiny', printers.map((p) => `Any PETG Shiny @${p}`)]);
    assert.match(made.filament_id, /^P[0-9a-f]{7}$/);
    const list = e.call('presets').filament.filter((p) => p.filament_id === made.filament_id);
    assert.deepEqual(list.map((p) => [p.alias, p.vendor, p.type, p.compatible, p.compatible_printers]), printers.map((p, i) => ['Any PETG Shiny', 'Any', 'PETG', i === 0, [p]]));
    assert.deepEqual(e.call('create_filament', args).exists, made.presets);
    // one more for another printer
    const more = e.call('create_filament', { name: made.name, filament_id: made.filament_id, vendor: 'Any', type: 'PETG', from: [{ printer: 'Bambu Lab P1S 0.8 nozzle', preset: basic.from[0].preset }] });
    assert.deepEqual([more.presets, more.filament_id], [['Any PETG Shiny @Bambu Lab P1S 0.8 nozzle'], made.filament_id]);
    e.call('select_filament', { slot: 0, name: made.presets[0] });
    cube(e, 15); slice(e);
    assert.equal(e.header('filament_vendor'), 'Any'); assert.equal(e.header('filament_ids'), made.filament_id);
    for (const [change, error] of [[{ vendor: 'Generic' }, 'reserved_vendor'], [{ vendor: '12' }, 'vendor_is_number'], [{ serial: '@' }, 'empty_name'], [{ from: [] }, 'nothing_chosen']])
      assert.throws(() => e.call('create_filament', { ...args, ...change }), new RegExp(error));
  },
  async 'the number of extruders changes all lists of the printer'() {
    const e = await start('Creality Ender-3 V3 0.4 nozzle', 'Creality');
    assert.throws(() => e.call('set_extruders', { count: 3 }), /single_extruder/);
    e.call('set_options', { scope: 'printer', values: { single_extruder_multi_material: false } });
    let s = e.call('set_extruders', { count: 3 });
    assert.deepEqual([s.printer.nozzles, s.filaments.length, s.colors.length], [[0.4, 0.4, 0.4], 3, 3]);
    const printer = e.call('config', { scope: 'printer' });
    for (const key of ['retraction_length', 'z_hop', 'extruder_offset', 'min_layer_height']) assert.equal(printer[key].length, 3, key);
    assert.equal(e.call('config', { scope: 'project' }).flush_volumes_matrix.length % 9, 0);
    e.call('set_options', { scope: 'printer', values: { extruder_offset: '30x0' }, index: 1 });
    cube(e, 15, 1, [60, 60]); cube(e, 15, 2, [120, 60]); cube(e, 15, 3, [60, 120]);
    slice(e);
    assert.deepEqual([...new Set(gcodeOf(e).match(/MANUAL_TOOL_CHANGE T\d/g))].map((t) => t.slice(-2)).sort(), ['T0', 'T1', 'T2']);
    e.call('save_preset', { scope: 'printer', name: 'Three' });
    e.call('load_profiles');
    s = e.call('select_printer', { name: 'Three' });
    assert.deepEqual([s.printer.nozzles.length, s.filaments.length], [3, 3]);
    s = e.call('set_extruders', { count: 1 });
    assert.deepEqual([s.printer.nozzles.length, s.filaments.length], [1, 1]);
    s = e.call('reset_options', { scope: 'printer' });
    assert.deepEqual([s.printer.nozzles.length, s.filaments.length], [3, 3]);
  },
  async 'purge volumes follow only as far as wished'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('set_color', { slot: 0, color: '#000000' }); e.call('set_color', { slot: 1, color: '#FFFFFF' });
    const table = () => e.call('config', { scope: 'project' }).flush_volumes_matrix.map(Number), before = table();
    let d = e.call('flush_defaults');
    assert.deepEqual([d.nozzles.length, d.nozzles[0].matrix, d.nozzles[0].least.length], [1, before, 2]);
    assert.ok(d.nozzles[0].least[0] > 20 && d.nozzles[0].least[0] < 200);
    assert.deepEqual(e.call('auto_flush', { mode: 'disabled' }), { mode: 'disabled' });
    e.call('set_color', { slot: 1, color: '#101010' });
    assert.deepEqual(table(), before);
    d = e.call('flush_defaults');
    assert.ok(d.nozzles[0].matrix[1] < before[1]); assert.deepEqual(table(), before, 'asking sets nothing');
    e.call('auto_flush', { mode: 'color' });
    e.call('select_filament', { slot: 1, name: e.filament('Bambu Support For PLA') ?? e.filament('Bambu ABS') });
    assert.deepEqual(table(), before);
    e.call('set_color', { slot: 1, color: '#101010' });
    assert.notDeepEqual(table(), before);
    e.call('set_options', { scope: 'project', values: { flush_volumes_matrix: before.map(String) } });
    e.call('auto_flush', { mode: 'all', now: true });
    assert.deepEqual(table(), e.call('flush_defaults').nozzles[0].matrix);
    assert.throws(() => e.call('auto_flush', { mode: 'some' }), /Unknown mode/);
  },
  async 'a filament has several colours'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    let s = e.call('set_color', { slot: 1, colors: ['#FF0000', '#00FF00', '#0000FF'], gradient: true });
    assert.deepEqual([s.colors[1], s.multi_colors, s.gradients], ['#FF0000', [[s.colors[0]], ['#FF0000', '#00FF00', '#0000FF']], [false, true]]);
    s = e.call('set_filament_count', { count: 3 });
    assert.equal(s.multi_colors[1].length, 3, 'one more filament');
    cube(e, 15, 2);
    slice(e);
    assert.match(e.header('filament_multi_colour'), /^[^;]*;"#FF0000 #00FF00 #0000FF";/); assert.match(e.header('filament_colour_type'), /^1;0;1$/);
    e.call('export_3mf', { path: '/work/c.3mf' });
    e.call('set_color', { slot: 1, color: '#FF0000' });
    assert.deepEqual(e.call('state').multi_colors[1], ['#FF0000'], 'the same first colour alone');
    e.call('load_file', { path: '/work/c.3mf', name: 'c.3mf', as_project: true, replace: true });
    s = e.call('state');
    assert.deepEqual([s.multi_colors[1].length, s.gradients], [3, [false, true, false]]);
    s = e.call('remove_filament', { slot: 0 });
    assert.deepEqual([s.multi_colors[0].length, s.gradients], [3, [true, false]]);
  },
  async 'up to 64 filaments'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    assert.equal(e.call('state').printer.max_filaments, 64);
    e.call('set_options', { scope: 'print', values: { enable_prime_tower: false } });
    e.call('set_filament_count', { count: 64 });
    assert.throws(() => e.call('set_filament_count', { count: 65 }), /filament_count/);
    assert.equal(e.call('config', { scope: 'project' }).flush_volumes_matrix.length, 64 * 64);
    cube(e, 10, 1, [60, 60]); cube(e, 10, 40, [100, 60]); cube(e, 10, 64, [140, 60]);
    const r = slice(e);
    assert.deepEqual(r.filaments.map((f) => f.slot ?? f.id ?? f.extruder), [0, 39, 63]);
    assert.match(gcodeOf(e), /T63\b/);
    e.call('export_3mf', { path: '/work/m.3mf' });
    e.call('load_file', { path: '/work/m.3mf', name: 'm.3mf', as_project: true, replace: true });
    assert.equal(e.call('state').filaments.length, 64);
  },
  async 'a bed has a model and a picture of its own'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    cube(e, 20);
    e.call('export_mesh', { path: '/work/bed.stl' });
    const model = e.call('bed_file', { path: '/work/bed.stl', name: 'My bed.stl' });
    assert.deepEqual(model, { path: '/data/user/default/beds/My bed.stl', kind: 'model' });
    e.call('set_options', { scope: 'printer', values: { bed_custom_model: model.path } });
    e.call('save_preset', { scope: 'printer', name: 'With bed' });
    e.call('load_profiles');
    e.call('select_printer', { name: 'With bed' });
    assert.equal(e.call('config', { scope: 'printer' }).bed_custom_model, model.path);
    assert.ok(e.m.FS.readFile(model.path).length > 600);
    e.m.FS.writeFile('/work/no.stl', 'nothing');
    assert.throws(() => e.call('bed_file', { path: '/work/no.stl', name: 'no.stl' }), /bad_file/);
    assert.throws(() => e.call('bed_file', { path: '/work/bed.stl', name: 'x.exe' }), /bad_format/);
  },
  // The page closed the engine to stop a slice, and lost all steps of undo with it.
  async 'a running slice can be stopped, and the job stays'() {
    let end = Infinity;
    const e = await start('Bambu Lab P1S 0.4 nozzle', 'BBL', { shouldStop: () => performance.now() > end });
    assert.equal(e.call('version').stoppable, true);
    const { object } = e.call('add_shape', { kind: 'sphere', size: 120 });
    e.call('snapshot', { name: 'Move Object', scope: 'model' });
    e.call('transform', { object, instance: objectOf(e, object).instances[0].id, scale: [1, 1, 0.5] });
    const began = performance.now(), whole = (slice(e), performance.now() - began);
    for (const part of [0, 0.3, 0.7]) {
      const from = performance.now();
      end = from + part * whole;
      assert.throws(() => e.call('slice'), /cancel/, `after ${part} of the time`);
      assert.ok(performance.now() - end < 2000, `it went on for ${Math.round(performance.now() - end)} ms`);
      end = Infinity;
    }
    assert.deepEqual([e.call('history').undo, e.call('objects').sliced], [['Move Object'], false]);
    assert.ok(slice(e).layers > 100, 'and it slices again');
    assert.equal(e.call('undo'), true);
  },
  async 'the program sinks what is pushed into the plate, and lets fall what is in the air'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle'), object = cube(e, 20, 1, [100, 100]), [{ id: instance }] = objectOf(e, object).instances, at = () => { const [i] = objectOf(e, object).instances; return [i.min[2], i.sinking].map((v) => (typeof v === 'number' ? Math.round(v * 100) / 100 : v)); };
    const move = (z) => { const [i] = objectOf(e, object).instances, matrix = [...i.matrix]; matrix[14] += z; e.call('transform', { object, instance, matrix }); };
    move(-5); assert.deepEqual(at(), [-5, true]);
    move(2); assert.deepEqual(at(), [-3, true]);
    move(9); assert.deepEqual(at(), [0, false]);
    const [i] = objectOf(e, object).instances;
    e.call('transform', { object, instance, offset: [i.offset[0], i.offset[1], i.offset[2] - 4] }); assert.deepEqual(at(), [-4, true]);
    e.call('transform', { object, instance }); assert.deepEqual(at(), [0, false], 'put down on purpose');
    // Turned, one that stood on the plate stands on it again.
    e.call('transform', { object, instance, rotation: [0.5, 0, 0] }); assert.deepEqual(at(), [0, false]);
    // A part that is moved down takes the model with it into the plate.
    const { volume } = e.call('add_shape', { object, kind: 'cube', size: 5, type: 'part' }), v = objectOf(e, object).volumes.find((x) => x.id === volume), matrix = [...v.matrix];
    matrix[14] -= 30; e.call('transform', { object, volume, matrix });
    assert.ok(objectOf(e, object).instances[0].sinking);
  },
  async 'a sliced file without models brings its printer, and a tower put somewhere by hand is told'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    cube(e, 20, 1, [60, 60]); cube(e, 20, 2, [120, 60]);
    assert.equal(e.call('objects').plate_info[0].tower, null);
    const t = e.call('prime_tower', { x: 150, y: 150 });
    assert.deepEqual([e.call('objects').plate_info[0].tower, t.mesh], [[t.x, t.y], undefined]);
    slice(e);
    const { mesh, width, height } = e.call('prime_tower'), xs = mesh.points.filter((_, k) => k % 3 === 0), zs = mesh.points.filter((_, k) => k % 3 === 2);
    near(Math.max(...zs), height, 0.5, 'height of the tower');
    assert.ok(Math.max(...xs) - Math.min(...xs) >= width && Math.max(...mesh.faces) === mesh.points.length / 3 - 1);
    e.call('export_3mf', { path: '/work/s.gcode.3mf', gcode: true });
    const bytes = await rezip(e.m.FS.readFile('/work/s.gcode.3mf'), { '3D/3dmodel.model': (x) => x.replace(/<object [\s\S]*<\/object>/, '').replace(/<build[\s\S]*<\/build>/, '<build/>') });
    const other = await start('Bambu Lab A1 0.4 nozzle');
    other.m.FS.writeFile('/work/s.gcode.3mf', bytes);
    const args = { path: '/work/s.gcode.3mf', name: 's.gcode.3mf', as_project: true, replace: true };
    assert.throws(() => other.call('load_file', args), /no_model_in_file/);
    const r = other.call('load_file', { ...args, without_models: true });
    assert.deepEqual([r.ids, r.printer_model, other.call('state').filaments.length], [[], 'Bambu Lab P1S', 2]);
  },
  // Print::validate: "Remove mixed temperature restriction" of the preferences.
  async 'filaments of very different temperatures together only when it is wished'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 2 });
    e.call('select_filament', { slot: 1, name: e.filament('Bambu ABS') });
    cube(e, 20, 1, [60, 60]); cube(e, 20, 2, [120, 60]);
    const no = e.call('slice');
    assert.equal(no.done, false);
    assert.match(no.error, /temperature/i);
    e.call('set_options', { scope: 'project', values: { curr_bed_type: 'Textured PEI Plate' } });
    assert.equal(e.call('slice', { mixed_temperatures: true }).done, true);
    // The same is said before slicing.
    assert.match(e.call('validate').error.text, /temperature/i);
    assert.equal(e.call('validate', { mixed_temperatures: true }).error, null);
    e.call('set_options', { scope: 'project', values: { curr_bed_type: 'Cool Plate' } });
    assert.match(e.call('validate', { mixed_temperatures: true }).error.text, /^Plate 1: Cool Plate is not suggested to be used to print filament 2 \(Bambu ABS\)\./);
  },
  async 'before slicing it is told what would stop it and what is doubtful'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    assert.deepEqual(e.call('validate'), { plate: 0, error: null, warning: null });
    const a = cube(e, 20, 1, [100, 100]), b = cube(e, 20, 1, [110, 100]);
    let r = e.call('validate');
    assert.equal(r.error, null);
    assert.match(r.warning.text, /too close to others/);
    assert.ok([a, b].includes(r.warning.objects[0].object) && r.warning.objects[0].instance);
    e.call('plate_config', { values: { print_sequence: 'by object' } });
    r = e.call('validate');
    assert.match(r.error.text, /too close to others/);
    assert.equal(e.call('slice').error, r.error.text);
    e.call('add_plate');
    assert.deepEqual([e.call('validate').error, e.call('validate', { plate: 0 }).error.text], [null, r.error.text]);
  },
  async 'many calls do not fill the memory'() {
    const e = await start('Bambu Lab P1S 0.4 nozzle');
    e.call('set_filament_count', { count: 3 });
    const one = () => {
      e.call('clear');
      const a = cube(e, 20, 1, [60, 60]), b = cube(e, 20, 2, [120, 60]);
      e.call('snapshot', { name: 'a', scope: 'model' });
      e.call('clone', { items: [{ object: a }, { object: b }], count: 3 });
      e.call('begin_tool'); e.call('snapshot', { name: 'b', scope: 'model' }); e.call('layer_profile', { object: b, adaptive: 0.5 }); e.call('end_tool', { name: 't' });
      e.call('undo'); e.call('redo');
      e.call('export_mesh', { path: '/work/m.drc', format: 'drc' }); e.call('add_part_file', { object: a, type: 'negative', path: '/work/m.drc' });
      e.call('duplicate_plate', { plate: 0 }); e.call('plate_config', { plate: 1, values: { print_sequence: 'by object' } }); e.call('move_plate', { plate: 1, to: 0 });
      e.call('remove_plate', { plate: 1, keep_objects: true }); e.call('arrange', { all_plates: true }); e.call('prime_tower'); e.call('assemble', { items: [{ object: a }, { object: b }] });
      e.call('remove_filament', { slot: 2 }); e.call('set_filament_count', { count: 3 });
    };
    // Without export_3mf: _BBS_3MF_Exporter never frees the 1 MB or more it packs each object and each G-code in.
    const print = () => { e.call('clear'); cube(e, 10); slice(e); e.call('load_gcode', { path: '/work/plate.gcode' }); e.m.toolpathValues('flow,jerk'); };
    for (let k = 0; k < 50; k++) one(); for (let k = 0; k < 8; k++) print(); // until all lists have their size: 40 steps back
    const size = () => memory?.buffer.byteLength ?? 128 * 2 ** 20, before = size(); // 128 MB: it never grew
    for (let k = 0; k < 150; k++) one(); for (let k = 0; k < 24; k++) print();
    assert.ok(size() - before <= 24 * 2 ** 20, `${(size() - before) / 2 ** 20} MB more`);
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
