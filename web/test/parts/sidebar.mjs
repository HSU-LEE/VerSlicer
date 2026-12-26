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

  // First visit: no printer yet, the list opens by itself, also from its button
  await page.locator('.vs-dialog [data-button="cancel"]').click();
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

  await at('filament-colour-1').click();
  await page.getByRole('button', { name: '제이드 화이트', exact: true }).or(page.locator('.vs-side-official button').nth(2)).first().click();
  await page.locator('[data-button="ok"]').click(); await page.waitForTimeout(150); await idle();
  assert.equal(await S(() => window.verslicer.state.es.colors[1]), '#FFFFFF');
  await at('flush').click();
  await page.locator('.vs-side-flushtable input:not([readonly])').first().fill('99');
  await page.locator('[data-button="ok"]').click(); await page.waitForTimeout(300); await idle();
  assert.equal(await S(() => window.verslicer.state.cfg.project.flush_volumes_matrix[1]), '330');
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
  await page.reload();
  await page.waitForFunction(() => window.verslicer?.state.printerReady, null, { timeout: 60_000 });
  await idle();
  assert.equal(await page.locator('#sidebar').isVisible(), false, 'it stays closed');
  await page.locator('.vs-side-collapse').click();
  assert.deepEqual(await S(() => [window.verslicer.state.printer.preset, window.verslicer.state.es.colors.join(), window.verslicer.state.cfg.project.curr_bed_type]), ['Bambu Lab P1S 0.6 nozzle', '#FF8F4A,#FFFFFF', 'Textured PEI Plate']);
  step('width, collapsing, and everything comes back');

  await page.locator('[data-control="scope"]').click();
  assert.equal(await S(() => window.verslicer.state.scope), 'objects');
  await page.locator('[data-control="scope"]').click();
  assert.deepEqual(errors, []);
} finally { await browser.close(); await server.close(); }
