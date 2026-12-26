// Role C: title bar, menus, tabs, Slice and Print, keys, start picture, the simple pages, phone. node test/parts/frame.mjs [folder for pictures]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { CHROMIUM, serve } from '../server.mjs';

const { chromium } = createRequire(import.meta.url)('playwright'), server = await serve(), browser = await chromium.launch(CHROMIUM), pictures = process.argv[2];
const errors = [];
async function open(options = {}, { mac = false, hold = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'en-US', ...options });
  if (mac) await context.addInitScript(() => Object.defineProperty(navigator, 'platform', { get: () => 'MacIntel' }));
  const page = await context.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  if (hold) await page.route(/verslicer\.wasm/, (route) => (hold === 'fail' ? route.abort() : undefined));
  await page.goto(server.url);
  if (hold) return page;
  await page.waitForFunction(() => window.verslicer?.state.engineReady, null, { timeout: 60_000 });
  await page.evaluate(async () => {
    const load = (path) => import(`/src/${path}`), { state: S } = window.verslicer;
    window.T = { S, run: (await load('core/actions-registry.js')).run, load, calm: async () => { while (!S.idle) await new Promise((r) => setTimeout(r, 30)); }, printer: async (vendor, model) => { await (await load('core/presets.js')).choosePrinter(vendor, model); await T.calm(); } };
    await T.printer('BBL', 'Bambu Lab P1S');
  });
  return page;
}
const step = async (name, action) => { try { await action(); console.log('ok', name); } catch (e) { console.log('FAILED', name, '\n ', e.message.split('\n').slice(0, 6).join('\n  ')); process.exitCode = 1; } };
const box = (page, selector) => page.locator(selector).first().evaluate((n) => { const r = n.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
const words = (page, selector) => page.locator(selector).allTextContents();
const tab = (page) => page.evaluate(() => T.S.tab);
/** Counts the files a page hands over instead of saving them. */
const watchFiles = (page) => page.evaluate(() => { window.files = []; const click = HTMLAnchorElement.prototype.click; HTMLAnchorElement.prototype.click = function () { if (this.download) window.files.push(this.download); else click.call(this); }; });
const files = async (page) => { await page.waitForTimeout(800); return page.evaluate(() => window.files.splice(0)); };
const shot = (page, name) => pictures && page.screenshot({ path: `${pictures}/${name}.png` });

try {
  const page = await open();
  await step('measures of the program in English', async () => {
    assert.deepEqual([await box(page, '#topbar'), await box(page, '#tabs')], [[0, 0, 1440, 34], [0, 34, 1440, 39]]);
    assert.deepEqual([await box(page, '[data-tab="home"]'), await box(page, '#tabs [data-tab="prepare"]')], [[0, 34, 45, 39], [45, 34, 149, 39]]);
    assert.deepEqual((await box(page, '[data-tool="file"]')).filter((_, i) => i !== 2), [10, 5, 24]);
    const [left, , width] = await box(page, '.vs-frame-pair-print .vs-frame-do');
    assert.equal(left + width, 1402);
    assert.deepEqual((await box(page, '.vs-frame-pair-print .vs-frame-chevron')).slice(1), [41, 24, 24]);
  });
  await step('menus open, close and go on by keyboard', async () => {
    await page.click('[data-tool="file"]');
    assert.deepEqual((await words(page, '.vs-menu-text')).slice(0, 5), ['New Project', 'Open Project...', 'Recent files', 'Save Project', 'Save Project as...']);
    await page.click('[data-tool="file"]');
    assert.equal(await page.locator('.vs-menu').count(), 0, 'the second click closes it');
    await page.focus('[data-tool="file"]');
    await page.keyboard.press('Enter');
    await page.keyboard.press('ArrowRight'); // New Project has no submenu: on to the next menu
    assert.equal((await words(page, '.vs-menu-text'))[0], 'Edit');
    await page.keyboard.press('Escape');
  });
  await step('Slice is grey without a model; Preview slices by itself', async () => {
    assert.equal(await page.locator('[data-action="slice.plate"]').isDisabled(), true);
    await page.evaluate(async () => { await T.run('shape.cube'); await T.calm(); });
    assert.equal(await page.locator('[data-action="slice.plate"]').isDisabled(), false);
    assert.equal(await page.title(), '*Untitled - VerSlicer');
    await page.click('#tabs [data-tab="preview"]');
    await page.evaluate(() => T.calm());
    assert.ok(await page.evaluate(() => T.S.results[0] && !T.S.results[0].stale), 'no result');
    assert.equal(await page.locator('[data-action="slice.plate"]').isDisabled(), true, 'nothing left to slice');
    assert.equal(await page.locator('[data-action="print.connect"]').isDisabled(), false);
    assert.equal(await page.locator('[data-tool="undo"]').isDisabled(), true, 'undo is only on Prepare');
    await shot(page, 'frame-sliced');
  });
  await step('the lists only change the buttons', async () => {
    await page.click('.vs-frame-pair-print .vs-frame-chevron');
    assert.deepEqual(await words(page, '.vs-frame-list button'), ['Print with Bambu Connect', 'Print plate', 'Print all', 'Send', 'Send all', 'Send to Multi-device', 'Export plate sliced file', 'Export all sliced file', 'Export G-code file']);
    await page.click('[data-choose="print.export_gcode"]');
    const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="print.export_gcode"]')]);
    assert.match(file.suggestedFilename(), /\.gcode$/);
    await page.click('.vs-frame-pair-print .vs-frame-chevron');
    await page.click('[data-choose="print.connect"]');
    const [sliced] = await Promise.all([page.waitForEvent('download'), page.click('[data-action="print.connect"]')]);
    assert.match(sliced.suggestedFilename(), /\.gcode\.3mf$/);
    await page.getByRole('dialog', { name: 'Print with Bambu Connect' }).waitFor();
    await page.keyboard.press('Escape');
    await page.click('.vs-frame-pair-print .vs-frame-chevron');
    await page.click('[data-choose="print.plate"]');
    await page.click('[data-action="print.plate"]');
    await page.getByRole('heading', { name: "Your browser can't reach the printer" }).waitFor();
    await shot(page, 'frame-limit');
    await page.keyboard.press('Escape');
  });
  await step('keys: the browser does not reload, letters stay in text fields', async () => {
    await page.click('#tabs [data-tab="prepare"]');
    await page.evaluate(() => { window.stays = true; });
    await page.keyboard.press('Control+r');
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.stays), true);
    await page.click('#tabs [data-tab="device"]');
    await page.keyboard.press('?');
    await page.getByRole('dialog', { name: 'Keyboard Shortcuts' }).waitFor();
    assert.equal(await page.locator('.vs-page-shortcuts [role="tab"]').count(), 5);
    await page.keyboard.press('Escape');
    await page.evaluate(() => { document.body.append(Object.assign(document.createElement('input'), { id: 'probe' })); document.getElementById('probe').focus(); });
    await page.keyboard.press('?');
    assert.equal(await page.locator('.vs-dialog').count(), 0);
    await page.evaluate(() => document.getElementById('probe').remove());
  });
  await step('Undo and Redo by key from anywhere but text fields', async () => {
    await page.click('#tabs [data-tab="prepare"]');
    const loops = page.locator('.vs-side-pages .vs-set-line[data-line="wall_loops"] input'), walls = () => page.evaluate(async () => { await new Promise((r) => setTimeout(r, 80)); await T.calm(); return T.S.cfg.print.wall_loops; });
    await page.locator('.vs-side-pages .vs-tab', { hasText: 'Strength' }).click();
    const models = () => page.evaluate(async () => { await new Promise((r) => setTimeout(r, 80)); await T.calm(); return T.S.objects.length; }), thin = page.locator('.vs-side-pages .vs-set-line[data-line="detect_thin_wall"] :is(.vs-check, input)').first();
    await page.evaluate(async () => { await T.run('shape.sphere'); await T.calm(); });
    const many = await models();
    await thin.click(); // the focus is in the sidebar; settings have no steps of their own, as in the program
    await page.keyboard.press('Control+z'); assert.equal(await models(), many - 1);
    await page.keyboard.press('Control+y'); assert.equal(await models(), many);
    await page.keyboard.press('Control+z'); assert.equal(await models(), many - 1);
    assert.equal(await page.evaluate(() => T.S.cfg.print.detect_thin_wall), '1');
    await thin.click();
    await loops.fill('5'); await page.keyboard.press('Enter'); assert.equal(await walls(), '5');
    await page.keyboard.press('Control+z'); assert.equal(await walls(), '5', 'the text field has an undo of its own');
    await page.keyboard.press('Tab'); assert.equal(await walls(), '2', 'what the field says counts when it is left');
  });
  await step('keys: nothing of the browser behind a dialog or a menu', async () => {
    await page.evaluate(() => { window.left = []; document.addEventListener('keydown', (e) => setTimeout(() => { if (/^[a-z]$/.test(e.key) && !e.defaultPrevented) window.left.push(e.key); }), true); });
    await page.evaluate(() => { T.run('help.about'); });
    for (const key of ['s', 'p', 'o', 'r']) await page.keyboard.press(`Control+${key}`);
    assert.equal(await page.locator('.vs-dialog').count(), 1);
    await page.keyboard.press('Escape');
    await page.click('[data-tool="file"]');
    await page.keyboard.press('Control+s'); await page.keyboard.press('Control+p');
    await page.keyboard.press('Escape');
    await page.waitForTimeout(50);
    assert.deepEqual(await page.evaluate(() => window.left), []);
  });
  await step('one file for a double click and for a key held down', async () => {
    await page.click('#tabs [data-tab="preview"]');
    await page.evaluate(() => T.calm());
    await watchFiles(page);
    await page.locator('.vs-frame-pair-print .vs-frame-chevron').click(); await page.click('[data-choose="print.connect"]');
    await page.dblclick('[data-action="print.connect"]');
    assert.equal((await files(page)).length, 1);
    assert.equal(await page.locator('.vs-dialog').count(), 1);
    await page.keyboard.press('Escape');
    await page.keyboard.down('Control'); for (let i = 0; i < 5; i++) await page.keyboard.down('g'); await page.keyboard.up('g'); await page.keyboard.up('Control');
    assert.equal((await files(page)).length, 1);
    await page.click('#tabs [data-tab="prepare"]');
    await page.dblclick('[data-tool="save"]');
    assert.equal((await files(page)).length, 1);
  });
  await step('Home: pictures of the files, their number, nothing is opened while it slices', async () => {
    await page.click('#tabs [data-tab="home"]');
    await page.waitForFunction(() => document.querySelector('.vs-page-file img')?.naturalWidth > 0, null, { timeout: 5000 });
    await page.evaluate(async () => { T.S.phase = 'slicing'; (await T.load('core/bus.js')).emit('state'); });
    for (const what of ['.vs-page-card >> nth=0', '.vs-page-card >> nth=1', '.vs-page-file']) { // as the program: a box, no grey
      await page.click(what);
      assert.match(await page.locator('.vs-ask').textContent(), /not allowed during the slicing process/);
      await page.keyboard.press('Escape');
    }
    await page.evaluate(async () => { T.S.phase = 'idle'; (await T.load('core/bus.js')).emit('state'); (await T.load('core/prefs.js')).setPref('max_recent_count', '0'); });
    assert.deepEqual([await page.locator('.vs-page-file').count(), await page.locator('.vs-page-clear').isVisible()], [0, false]);
    await page.evaluate(async () => (await T.load('core/prefs.js')).resetPrefs(['max_recent_count']));
  });
  await step('Preferences: every control has a name, a greyed row says why', async () => {
    await page.evaluate(() => { T.run('app.preferences'); });
    for (const name of ['General', 'Control', 'Graphics', 'Online', 'Developer']) {
      await page.locator('.vs-page-preftabs').getByRole('tab', { name }).click();
      const nameless = await page.locator('.vs-page-pref').evaluateAll((all) => all.filter((r) => [...r.querySelectorAll('input, button:not([aria-hidden])')].some((n) => !n.getAttribute('aria-label') && !n.textContent)).map((r) => r.firstChild.textContent));
      assert.deepEqual(nameless, [], name);
    }
    await page.locator('.vs-page-preftabs').getByRole('tab', { name: 'General' }).click();
    await page.locator('.vs-page-pref.vs-off', { hasText: 'Use window buttons on left side' }).click();
    assert.match(await page.locator('.vs-tooltip').textContent(), /works only in the VerSlicer app/);
    await page.keyboard.press('Escape');
    await page.click('#tabs [data-tab="device"]');
  });
  await step('pages of the other tabs', async () => {
    await page.click('#page-device .vs-page-noprinter');
    assert.equal(await page.getByRole('button', { name: 'Bind with Pin Code' }).count(), 1);
    await page.keyboard.press('Escape');
    for (const [id, text] of [['multi', 'Please select the devices you would like to manage here (up to 6 devices)'], ['calibration', 'When do you need Flow Dynamics Calibration'], ['home', 'Recently opened']]) { await page.click(`#tabs [data-tab="${id}"]`); await page.getByText(text).waitFor(); }
    await page.click('#tabs [data-tab="calibration"]');
    await page.getByRole('button', { name: 'Manual Calibration' }).click();
    await page.getByRole('button', { name: 'Open the Calibration menu' }).click();
    await page.locator('.vs-menu').getByText('Temperature').waitFor();
    assert.equal(await tab(page), 'prepare');
    await page.keyboard.press('Escape');
  });
  await step('a printer of another brand', async () => {
    await page.click('#tabs [data-tab="calibration"]');
    await page.evaluate(() => { const p = T.S.printers.find((x) => x.vendor === 'Prusa'); return T.printer(p.vendor, p.model); });
    assert.equal(await tab(page), 'prepare', 'its page is gone');
    assert.equal(await page.locator('#tabs [role="tab"]:visible').count(), 4);
    assert.equal(await page.locator('.vs-frame-pair-print .vs-frame-do').textContent(), 'Export G-code file');
    await page.click('#tabs [data-tab="device"]');
    await page.getByRole('heading', { name: 'Printer Connection' }).waitFor();
    await page.evaluate(() => T.printer('BBL', 'Bambu Lab P1S'));
    await page.click('#tabs [data-tab="prepare"]');
  });
  await step('a narrow window folds the tabs from the last one on, nothing is covered', async () => {
    for (const width of [1300, 1100, 900, 780]) {
      await page.setViewportSize({ width, height: 700 });
      await page.waitForTimeout(80);
      const free = await page.evaluate(() => document.querySelector('.vs-frame-side').getBoundingClientRect().left - [...document.querySelectorAll('#tabs [role="tab"]')].at(-1).getBoundingClientRect().right);
      assert.ok(free >= 15, `${width}: ${free}`);
      const short = await page.locator('#tabs [role="tab"]').evaluateAll((all) => all.slice(1).map((b) => Number(b.classList.contains('vs-frame-short'))).join(''));
      assert.match(short, /^0*1*$/, `${width}: ${short}`);
    }
  });
  await page.context().close();

  await step('the menu bar of a Mac', async () => {
    const mac = await open({}, { mac: true });
    assert.deepEqual(await words(mac, '.vs-frame-menus button'), ['VerSlicer', 'File', 'Edit', 'View', 'Calibration', 'Smart Print', 'Help']);
    assert.deepEqual(await box(mac, '#topbar'), [0, 0, 1440, 28]);
    await mac.click('[data-menu="file"]');
    await mac.hover('[data-menu="edit"]');
    assert.equal(await mac.locator('.vs-frame-open').textContent(), 'Edit');
    assert.match((await words(mac, '.vs-menu-item'))[0], /⌘Z/);
    await mac.keyboard.press('ArrowRight');
    assert.equal(await mac.locator('.vs-frame-open').textContent(), 'View');
    await shot(mac, 'frame-mac');
    await mac.context().close();
  });
  await step('the font of a Korean page waits for the engine', async () => {
    const korean = await open({ locale: 'ko-KR' }, { hold: true }), asked = [];
    korean.on('request', (r) => { if (/NanumGothic/.test(r.url())) asked.push(r.url()); });
    await korean.waitForTimeout(1500);
    assert.equal(asked.length, 0);
    assert.equal(await korean.evaluate(() => performance.getEntriesByType('resource').filter((r) => /NanumGothic/.test(r.name)).length), 0);
    await korean.unroute(/verslicer\.wasm/); await korean.reload();
    await korean.waitForFunction(() => window.verslicer?.state.engineReady && [...document.fonts].filter((f) => f.family === 'NanumGothic' && f.status === 'loaded').length === 2, null, { timeout: 60_000 });
    await korean.context().close();
  });
  await step('start picture: the download, and trying again after a failure', async () => {
    const slow = await open({}, { hold: true });
    await slow.locator('.vs-frame-splash').waitFor();
    assert.deepEqual((await box(slow, '.vs-frame-splash-window')).slice(2), [360, 260]);
    await shot(slow, 'frame-splash');
    await slow.context().close();
    const broken = await open({}, { hold: 'fail' });
    const again = broken.getByRole('button', { name: 'Try again' });
    await again.waitFor({ timeout: 20_000 });
    await shot(broken, 'frame-failed');
    await broken.unroute(/verslicer\.wasm/);
    await again.click();
    await broken.waitForFunction(() => window.verslicer.state.engineReady, null, { timeout: 60_000 });
    assert.equal(await broken.locator('.vs-frame-splash').count(), 0);
    await broken.context().close();
  });
  for (const [width, height] of [[360, 740], [390, 844], [412, 915], [844, 390]]) await step(`phone ${width} x ${height}`, async () => {
    const phone = await open({ viewport: { width, height }, isMobile: true, hasTouch: true });
    const right = await phone.evaluate(() => Math.max(...[...document.querySelectorAll('#topbar *, #phonebar, #phonebar *')].map((n) => n.getBoundingClientRect().right)));
    assert.ok(right <= width + 0.5, `something ends at ${right}`);
    for (const selector of ['.vs-frame-opener', '[data-tool="file"]', '[data-tab="home"]']) assert.ok((await box(phone, selector))[3] >= 44, selector);
    await phone.tap('.vs-frame-opener');
    assert.deepEqual(await phone.locator('.vs-side-process-title').evaluate((n) => [n.scrollWidth - n.clientWidth, [...n.children].every((c) => c.getBoundingClientRect().right <= innerWidth)]), [0, true], 'the bar of the process is complete');
    assert.equal(await phone.locator('#sidebar').isVisible(), true);
    assert.equal(await phone.evaluate(() => document.getElementById('stage').inert), true);
    await phone.tap('.vs-frame-close');
    assert.equal(await phone.locator('#sidebar').isVisible(), false);
    await phone.tap('.vs-frame-pair-slice .vs-frame-chevron');
    const [, top, , tall] = await box(phone, '.vs-frame-list'), [, bar] = await box(phone, '#phonebar');
    assert.ok(top + tall <= bar + 4, 'the list opens upwards');
    const [first] = await phone.locator('.vs-frame-list button').evaluateAll((all) => all.map((b) => b.getBoundingClientRect().top)); assert.ok(first >= 0);
    await phone.keyboard.press('Escape');
    await phone.tap('.vs-frame-pair-print .vs-frame-chevron');
    assert.ok((await box(phone, '.vs-frame-list'))[1] >= 4, 'the long list stays in the window');
    await phone.keyboard.press('Escape');
    assert.deepEqual(await phone.locator('.vs-frame-do').evaluateAll((all) => all.filter((b) => b.scrollWidth > b.clientWidth + 1 || b.scrollHeight > b.clientHeight + 1).map((b) => b.textContent)), [], 'cut');
    // What has no button here is in the drop-down.
    await phone.tap('[data-tool="more"]');
    assert.ok((await words(phone, '.vs-menu-text')).includes('Calibration'));
    await phone.keyboard.press('Escape');
    await phone.evaluate(async () => (await T.load('pages/limits.js')).show('N14'));
    await phone.getByRole('button', { name: 'Open the Calibration menu' }).tap();
    await phone.locator('.vs-menu').getByText('Temperature').waitFor();
    await phone.keyboard.press('Escape');
    // A dialog and its buttons are complete, also above the keyboard.
    await phone.evaluate(async () => (await T.load('pages/limits.js')).show('N2'));
    assert.deepEqual(await phone.locator('.vs-dialog .vs-button-text').evaluateAll((all) => all.filter((n) => n.scrollWidth > n.clientWidth + 1).map((n) => n.textContent)), [], 'cut');
    await phone.evaluate(() => { const v = window.visualViewport, tall = innerHeight; Object.defineProperty(v, 'height', { configurable: true, get: () => tall - 180 }); v.dispatchEvent(new Event('resize')); });
    assert.equal(await phone.locator('.vs-dialog').evaluate((n) => Math.round(n.getBoundingClientRect().bottom)), height - 180);
    assert.ok((await box(phone, '.vs-dialog'))[1] >= 0);
    await phone.context().close();
  });
  await step('no errors in the page', () => assert.deepEqual(errors, []));
} finally { await browser.close(); await server.close(); }
