// Presets of the visitor: printers and filaments of their own, inside the project, exported, imported, in bundles, and the bed's files.
//   node test/parts/own-presets.mjs      about 80 s
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), server = await serve(), browser = await chromium.launch(CHROMIUM), step = (text) => console.log(`ok ${text}`);
try {
  const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })).newPage(), problems = [];
  page.setDefaultTimeout(15_000); page.on('pageerror', (e) => problems.push(e.message));
  page.on('filechooser', () => {}); // Playwright listens from now on: begun with a click, it can be later than the browser
  const S = (code) => page.evaluate(`((S) => (${code}))(window.verslicer.state)`), idle = async () => { await page.waitForTimeout(100); await page.waitForFunction(() => window.verslicer.state.idle, null, { timeout: 60_000 }); };
  const load = (file, code) => page.evaluate(([f, c]) => import(`/src/${f}`).then((m) => new Function('m', 'S', `return (async () => { ${c} })()`)(m, window.verslicer.state)), [file, code]);
  const start = async () => { await page.goto(server.url); await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 }); };
  const button = (id) => page.locator(`.vs-dialog-layer:last-child [data-button="${id}"]`).click(), at = (name) => page.locator(`[data-control="${name}"]`), row = (text) => page.locator('.vs-list-row', { hasText: text }).first(), menu = (id) => load('core/actions-registry.js', `m.run('${id}')`);
  const text = () => page.locator('.vs-dialog-layer:last-child .vs-ask-text').textContent(), saved = async (go) => { const [d] = await Promise.all([page.waitForEvent('download'), go()]); return { name: d.suggestedFilename(), buffer: fs.readFileSync(await d.path()), mimeType: 'application/octet-stream' }; };
  const give = async (go, ...files) => { const [chooser] = await Promise.all([page.waitForEvent('filechooser'), go()]); await chooser.setFiles(files); };
  await start();
  await load('core/presets.js', "m.install({ 'BBL/Bambu Lab P1S': ['0.4'], 'BBL/Bambu Lab A1 mini': ['0.4'] }); await m.choosePrinter('BBL', 'Bambu Lab P1S')"); await idle();
  await page.keyboard.press('Escape');

  // Create Printer, from the list, as somebody who does not find the printer
  await at('printer').click(); await row('Create printer').click();
  const making = page.locator('.vs-dlg-making'), ticks = page.locator('.vs-dlg-make-ticks');
  await making.locator('[data-button=ok]').click(); assert.match(await text(), /have not selected the vendor/); await button('ok');
  await making.getByText("Can't find my printer model").click(); await making.getByLabel('Input Custom Vendor').fill('My@'); await making.getByLabel('Input Custom Model').fill('One');
  assert.equal(await making.getByLabel('Input Custom Vendor').inputValue(), 'My', 'signs that cannot be in a name are not taken');
  await making.getByLabel('Printable Space x').fill('220'); await making.locator('[data-button=ok]').click();
  await making.locator('.vs-combo').first().click(); await row('BBL').click(); await ticks.first().locator('.vs-check').first().waitFor(); assert.equal(await ticks.first().locator('.vs-check').count(), 10, 'the templates');
  await making.locator('[data-button=create]').click(); assert.match(await text(), /at least one filament preset/); await button('ok');
  await making.getByText('Create Based on Current Printer').last().click(); await ticks.first().getByText('Bambu PLA Basic @BBL A1M', { exact: true }).or(ticks.first().getByText(/^Bambu PLA Basic/).first()).first().click();
  await ticks.nth(1).getByText(/0.20mm Standard/).first().click(); await making.locator('[data-button=create]').click();
  await page.locator('.vs-dlg-created').waitFor(); assert.match(await page.locator('.vs-dlg-created').textContent(), /Printer Created/); await button('cancel'); await idle();
  assert.deepEqual(await S('[S.printer.preset, S.es.printer.name, S.es.printer.area[2], S.es.filaments.length]'), ['My One 0.4 nozzle', 'My One 0.4 nozzle', [220, 200], 1]);
  await at('printer').click(); assert.ok(await row('My One 0.4 nozzle').isVisible()); await page.keyboard.press('Escape');
  step('a printer of their own');

  // One that the program has: it offers to go there
  await at('printer').click(); await row('Create printer').click(); await making.getByText('Create Nozzle for Existing Printer').click(); await making.locator('.vs-combo:visible').first().click(); await row('Bambu Lab P1S').click();
  await making.locator('[data-button=ok]').click(); assert.match(await text(), /system preset does not allow creation/); await button('yes'); await idle();
  assert.equal(await S('S.es.printer.name'), 'Bambu Lab P1S 0.4 nozzle');
  // … and another nozzle for it stands in the nozzle list of that printer
  await at('printer').click(); await row('Create printer').click(); await making.getByText('Create Nozzle for Existing Printer').click(); await making.locator('.vs-combo:visible').first().click(); await row('Bambu Lab P1S').click();
  await making.locator('.vs-combo:visible').nth(1).click(); await row('0.5 mm').click(); await making.locator('[data-button=ok]').click(); await making.locator('.vs-combo').first().click(); await row('BBL').click();
  await ticks.first().getByText('Generic PLA template').click(); await ticks.nth(1).getByText('process template').click(); await making.locator('[data-button=create]').click(); await page.locator('.vs-dlg-created').waitFor(); await button('cancel'); await idle();
  assert.deepEqual(await S('[S.es.printer.name, S.es.printer.nozzles, S.cfg.print.layer_height]'), ['Bambu Lab P1S 0.5 nozzle', [0.5], '0.25']);
  await at('nozzle').click(); await row('0.4').click(); await idle(); assert.equal(await S('S.es.printer.name'), 'Bambu Lab P1S 0.4 nozzle');
  await at('nozzle').click(); await row('0.5').click(); await idle(); assert.equal(await S('S.es.printer.name'), 'Bambu Lab P1S 0.5 nozzle');
  await at('nozzle').click(); await row('0.4').click(); await idle();
  step('another nozzle for a printer of the program');

  // Create Filament from the window of the filaments; then edit it, add a printer, delete a preset, delete it whole
  await at('filaments').click(); await page.locator('[data-tab=custom]').click(); await page.locator('.vs-side-custom > .vs-button').click(); const spool = page.locator('.vs-dlg-spool'), list = (n) => spool.locator('.vs-combo:visible').nth(n);
  await spool.waitFor(); await list(0).click(); await row('eSUN').click(); await list(1).click(); await page.locator('.vs-list-row').getByText('PLA', { exact: true }).click(); await idle();
  await spool.getByLabel('Serial').fill('Test'); await list(2).click(); await page.locator('.vs-list-row').getByText('Generic PLA', { exact: true }).click(); await ticks.getByText('Bambu Lab P1S 0.4 nozzle').click(); await button('create');
  await page.locator('.vs-dlg-created').waitFor(); await button('ok'); await idle();
  assert.deepEqual(await S("S.presets.filament.filter((p) => /^eSUN PLA Test/.test(p.name)).map((p) => [p.name, p.vendor, p.compatible_printers])"), [['eSUN PLA Test @Bambu Lab P1S 0.4 nozzle', 'eSUN', ['Bambu Lab P1S 0.4 nozzle']]]);
  await at('filaments').click(); await page.locator('[data-tab=custom]').click(); await page.locator('.vs-side-own', { hasText: 'eSUN PLA Test' }).locator('button').click(); await page.locator('.vs-dlg-own-add .vs-button').click();
  await page.locator('.vs-dlg-make-add .vs-combo').first().click(); await row('Bambu Lab A1 mini').click(); await button('ok'); await page.locator('.vs-dlg-make-add').waitFor({ state: 'detached' }); assert.equal(await page.locator('.vs-dlg-own-preset').count(), 2);
  await page.locator('.vs-dlg-own-preset', { hasText: 'A1 mini' }).getByText('Delete Preset').click(); await button('yes'); await idle(); assert.equal(await page.locator('.vs-dlg-own-preset').count(), 1);
  await page.locator('.vs-dlg-own-preset').getByText('Edit Preset').click(); await page.locator('.vs-dlg-settings').waitFor(); await idle(); assert.equal(await S('S.es.filament'), 'eSUN PLA Test @Bambu Lab P1S 0.4 nozzle'); await page.keyboard.press('Escape');
  await page.locator('.vs-dlg-own-tree').waitFor(); await button('ok');
  step('a filament of their own: made, for another printer, edited');

  // Export and import: the same names ask, a bundle keeps to itself
  const pick = async (kind, name) => { await menu('export.configs'); await page.locator('.vs-dlg-export').waitFor(); await page.locator('.vs-dlg-export').getByText(kind).click(); await ticks.getByText(name).click(); const file = await saved(() => button('ok')); await button('ok'); return file; };
  const spools = await pick('Filament presets(.zip)', 'eSUN PLA Test'), bundle = await pick('Printer config bundle(.orca_printer)', 'My One 0.4 nozzle');
  assert.deepEqual([spools.name, bundle.name], ['Filament presets.zip', 'My One 0.4 nozzle.orca_printer']);
  await give(() => menu('file.import_configs'), spools); assert.match(await text(), /same name: eSUN PLA Test/); await button('no'); assert.match(await text(), /There are 0 configs imported/); await button('ok'); await idle();
  await give(() => menu('file.import_configs'), bundle); assert.match(await text(), /There are 3 configs imported/); await button('ok'); await idle();
  await at('printer').click(); await row('offline_My One').hover(); await page.waitForTimeout(300); await page.locator('.vs-list-row').getByText('My One 0.4 nozzle').last().click(); await idle();
  assert.match(await S('S.es.printer.name'), /^_local\//);
  await give(() => menu('file.import_configs'), { name: 'broken.zip', mimeType: 'application/zip', buffer: Buffer.from('nothing') }); assert.match(await text(), /broken\.zip/); await button('ok');
  step('files of presets and a bundle');

  // Everything is there after a reload, also the bundle; then it goes
  await start(); await idle();
  assert.match(await S('S.es.printer.name'), /^_local\//, 'the printer of the bundle');
  await load('core/own-presets.js', 'const [b] = await m.readBundles(); await m.removeBundle(b.id)'); await idle();
  assert.equal(await S("S.presets.printer.some((p) => p.bundle)"), false);
  await at('printer').click(); await row('My One 0.4 nozzle').click(); await idle(); assert.equal(await S('S.es.printer.name'), 'My One 0.4 nozzle');
  await at('printer').click(); await row('Bambu Lab P1S').click(); await idle();
  step('kept over a reload');

  // Inside the project, and without a parent
  await load('core/actions-registry.js', "await m.run('shape.cube')"); await idle();
  await load('settings/commit.js', "await m.commit(m.presetSource('print'), 'wall_loops', '5')"); await idle();
  await at('preset-save').click(); await page.locator('.vs-dlg-save input[type=text]').fill('In here'); await page.locator('.vs-dlg-save').getByText('Preset Inside Project').click(); await button('ok'); await idle();
  assert.deepEqual(await S("S.presets.print.filter((p) => p.project).map((p) => p.name)"), ['In here']);
  await at('preset-print').click(); assert.ok(await page.getByText('Project-inside presets').isVisible()); await page.keyboard.press('Escape');
  await load('core/session.js', 'await m.saveNow()'); await start(); await button('yes'); await idle();
  assert.deepEqual(await S("[S.es.print, S.cfg.print.wall_loops, S.presets.print.find((p) => p.name === 'In here')?.project]"), ['In here', '5', true], 'it comes back with the job');
  await load('settings/pages.js', "m.setMode('develop')"); await at('preset-save').click(); await page.locator('.vs-dlg-save input[type=text]').fill('Alone'); await page.locator('.vs-dlg-save').getByText('User Preset').click(); await page.locator('.vs-dlg-save').getByText('Detach from parent').click(); await button('ok'); await idle();
  assert.deepEqual(await S("S.presets.print.filter((p) => p.name === 'Alone').map((p) => [p.inherits, p.project])"), [['', false]]);
  await load('core/files.js', 'await m.newProject()'); await idle();
  assert.equal(await S("S.presets.print.some((p) => p.project)"), false, 'a new project has none of the old one');
  step('a preset inside the project, one without a parent');

  // Picture and model of the bed
  await load('settings/window.js', "m.openWindow('printer')"); await page.locator('.vs-set-line[data-line=printable_area] .vs-button').click();
  const loader = (title) => () => page.locator('.vs-dlg-bed-files', { hasText: title }).getByText('Load...').click();
  await give(loader('Texture'), { name: 'my bed.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h10v10z"/></svg>') });
  await page.locator('.vs-dlg-bed-file', { hasText: 'my bed' }).waitFor(); await button('ok'); await idle();
  assert.match(await S('S.cfg.printer.bed_custom_texture'), /my bed\.svg$/);
  step('a picture for the bed');
  assert.deepEqual(problems, []);
} catch (e) { await browser.contexts()[0]?.pages()[0]?.screenshot({ path: process.env.SHOT ?? 'test/shots/failed-own-presets.png' }).catch(() => {}); throw e; } finally { await browser.close(); await server.close(); }
