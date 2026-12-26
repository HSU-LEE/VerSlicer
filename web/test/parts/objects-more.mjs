// Clipboard, Clone, instances and objects, Assemble, parts from files, Auto Drop, order, height ranges and the parameter table
// in a browser: node test/parts/objects-more.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), folder = process.argv[2], server = await serve(), browser = await chromium.launch(CHROMIUM), step = (name) => console.log(`✓ ${name}`);
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage(), problems = [];
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => problems.push(e.message));
  page.on('filechooser', () => {}); // Playwright listens from now on: begun with a click, it can be later than the browser
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  const S = (code) => page.evaluate(`((S) => (${code}))(window.verslicer.state)`), calm = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => window.verslicer.state.idle, null, { timeout: 60_000 }); await page.waitForTimeout(60); };
  const run = async (code) => { const got = await page.evaluate((c) => new Function('S', 'load', `return (async () => { ${c} })()`)(window.verslicer.state, (p) => import(`/src/${p}`)), code); await calm(); return got; };
  const shot = (name) => folder && page.screenshot({ path: `${folder}/more-${name}.png` });
  const row = (text) => page.locator('.vs-obj-list .vs-tree-row', { hasText: text }).first(), item = (text) => page.locator('.vs-menu-item', { hasText: text }).last(), labels = () => page.locator('.vs-obj-list .vs-tree-label').allTextContents(), list = page.locator('.vs-obj-list');
  const chosen = () => page.locator('.vs-obj-list .vs-tree-row[aria-selected=true] .vs-tree-label').allTextContents(), press = (id) => page.locator(`.vs-dialog-layer:last-child [data-button="${id}"]`).click();
  const menu = async (name, ...entries) => { await row(name).click({ button: 'right' }); for (const e of entries) await item(e).click(); await calm(); };
  const clear = () => run("const A = await load('core/actions-registry.js'); await A.run('edit.deselect'); await A.run('edit.delete_all'); S.project.name = '';"), shape = (kind) => run(`const A = await load('core/actions-registry.js'); await A.run('edit.deselect'); await A.run('shape.${kind}');`);
  await run("await (await load('core/presets.js')).choosePrinter('BBL', 'Bambu Lab P1S');");
  await shape('cube');
  await page.locator('[data-control="scope"]').click(); await calm();

  // copy, cut, paste: models and parts, in the list and in the 3D view
  await row('Cube').click(); await page.keyboard.press('Control+c'); await calm(); await page.keyboard.press('Control+v'); await calm();
  assert.deepEqual(await labels(), ['Plate 1', 'Cube', 'Cube', 'Outside']);
  assert.deepEqual(await S('[S.objects.length, S.selected.length, S.selected[0].object === S.objects[1].id]'), [2, 1, true], 'the copy is an object of its own, and chosen');
  assert.ok(await S('Math.hypot(S.objects[0].instances[0].min[0] - S.objects[1].instances[0].min[0], S.objects[0].instances[0].min[1] - S.objects[1].instances[0].min[1]) > 25'), 'at a free place');
  await page.locator('#view').focus(); await page.keyboard.press('Control+x'); await calm();
  assert.equal(await S('S.objects.length'), 1);
  await page.keyboard.press('Control+v'); await calm(); assert.equal(await S('S.objects.length'), 2, 'what was cut out comes back');
  await page.keyboard.press('Control+z'); await calm(); await page.keyboard.press('Control+z'); await calm();
  assert.equal(await S('S.objects.length'), 2, 'one step for cutting, one for pasting');
  await run("const A = await load('core/actions.js'); await A.addPart(S.objects[0].id, 'modifier', 'Mod', 'cone'); await A.setFilament([{ object: S.objects[0].id }], 1);");
  await row('Mod').click(); await page.keyboard.press('Control+c'); await calm();
  assert.equal(await run("const c = await load('core/clipboard.js'), A = await load('core/actions.js'); A.select(S.objects.map((o) => ({ object: o.id, instance: o.instances[0].id }))); return c.canPaste();"), false, 'parts go into one model');
  await list.focus(); await run("(await load('core/actions.js')).select([{ object: S.objects[1].id, instance: S.objects[1].instances[0].id }]);"); await page.keyboard.press('Control+v'); await calm();
  assert.deepEqual(await S('[S.objects[1].volumes.map((v) => v.type), S.selected[0].volume === S.objects[1].volumes[1].id]'), [['part', 'modifier'], true]);
  // a slice that was stopped leaves a new engine: what was copied is still there
  await page.evaluate(async () => { (await import('/src/core/slicing.js')).slicePlate(); }); await page.waitForFunction(() => window.verslicer.state.phase === 'slicing'); await run("await (await load('core/slicing.js')).cancelSlice(); (await load('core/bus.js')).emit('goto', { tab: 'prepare' });");
  const count = await S('S.objects[0].volumes.length'); await row('Mod').click(); await calm(); await list.focus(); await page.keyboard.press('Control+v'); await calm();
  assert.equal(await S('S.objects[0].volumes.length'), count + 1, 'also after a slice was stopped');
  step('copy, cut and paste of models and parts, with undo, and after a slice was stopped');

  // Clone
  await clear(); await shape('cube'); await row('Cube').click(); await page.keyboard.press('Control+k');
  const box = page.locator('.vs-obj-clone'); await box.waitFor(); await shot('clone');
  assert.deepEqual([await box.locator('.vs-dialog-title').textContent(), await box.locator('.vs-dialog-buttons button').allTextContents(), await box.locator('input').first().inputValue(), await box.locator('input[type=checkbox]').isChecked()], ['Clone', ['Fill', 'OK', 'Cancel'], '1', true]);
  await box.locator('input').first().fill('4'); await page.keyboard.press('Enter'); await box.waitFor({ state: 'detached' }); await calm();
  assert.deepEqual(await S('[S.objects.length, S.objects.every((o) => o.instances.length === 1)]'), [5, true], 'independent objects');
  assert.equal(await run("const boxes = S.objects.map((o) => o.instances[0]); return boxes.some((a, n) => boxes.some((b, m) => m > n && a.min[0] < b.max[0] && b.min[0] < a.max[0] && a.min[1] < b.max[1] && b.min[1] < a.max[1]));"), false, 'none on another');
  await list.focus(); await page.keyboard.press('Control+z'); await calm(); assert.equal(await S('S.objects.length'), 1, 'one step');
  await menu('Cube', 'Clone'); await box.locator('input').first().fill('900'); await press('ok'); await page.waitForTimeout(150); await box.locator('[data-button="cancel"]').click(); await box.waitFor({ state: 'detached', timeout: 60_000 }); await calm();
  assert.equal(await S('S.objects.length'), 1, 'Cancel takes back what was made');
  await menu('Cube', 'Clone'); await box.locator('[data-button="fill"]').click(); await calm(); await page.waitForFunction(() => window.verslicer.state.objects[0].instances.length > 20, null, { timeout: 60_000 }); await calm();
  assert.equal(await S('S.objects.length'), 1, 'Fill makes copies of the same object');
  step('Clone: independent objects, one step, Cancel, Fill');

  // instances and objects, Assemble
  await clear(); await shape('cube'); await run("const A = await load('core/actions.js'); await A.setInstances(S.objects[0].id, 3);");
  await row('Instance 2').click(); await calm(); await menu('Instance 2', 'Set as an individual object');
  assert.deepEqual(await S('S.objects.map((o) => o.instances.length)'), [2, 1]);
  await row('Cube').click(); await menu('Cube', 'Set as individual objects');
  assert.deepEqual(await S('S.objects.map((o) => o.instances.length)'), [1, 1, 1]);
  await shape('sphere'); await row('Cube').click(); await row('Sphere').click({ modifiers: ['Control'] });
  await row('Sphere').click({ button: 'right' }); assert.equal(await page.locator('.vs-menu-item').first().textContent(), 'Assemble'); await item('Assemble').click(); await calm();
  assert.deepEqual([await S('[S.objects.length, S.objects.at(-1).name, S.objects.at(-1).volumes.length]'), await chosen()], [[3, 'Assembly', 2], ['Assembly']]);
  await list.focus(); await page.keyboard.press('Control+z'); await calm(); assert.equal(await S('S.objects.length'), 4);
  step('instances become objects; Assemble');

  // Auto Drop, the sign of a sunk model, floating pieces
  await clear(); await shape('cube'); await row('Cube').click(); await list.focus(); await page.keyboard.press('d'); await calm();
  assert.equal(await S('S.objects[0].instances[0].auto_drop'), false);
  await run("await (await load('core/actions.js')).moveBy(0, 0, 10);"); assert.ok(await S('S.objects[0].instances[0].min[2]') > 9.9, 'it stays in the air');
  await row('Cube').click({ button: 'right' }); assert.equal(await item('Auto Drop').getAttribute('aria-checked'), 'false'); await item('Auto Drop').click(); await calm();
  assert.deepEqual(await S('[S.objects[0].instances[0].auto_drop, Math.round(S.objects[0].instances[0].min[2])]'), [true, 0], 'switched on it falls');
  await run("const { engine } = window.verslicer, o = S.objects[0], [i] = o.instances, m = [...i.matrix]; m[14] -= 5; await (await load('core/queue.js')).change('Move Object', () => engine.call('transform', { object: o.id, instance: i.id, matrix: m, drop: false }), { config: false });"); assert.equal(await S('S.objects[0].instances[0].sinking'), true);
  await shot('sinking'); await row('Cube').locator('[data-column="sinking"] button').click(); await calm();
  assert.deepEqual([await S('S.objects[0].instances[0].sinking'), await page.locator('[data-column="sinking"]').count()], [false, 0], 'back on the plate, and the column is gone');
  await run("await (await load('core/actions.js')).addPart(S.objects[0].id, 'part', 'Up', 'cube');");
  await run("const { engine } = window.verslicer, o = S.objects[0], v = o.volumes.find((x) => x.name === 'Up'), Q = await load('core/queue.js'), m = [...v.matrix]; m[14] += 40; await Q.change('Move Object', () => engine.call('transform', { object: o.id, volume: v.id, matrix: m }), { config: false });");
  await row('Cube').click(); await row('Cube').click({ button: 'right' }); await item('Split').click(); await item('To objects').click(); await page.locator('.vs-ask', { hasText: 'Disable Auto-Drop to preserve z positioning?' }).waitFor(); await press('yes'); await calm();
  assert.deepEqual(await S('S.objects.map((o) => [Math.round(o.instances[0].min[2]), o.instances[0].auto_drop])'), [[0, false], [40, false]], 'the pieces keep their height');
  assert.equal(await S('S.selected.length'), 2);
  step('Auto Drop by key and menu; a sunk model; floating pieces of a split one');

  // parts from files
  await clear(); await shape('cube'); await row('Cube').click();
  const corners = [[0, 0, 0], [10, 0, 0], [0, 10, 0], [0, 0, 10]], faces = [[0, 2, 1], [0, 1, 3], [1, 2, 3], [2, 0, 3]], stl = Buffer.from(`solid x\n${faces.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((i) => `vertex ${corners[i].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid x\n`);
  await row('Cube').click({ button: 'right' }); await item('Add Negative Part').click(); const [chooser] = await Promise.all([page.waitForEvent('filechooser'), item('Load...').click()]);
  await chooser.setFiles([{ name: 'one.stl', mimeType: 'model/stl', buffer: stl }, { name: 'two.stl', mimeType: 'model/stl', buffer: stl }]); await page.waitForFunction(() => window.verslicer.state.objects[0].volumes.length === 3); await calm();
  assert.deepEqual([await S('S.objects[0].volumes.map((v) => [v.name, v.type])'), await chosen()], [[['Cube', 'part'], ['one.stl', 'negative'], ['two.stl', 'negative']], ['one.stl', 'two.stl']]);
  await row('one.stl').click(); await calm(); assert.deepEqual([await page.locator('.vs-side-pages .vs-set-pane').getAttribute('data-tab'), (await page.locator('.vs-side-pages .vs-tab').allTextContents())[0]], ['part', 'Frequent'], 'negative parts have the pages of a part, too');
  step('parts from files');

  // order: with the mouse and with Alt and the arrows
  await clear(); for (const kind of ['cube', 'sphere', 'cone']) await shape(kind);
  const drag = async (from, to) => { const a = await row(from).locator('.vs-tree-label').boundingBox(), b = await row(to).locator('.vs-tree-label').boundingBox(); await page.mouse.move(a.x + 8, a.y + 8); await page.mouse.down(); await page.mouse.move(a.x + 12, a.y + 20, { steps: 3 }); await page.mouse.move(b.x + 10, b.y + 8, { steps: 5 }); await shot('drag'); await page.mouse.up(); await calm(); };
  await drag('Cone', 'Cube'); assert.deepEqual([await S('S.objects.map((o) => o.name)'), await chosen()], [['Cone', 'Cube', 'Sphere'], ['Cone']]);
  await row('Cone').click(); await list.focus(); await page.keyboard.press('Alt+ArrowDown'); await calm(); assert.deepEqual(await S('S.objects.map((o) => o.name)'), ['Cube', 'Cone', 'Sphere']);
  await page.keyboard.press('Control+z'); await calm(); assert.deepEqual(await S('S.objects.map((o) => o.name)'), ['Cone', 'Cube', 'Sphere']);
  { const a = await row('Cone').locator('.vs-tree-label').boundingBox(); await page.mouse.move(a.x + 8, a.y + 8); await page.mouse.down(); await page.mouse.move(a.x + 20, a.y + 8, { steps: 4 }); await page.mouse.up(); await page.waitForTimeout(600); assert.equal(await page.locator('.vs-tree-field').count(), 0, 'dropped where it was: no new name'); }
  await drag('Cone', 'Outside'); assert.deepEqual(await S('S.objects.map((o) => o.name)'), ['Cone', 'Cube', 'Sphere'], 'nothing to drop it on');
  await run("const A = await load('core/actions.js'), id = S.objects[1].id; await A.addPart(id, 'modifier', 'M1', 'cube'); await A.addPart(id, 'modifier', 'M2', 'cube');");
  await drag('M2', 'M1'); assert.deepEqual(await S('S.objects[1].volumes.map((v) => v.name)'), ['Cube', 'M2', 'M1']);
  await drag('M1', 'Cube'); assert.deepEqual(await S('S.objects[1].volumes.map((v) => v.name)'), ['Cube', 'M2', 'M1'], 'only among its kind');
  step('another order of objects and parts, by mouse and keyboard');

  // height ranges: panel, settings, filament, clipboard, undo, project
  await clear(); await shape('cube'); await run("await (await load('core/presets.js')).addFilament();"); await row('Cube').click(); await menu('Cube', 'Height Range Modifier');
  assert.deepEqual([await labels(), await chosen(), await page.locator('.vs-side-pages .vs-set-pane').isVisible()], [['Plate 1', 'Cube', 'Layers', 'Range 0.00-2.00 (mm)', 'Outside'], ['Layers'], false]);
  const ranges = page.locator('.vs-obj-ranges'), ends = () => ranges.locator('input').evaluateAll((all) => all.map((n) => n.value)), config = (n) => S(`S.objects[0].ranges[${n}].config`);
  await ranges.locator('button[aria-label="Add height range"]').click(); await calm(); assert.deepEqual(await ends(), ['0', '2', '2', '4']);
  await ranges.locator('button[aria-label="Add height range"]').first().click(); await calm(); assert.deepEqual(await ends(), ['0', '2', '2', '3', '3', '4'], 'the next one is divided');
  await ranges.locator('input').nth(5).fill('8,5'); await page.keyboard.press('Enter'); await calm(); assert.deepEqual(await S('S.objects[0].ranges.map((r) => [r.from, r.to])'), [[0, 2], [2, 3], [3, 8.5]]);
  await ranges.locator('input').nth(5).fill('x'); await page.keyboard.press('Tab'); await page.locator('.vs-ask', { hasText: 'Invalid numeric.' }).waitFor(); await press('ok'); assert.equal((await ends())[5], '8.5');
  await ranges.locator('input').nth(4).fill('1'); await page.keyboard.press('Enter'); await calm(); assert.deepEqual(await S('S.objects[0].ranges.map((r) => [r.from, r.to])'), [[0, 2], [1, 8.5], [2, 3]], 'also over others, as in the program'); await page.locator('#view').focus(); await page.keyboard.press('Control+z'); await calm(); assert.deepEqual(await ends(), ['0', '2', '2', '3', '3', '8.5']);
  await ranges.locator('input').nth(2).click(); await shot('ranges'); await ranges.locator('button[aria-label="Remove height range"]').nth(1).click(); await calm(); assert.deepEqual(await ends(), ['0', '2', '3', '8.5']);
  await row('Range 3.00').click(); await calm();
  assert.deepEqual([await ends(), await page.locator('.vs-side-pages .vs-tab').allTextContents(), await page.locator('.vs-side-pages [data-line]:visible').evaluateAll((all) => all.map((n) => n.dataset.line))], [['3', '8.5'], ['Frequent', 'Quality', 'Strength', 'Speed', 'Others'], ['layer_height', 'sparse_infill_density', 'wall_loops']]);
  await page.locator('.vs-side-pages [data-line="layer_height"] input').fill('0.12'); await page.keyboard.press('Enter'); await calm(); await page.locator('.vs-side-pages [data-line="sparse_infill_density"] input').fill('40'); await page.keyboard.press('Enter'); await calm();
  assert.deepEqual(await config(1), { extruder: '0', layer_height: '0.12', sparse_infill_density: '40%' }); await shot('layer');
  await page.locator('.vs-side-pages [data-line="layer_height"] input').fill('0.06'); await page.keyboard.press('Enter'); await page.locator('.vs-ask .vs-button', { hasText: 'Ignore' }).click(); await calm(); assert.equal((await config(1)).layer_height, '0.06', 'the lower limit is only advice');
  await page.locator('.vs-side-pages [data-line="layer_height"] input').fill('2'); await page.keyboard.press('Enter'); await page.locator('.vs-ask .vs-button', { hasText: 'Adjust' }).click(); await calm(); assert.equal((await config(1)).layer_height, '0.28', 'no higher than the nozzle can print');
  await row('Range 3.00').locator('[data-cell="filament"]').click(); await page.locator('.vs-list-row').nth(2).click(); await calm(); assert.equal((await config(1)).extruder, '2');
  await list.focus(); await page.keyboard.press('Control+c'); await shape('sphere'); await row('Sphere').click(); await page.keyboard.press('Control+v'); await calm();
  assert.deepEqual([await S('S.objects[1].ranges.map((r) => [r.from, r.to, r.config.layer_height])'), await chosen()], [[[3, 8.5, '0.28']], ['Layers']]);
  await row('Range 3.00').first().locator('[data-column="reset"] button').click(); await calm(); assert.deepEqual(await config(1), { extruder: '2', layer_height: '0.2' }, 'the filament stays');
  await row('Range 0.00').click(); await calm(); await page.keyboard.press('Delete'); await calm(); assert.equal(await S('S.objects[0].ranges.length'), 1);
  await page.keyboard.press('Control+z'); await calm(); assert.equal(await S('S.objects[0].ranges.length'), 2);
  await run("const { engine } = window.verslicer, F = await load('core/files.js'), bytes = await engine.send('exportFile', { command: 'export_3mf', path: '/work/out.3mf', args: { gcode: false } }); await F.newProject(); const file = new File([bytes], 'ranges.3mf'); file.as = 'project'; await F.addFiles([file]);");
  assert.deepEqual(await S('S.objects.map((o) => o.ranges.map((r) => [r.from, r.to]))'), [[[0, 2], [3, 8.5]], [[3, 8.5]]], 'they are in the project');
  await row('Layers').click(); await calm(); await list.focus(); await page.keyboard.press('Delete'); await calm(); assert.deepEqual([await S('S.objects[0].ranges.length'), await chosen()], [0, ['Cube']], 'all of them, and the object is chosen');
  step('height ranges: the panel, settings, filament, copying, undo, project');

  // the table
  await clear(); for (const kind of ['cube', 'sphere', 'cone']) await shape(kind); await run("await (await load('core/actions.js')).addPart(S.objects[0].id, 'modifier', 'Mod', 'cube');");
  await page.locator('[data-control="table"]').click(); const table = page.locator('.vs-obj-params'), cell = (name, column) => table.locator('tr', { has: page.locator('td[data-column="name"]', { hasText: name }) }).first().locator(`td[data-column="${column}"]`), names = () => table.locator('td[data-column="name"]').allTextContents(); await table.waitFor();
  assert.deepEqual(await names(), ['Cone', 'Cube', 'Cube', 'Mod', 'Sphere'], 'by plate and name');
  await cell('Sphere', 'wall_loops').click(); assert.equal(await table.locator('.vs-obj-group legend').textContent(), 'Strength'); await cell('Sphere', 'wall_loops').click(); await table.locator('.vs-obj-edit input').fill('5'); await page.keyboard.press('Enter'); await calm();
  assert.deepEqual([await S('S.objects[1].config.wall_loops'), await cell('Sphere', 'wall_loops').textContent(), await cell('Sphere', 'reset_wall_loops').locator('button').count()], ['5', '5', 1]);
  await page.keyboard.press('Control+c'); await cell('Cone', 'wall_loops').click(); await cell('Mod', 'wall_loops').click({ modifiers: ['Shift'] }); await shot('table'); await page.keyboard.press('Control+v'); await calm();
  assert.deepEqual(await S('[S.objects[2].config.wall_loops, S.objects[0].config.wall_loops, S.objects[0].volumes[1].config.wall_loops]'), ['5', '5', '5'], 'copied down the column');
  await cell('Cone', 'layer_height').click(); await page.keyboard.press('Control+v'); await page.locator('.vs-ask', { hasText: 'One cell can only be copied to one or more cells in the same column.' }).waitFor(); await press('ok');
  await table.locator('[data-line="layer_height"] input').fill('0.16'); await page.keyboard.press('Enter'); await calm(); assert.deepEqual([await S('S.objects[2].config.layer_height'), await cell('Cone', 'layer_height').textContent()], ['0.16', '0.16'], 'the settings beside the table');
  await cell('Cone', 'reset_layer_height').locator('button').click(); await calm(); assert.equal(await S('"layer_height" in S.objects[2].config'), false);
  await cell('Cone', 'enable_support').locator('input').click({ force: true }); await calm(); assert.equal(await S('S.objects[2].config.enable_support'), '1');
  await cell('Cone', 'brim_type').dblclick(); await page.locator('.vs-list-row', { hasText: 'No-brim' }).click(); await calm(); assert.equal(await S('S.objects[2].config.brim_type'), 'no_brim');
  await table.locator('th[data-column="name"] button').click(); await table.locator('th[data-column="name"] button').click(); assert.deepEqual(await names(), ['Sphere', 'Cube', 'Cube', 'Mod', 'Cone']);
  await cell('Mod', 'name').click(); await page.keyboard.press('F2'); await page.keyboard.type('Box'); await page.keyboard.press('Enter'); await calm(); assert.equal(await S('S.objects[0].volumes[1].name'), 'Box');
  assert.deepEqual([await cell('Box', 'layer_height').textContent(), await S('S.selected[0].volume === S.objects[0].volumes[1].id')], ['', true], 'only objects have it; the part is chosen');
  await page.keyboard.press('Escape'); await table.waitFor({ state: 'detached' });
  await row('Sphere').click(); await menu('Sphere', 'Edit in Parameter Table'); assert.equal(await table.locator('td.vs-current').textContent(), 'Sphere'); await page.keyboard.press('Escape');
  step('the parameter table: typing, copying, settings beside it, sorting, names');
  assert.deepEqual(problems, []);
} finally { await browser.close(); await server.close(); }
