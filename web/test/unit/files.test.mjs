// What core/files.js asks and does before a file reaches the engine, and the parts of a STEP file.
import assert from 'node:assert/strict';
import test from 'node:test';
import { ready } from './fake-engine.mjs';

const { answer, on } = await import('../../src/core/bus.js'), { change } = await import('../../src/core/queue.js'), files = await import('../../src/core/files.js'), { setPref } = await import('../../src/core/prefs.js');
const { partsOf } = await import('../../src/engine/step-parts.js');
const file = (name) => new File(['x'], name);
/** Loads any file as one object, and remembers which. */
async function begin() {
  const { S, engine } = await ready(), send = engine.send.bind(engine), call = engine.call.bind(engine), loaded = [], asked = [];
  engine.send = async (op, args) => { if (op !== 'load') return send(op, args); loaded.push(args.name); return { ids: [(await engine.call('add')).object], plates: 1 }; };
  engine.call = async (name, args) => (name === 'arrange' ? { left_out: 0 } : call(name, args));
  const offs = ['gcodeAlone', 'previewOnly', 'severalFiles', 'openProject', 'saveProject', 'keepChanges'].map((q) => answer(q, (data) => { asked.push(q); return { severalFiles: { one: false, drop: true }, openProject: 'models', saveProject: 'no', keepChanges: 'keep' }[q] ?? data; }));
  S.project = { name: '', dirty: false, handle: null, only: null };
  return { S, engine, loaded, asked, end: () => { for (const off of offs) off(); } };
}

test('files that came together are one step of undo, sorted by name when they were dropped', async () => {
  const { S, engine, loaded, asked, end } = await begin();
  await files.addFiles([file('b.stl'), file('a.obj')], { dropped: true });
  assert.deepEqual([loaded, asked, S.objects.length, engine.undo.map((s) => s.name), S.project.name], [['a.obj', 'b.stl'], ['severalFiles'], 2, ['Load Files: a.obj, b.stl'], '']);
  await files.addFiles([file('c.stl')]);
  assert.deepEqual([asked.length, engine.undo.at(-1).name], [1, 'Import Object: c.stl'], 'one file is not asked about');
  end();
});

test('the dialog of Import keeps the order and names the project', async () => {
  const { S, loaded, end } = await begin();
  await files.addFiles([file('b.stl'), file('a.obj')]);
  assert.deepEqual([loaded, S.project.name], [['b.stl', 'a.obj'], 'b.stl']);
  end();
});

test('G-code comes alone, and nothing comes to a file that is only looked at', async () => {
  const { S, loaded, asked, end } = await begin(), limits = [], off = on('limit', (e) => limits.push(e.limit));
  await files.addFiles([file('a.gcode'), file('b.stl')]);
  await files.addFiles([file('a.gcode'), file('b.gcode')]);
  S.project.only = 'gcode';
  await files.addFiles([file('b.stl')]);
  S.project.only = null;
  await files.addFiles([file('b.usdz')]);
  assert.deepEqual([asked, loaded, limits], [['gcodeAlone', 'gcodeAlone', 'previewOnly'], [], ['N12']]);
  off(); end();
});

test('before a project goes: first its models, then changed presets; a remembered answer is not in the way', async () => {
  const { S, engine, asked, end } = await begin(), call = engine.call.bind(engine);
  engine.call = async (name, args) => { const r = await call(name, args); if (name === 'state') r.dirty.print.changed = ['wall_loops']; return r; };
  assert.equal(await files.mayLeaveProject('new'), true);
  assert.deepEqual(asked, [], 'nothing was changed');
  await change('Change settings', async () => {});
  assert.equal(await files.mayLeaveProject('new'), true);
  assert.deepEqual(asked, ['keepChanges'], 'changed settings are no reason to save');
  await change('Add', () => engine.call('add'), { config: false });
  asked.length = 0;
  assert.equal(await files.mayLeaveProject(), true);
  assert.deepEqual(asked, ['saveProject', 'keepChanges']);
  const no = answer('keepChanges', () => 'cancel');
  assert.equal(await files.mayLeaveProject(), false);
  no(); end();
});

test('"Open Project" takes the place of what is there also when only models are wanted', async () => {
  const { S, engine, end } = await begin();
  await change('Add', () => engine.call('add'), { config: false });
  setPref('project_load_behaviour', 'load_geometry_only');
  const broken = answer('importFailed', () => true);
  await files.openProject(file('x.3mf')); // no ZIP: it brings nothing
  assert.equal(S.objects.length, 0);
  setPref('project_load_behaviour', 'ask_when_relevant');
  broken(); end();
});

test('the solids of a compound are one part, or each its own', () => {
  const solid = (x) => ({ positions: Float32Array.of(x, 0, 0, x + 1, 0, 0, x, 1, 0), indices: Uint32Array.of(0, 1, 2) });
  const result = { root: { name: 'file', children: [{ name: 'Gear', meshes: [0, 1] }, { name: '', meshes: [2] }] }, meshes: [solid(0), solid(5), solid(9)] };
  const whole = partsOf(result, false);
  assert.deepEqual(whole.map((p) => [p.name, [...p.indices]]), [['Gear', [0, 1, 2, 3, 4, 5]], ['1', [0, 1, 2]]]);
  assert.equal(whole[0].positions[9], 5);
  assert.deepEqual(partsOf(result, true).map((p) => p.name), ['Gear-SOLID-1', 'Gear-SOLID-2', '1']);
});
