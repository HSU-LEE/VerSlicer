// Two-colour prints on differently shaped beds: the prime tower must stay on the plate and off the models.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const engineDir = process.env.VS_ENGINE_DIR ?? path.join(root, 'engine');
const { default: create } = await import(path.join(engineDir, 'verslicer.js'));
const wasmBinary = fs.readFileSync(path.join(engineDir, 'verslicer.wasm'));
for (const [vendor, preset] of [['Prusa', 'Prusa MK4S 0.4 nozzle'], ['BBL', 'Bambu Lab A1 mini 0.4 nozzle'], ['BBL', 'Bambu Lab P1S 0.4 nozzle'], ['FLSun', null], ['Creality', 'Creality Ender-3 V3 0.4 nozzle']]) {
  const m = await create({ wasmBinary, onProgress() {}, print() {}, printErr() {} });
  const call = (name, args = {}) => { const r = JSON.parse(m.call(name, JSON.stringify(args))); if (!r.ok) throw new Error(`${name}: ${r.error}`); return r.result; };
  for (const v of ['OrcaFilamentLibrary', vendor]) for (const [n, c] of Object.entries(JSON.parse(fs.readFileSync(path.join(root, `data/profiles/${v}.json`))))) { const p = `/data/system/${n}`; m.FS.mkdirTree(path.dirname(p)); m.FS.writeFile(p, JSON.stringify(c)); }
  call('load_profiles');
  const name = preset ?? JSON.parse(fs.readFileSync(path.join(root, 'data/printers.json'))).find((p) => p.vendor === vendor).variants[0].preset;
  const s = call('select_printer', { name });
  const two = call('set_filament_count', { count: 2 });
  assert.notEqual(two.colors[0].toLowerCase(), two.colors[1].toLowerCase(), 'the second spool has its own colour');
  call('set_options', { scope: 'print', values: { enable_prime_tower: true } });
  const a = call('add_shape', { kind: 'cube', size: 40 }).object, b = call('add_shape', { kind: 'cube', size: 25 }).object;
  call('set_object_options', { object: b, values: { extruder: 2 } });
  call('arrange', {});
  const r = call('slice');
  assert.ok(r.done, `${name}: ${r.error}`);
  const t = m.toolpaths(), box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let i = 1; i < t.type.length; i++) if (t.type[i] === 10 && t.role[i] === 17) { const x = t.pos[3 * i], y = t.pos[3 * i + 1]; box[0] = Math.min(box[0], x); box[1] = Math.min(box[1], y); box[2] = Math.max(box[2], x); box[3] = Math.max(box[3], y); }
  const xs = s.printer.area.map((p) => p[0]), ys = s.printer.area.map((p) => p[1]);
  const bed = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
  const models = call('objects').objects.map((o) => o.instances[0]);
  console.log(name, 'bed', bed, 'tower', box.map((v) => Math.round(v)), 'warnings', r.warnings.map((w) => w.text));
  if (Number.isFinite(box[0])) {
    assert.ok(box[0] >= bed[0] && box[1] >= bed[1] && box[2] <= bed[2] && box[3] <= bed[3], 'tower leaves the plate');
    if (xs.length > 8) for (const [x, y] of [[box[0], box[1]], [box[2], box[3]], [box[0], box[3]], [box[2], box[1]]]) assert.ok(Math.hypot(x - (bed[0] + bed[2]) / 2, y - (bed[1] + bed[3]) / 2) <= (bed[2] - bed[0]) / 2, 'tower leaves the round plate');
    for (const i of models) assert.ok(box[2] < i.min[0] || box[0] > i.max[0] || box[3] < i.min[1] || box[1] > i.max[1], 'tower hits a model');
  } else assert.ok(r.filaments.length < 2 || !r.wipe_tower, 'two filaments without a tower');
  if (r.outside) {
    const c = [(bed[0] + bed[2]) / 2, (bed[1] + bed[3]) / 2]; let worst = [0];
    for (let i = 1; i < t.type.length; i++) if (t.type[i] === 10 && t.role[i] !== 18) { const d = Math.hypot(t.pos[3 * i] - c[0], t.pos[3 * i + 1] - c[1]); if (d > worst[0]) worst = [d, t.role[i], ...t.pos.slice(3 * i, 3 * i + 3)]; }
    assert.fail(`${name}: paths leave the plate; farthest ${worst} models ${JSON.stringify(models)}`);
  }
}
console.log('TOWERS OK');
