// Files in and out, projects, undo and the kept job in a browser: node test/parts/project.mjs [folder for pictures]
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { entries, zip } from '../../src/core/archive.js';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), folder = process.argv[2], server = await serve(), browser = await chromium.launch(CHROMIUM), problems = [], step = (name) => console.log(`✓ ${name}`);

/** The twelve triangles of a box, and files made of such. */
function box(x, y, z, w, d = w, h = w) {
  const p = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]].map(([a, b, c]) => [x + a * w, y + b * d, z + c * h]);
  return [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]].map((t) => t.map((i) => p[i]));
}
function stl(name, triangles) {
  const b = Buffer.alloc(84 + 50 * triangles.length);
  b.writeUInt32LE(triangles.length, 80);
  triangles.forEach((t, n) => t.flat().forEach((v, i) => b.writeFloatLE(v, 96 + 50 * n + 4 * i)));
  return { name, buffer: b };
}
function amf(name, boxes) {
  const mesh = (triangles, id) => `<object id="${id}"><mesh><vertices>${triangles.flat().map(([x, y, z]) => `<vertex><coordinates><x>${x}</x><y>${y}</y><z>${z}</z></coordinates></vertex>`).join('')}</vertices><volume>${triangles.map((_, k) => `<triangle><v1>${3 * k}</v1><v2>${3 * k + 1}</v2><v3>${3 * k + 2}</v3></triangle>`).join('')}</volume></mesh></object>`;
  return { name, buffer: Buffer.from(`<?xml version="1.0"?><amf unit="millimeter">${boxes.map(([w], i) => mesh(box(0, 0, 0, w), i)).join('')}<constellation id="9">${boxes.map(([, x, y, z], i) => `<instance objectid="${i}"><deltax>${x}</deltax><deltay>${y}</deltay><deltaz>${z}</deltaz></instance>`).join('')}</constellation></amf>`) };
}
const v = box(0, 0, 0, 12).flat(), PLY = { name: 'cube.ply', buffer: Buffer.from(`ply\nformat ascii 1.0\nelement vertex ${v.length}\nproperty float x\nproperty float y\nproperty float z\nelement face ${v.length / 3}\nproperty list uchar int vertex_indices\nend_header\n${v.map((p) => p.join(' ')).join('\n')}\n${Array.from({ length: v.length / 3 }, (_, i) => `3 ${3 * i} ${3 * i + 1} ${3 * i + 2}`).join('\n')}\n`) };
const BASE = stl('base.stl', box(0, 0, 0, 30, 30, 5)), TOP = stl('top.stl', box(10, 10, 12, 8)), STEP = new URL('../../node_modules/occt-import-js/test/testfiles/rounded-cube/rounded-cube.step', import.meta.url);

async function begin(context, printer = true) {
  const page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => problems.push(e.message));
  const own = process.env.VS_ENGINE_DIR; // another build of the engine, as for the engine tests
  if (own) for (const [ending, contentType] of [['js', 'text/javascript'], ['wasm', 'application/wasm']]) await page.route(`**/engine/verslicer.${ending}*`, (r) => r.fulfill({ body: fs.readFileSync(`${own}/verslicer.${ending}`), contentType }));
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  const run = (code, arg) => page.evaluate(([c, a]) => new Function('S', 'load', 'arg', `return (async () => { const { run } = await load('core/actions-registry.js'); ${c} })()`)(window.verslicer.state, (p) => import(`/src/${p}`), a), [code, arg]);
  const calm = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => window.verslicer.state.idle, null, { timeout: 90_000 }); await page.waitForTimeout(80); };
  if (printer) { await run("await (await load('core/presets.js')).choosePrinter('BBL', 'Bambu Lab P1S');"); await run("(await load('core/bus.js')).emit('goto', { tab: 'prepare' });"); await calm(); }
  const title = () => page.locator('.vs-dialog-layer:last-child .vs-dialog-title').textContent();
  const t = {
    page, run, calm,
    /** Files as dropped onto the window, or chosen in the dialog of Import. It does not wait: questions may come. */
    drop: (files, dropped = true) => page.evaluate(([list, how]) => { import('/src/core/files.js').then((m) => m.addFiles(list.map((f) => new File([Uint8Array.from(atob(f.data), (c) => c.charCodeAt(0))], f.name)), { dropped: how })); }, [files.map((f) => ({ name: f.name, data: Buffer.from(f.buffer).toString('base64') })), dropped]),
    /** Answers the box with this title. */
    say: async (name, button) => { await page.locator('.vs-dialog-layer:last-child .vs-dialog-title', { hasText: name }).waitFor(); assert.match(await title(), new RegExp(name)); await page.locator(`.vs-dialog-layer:last-child [data-button="${button}"]`).click(); },
    save: async (code) => { const [d] = await Promise.all([page.waitForEvent('download'), run(code)]); await calm(); return { name: d.suggestedFilename(), buffer: fs.readFileSync(await d.path()) }; },
    objects: () => run("return S.objects.map((o) => ({ name: o.name, parts: o.volumes.map((v) => v.name), at: o.instances.map((i) => [...i.min, ...i.max].map((n) => Math.round(n * 10) / 10)), drops: o.instances[0].auto_drop }))"),
    undo: async () => { await page.locator('#view').focus(); await page.keyboard.press('Control+z'); await calm(); },
    fresh: async () => { await run("await (await load('core/files.js')).newProject()"); await calm(); },
    shot: (name) => folder && page.screenshot({ path: `${folder}/project-${name}.png` }),
  };
  return t;
}
const context = () => browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', acceptDownloads: true });

try {
  const { page, run, calm, drop, say, save, objects, undo, fresh, shot } = await begin(await context());

  // ---- models
  await drop([BASE, TOP], false);
  await page.locator('.vs-ask .vs-check').waitFor(); await shot('several');
  await say('multiple parts was detected', 'yes'); await calm();
  assert.deepEqual(await objects(), [{ name: 'base', parts: ['base.stl', 'top.stl'], at: [[113, 113, 0, 143, 143, 20]], drops: true }], 'the parts lie as in the files');
  assert.deepEqual(await run('return [S.project.name, S.es.undo]'), ['base.stl', 1]);
  await undo();
  assert.equal((await objects()).length, 0, 'one step for all files');
  await fresh(); await drop([TOP, BASE]);
  await page.locator('.vs-ask .vs-check').click(); await say('multiple parts was detected', 'no'); await calm();
  assert.deepEqual((await objects()).map((o) => [o.name, o.at[0], o.drops]), [['base.stl', [113, 113, 0, 143, 143, 5], false], ['top.stl', [123, 123, 12, 131, 131, 20], false]], 'without Auto-Drop they keep their heights');
  assert.deepEqual(await run('return [S.project.name, S.selected.length]'), ['', 1], 'dropped models give the project no name');
  await fresh(); await drop([BASE, TOP]); await say('multiple parts was detected', 'no'); await calm();
  assert.deepEqual((await objects()).map((o) => [o.at[0][2], o.drops]), [[0, true], [0, true]]);
  step('several files: one object, or each its own, with and without Auto-Drop; one step of undo');

  await fresh(); await drop([stl('tiny.stl', box(0, 0, 0, 1))]); await say('Object too small', 'yes'); await calm();
  assert.equal((await objects())[0].at[0][5], 25.4);
  await fresh(); await drop([stl('metre.stl', box(0, 0, 0, 0.05))]); await say('Object too small', 'yes'); await calm();
  assert.equal((await objects())[0].at[0][5], 50);
  await fresh(); await drop([stl('huge.stl', box(0, 0, 0, 3500, 100, 100))]); await say('Object too large', 'yes'); await calm();
  assert.deepEqual((await objects())[0].at[0].slice(0, 1), [1]);
  await fresh(); await drop([amf('two.amf', [[20, 50, 60, 0], [10, 90, 60, 15]])]); await say('Multi-part object detected', 'yes'); await calm();
  assert.deepEqual(await objects(), [{ name: 'two', parts: ['two.amf', 'two.amf'], at: [[50, 60, 0, 100, 80, 25]], drops: true }]);
  await undo(); await drop([PLY]); await calm();
  assert.deepEqual((await objects()).map((o) => [o.name, o.at[0]]), [['cube.ply', [122, 122, 0, 134, 134, 12]]]);
  await drop([{ name: 'broken.stl', buffer: Buffer.from('nothing') }, TOP]); await say('VerSlicer error', 'ok'); await say('Warning', 'yes'); await calm();
  assert.deepEqual((await objects()).map((o) => o.name), ['cube.ply', 'top.stl'], 'the other files go on');
  step('too small, too large, several heights, PLY, a broken file among others');

  await fresh();
  await run("(await load('core/prefs.js')).setPref('enable_step_mesh_setting', true)");
  await drop([{ name: 'rounded.step', buffer: fs.readFileSync(STEP) }]);
  await page.locator('[data-value="triangles"]', { hasText: /^\d+$/ }).waitFor(); await shot('step');
  const fine = Number(await page.locator('[data-value="triangles"]').textContent());
  await page.locator('[data-key="linear"]').first().fill('5'); await page.keyboard.press('Tab'); await say('VerSlicer', 'ok');
  assert.equal(await page.locator('.vs-dlg-step-slider').first().inputValue(), '0.003');
  await page.locator('[data-key="linear"]').first().fill('0.1'); await page.keyboard.press('Tab');
  await page.waitForFunction((n) => Number(document.querySelector('[data-value="triangles"]')?.textContent) < n, fine);
  await say('Step file import parameters', 'ok'); await calm();
  const made = await run('return [S.objects[0].name, S.objects[0].triangles]');
  assert.ok(made[0] === 'rounded.step' && made[1] < fine && made[1] > 12, `coarser than ${fine}: ${made}`);
  await drop([{ name: 'rounded.step', buffer: fs.readFileSync(STEP) }]); await say('Step file import parameters', 'cancel'); await calm();
  assert.equal((await objects()).length, 1);
  await run("const p = await load('core/prefs.js'); p.setPref('enable_step_mesh_setting', false); p.setPref('linear_defletion', '0.003');");
  step('STEP: the dialog counts, checks its numbers and is obeyed');

  await fresh();
  const packed = async (...files) => ({ name: 'models.zip', buffer: Buffer.from(await zip(files.map((f) => ({ name: `in/${f.name}`, bytes: f.buffer }))).arrayBuffer()) });
  await drop([await packed(BASE, TOP)]);
  await page.locator('.vs-dlg-zip .vs-button', { hasText: 'All' }).click(); await say('Archive preview', 'open'); await calm();
  assert.deepEqual((await objects()).map((o) => o.name), ['base.stl', 'top.stl'], 'files of a ZIP come without the question');
  step('ZIP');

  // ---- models out
  const first = await save("await run('export.stl')"), all = await save("await run('export.stls')"), drc = await save("await run('export.drc')"), generic = await save("await run('export.generic_3mf')");
  assert.deepEqual([first.buffer.readUInt32LE(80), drc.buffer.subarray(0, 5).toString()], [24, 'DRACO']);
  assert.deepEqual([all.name, entries(all.buffer).map((f) => f.name)], ['base_stl.zip', ['base.stl', 'top.stl']]);
  assert.ok(entries(generic.buffer).every((f) => !/objects\//i.test(f.name)), 'all meshes in one model file');
  step('exports: one STL, several, Draco, generic 3MF');

  // ---- a project with everything that plates and objects can have
  await fresh();
  await run("await run('shape.cube')"); await calm();
  await run(`const plates = await load('core/plates.js'), { change } = await load('core/queue.js'), { engine } = await load('core/engine.js');
    await plates.addPlate(); await run('shape.sphere'); await plates.selectPlate(0);
    await change('x', async () => {
      await engine.call('plate_config', { plate: 1, values: { print_sequence: 'by object', curr_bed_type: 'Textured PEI Plate' } });
      await engine.call('plate_gcode', { plate: 0, items: [{ z: 4, type: 'pause', extra: 'magnet' }] });
      await engine.call('height_ranges', { object: S.objects[0].id, ranges: [{ from: 0, to: 2, config: { layer_height: 0.12 } }] });
    }, { config: false, plates: 'all' });
    await plates.renamePlate(1, 'Second'); await plates.lockPlate(1, true);`); await calm();
  assert.equal(await run('return S.project.dirty'), true);
  const project = await save("await run('file.save')");
  assert.deepEqual(await run('return [S.project.name, S.project.dirty, S.es.undo > 0]'), [project.name, false, true]);
  await undo();
  assert.equal(await run('return S.project.dirty'), true, 'before what was saved');
  await run("await run('edit.redo')"); await calm();
  assert.equal(await run('return S.project.dirty'), false);
  await fresh(); await drop([project]); await calm();
  const back = await run(`const { engine } = await load('core/engine.js'); return [S.plates, S.plateInfo.map((p) => [p.locked, p.values.print_sequence ?? '', p.values.curr_bed_type ?? '']), (await engine.call('plate_gcode', { plate: 0 })).items.map((i) => [i.z, i.type, i.extra]), (await engine.call('height_ranges', { object: S.objects[0].id })).ranges.length, S.es.undo, S.project.dirty]`);
  assert.deepEqual(back, [['', 'Second'], [[false, '', ''], [true, 'by object', 'Textured PEI Plate']], [[4, 'pause', 'magnet']], 1, 0, false]);
  step('a project comes back with names, locks, settings and G-code of its plates and its height ranges; nothing leads back before it');

  // ---- leaving it
  await run("await (await load('core/options.js')).applyOptions([{ scope: 'print', key: 'wall_loops', to: 5 }])"); await calm();
  assert.deepEqual(await run('return [S.project.dirty, S.es.undo, S.cfg.print.wall_loops]'), [true, 0, '5'], 'a setting is a change of the project but no step');
  run("run('file.new')"); await page.locator('.vs-dlg-unsaved').waitFor(); await shot('keep');
  await say('Creating a new project', 'keep'); await calm();
  assert.deepEqual(await run('return [S.objects.length, S.cfg.print.wall_loops]'), [0, '5']);
  await run("await run('shape.cube')"); await calm();
  run("run('file.new')"); await say('Save', 'no'); await say('Creating a new project', 'discard'); await calm();
  assert.deepEqual(await run('return [S.objects.length, S.cfg.print.wall_loops]'), [0, '2']);
  await run("await run('shape.cube')"); await calm();
  run("run('file.new')"); await say('Save', 'cancel'); await calm();
  assert.equal(await run('return S.objects.length'), 1);
  await drop([project]); await say('Drop project file', 'ok'); await calm();
  assert.deepEqual(await run('return [S.objects.length, S.plates.length, S.es.undo]'), [3, 3, 2], 'only its models, behind the plate that is there');
  await fresh();
  step('new project: the question about saving, then about changed presets; a 3MF for its models alone');

  // ---- undo
  await run("await run('shape.cube'); await run('shape.sphere')"); await calm();
  await run("const act = await load('core/actions.js'); act.select([{ object: S.objects[1].id, instance: S.objects[1].instances[0].id }]); await run('edit.delete');"); await calm();
  assert.equal((await objects()).length, 1);
  await undo();
  assert.deepEqual(await run('return [S.objects.length, S.selected[0]?.object === S.objects[1].id]'), [2, true], 'what was deleted is selected again');
  await run(`await run('tool.support'); await (await load('core/queue.js')).settled();`); await calm();
  const stroke = `const o = S.objects[1], act = await load('core/actions.js'); await act.paint(new Map([[[o.id, o.instances[0].id, o.volumes[0].id].join(':'), [{ face: arg, point: [0, 0, 0], eye: [0, 0, 100] }]]]), { kind: 'support', state: 1, radius: 2, shape: 'fill', angle: 30 });`;
  await run(stroke, 3); await run(stroke, 900); await calm();
  const inside = await run('return S.es.undo');
  await undo();
  assert.deepEqual([inside, await run('return [S.es.undo, S.es.redo, S.tool]')], [2, [1, 1, 'support']]);
  await run("await run('tool.support'); await (await load('core/queue.js')).settled();"); await calm();
  assert.deepEqual(await run("const h = await (await load('core/engine.js')).engine.call('history'); return h.undo"), ['Paint-on supports editing', 'Add Primitive', 'Add Primitive']);
  await undo();
  assert.deepEqual(await run('return [S.objects.length, Boolean(S.objects[1].volumes[0].painted.support)]'), [2, false]);
  step('undo: the selection comes back, the strokes of a tool are one step when it is left');

  if (await run('return window.verslicer.engine.stoppable')) {
    await run("await run('handy.benchy')"); await calm();
    const before = await run('return S.es.undo');
    run("(await load('core/slicing.js')).slicePlate()"); await page.waitForFunction(() => window.verslicer.state.progress.percent > 4, null, { timeout: 60_000 });
    const took = await run("const t = performance.now(); await run('slice.cancel'); return performance.now() - t"); await calm();
    assert.ok(took < 3000, `stopped after ${took} ms`);
    assert.deepEqual(await run('return [S.es.undo, S.objects.length, S.results[0] ?? null]'), [before, 3, null]);
    await undo();
    assert.equal(await run('return S.objects.length'), 2);
    step('a cancelled slice leaves the steps of undo');
  } else console.log('- this engine cannot be stopped while it slices: a cancelled slice still loses the steps of undo');

  // ---- sliced files
  await fresh();
  await run("await run('shape.cube'); await (await load('core/plates.js')).addPlate(); await run('shape.cylinder'); await (await load('core/slicing.js')).sliceAll();"); await calm();
  const one = await save("await (await load('core/files.js')).exportGcode(0)"), two = await save("await (await load('core/files.js')).exportAllSliced()");
  await run("(await load('core/history.js')).clean()");
  await drop([{ name: 'part.gcode', buffer: one.buffer }]); await page.waitForFunction(() => window.verslicer.state.project.only === 'gcode', null, { timeout: 60_000 }); await calm();
  await shot('gcode');
  assert.deepEqual(await run('return [S.tab, S.project.name, S.objects.length, S.results[0].moves.type.length > 1000]'), ['preview', 'part.gcode', 0, true]);
  assert.equal(await page.locator('#sidebar').isVisible(), false, 'nothing to set');
  assert.deepEqual(await run("const { isEnabled } = await load('core/actions-registry.js'); return ['file.import', 'file.save', 'file.save_as', 'slice.plate', 'shape.cube'].filter((id) => isEnabled(id))"), []);
  await drop([TOP]); await say('Add Models', 'ok');
  await drop([{ name: 'a.gcode', buffer: one.buffer }, TOP]); await say('G-code loading', 'ok');
  await drop([{ name: 'bad.gcode', buffer: Buffer.from('hello\n') }]); await say('loading the G-code file', 'close'); await calm();
  assert.equal(await run('return S.project.only'), null);
  await drop([{ name: 'both.gcode.3mf', buffer: two.buffer }]); await page.waitForFunction(() => window.verslicer.state.project.only === 'sliced', null, { timeout: 60_000 }); await calm();
  await shot('sliced');
  assert.deepEqual(await run('return [S.tab, S.plates.length, Object.keys(S.results), S.es.printer.name]'), ['preview', 2, ['0', '1'], 'Bambu Lab P1S 0.4 nozzle']);
  assert.equal(await page.locator('#sidebar').isVisible(), true);
  await run("await (await load('core/plates.js')).selectPlate(1)"); await calm();
  assert.equal(await run("return (await load('preview/current.js')).now.plate"), 1);
  await page.locator('#tabs [data-tab="prepare"], #tabs [role="tab"]', { hasText: 'Prepare' }).first().click(); await say('Warning', 'yes'); await calm();
  assert.deepEqual(await run('return [S.tab, S.project.only, S.plates.length, Object.keys(S.results).length]'), ['prepare', null, 1, 0]);
  step('G-code and sliced 3MF are looked at in Preview, and closed before Prepare');

  // ---- the kept job of several tabs
  const shared = await context(), left = await begin(shared), right = await begin(shared);
  await left.run("await run('shape.cube')"); await left.calm(); await right.run("await run('shape.cone')"); await right.calm();
  await left.run("await (await load('core/session.js')).saveNow()"); await right.run("await (await load('core/session.js')).saveNow()");
  await left.page.close(); await right.page.close();
  const next = await begin(shared, false);
  await next.say('Restore', 'no'); await next.say('Restore', 'yes'); await next.calm();
  assert.deepEqual([(await next.objects()).map((o) => o.name), await next.run('return S.project.dirty')], [['Cube'], true], 'the newer one was refused, the other one came');
  step('each tab keeps its own job');

  // ---- a phone, Korean, dark
  const phone = await begin(await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'ko-KR', colorScheme: 'dark', isMobile: true, hasTouch: true }));
  await phone.drop([BASE, TOP]);
  const ask = phone.page.locator('.vs-ask');
  await ask.waitFor(); await phone.shot('phone');
  const size = await ask.boundingBox();
  assert.ok(size.x >= 0 && size.x + size.width <= 390, 'the box fits');
  assert.match(await ask.textContent(), /자동 내려놓기/);
  await phone.page.locator('[data-button="yes"]').tap(); await phone.calm();
  assert.equal((await phone.objects())[0].parts.length, 2);
  step('the same on a phone, in Korean, dark');

  assert.deepEqual(problems, []);
  console.log('All project checks passed.');
} finally { await browser.close(); await server.close(); }
