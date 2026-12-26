// The object list, its search, the context menus, parts, Simplify and Preferences in a browser: node test/parts/objects.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), folder = process.argv[2], server = await serve(), browser = await chromium.launch(CHROMIUM), step = (name) => console.log(`✓ ${name}`);
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage(), problems = [];
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e) => problems.push(e.message));
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  const S = (code) => page.evaluate(`((S) => (${code}))(window.verslicer.state)`), calm = async () => { await page.waitForTimeout(80); await page.waitForFunction(() => window.verslicer.state.idle, null, { timeout: 60_000 }); await page.waitForTimeout(60); };
  const run = async (code) => { const got = await page.evaluate((c) => new Function('S', 'load', `return (async () => { ${c} })()`)(window.verslicer.state, (p) => import(`/src/${p}`)), code); await calm(); return got; };
  const shot = (name) => folder && page.screenshot({ path: `${folder}/objects-${name}.png` });
  const row = (text) => page.locator('.vs-obj-list .vs-tree-row', { hasText: text }).first(), item = (text) => page.locator('.vs-menu-item', { hasText: text }).last(), labels = () => page.locator('.vs-obj-list .vs-tree-label').allTextContents();
  const press = (id) => page.locator(`.vs-dialog-layer:last-child [data-button="${id}"]`).click();
  await run("await (await load('core/presets.js')).choosePrinter('BBL', 'Bambu Lab P1S'); await (await load('core/actions-registry.js')).run('shape.cube');");
  await page.locator('[data-control="scope"]').click(); await calm();
  assert.deepEqual(await labels(), ['Plate 1', 'Cube', 'Outside']);

  // parts from the menu of the row
  await row('Cube').click({ button: 'right' });
  await item('Add Modifier').click(); await item('Cylinder').click();
  await page.locator('.vs-obj-tip').waitFor(); await shot('tip');
  await page.locator('.vs-obj-tip .vs-check').click(); await press('ok'); await calm();
  assert.deepEqual(await labels(), ['Plate 1', 'Cube', 'Cube', 'Generic-Cylinder', 'Outside']);
  assert.deepEqual(await S('[S.objects[0].volumes[1].type, S.selKind, S.selected.length]'), ['modifier', 'part', 1]);
  const pages = await page.locator('.vs-side-pages .vs-tab').allTextContents();
  assert.ok(pages[0] === 'Frequent' && pages.includes('Strength') && !pages.includes('Support'), 'a part has no page Support');
  const corner = await run("const { view } = await load('canvas/viewport.js'), o = S.objects[0], b = view.boxOf([{ object: o.id, instance: o.instances[0].id, volume: o.volumes[1].id }]); return [b.min.x, b.max.y, b.min.z, o.instances[0].max[0], o.instances[0].min[1]];");
  assert.ok(Math.abs(corner[0] - 140.8) < 0.1 && Math.abs(corner[1] - 115.2) < 0.1 && Math.abs(corner[2]) < 0.01, `at the right front corner, on the plate: ${corner}`);
  await row('Generic-Cylinder').click({ button: 'right' });
  await item('Change type').click(); await item('Support Blocker').click(); await calm();
  assert.equal(await S('S.objects[0].volumes.find((v) => v.name.startsWith("Generic")).type'), 'support_blocker');
  await row('Generic-Cylinder').click(); await page.keyboard.press('Delete'); await calm();
  assert.equal(await S('S.objects[0].volumes.length'), 1);
  step('a part from the menu: placed, chosen, another type, deleted');

  // names, copies, printable
  await row('Cube').dblclick(); await page.locator('.vs-tree-field').fill('Box'); await page.keyboard.press('Enter'); await calm();
  assert.deepEqual(await S('[S.objects[0].name, S.objects[0].volumes[0].name]'), ['Box', 'Box']);
  await row('Box').dblclick(); await page.locator('.vs-tree-field').fill('a/b'); await page.keyboard.press('Enter'); await page.locator('.vs-ask').waitFor(); await press('ok'); await calm();
  assert.equal(await S('S.objects[0].name'), 'Box');
  await row('Box').click({ button: 'right' }); await item('Set number of instances').click();
  await page.locator('.vs-obj-copies input').fill('3'); await press('ok'); await calm();
  assert.deepEqual(await labels(), ['Plate 1', 'Box', 'Instances', 'Instance 1', 'Instance 2', 'Instance 3', 'Outside']);
  await shot('instances');
  await row('Instance 2').locator('[data-cell="printable"]').click(); await calm();
  assert.deepEqual(await S('S.objects[0].instances.map((i) => i.printable)'), [true, false, true]);
  await page.locator('#view').focus(); await page.keyboard.press('Control+z'); await calm(); await page.keyboard.press('Control+z'); await calm();
  assert.equal(await S('S.objects[0].instances.length'), 1);
  step('rename in place, a number of copies, printable, undo');

  // filament, own settings
  await run("await (await load('core/presets.js')).addFilament();");
  await row('Box').locator('[data-cell="filament"]').click(); await page.locator('.vs-list-row').nth(1).click(); await calm();
  assert.equal(await S('S.objects[0].extruder'), 2);
  await row('Box').click(); await page.keyboard.press('1'); await calm();
  assert.equal(await S('S.objects[0].extruder'), 1);
  await page.locator('.vs-side-pages [data-line="enable_support"] input').click({ force: true }); await calm();
  assert.equal(await S('S.objects[0].config.enable_support'), '1');
  await row('Box').click({ button: 'right' }); await item('Copy Process Settings').click();
  await page.locator('#view').focus(); await page.keyboard.press('Escape'); await run("await (await load('core/actions-registry.js')).run('shape.sphere');");
  await row('Sphere').click({ button: 'right' }); await item('Paste Process Settings').click(); await calm();
  assert.equal(await S('S.objects[1].config.enable_support'), '1');
  await shot('settings');
  await row('Sphere').locator('.vs-icon-button').last().click(); await calm();
  assert.equal(await S('"enable_support" in S.objects[1].config'), false);
  step('filament in the list and by digit; own settings copied, pasted, taken away');

  // several rows, search, the menu on an empty place
  await row('Box').click(); await row('Sphere').click({ modifiers: ['Control'] });
  assert.equal(await S('S.selected.length'), 2);
  await row('Sphere').click({ button: 'right' }); await item('Export as STLs').waitFor(); await page.keyboard.press('Escape');
  await page.locator('#view').focus(); await page.keyboard.press('Control+f'); await page.keyboard.type('sph');
  assert.deepEqual(await page.locator('.vs-obj-found [role=option]').allTextContents(), ['Plate 1:Sphere']);
  assert.equal(await page.locator('.vs-obj-found b').textContent(), 'Sph');
  await page.keyboard.press('Enter'); await calm();
  assert.deepEqual(await S('S.selected.map((s) => s.object)'), [await S('S.objects[1].id')]);
  await row('Outside').click({ button: 'right' }); await item('Add Handy models').waitFor(); await page.keyboard.press('Escape');
  await row('Plate 1').click({ button: 'right' }); await item('Delete All').click(); await calm();
  assert.equal(await S('S.objects.length'), 0);
  step('several rows, search with Ctrl+F, menu of the plate');

  await run("await (await load('core/actions-registry.js')).run('handy.benchy');");
  const before = await S('S.objects[0].triangles');
  await run("await (await load('core/actions-registry.js')).run('object.simplify');"); await shot('simplify');
  await page.locator('#gizmo-panel .vs-im-number').fill('10'); await page.keyboard.press('Enter');
  await page.locator('#gizmo-panel button', { hasText: 'Apply' }).click(); await calm();
  assert.ok(Math.abs(await S('S.objects[0].triangles') / before - 0.1) < 0.01);
  assert.equal(await S('S.tool'), 'none');
  step('Simplify');

  // two plates: a menu, keys and fast clicks mean the row that was clicked last, although changing plates takes a moment
  await run("const A = await load('core/actions-registry.js'); await A.run('edit.deselect'); await A.run('plate.delete_all'); S.project.name = ''; await A.run('shape.cube'); await A.run('plate.add'); await A.run('shape.sphere');");
  const chosen = () => page.locator('.vs-obj-list .vs-tree-row[aria-selected=true] .vs-tree-label').allTextContents(), names = () => S('S.selected.map((s) => S.objects.find((o) => o.id === s.object).name)'), list = page.locator('.vs-obj-list');
  await row('Sphere').click(); await calm();
  await row('Cube').click({ button: 'right' }); await item('Change Filament').click(); await page.locator('.vs-menu').nth(1).locator('.vs-menu-item').nth(1).click(); await calm();
  assert.deepEqual(await S('S.objects.map((o) => o.extruder)'), [2, 1], 'the filament goes to the clicked object, not to the one chosen before');
  await page.evaluate(() => { const click = (text) => [...document.querySelectorAll('.vs-obj-list .vs-tree-row')].find((n) => n.innerText.includes(text)).querySelector('.vs-tree-label').click(); click('Sphere'); click('Cube'); click('Sphere'); }); await calm();
  assert.deepEqual([await names(), await chosen(), await S('S.plate')], [['Sphere'], ['Sphere'], 1], 'the last click counts');
  await run("await (await load('core/actions-registry.js')).run('plate.lock', { plate: 0 });");
  await row('Plate 1').click({ button: 'right' }); await item('Unlock').waitFor(); await item('Unlock').click(); await calm();
  await row('Sphere').click(); await calm(); await run("await (await load('core/actions.js')).moveBy(400, 0);");
  assert.deepEqual(await labels(), ['Plate 1', 'Cube', 'Plate 2', 'Outside', 'Sphere']);
  await list.focus(); await page.keyboard.press('Control+z'); await calm();
  assert.deepEqual(await labels(), ['Plate 1', 'Cube', 'Plate 2', 'Sphere', 'Outside']);
  step('two plates: the clicked row counts at once; Lock of the clicked plate; Outside');

  // keys of the list, the row "Instances"
  await row('Cube').click(); await calm(); await page.keyboard.press('+'); await calm(); await row('Cube').click(); await page.keyboard.press('+'); await calm();
  assert.equal(await S('S.objects[0].instances.length'), 3);
  await page.keyboard.press('-'); await calm(); assert.equal(await S('S.objects[0].instances.length'), 2);
  await row('Instances').click(); await calm();
  assert.deepEqual([await chosen(), await S('S.selected.length')], [['Instances'], 2], 'all copies, and the row stays');
  await page.keyboard.press('ArrowDown'); await calm(); await page.keyboard.press('Control+a'); await calm();
  assert.deepEqual(await chosen(), ['Instance 1', 'Instance 2']);
  await row('Instances').click(); await page.keyboard.press('Delete'); await calm();
  assert.deepEqual([await S('S.objects[0].instances.length'), await chosen()], [1, ['Cube']], 'one copy stays');
  await page.keyboard.press('Control+a'); await calm(); assert.deepEqual(await chosen(), ['Cube', 'Sphere'], 'the objects of all plates');
  await row('Cube').locator('[data-cell="printable"]').evaluate((n) => { n.click(); n.click(); }); await calm();
  assert.equal(await S('S.objects[0].instances[0].printable'), true, 'two clicks: as before');
  const undos = await S('S.es.undo'); await row('Cube').click(); await calm(); await page.keyboard.press('F2'); await page.keyboard.press('End'); await page.keyboard.type(' '); await page.keyboard.press('Enter'); await calm();
  assert.equal(await S('S.es.undo'), undos, 'the same name is no step');
  const search = page.locator('.vs-obj-search input'); await search.click(); await page.keyboard.press('Escape'); await search.click(); await page.locator('.vs-obj-found').waitFor(); await page.keyboard.press('Escape');
  step('keys of the list: + - Ctrl+A Delete; "Instances"; two fast clicks; search after Esc');

  // the menu key, a new name ended by a click elsewhere, a digit in the 3D view, many copies
  await row('Sphere').click(); await calm(); await page.keyboard.press('Shift+F10');
  assert.deepEqual([await item('Clone').isVisible(), (await page.locator('.vs-menu').boundingBox()).x], [true, 24], 'the menu of the chosen row, at its name');
  await page.keyboard.press('Escape');
  await row('Cube').click(); await calm(); await page.keyboard.press('F2'); await page.keyboard.type('Box');
  await row('Sphere').click({ delay: 150 }); await calm();
  assert.deepEqual([await labels(), await chosen()], [['Plate 1', 'Box', 'Plate 2', 'Sphere', 'Outside'], ['Sphere']], 'the name is kept and the click counts');
  await run("const A = await load('core/actions.js'), [o] = S.objects; await A.rename(o.id, 'Cube'); await A.setFilament([{ object: o.id, volume: o.volumes[0].id }], 2);");
  await row('Cube').click(); await calm(); await page.locator('#view').focus(); await page.keyboard.press('1'); await calm();
  assert.deepEqual(await S('[S.objects[0].extruder, S.objects[0].volumes[0].extruder]'), [1, 0], 'the filament of the object is that of its parts');
  await run("const A = await load('core/actions.js'); await A.setInstances(S.objects[0].id, 300);");
  assert.equal(await S('S.objects[0].instances.length'), 300);
  await run("await (await load('core/history.js')).undo();");
  step('menu key; a name ended by a click; a digit in the 3D view; 300 copies');

  // parts: settings, the last one, middle, mirror
  await run("const A = await load('core/actions.js'), O = await load('core/options.js'), id = S.objects[0].id; await A.setFilament([{ object: id }], 1); await A.addPart(id, 'modifier', 'Mod', 'cone'); await A.addPart(id, 'part', 'P2', 'cube'); await A.addPart(id, 'support_blocker', 'Bl', 'cube'); const mod = S.objects[0].volumes.find((v) => v.name === 'Mod').id; await O.applyToObject(id, { enable_support: '1' }); await O.applyToObject(id, { wall_loops: '4' }, mod);");
  const part = (name) => S(`S.objects[0].volumes.find((v) => v.name === '${name}')`), place = (name) => run(`const { view } = await load('canvas/viewport.js'), o = S.objects[0], b = view.boxOf([{ object: o.id, instance: o.instances[0].id, volume: o.volumes.find((v) => v.name === '${name}').id }]); return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, b.min.z].map(Math.round);`);
  await row('Mod').click({ button: 'right' }); await item('Copy Process Settings').click(); await row('P2').click({ button: 'right' }); await item('Paste Process Settings').click(); await calm();
  assert.deepEqual((await part('P2')).config, { wall_loops: '4' }, 'support is a setting of objects only');
  await row('Mod').click({ button: 'right' }); await item('Center').click(); await calm();
  assert.deepEqual(await place('Mod'), [128, 128, 0]);
  await row('Mod').click({ button: 'right' }); await item('Mirror').click(); await item('Along Z').click(); await calm();
  assert.deepEqual([(await part('Mod')).matrix[10], await place('Mod')], [-1, [128, 128, 0]], 'mirrored in its place');
  await row('Cube').click(); await row('P2').click(); await page.keyboard.press('Control+a'); await calm();
  assert.deepEqual(await chosen(), ['Cube', 'P2', 'Mod', 'Bl']);
  await page.keyboard.press('Delete'); await page.locator('.vs-ask', { hasText: 'Deleting the last solid part is not allowed.' }).waitFor(); await press('ok'); await calm();
  assert.deepEqual([await S('S.objects[0].volumes.length'), (await chosen()).length], [4, 4], 'nothing is lost, not even the choice');
  await run("await (await load('core/options.js')).applyToObject(S.objects[0].id, { wall_loops: '7', extruder: 1 }, S.objects[0].volumes.find((v) => v.name === 'Cube').id);");
  await row('P2').click(); await row('Mod').click({ modifiers: ['Control'] }); await row('Bl').click({ modifiers: ['Control'] }); await page.keyboard.press('Delete'); await calm();
  assert.deepEqual([await labels(), await chosen()], [['Plate 1', 'Cube', 'Plate 2', 'Sphere', 'Outside'], ['Cube']], 'its object is chosen');
  assert.deepEqual(await S('[S.objects[0].config, S.objects[0].volumes[0].config]'), [{ enable_support: '1', extruder: '1', wall_loops: '7' }, {}], 'the settings of the last part are shown at its object');
  await page.keyboard.press('Control+z'); await calm(); assert.equal(await S('S.objects[0].volumes.length'), 4, 'one step');
  await run("const A = await load('core/actions.js'), two = S.objects[1]; await A.addPart(two.id, 'modifier', 'Mod2', 'cube'); A.select(S.objects.map((o) => ({ object: o.id, instance: o.instances[0].id, volume: o.volumes.find((v) => v.type === 'modifier').id })));");
  await row('Mod2').click({ button: 'right' }); await item('Change type').click(); await item('Support Blocker').click(); await calm();
  assert.deepEqual(await S('S.objects.map((o) => o.volumes.filter((v) => v.type === "modifier").length)'), [0, 0], 'parts of two objects');
  step('parts: paste, center, mirror, the last solid one, settings of the one that stays, type in two objects');

  // a mesh with holes; Preview; while it slices
  const corners = [[0, 0, 0], [20, 0, 0], [20, 20, 0], [0, 20, 0], [0, 0, 20], [20, 0, 20], [20, 20, 20], [0, 20, 20]], open = [[0, 2, 1], [0, 3, 2], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]]; // a box without its lid
  const holes = `solid x\n${open.map((f) => `facet normal 0 0 0\nouter loop\n${f.map((i) => `vertex ${corners[i].join(' ')}`).join('\n')}\nendloop\nendfacet`).join('\n')}\nendsolid x\n`;
  await run(`await (await load('core/actions-registry.js')).run('plate.delete_all'); await (await load('core/files.js')).addFiles([new File([${JSON.stringify(holes)}], 'holes.stl')]);`);
  assert.ok(await S('S.objects.find((o) => o.name === "holes.stl").open_edges') > 0);
  await page.locator('.vs-obj-faulty').hover(); await page.locator('.vs-tooltip', { hasText: '4 non-manifold edges' }).waitFor(); await shot('holes');
  await page.locator('.vs-obj-faulty').click(); await calm();
  assert.equal(await S('S.objects.find((o) => o.name === "holes.stl").open_edges'), 0);
  await run("const A = await load('core/actions-registry.js'); await A.run('plate.delete_all'); await A.run('handy.benchy'); (await load('core/bus.js')).emit('goto', { tab: 'preview' });");
  await row('3DBenchy').click(); await calm();
  assert.deepEqual([await S('S.selKind'), await page.locator('.vs-side-pages .vs-tab').first().textContent()], ['object', 'Frequent'], 'the settings of the object in Preview too');
  await page.evaluate(async () => { (await import('/src/core/slicing.js')).slicePlate(); }); await page.waitForFunction(() => window.verslicer.state.phase === 'slicing');
  await row('3DBenchy').dblclick(); await page.keyboard.type('Boat'); await page.keyboard.press('Enter'); await page.keyboard.press('2');
  await page.locator('.vs-cv-notes', { hasText: 'Models cannot be changed while slicing' }).waitFor(); await calm();
  assert.deepEqual(await S('[S.objects.map((o) => o.name).includes("Boat"), Boolean(S.results[S.plate]), S.phase]'), [false, true, 'idle'], 'the slice went on');
  await run("(await load('core/bus.js')).emit('goto', { tab: 'prepare' }); await (await load('core/files.js')).newProject(); await (await load('core/actions-registry.js')).run('shape.cube');");
  step('the sign of a mesh with holes; the list in Preview and while it slices');

  await page.keyboard.press('Control+p');
  const pref = page.locator('.vs-dlg-prefs'); await pref.waitFor(); await shot('preferences');
  assert.deepEqual(await pref.locator('.vs-tab').allTextContents(), ['General', 'Control', 'Graphics', 'Online', 'Smart Print', 'Developer']);
  await pref.locator('[data-pref="use_inches"]').click(); await page.locator('.vs-list-row', { hasText: 'Imperial' }).click();
  await page.locator('[data-id="object-info"]', { hasText: ' in\n' }).waitFor();
  await pref.locator('.vs-tab', { hasText: 'Control' }).click();
  await pref.locator('[data-pref="auto_slice_after_change"]').click();
  assert.equal(await page.evaluate(() => localStorage.getItem('vs.pref.auto_slice_after_change')), 'true');
  await pref.locator('.vs-tab', { hasText: 'General' }).click();
  await pref.locator('[data-pref="language"]').click(); await page.locator('.vs-list-row', { hasText: '한국어' }).click(); await press('ok');
  await page.waitForFunction(() => document.documentElement.lang === 'ko' && window.verslicer?.state.objects.length === 1, null, { timeout: 60_000 }); await calm();
  assert.deepEqual([await page.locator('#tabs [data-tab="prepare"]').innerText(), await page.locator('.vs-dialog').count(), await S('S.project.dirty')].map((v) => v.trim?.() ?? v), ['준비 하기', 0, true], 'the job came along, without a question');
  await run("await (await load('core/actions-registry.js')).run('shape.cube');");
  assert.equal(await S('S.objects.at(-1).name'), '정육면체', 'the name of a shape in the language of the page');
  step('Preferences: units, automatic slicing, another language with the same job');
  assert.deepEqual(problems, []);
} finally { await browser.close(); await server.close(); }
