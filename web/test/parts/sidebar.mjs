// The sidebar in a browser: cards, lists, filaments, colours, choosing printers, width and collapsing.
//   node test/parts/sidebar.mjs [picture-prefix]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), server = await serve(), browser = await chromium.launch(CHROMIUM), pictures = process.argv[2];
try {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR' }), page = await context.newPage(), errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const S = (fn) => page.evaluate(fn), at = (name) => page.locator(`[data-control="${name}"]`), idle = () => page.waitForFunction(() => window.verslicer.state.idle), step = (text) => console.log(`ok ${text}`);
  const press = async (name) => { await at(name).click(); await page.waitForTimeout(150); await idle(); }, row = (text) => page.locator('.vs-list-row', { hasText: text });
  const look = async (name) => { if (pictures) { await page.mouse.move(900, 600); await page.waitForTimeout(200); await page.screenshot({ path: `${pictures}-${name}.png` }); } };
  await page.goto(server.url);
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });

  // First visit: no printer yet, the setup wizard opens by itself (test/parts/pages); the list has its button
  await page.locator('.vs-dialog').waitFor(); await page.keyboard.press('Escape'); await page.locator('.vs-dialog').waitFor({ state: 'detached' });
  await at('printers').click();
  await page.locator('.vs-side-find input').fill('p1s');
  assert.equal(await page.locator('.vs-side-model').count(), 1);
  await page.locator('.vs-side-model').click();
  await page.locator('.vs-side-find input').fill('h2d');
  await page.locator('[data-model="Bambu Lab H2D"]').click();
  await page.locator('[data-button="confirm"]').click();
  await page.waitForFunction(() => window.verslicer.state.printerReady);
  await idle();
  assert.equal(await S(() => window.verslicer.state.printer.model), 'Bambu Lab H2D');
  assert.equal(await S(() => window.verslicer.state.es.filaments.length), 2);
  assert.equal(await page.locator('.vs-side-group:visible').count(), 2);
  await at('printer').click();
  assert.equal(await page.locator('.vs-list-row').count(), 4, 'two models and two commands');
  await row('Bambu Lab P1S').click(); await page.waitForTimeout(150); await idle();
  assert.equal(await S(() => window.verslicer.state.printer.preset), 'Bambu Lab P1S 0.4 nozzle');
  assert.equal(await page.locator('.vs-side-slot').count(), 1, 'a printer that was never used starts with one filament');
  step('printers are ticked, chosen, and come with their filaments');

  // The place of every part, as in the program at 1440 x 900
  const box = async (selector) => { const b = await page.locator(selector).first().boundingBox(); return [b.x, b.y, b.width, b.height].map(Math.round); };
  assert.deepEqual(await box('.vs-side-card-printer'), [12, 109, 218, 60]);
  assert.deepEqual(await box('.vs-side-card-nozzle'), [234, 109, 70, 60]);
  assert.deepEqual(await box('.vs-side-card-bed'), [308, 109, 70, 60]);
  assert.deepEqual(await box('[data-control="filament-0"]'), [37, 219, 318, 31]);
  assert.deepEqual(await box('.vs-side-process-title'), [0, 260, 390, 34]);
  assert.deepEqual(await box('.vs-side-sash'), [390, 70, 5, 830]);
  step('cards, rows and bars are where the program has them');

  await at('nozzle').click(); await row('0.6').click(); await page.waitForTimeout(150); await idle();
  assert.match(await S(() => window.verslicer.state.es.printer.name), /0\.6 nozzle/);
  await at('bed').click(); await row('텍스처 PEI').click(); await page.waitForTimeout(150); await idle();
  assert.equal(await S(() => window.verslicer.state.cfg.project.curr_bed_type), 'Textured PEI Plate');
  step('nozzle and plate');

  // Giving up in the question about changed settings: the lists show the printer that is still there
  const shows = (name, text) => at(name).textContent().then((now) => assert.equal(now.trim(), text));
  await S(async () => { const { commit, presetSource } = await import('/src/settings/commit.js'); await commit(presetSource('print'), 'wall_loops', '7'); }); await idle();
  await at('nozzle').click(); await row('0.4').click(); await page.locator('.vs-dlg-unsaved').waitFor(); await page.keyboard.press('Escape'); await page.waitForTimeout(150); await idle(); await shows('nozzle', '0.6');
  await at('printers').click(); await page.locator('[data-model="Bambu Lab P1S"]').click(); await page.locator('[data-model="Bambu Lab A1"]').click(); await page.locator('[data-button="confirm"]').click();
  await page.locator('.vs-dlg-unsaved').waitFor(); await page.keyboard.press('Escape'); await page.waitForTimeout(150); await idle(); await shows('printer', 'Bambu Lab P1S');
  await at('printer').click(); assert.ok(await row('Bambu Lab P1S').isVisible()); await page.keyboard.press('Escape');
  await at('preset-undo').click(); await page.waitForTimeout(150); await idle();
  step('a printer that was not changed in the end');

  await press('filament-add'); await press('filament-add');
  assert.deepEqual(await S(() => window.verslicer.state.es.colors.slice(1)), ['#FF8F4A', '#F4E2C1']);
  await at('filament-1').click(); await row('Bambu').first().hover(); await page.waitForTimeout(150);
  await page.locator('.vs-list-row', { hasText: 'Bambu ABS' }).click(); await page.waitForTimeout(150); await idle();
  assert.match(await S(() => window.verslicer.state.es.filaments[1]), /^Bambu ABS/);
  await look('filaments');
  await at('filament-menu-0').click(); await page.getByRole('menuitem', { name: '삭제' }).click(); await page.waitForTimeout(150); await idle();
  assert.deepEqual(await S(() => [window.verslicer.state.es.filaments[0].slice(0, 9), window.verslicer.state.es.colors.join()]), ['Bambu ABS', '#FF8F4A,#F4E2C1']);
  step('filaments: add, choose, delete in the middle');

  // Painted places, parts and support follow when a filament goes, or is merged with another one
  const paint = () => page.evaluate(async () => { const { state: S, engine } = window.verslicer, o = S.objects[0], v = o.volumes[0], used = []; for (const state of [1, 2, 3, 4]) if ((await engine.send('painted', { object: o.id, volume: v.id, kind: 'color', state })).positions?.length) used.push(state); return used; });
  await page.evaluate(async () => {
    const { run } = await import('/src/core/actions-registry.js'); await run('shape.cube');
    const { paint, setFilament, select } = await import('/src/core/actions.js'), { applyOptions } = await import('/src/core/options.js'), { state: S } = window.verslicer, o = S.objects[0], i = o.instances[0], v = o.volumes[0];
    const { addFilament } = await import('/src/core/presets.js'); await addFilament(); await addFilament();
    const top = Math.max(...i.max.slice(2)); await paint(new Map([[`${o.id}:${i.id}:${v.id}`, [{ face: 0, point: [0, 0, 0], eye: [0, 0, 500] }]]]), { kind: 'color', state: 4, radius: 3, shape: 'circle' });
    await applyOptions([{ scope: 'print', key: 'support_filament', to: 4 }]);
  }); await idle();
  const four = await S(() => window.verslicer.state.es.filaments.length);
  assert.equal(four, 4); assert.deepEqual(await paint(), [4]);
  await at('filament-menu-1').click(); await page.getByRole('menuitem', { name: '삭제' }).click(); await page.waitForTimeout(150); await idle();
  assert.deepEqual([await S(() => window.verslicer.state.es.filaments.length), await paint(), await S(() => window.verslicer.state.cfg.print.support_filament)], [3, [3], '3']);
  await at('filament-menu-2').click(); await page.getByRole('menuitem', { name: '병합' }).hover(); await page.waitForTimeout(400); await page.getByRole('menu').last().getByRole('menuitem').last().click(); await page.waitForTimeout(150); await idle();
  assert.deepEqual([await S(() => window.verslicer.state.es.filaments.length), await paint()], [2, [2]], 'merged with the second one');
  step('delete and merge with painted models');

  await at('filament-colour-1').click();
  await page.getByRole('button', { name: '제이드 화이트', exact: true }).or(page.locator('.vs-side-official button').nth(2)).first().click();
  await page.locator('[data-button="ok"]').click(); await page.waitForTimeout(150); await idle();
  assert.equal(await S(() => window.verslicer.state.es.colors[1]), '#FFFFFF');
  await at('flush').click();
  await page.locator('.vs-side-flushtable input:not([readonly])').first().fill('99');
  await page.locator('[data-button="ok"]').click(); await page.waitForTimeout(300); await idle();
  assert.equal(await S(() => window.verslicer.state.cfg.project.flush_volumes_matrix[1]), '330');
  // "Auto flush after changing...": all, colours alone, never; the button is orange while the volumes are the program's
  const table = () => S(() => window.verslicer.state.cfg.project.flush_volumes_matrix.join()), recolour = async (color) => { await page.evaluate((c) => import('/src/core/presets.js').then((m) => m.setFilamentColor(1, c)), color); await idle(); return table(); }, mode = async (v) => { await page.evaluate((x) => import('/src/core/prefs.js').then((m) => m.setPref('auto_calculate_flush', x)), v); await idle(); };
  const usual = await recolour('#000000'); await mode('disabled'); assert.equal(await recolour('#FF0000'), usual, 'left alone'); await mode('color change'); assert.notEqual(await recolour('#00FF00'), usual); await mode('all');
  await page.evaluate(() => import('/src/core/presets.js').then((m) => m.setFlush(window.verslicer.state.cfg.project.flush_volumes_matrix, ['1', '1']))); await idle(); await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-control=flush].vs-side-changed').count(), 0);
  await page.evaluate(() => import('/src/core/presets.js').then((m) => m.setFlush(window.verslicer.state.cfg.project.flush_volumes_matrix.map((v, i) => (i === 1 ? '400' : v)), ['1', '1']))); await idle(); await page.waitForTimeout(300);
  assert.equal(await page.locator('[data-control=flush].vs-side-changed').count(), 1);
  // Several colours stay when another filament changes, and there is room for 64
  await page.evaluate(() => import('/src/core/presets.js').then(async (m) => { await m.setFilamentColor(1, ['#FF0000', '#00FF00'], true); await m.setFilamentColor(0, '#FF8F4A'); await m.setFilamentCount(64); await m.setFilamentCount(2); })); await idle();
  assert.deepEqual(await S(() => [window.verslicer.state.es.multi_colors[1], window.verslicer.state.es.gradients[1], window.verslicer.state.es.printer.max_filaments]), [['#FF0000', '#00FF00'], true, 64]);
  await page.evaluate(() => import('/src/core/presets.js').then((m) => m.setFilamentColor(1, '#FFFFFF'))); await idle();
  step('official colours, flushing volumes');

  // "100%" beside "mm/s 또는 %": the number can be read
  await page.locator('.vs-side-pages .vs-tab').nth(2).click(); await page.waitForTimeout(100);
  assert.deepEqual(await S(() => [...document.querySelectorAll('.vs-side-pages .vs-set-page .vs-input input')].filter((n) => n.offsetParent && n.scrollWidth > n.clientWidth).map((n) => n.value)), []);
  await page.locator('.vs-side-pages .vs-tab').first().click();
  step('no number is cut off by its unit');

  await page.locator('.vs-side-sash').focus();
  await page.keyboard.press('ArrowRight');
  assert.equal((await box('#sidebar'))[2], 400);
  await page.locator('.vs-side-collapse').click();
  assert.equal(await page.locator('#sidebar').isVisible(), false);
  await page.evaluate(async () => (await import('/src/core/session.js')).saveNow()); // else up to the 10 s of "Auto backup" later
  await page.reload();
  await page.waitForFunction(() => window.verslicer?.state.printerReady, null, { timeout: 60_000 });
  await page.locator('[data-button="yes"]').click(); await page.waitForTimeout(300); await idle(); // the cube of before
  assert.equal(await page.locator('#sidebar').isVisible(), false, 'it stays closed');
  await page.locator('.vs-side-collapse').click();
  assert.deepEqual(await S(() => [window.verslicer.state.printer.preset, window.verslicer.state.es.colors.join(), window.verslicer.state.cfg.project.curr_bed_type]), ['Bambu Lab P1S 0.6 nozzle', '#FF8F4A,#FFFFFF', 'Textured PEI Plate']);
  step('width, collapsing, and everything comes back');

  await page.locator('[data-control="scope"]').click();
  assert.equal(await S(() => window.verslicer.state.scope), 'objects');
  await page.locator('[data-control="scope"]').click();
  assert.deepEqual(errors, []);
} finally { await browser.close(); await server.close(); }
