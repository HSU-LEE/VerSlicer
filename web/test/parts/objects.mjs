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
  step('Preferences: units, automatic slicing, another language with the same job');
  assert.deepEqual(problems, []);
} finally { await browser.close(); await server.close(); }
