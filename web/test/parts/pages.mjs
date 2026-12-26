// Role J: Home as the first page, setup wizard, Preferences that do something, tips, updates, Preset Bundle, the sidebar's place.
// node test/parts/pages.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), server = await serve(0, { home: true }), browser = await chromium.launch(CHROMIUM), pictures = process.argv[2];
const errors = [];
const state = (page, read, arg) => page.evaluate(read, arg);
async function visit(options = {}, query = '') {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...options }), page = await context.newPage();
  page.setDefaultTimeout(20_000);
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => { if (!r.url().startsWith(server.url) && !/^(data|blob):/.test(r.url())) errors.push(`asked ${r.url()}`); });
  await page.goto(server.url + query);
  return page;
}
/** Waits for the engine and gives the page its helpers. printer: also chooses one. */
async function ready(page, printer = false) {
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  await page.evaluate(async (wanted) => {
    const load = (path) => import(`/src/${path}`), { state: S } = window.verslicer;
    window.T = { S, load, run: (await load('core/actions-registry.js')).run, calm: async () => { while (!S.idle) await new Promise((r) => setTimeout(r, 30)); }, setPref: (await load('core/prefs.js')).setPref };
    if (wanted) await (await load('core/presets.js')).choosePrinter('BBL', 'Bambu Lab P1S');
    await T.calm();
  }, printer);
}
const calm = (page) => page.evaluate(() => T.calm());
const step = async (name, action) => { try { await action(); console.log('ok', name); } catch (e) { console.log('FAILED', name, '\n ', e.message.split('\n').slice(0, 12).join('\n  ')); process.exitCode = 1; } };
const shot = (page, name) => pictures && page.screenshot({ path: `${pictures}/${name}.png` });


try {
  const page = await visit();
  await step('the first visit: Home, and the wizard over it before the engine has to be there', async () => {
    await page.locator('.vs-page-welcome').waitFor();
    assert.equal(await state(page, () => window.verslicer.state.tab), 'home');
    assert.equal(await page.locator('.vs-frame-splash').count(), 0);
    assert.equal(await page.locator('.vs-page-first .vs-dialog-close').isVisible(), false, 'as in the program, its window has no close box');
    await shot(page, 'pages-welcome');
    await page.locator('.vs-page-welcome .vs-button').click();
    await page.click('[data-button="next"]');
    await page.getByText('At least one printer must be selected.').waitFor();
    await page.keyboard.press('Escape');
    await page.click('[data-model="Bambu Lab P1S"]');
    await page.click('[data-model="Bambu Lab A1"]');
    await page.click('[data-button="next"]');
    await page.locator('.vs-side-browser').waitFor();
    const list = page.locator('.vs-side-column').first();
    assert.deepEqual((await list.locator('.vs-check').allTextContents()).sort(), ['All', 'Bambu Lab A1', 'Bambu Lab P1S']);
    await shot(page, 'pages-filaments');
    await page.click('[data-button="back"]');
    assert.deepEqual(await page.locator('[data-model][aria-pressed="true"]').evaluateAll((all) => all.map((n) => n.dataset.model).sort()), ['Bambu Lab A1', 'Bambu Lab P1S']);
    await page.click('[data-button="next"]');
    await page.locator('.vs-side-browser').waitFor();
    await page.click('[data-button="finish"]');
    await ready(page);
    assert.deepEqual(await state(page, () => [T.S.printerReady, Object.keys(T.S.installed).sort().join()]), [true, 'BBL/Bambu Lab A1,BBL/Bambu Lab P1S']);
    assert.equal(await page.locator('.vs-dialog').count(), 0);
  });
  await step('New Project goes to Prepare; the wizard comes back from the Help menu, with a close box', async () => {
    await page.click('.vs-page-card[data-action="file.new"]');
    await calm(page);
    assert.equal(await state(page, () => T.S.tab), 'prepare');
    await page.evaluate(() => { T.run('help.wizard'); });
    await page.click('.vs-page-setup .vs-dialog-close');
    assert.equal(await page.locator('.vs-page-setup').count(), 0);
  });
  await step('recent files: a saved project, a model when Preferences say so; Remove, Clear all', async () => {
    await page.evaluate(async () => { await T.run('shape.cube'); await T.calm(); await (await T.load('core/files.js')).saveProject(); await T.calm(); });
    await page.click('[data-tab="home"]');
    await page.waitForFunction(() => document.querySelector('.vs-page-file img')?.naturalWidth > 0);
    const add = () => page.evaluate(async () => { const { addFiles } = await T.load('core/files.js'), text = 'solid a\nfacet normal 0 0 1\nouter loop\nvertex 0 0 20\nvertex 20 0 20\nvertex 0 20 20\nendloop\nendfacet\nfacet normal 0 0 -1\nouter loop\nvertex 0 0 0\nvertex 0 20 0\nvertex 20 0 0\nendloop\nendfacet\nfacet normal 0 -1 0\nouter loop\nvertex 0 0 0\nvertex 20 0 0\nvertex 20 0 20\nendloop\nendfacet\nfacet normal 0 -1 0\nouter loop\nvertex 0 0 0\nvertex 20 0 20\nvertex 0 0 20\nendloop\nendfacet\nfacet normal -1 0 0\nouter loop\nvertex 0 0 0\nvertex 0 0 20\nvertex 0 20 20\nendloop\nendfacet\nfacet normal -1 0 0\nouter loop\nvertex 0 0 0\nvertex 0 20 20\nvertex 0 20 0\nendloop\nendfacet\nfacet normal 1 1 0\nouter loop\nvertex 20 0 0\nvertex 0 20 0\nvertex 0 20 20\nendloop\nendfacet\nfacet normal 1 1 0\nouter loop\nvertex 20 0 0\nvertex 0 20 20\nvertex 20 0 20\nendloop\nendfacet\nendsolid a\n'; await addFiles([new File([text], 'wedge.stl')]); await T.calm(); });
    await add();
    await page.click('[data-tab="home"]');
    assert.equal(await page.locator('.vs-page-file').count(), 1, 'models stay out at first');
    await page.evaluate(() => T.setPref('recent_models', true));
    await add();
    await page.click('[data-tab="home"]');
    await page.waitForFunction(() => document.querySelectorAll('.vs-page-file').length === 2);
    assert.equal(await page.locator('.vs-page-name').first().textContent(), 'wedge.stl', 'the newest first');
    await shot(page, 'pages-home');
    await page.locator('.vs-page-file').first().focus();
    await page.keyboard.press('Shift+F10');
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => document.querySelectorAll('.vs-page-file').length === 1);
    // an open project first asks about the changes
    await page.locator('.vs-page-file').click();
    await page.locator('.vs-ask [data-button="no"]').click();
    await page.waitForFunction(() => T.S.tab === 'prepare' && T.S.objects.length === 1);
    await calm(page);
  });
  await step('coming back: Home at once; a file is clicked before the engine is there', async () => {
    await page.waitForTimeout(100);
    await page.waitForFunction((at) => T.S.kept > at, await state(page, () => Date.now())); // until then the kept job is the one of before, with changes
    await page.reload({ waitUntil: 'commit' });
    await page.locator('.vs-page-file').click();
    assert.equal(await state(page, () => window.verslicer.state.tab), 'prepare', 'where the start picture tells how far it is');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 1, null, { timeout: 60_000 });
    await ready(page);
    await page.click('[data-tab="home"]');
    await page.click('.vs-page-clear');
    await page.waitForFunction(() => !document.querySelector('.vs-page-file'));
  });
  await step('an unsaved job: the question on Home, Yes leads to Prepare', async () => {
    await page.evaluate(async () => { T.run('tab.toggle'); await T.run('file.new'); await T.calm(); await T.run('shape.cube'); await T.calm(); });
    await page.waitForFunction(() => T.S.kept, null, { timeout: 15_000 });
    await page.reload();
    await page.locator('.vs-ask', { hasText: 'unsaved' }).waitFor();
    assert.equal(await state(page, () => window.verslicer.state.tab), 'home');
    await page.click('.vs-ask [data-button="yes"]');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 1, null, { timeout: 60_000 });
    assert.equal(await state(page, () => window.verslicer.state.tab), 'prepare');
    await ready(page);
  });
  await step('Preferences: default page, Bambu Cloud, frames of the 3D view, backup', async () => {
    await page.evaluate(() => { T.run('app.preferences'); });
    const row = (name) => page.locator('.vs-page-pref', { hasText: name }), tab = (name) => page.locator('.vs-page-preftabs').getByRole('tab', { name }).click();
    await tab('Graphics');
    await row('Show FPS overlay').locator('.vs-check').click();
    await row('FXAA post-processing').locator('.vs-check').click();
    await page.evaluate(async () => { const { view } = await T.load('canvas/viewport.js'), end = Date.now() + 2300; while (Date.now() < end) { view.request(); await new Promise(requestAnimationFrame); } });
    assert.match(await page.locator('.vs-cv-fps').textContent(), /^FPS: [1-9]/);
    await page.evaluate(() => T.setPref('opengl_fps_cap', '5'));
    const drawn = await page.evaluate(async () => { const { view } = await T.load('canvas/viewport.js'), { on } = await T.load('core/bus.js'); let n = 0; const off = on('view', () => { n++; }), end = Date.now() + 2000; while (Date.now() < end) { view.request(); await new Promise(requestAnimationFrame); } off(); return n; });
    assert.ok(drawn >= 5 && drawn <= 12, `${drawn} pictures in 2 s with a cap of 5`);
    await page.evaluate(() => { T.setPref('opengl_fps_cap', '0'); T.setPref('opengl_fxaa_enabled', false); T.setPref('opengl_show_fps_overlay', false); });
    await page.locator('.vs-cv-fps').waitFor({ state: 'detached' });
    await tab('Online');
    await row('Enable Bambu Cloud').locator('.vs-check').click();
    await tab('General');
    assert.equal(await row('Auto backup').locator('input[type="text"], input:not([type])').last().inputValue(), '10');
    await row('Auto backup').locator('.vs-check').click();
    await page.waitForFunction(async () => !(await (await T.load('store.js')).store.keys()).some((k) => String(k).startsWith('session')));
    await row('Default page').locator('[role="combobox"]').click();
    await page.locator('.vs-list-row', { hasText: 'Prepare' }).click();
    await page.keyboard.press('Escape');
    await page.click('[data-tab="home"]');
    assert.equal(await page.locator('.vs-page-cloud').isVisible(), false);
    page.once('dialog', (d) => d.accept());
    await page.reload();
    await ready(page);
    assert.equal(await state(page, () => T.S.tab), 'prepare');
    assert.equal(await page.locator('.vs-ask').count(), 0, 'nothing was kept without the backup');
  });
  await step('tips, updates, Preset Bundle', async () => {
    await page.evaluate(() => { T.run('help.tip'); });
    const number = () => page.locator('.vs-page-tipfoot > span').textContent();
    await page.locator('.vs-page-tip h2').waitFor();
    const [at, all] = (await number()).split('/').map(Number);
    await page.keyboard.press('Enter');
    await page.waitForFunction((n) => document.querySelector('.vs-page-tipfoot > span').textContent === n, `${(at % all) + 1}/${all}`);
    await page.keyboard.press('Escape');
    assert.equal(await page.locator('.vs-page-tips').count(), 0);
    await page.evaluate(() => { T.run('help.updates'); });
    await page.getByText('This is the newest version.').waitFor();
    await page.keyboard.press('Escape');
    await page.route(server.url, (r) => r.fulfill({ contentType: 'text/html', body: '<script type="module" src="./assets/index-other.js"></script>' }));
    await page.evaluate(() => { T.run('help.updates'); });
    await page.getByText('The site has a newer version.').waitFor();
    await page.keyboard.press('Escape');
    await page.unroute(server.url);
    await page.evaluate(async () => {
      const { zip } = await T.load('core/archive.js'), json = (o) => new TextEncoder().encode(JSON.stringify(o)), base = T.S.es.print;
      const bytes = zip([{ name: 'bundle_structure.json', bytes: json({ id: 'workshop', name: 'Workshop', version: '1.0.0' }) }, { name: 'process/Bundled 0.2.json', bytes: json({ type: 'process', name: 'Bundled 0.2', from: 'User', inherits: base, version: '1.0.0.0', print_settings_id: 'Bundled 0.2' }) }]);
      await (await T.load('core/own-presets.js')).importPresets([new File([bytes], 'workshop.orca_bundle')]);
      T.run('file.preset_bundle');
    });
    await page.locator('.vs-page-two [role="listitem"]').waitFor();
    assert.deepEqual(await page.locator('.vs-page-two [role="listitem"]').allTextContents(), ['Bundled 0.2Process']);
    await shot(page, 'pages-bundle');
    await page.locator('[data-bundle="workshop"]').focus();
    await page.keyboard.press('Delete');
    await page.click('.vs-ask [data-button="yes"]');
    await page.waitForFunction(() => !document.querySelector('[data-bundle]') && !T.S.presets.print.some((p) => p.name === 'Bundled 0.2'));
    await page.keyboard.press('Escape');
  });
  await step('the sidebar goes to the right, floats, comes back', async () => {
    const box = async () => { const b = await page.locator('#sidebar').boundingBox(); return [b.x, b.y, b.width].map(Math.round); };
    const pull = async (x, y) => { const b = await page.locator('.vs-side-printer .vs-title').boundingBox(); await page.mouse.move(b.x + 80, b.y + 15); await page.mouse.down(); await page.mouse.move(x, y, { steps: 5 }); await page.mouse.up(); };
    const home = await box();
    await pull(1435, 300);
    assert.equal((await box())[0] + home[2], 1440);
    assert.equal(await page.locator('.vs-side-printer .vs-title-text').getAttribute('aria-expanded'), 'true', 'pulling does not fold it');
    await pull(700, 300);
    assert.ok((await page.locator('#stage').boundingBox()).width === 1440 && (await box())[0] > 400, 'it floats');
    await page.reload();
    await ready(page);
    assert.ok((await box())[0] > 400, 'and stays there');
    await page.evaluate(() => T.run('view.reset_layout'));
    assert.deepEqual(await box(), home);
  });
  await page.context().close();

  await step('a link with a model opens Prepare, without Home and wizard in the way', async () => {
    const link = await visit({}, '?model=https://models.example/cube.stl');
    await link.getByText('models.example').first().waitFor();
    assert.equal(await state(link, () => window.verslicer.state.tab), 'prepare');
    await link.click('.vs-ask [data-button="no"]');
    await ready(link);
    assert.equal(await link.locator('.vs-page-setup').count(), 0);
    await link.context().close();
  });
  await step('a phone, dark, in Korean: wizard and Home fit, a long press opens the menu', async () => {
    const phone = await visit({ viewport: { width: 360, height: 740 }, isMobile: true, hasTouch: true, locale: 'ko-KR', colorScheme: 'dark' });
    const fits = async (where) => assert.ok(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), where);
    await phone.locator('.vs-page-welcome .vs-button').tap();
    await phone.locator('.vs-side-find input').fill('A1 mini');
    await fits('printers'); await shot(phone, 'pages-phone-printers');
    await phone.locator('[data-model="Bambu Lab A1 mini"]').tap();
    await phone.locator('[data-button="next"]').tap();
    await phone.locator('.vs-side-browser').waitFor();
    await fits('filaments'); await shot(phone, 'pages-phone-filaments');
    await phone.locator('[data-button="finish"]').tap();
    await ready(phone);
    await phone.evaluate(async () => { T.run('file.new'); await T.calm(); await T.run('shape.cube'); await T.calm(); await (await T.load('core/files.js')).saveProject(); await T.calm(); });
    await phone.locator('[data-tab="home"]').tap();
    await phone.waitForFunction(() => document.querySelector('.vs-page-file img')?.naturalWidth > 0);
    await fits('Home'); await shot(phone, 'pages-phone-home');
    for (const s of ['.vs-page-card', '.vs-page-file', '.vs-page-clear']) assert.ok((await phone.locator(s).first().boundingBox()).height >= 36, s);
    const at = await phone.locator('.vs-page-file').boundingBox(), touch = await phone.context().newCDPSession(phone), points = [{ x: at.x + 40, y: at.y + 40 }];
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: points });
    await phone.waitForTimeout(650);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await phone.locator('.vs-menu-item', { hasText: '제거' }).tap();
    await phone.waitForFunction(() => !document.querySelector('.vs-page-file'));
    assert.equal(await state(phone, () => T.S.tab), 'home', 'the press did not open the file');
    await phone.context().close();
  });
  assert.deepEqual(errors, []);
} catch (e) { console.log('FAILED', e.message); process.exitCode = 1; } finally { await browser.close(); await server.close(); }
