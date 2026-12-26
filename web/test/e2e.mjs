// The whole path a visitor takes, in a real browser, from the built site served under /VerSlicer/ like GitHub Pages.
//   npm run build && npm run e2e [scenario]        (needs Playwright with Chromium)
// Everything is done as a person does it: menus, buttons, keys, the pointer. The state is only read, except where a comment says why.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const { chromium } = createRequire(import.meta.url)('playwright');
const here = path.dirname(fileURLToPath(import.meta.url)), dist = path.resolve(here, '../dist'), shots = path.join(here, 'shots');
fs.mkdirSync(shots, { recursive: true });
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json' };
let release = 1, asked = []; // release 2: the same site as if published again, without the files of release 1
const build = fs.readFileSync(path.join(dist, 'index.html'), 'utf8').match(/index-[\w-]+\.js/)[0], worker = fs.readdirSync(path.join(dist, 'assets')).find((f) => /^worker-/.test(f));
const code = fs.readFileSync(path.join(dist, 'assets', build), 'utf8'), version = code.match(/[`"']([0-9a-f]{12})[`"']/)[1];
function republished(url) {
  if (url === '/VerSlicer/') return fs.readFileSync(path.join(dist, 'index.html'), 'utf8').replaceAll(build, 'index-new.js');
  if (url.endsWith('/index-new.js')) return code.replaceAll(version, 'newrelease00').replaceAll(worker, 'worker-new.js');
  if (url.endsWith('/worker-new.js')) return fs.readFileSync(path.join(dist, 'assets', worker), 'utf8');
  if (url.endsWith('/sw.js')) return fs.readFileSync(path.join(dist, 'sw.js'), 'utf8').replace(/VERSION = '\w+'/, "VERSION = 'two'");
  return url.endsWith(build) || url.endsWith(worker) ? 404 : null;
}
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  asked.push(req.url);
  const again = release === 2 ? republished(url) : null;
  if (again === 404) { res.writeHead(404).end(); return; }
  if (again) { res.writeHead(200, { 'content-type': url.endsWith('.js') ? 'text/javascript' : 'text/html', 'cache-control': 'max-age=600' }).end(again); return; }
  if (!url.startsWith('/VerSlicer/')) { res.writeHead(404).end(); return; }
  const file = path.join(dist, url.slice(11) || 'index.html');
  if (!file.startsWith(dist) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.writeHead(404).end(); return; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(file)] ?? 'application/octet-stream', 'content-encoding': 'gzip', 'cache-control': 'max-age=600' }); // as GitHub Pages does
  fs.createReadStream(file).pipe(zlib.createGzip({ level: 1 })).pipe(res);
}).listen(0);
await new Promise((r) => server.once('listening', r));
const site = `http://127.0.0.1:${server.address().port}/VerSlicer/`;

const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const problems = [], outside = new Set();
/** home: the page begins with Home, as for every visitor; the other scenarios begin on Prepare, which can be chosen in Preferences. */
async function visit(options = {}, query = '', { home = false } = {}) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: 'ko-KR', acceptDownloads: true, ...options });
  if (!home) await context.addInitScript(() => { try { localStorage.getItem('vs.pref.default_page') ?? localStorage.setItem('vs.pref.default_page', '"1"'); } catch { /* storage refused */ } });
  const page = await context.newPage();
  page.setDefaultTimeout(45_000);
  page.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
  page.on('filechooser', () => {}); // Playwright listens from now on: begun with a click, it can be later than the browser
  page.on('console', (m) => { if (m.type() === 'error') problems.push(`console: ${m.text()}`); });
  page.on('request', (r) => { if (!r.url().startsWith(site) && !/^(data|blob):/.test(r.url())) outside.add(r.url()); });
  await page.goto(site + query);
  return page;
}
/** A cube as a binary STL file. */
function cube(name, size = 20) {
  const corners = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]], faces = [[0, 2, 1], [0, 3, 2], [4, 5, 6], [4, 6, 7], [0, 1, 5], [0, 5, 4], [1, 2, 6], [1, 6, 5], [2, 3, 7], [2, 7, 6], [3, 0, 4], [3, 4, 7]];
  const buffer = Buffer.alloc(84 + 50 * faces.length);
  buffer.writeUInt32LE(faces.length, 80);
  faces.forEach((f, i) => f.forEach((c, k) => corners[c].forEach((v, j) => buffer.writeFloatLE(v * size, 84 + 50 * i + 12 + 12 * k + 4 * j))));
  return { name, mimeType: 'model/stl', buffer };
}
const step = (name) => console.log(`✓ ${name}`);
const shot = (page, name) => page.screenshot({ path: path.join(shots, `${name}.png`) });
const state = (page, read, arg) => page.evaluate(read, arg);
/** Nothing runs and nothing waits. The moment before lets a click reach the queue. */
const calm = async (page) => { await page.waitForTimeout(60); await page.waitForFunction(() => window.verslicer?.state.idle && window.verslicer.state.printerReady, undefined, { timeout: 90_000 }); };
/** The page redraws a moment after its state changes. */
const shows = (page, selector, wanted) => page.locator(selector).filter({ hasText: wanted }).first().waitFor({ timeout: 15_000 }).catch(async () => assert.match((await page.locator(selector).allInnerTexts()).join('\n'), wanted));
const action = (page, id) => page.locator(`[data-action="${id}"]:visible`).first();
const field = (page, key, box = '.vs-side-pages') => page.locator(`${box} [data-line="${key}"] :is(input, textarea)`).first();
const canvas = async (page) => { await page.locator('#view').focus(); };

// ---- dialogs and menus ----------------------------------------------------------------------------

/** The dialog in front has this title, or these words; a button of it is pressed. */
async function answer(page, title, button) {
  const dialog = page.locator('.vs-dialog-layer', { hasText: title }).last();
  await dialog.waitFor();
  await dialog.locator(`[data-button="${button}"]`).click();
  await dialog.waitFor({ state: 'detached' });
}
/** Goes through an open menu: the words of submenus, at the end an action's id. */
async function choice(page, ...way) {
  for (const w of way) { const item = page.locator(/^[a-z]+\.\w+$/.test(w) ? `.vs-menu-item[data-action="${w}"]` : '.vs-menu-item', /^[a-z]+\.\w+$/.test(w) ? {} : { hasText: w }).last(); await item.click(); }
}
/** The File menu, or 'more' for the drop-down beside it. */
async function menu(page, button, ...way) { await page.locator(`[data-tool="${button}"]`).click(); await choice(page, ...way); }
/** The menu of an empty place of the 3D view. */
async function emptyMenu(page, ...way) {
  const box = await page.locator('#view').boundingBox();
  await page.mouse.click(box.x + box.width * 0.25, box.y + box.height * 0.3, { button: 'right' });
  await choice(page, ...way);
}
const HANDY = { ko: '핸디 모델 추가', en: 'Add Handy models' }, SHAPE = { ko: '기본 모델 추가', en: 'Add Primitive' };
const speaks = (page) => state(page, () => document.documentElement.lang);
const benchy = async (page) => { await emptyMenu(page, HANDY[await speaks(page)], 'handy.benchy'); await page.waitForFunction(() => window.verslicer.state.objects.length); await calm(page); };

// ---- the sidebar ------------------------------------------------------------------------------------

const control = (page, name) => page.locator(`[data-control="${name}"]`);
/** The setup wizard of the first visit: welcome, printers, filaments. */
async function wizard(page, printer, press = 'click') {
  await page.locator('.vs-page-welcome .vs-button')[press]();
  await page.locator('.vs-side-find input').fill(printer);
  await page.locator(`[data-model="${printer}"]`)[press]();
  await page.locator('[data-button="next"]')[press]();
  await page.locator('.vs-page-setup .vs-side-browser').waitFor();
  await page.locator('[data-button="finish"]')[press]();
  await page.locator('.vs-page-setup').waitFor({ state: 'detached' });
}
/** Chooses a printer: in the list when it is there, else in "Printer Selection", which adds it; on the first visit in the wizard. */
async function choose(page, printer) {
  await page.waitForFunction(() => window.verslicer?.state.engineReady, undefined, { timeout: 60_000 });
  if (await state(page, (model) => Object.keys(window.verslicer.state.installed ?? {}).some((k) => k.endsWith(`/${model}`)) && Boolean(window.verslicer.state.printer), printer)) {
    await control(page, 'printer').click();
    await page.locator('.vs-list-row').filter({ has: page.getByText(printer, { exact: true }) }).click();
  } else if (!await state(page, () => Boolean(window.verslicer.state.printer) || /model=/.test(location.search))) await wizard(page, printer); // it opens by itself
  else {
    await control(page, 'printers').click();
    await page.locator('.vs-side-find input').fill(printer);
    await page.locator(`[data-model="${printer}"]`).click();
    await page.locator('[data-button="confirm"]').click();
  }
  await calm(page);
}
/** A setting of the process pages: its tab, then its field. */
const tab = (page, name, box = '.vs-side-pages') => page.locator(`${box} .vs-tab`, { hasText: name }).click();
/** Supports through their check box on the page Support. */
async function supports(page, name, on) { await tab(page, name); const box = field(page, 'enable_support'); if (await box.isChecked() !== on) await box.click({ force: true }); await page.waitForFunction((v) => window.verslicer.state.cfg.print.enable_support === v, on ? '1' : '0'); await calm(page); }
/** Another filament for a slot, from the second list of its maker. */
async function spool(page, slot, maker, name) { await control(page, `filament-${slot}`).click(); await page.locator('.vs-list-row').filter({ has: page.getByText(maker, { exact: true }) }).click(); await page.locator('.vs-list-row', { hasText: name }).last().click(); }
const editSpool = async (page, slot) => { await control(page, `filament-menu-${slot}`).click(); await page.locator('.vs-menu-item').first().click(); };

// ---- files, assistant, slicing ----------------------------------------------------------------------

/** "Import": the browser's file dialog gets the files. */
async function give(page, ...files) {
  const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.vs-cv-strip [data-action="add.models"]').click()]);
  await dialog.setFiles(files);
  if (files.length > 1) await page.locator('.vs-ask [data-button="no"]').click(); // "Load these files as a single object with multiple parts?"
}
async function add(page, ...files) {
  const before = await state(page, () => window.verslicer.state.objects.length);
  await give(page, ...files);
  await page.waitForFunction((n) => window.verslicer.state.objects.length >= n, before + files.length);
  await calm(page);
}
/** Says something to the assistant and waits for its answer, or for the review of changes. */
async function tell(page, words) {
  if (!await page.locator('#assistant').isVisible()) await page.locator('.vs-cv-corner [data-action="assistant.toggle"]').click();
  await page.locator('.vs-ai-ask input').fill(words);
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => !window.verslicer.state.aiBusy || document.querySelector('.vs-ai-review'));
}
const kept = async (page) => { const now = await state(page, () => Date.now()); await page.waitForFunction((t) => window.verslicer.state.kept >= t, now); };
const fresh = (page) => state(page, () => { const r = window.verslicer.state.results[window.verslicer.state.plate]; return Boolean(r && !r.stale); });
async function slice(page) {
  await page.locator('.vs-frame-pair-slice .vs-frame-do').click();
  await page.waitForFunction(() => { const s = window.verslicer.state, r = s.results[s.plate]; return s.phase === 'error' || (r && !r.stale && s.phase === 'idle'); }, undefined, { timeout: 120_000 });
  assert.equal(await state(page, () => window.verslicer.state.error?.message ?? ''), '', 'slicing error');
}
const slicing = (page) => page.waitForFunction(() => window.verslicer.state.progress.percent > 0 || window.verslicer.state.phase !== 'slicing');
const gcodeOf = (page) => page.evaluate(async () => { const s = window.verslicer.state; return new TextDecoder().decode(await s.results[s.plate].gcode()); });
/** After a reload: the question of the program, answered with Yes. */
async function restore(page) { await page.reload(); await page.waitForFunction(() => window.verslicer?.state.engineReady, undefined, { timeout: 60_000 }); await page.locator('.vs-dialog [data-button="yes"]').click(); await page.waitForFunction(() => window.verslicer.state.objects.length); await calm(page); }
/** Where a point of the scene is on the page. */
const at = (page, read) => page.evaluate((code) => { const s = window.verslicer.state, view = window.verslicer.stage, i = (n) => s.objects[n].instances[0], [x, y] = view.project(new Function('i', 'view', `return ${code}`)(i, view)), r = document.querySelector('#view').getBoundingClientRect(); return [r.left + x, r.top + y]; }, read);
const TOP = (n) => `(() => { const o = i(${n}), [x, y] = view.plateOrigin(o.plate); return [x + (o.min[0] + o.max[0]) / 2, y + (o.min[1] + o.max[1]) / 2, o.max[2]]; })()`;
/** The page and the engine must always mean the same printer. */
const samePrinter = async (page, name) => assert.deepEqual(await state(page, async () => [window.verslicer.state.printer.preset, (await window.verslicer.engine.call('state')).printer.name]), [name, name]);
/** The engine stops at the next arranging, as if it had crashed. */
const crashOnArrange = (page) => state(page, () => { const e = window.verslicer.engine, call = e.call.bind(e), restart = e.restart.bind(e); window.restarts = 0; e.call = (name, args) => (name === 'arrange' ? Promise.reject(Object.assign(new Error('Aborted()'), { code: 'crashed' })) : call(name, args)); e.restart = () => { window.restarts++; delete e.call; return restart(); }; });

const only = process.argv[2];
const tests = {
  async first() {
    const page = await visit({}, '', { home: true });
    await page.waitForFunction(() => window.verslicer?.state.engineReady, undefined, { timeout: 60_000 });
    await shot(page, '1-empty');
    const began = Date.now();
    await choose(page, 'Bambu Lab P1S');
    assert.equal(await state(page, () => window.verslicer.state.tab), 'home', 'the page begins with Home');
    await page.locator('.vs-page-card[data-action="file.new"]').click();
    await calm(page);
    await benchy(page);
    await shows(page, '.vs-side-card-printer', /Bambu Lab P1S/);
    step(`printer and handy model ready after ${((Date.now() - began) / 1000).toFixed(1)} s`);
    await page.waitForTimeout(400);
    await shot(page, '2-ready');

    // what it is for, undo
    await tell(page, '힘을 받는 부품이라 튼튼하게');
    await page.locator('.vs-ai-review').waitFor();
    assert.equal(await state(page, () => window.verslicer.state.cfg.print.wall_loops), '2', 'nothing changes before the button');
    await page.locator('.vs-dialog [data-button="ok"]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '4');
    await calm(page);
    await page.locator('.vs-ai-small', { hasText: '실행 취소' }).click(); // the button of the program takes back models only
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '2');
    await calm(page);
    assert.equal(await state(page, () => window.verslicer.state.objects.length), 1);
    await page.locator('.vs-ai-close').click();
    step('a purpose changes the settings and "Undo last AI change" restores them');

    await supports(page, '서포트', true);
    await field(page, 'support_type').or(page.locator('.vs-side-pages [data-line="support_type"] .vs-combo')).first().waitFor();
    await supports(page, '서포트', false);

    await slice(page);
    assert.equal(await state(page, () => window.verslicer.state.tab), 'preview', 'slicing opens the preview');
    await page.waitForTimeout(500);
    await shot(page, '3-preview');
    const r = await state(page, () => { const { summary, seconds } = window.verslicer.state.results[0]; return { time: summary.time, grams: summary.grams, layers: summary.layers, seconds }; });
    assert.ok(r.time > 1000 && r.grams > 5 && r.layers > 200, JSON.stringify(r));
    await shows(page, '.vs-pv-legend', /외벽[\s\S]*시간 합계/);
    step(`sliced: ${Math.round(r.time / 60)} min, ${r.grams.toFixed(1)} g, ${r.layers} layers, in ${r.seconds.toFixed(1)} s`);
    await canvas(page);
    await page.keyboard.press('Shift+G');
    await page.locator('.vs-pv-jump input').fill('100');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.verslicer.state.preview.high === 99);
    await canvas(page);
    await page.keyboard.press('c');
    await page.waitForFunction(() => /G1/.test(document.querySelector('.vs-pv-code .vs-pv-now')?.textContent));
    await page.locator('.vs-pv-combo').click();
    await page.getByRole('option', { name: '속도', exact: true }).click();
    await shows(page, '.vs-pv-legend', /mm\/s/);
    await page.waitForTimeout(300);
    await shot(page, '4-layer-speed');
    step('layer slider, speed colours and G-code line');

    // files: the Print button, its list, the File menu, Save
    let [file] = await Promise.all([page.waitForEvent('download'), page.locator('.vs-frame-pair-print .vs-frame-do').click()]);
    assert.equal(file.suggestedFilename(), '3DBenchy.gcode.3mf');
    const zip = fs.readFileSync(await file.path()).toString('latin1');
    assert.ok(zip.startsWith('PK') && zip.includes('Metadata/plate_1.gcode') && zip.includes('Metadata/plate_1.png'), 'print file holds G-code and picture');
    await shows(page, '.vs-dialog', /Bambu Connect/);
    await shot(page, '5-export');
    await page.keyboard.press('Escape');
    await page.locator('.vs-frame-pair-print .vs-frame-chevron').click();
    await page.locator('[data-choose="print.export_gcode"]').click();
    [file] = await Promise.all([page.waitForEvent('download'), page.locator('.vs-frame-pair-print .vs-frame-do').click()]);
    assert.match(file.suggestedFilename(), /\.gcode$/);
    assert.match(fs.readFileSync(await file.path(), 'utf8').slice(0, 3000), /HEADER_BLOCK_START/);
    [file] = await Promise.all([page.waitForEvent('download'), menu(page, 'file', '내보내기', 'export.sliced')]);
    assert.equal(file.suggestedFilename(), '3DBenchy.gcode.3mf', 'the menu exports the same');
    await calm(page);
    [file] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    assert.equal(file.suggestedFilename(), '3DBenchy.3mf');
    const project = await file.path();
    assert.ok(await fresh(page), 'saving changes nothing');
    step('files saved: .gcode.3mf, .gcode, .3mf');

    // stale result after a change, then the assistant
    await page.locator('#tabs [data-tab="prepare"]').click();
    await tell(page, '채우기 30%로 해줘');
    await page.locator('.vs-ai-review').waitFor();
    await page.waitForTimeout(250);
    await shot(page, '6-review');
    assert.notEqual(await state(page, () => window.verslicer.state.cfg.print.sparse_infill_density), '30%', 'nothing changes before the button');
    await page.locator('.vs-dialog [data-button="ok"]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.sparse_infill_density === '30%');
    await calm(page);
    assert.ok(!await fresh(page), 'the result is out of date');
    await tell(page, '브림이 뭐야?');
    await shows(page, '.vs-ai-rows', /테두리/);
    await tell(page, '45도 돌려줘');
    await page.waitForFunction(() => Math.abs(Math.abs(window.verslicer.state.objects[0].instances[0].rotation[2]) - Math.PI / 4) < 0.01);
    step('assistant: change with review, explanation, model action');

    // reload: the program asks, and the job comes back
    await calm(page);
    await kept(page).catch(() => {});
    await restore(page);
    await page.waitForFunction(() => window.verslicer.state.cfg.print.sparse_infill_density === '30%');
    assert.ok(await state(page, () => Math.abs(Math.abs(window.verslicer.state.objects[0].instances[0].rotation[2]) - Math.PI / 4) < 0.01));
    step('job restored after a reload');

    // project file into a clean visit
    const other = await visit({ locale: 'en-US' });
    await choose(other, 'Creality Ender-3 V3');
    await add(other, cube('one.stl'));
    fs.copyFileSync(project, path.join(shots, 'project.3mf'));
    await give(other, path.join(shots, 'project.3mf'));
    await other.locator('.vs-dlg-drop [value="project"]').click({ force: true });
    await answer(other, 'Drop project file', 'ok');
    await answer(other, 'VerSlicer - Save', 'no');
    await other.waitForFunction(() => window.verslicer.state.printer.model === 'Bambu Lab P1S');
    await calm(other);
    assert.deepEqual(await state(other, () => window.verslicer.state.objects.map((o) => o.name)), ['3DBenchy.drc'], 'it takes the place of what was there');
    assert.equal(await state(other, () => window.verslicer.state.cfg.print.sparse_infill_density), '15%');
    step('project opens elsewhere with its printer');
    await other.context().close(); await page.context().close();
  },

  async experts() {
    const page = await visit({ locale: 'en-US', colorScheme: 'dark' });
    await choose(page, 'Prusa MK4S');
    await benchy(page);
    // by symptom through the assistant, by name through the search of the presets
    await tell(page, 'fix the stringing');
    await page.locator('.vs-ai-review').waitFor();
    await shot(page, '7-assistant-dark');
    await page.keyboard.press('Escape');
    await page.locator('.vs-ai-close').click();
    await control(page, 'preset-search').click();
    await page.keyboard.type('wall loops');
    await page.locator('.vs-set-hit', { hasText: /Walls.*Wall loops/ }).first().click();
    await field(page, 'wall_loops').fill('5');
    await page.keyboard.press('Tab');
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '5');
    await calm(page);
    for (const name of ['Quality', 'Strength', 'Speed', 'Support', 'Multimaterial', 'Others']) { await tab(page, name); assert.ok(await page.locator('.vs-side-pages [data-line]:visible').count() > 5, name); }
    for (const [open, title] of [['filament-settings', 'Material settings'], ['printer-settings', 'Printer settings']]) {
      if (open === 'filament-settings') await editSpool(page, 0); else { await control(page, 'printer').hover(); await control(page, 'printer-edit').click(); }
      await shows(page, '.vs-dialog-title', title);
      for (const t of await page.locator('.vs-set-window .vs-tab').all()) { await t.click(); assert.ok(await page.locator('.vs-set-window [data-line]:visible, .vs-set-window .vs-set-block:visible').count() >= 1, `${title}: ${await t.innerText()}`); }
      await page.keyboard.press('Escape');
      await page.locator('.vs-set-window').waitFor({ state: 'detached' });
    }
    step('settings: by symptom, by name, edit, all six pages and both windows');
    await control(page, 'preset-save').click();
    await page.locator('.vs-dlg-save input[type=text]').fill('Five/walls');
    assert.ok(await page.locator('.vs-dlg-save [data-button="ok"]').isDisabled(), 'the name is checked while typing');
    await page.locator('.vs-dlg-save input[type=text]').fill('Five walls');
    await page.locator('.vs-dlg-save [data-button="ok"]').click();
    await page.waitForFunction(() => window.verslicer.state.es.print === 'Five walls');
    await calm(page);
    step('own preset saved');
    // tools
    const number = async (name, value) => { await page.locator(`#gizmo-panel .vs-im-number[aria-label="${name}"]`).fill(value); await page.keyboard.press('Enter'); await calm(page); }, height = () => state(page, () => { const i = window.verslicer.state.objects[0].instances[0]; return i.max[2] - i.min[2]; });
    await action(page, 'tool.scale').click();
    await number('Scale X', '50');
    assert.ok(Math.abs(await height() - 24) < 0.3);
    await action(page, 'tool.rotate').click();
    await number('Rotate (relative) X', '90');
    assert.ok(await height() < 20 && Math.abs(await state(page, () => window.verslicer.state.objects[0].instances[0].min[2])) < 0.01);
    await canvas(page);
    await page.keyboard.press('Control+z');
    await calm(page);
    assert.ok(Math.abs(await height() - 24) < 0.3);
    await action(page, 'tool.cut').click();
    await page.locator('#gizmo-panel button', { hasText: 'Perform cut' }).click();
    await page.waitForFunction(() => window.verslicer.state.objects.length === 2);
    await calm(page);
    await control(page, 'scope').click();
    await page.waitForTimeout(300);
    await shot(page, '8-objects-dark');
    await canvas(page);
    await page.keyboard.press('Escape');
    await emptyMenu(page, SHAPE.en, 'shape.cylinder');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 3);
    await calm(page);
    await action(page, 'plate.add').click();
    await page.waitForFunction(() => window.verslicer.state.plates.length === 2 && window.verslicer.state.plate === 1);
    await calm(page);
    await page.locator('.vs-obj-list .vs-tree-row', { hasText: 'Plate 1' }).click();
    await page.waitForFunction(() => window.verslicer.state.plate === 0);
    await calm(page);
    step('tools: scale, turn, undo, cut, shapes, plates');
    // second filament, painting by mouse
    await control(page, 'filament-add').click();
    await page.waitForFunction(() => window.verslicer.state.es.filaments.length === 2);
    await calm(page);
    await page.locator('.vs-obj-list .vs-tree-row', { hasText: 'Cylinder' }).click();
    await action(page, 'tool.color').click();
    await canvas(page);
    await page.keyboard.press('2');
    const side = await at(page, '(() => { const o = i(2), [x, y] = view.plateOrigin(o.plate); return [x + (o.min[0] + o.max[0]) / 2, y + o.min[1], (o.min[2] + o.max[2]) / 2]; })()');
    await page.mouse.move(...side); await page.mouse.down(); await page.mouse.move(side[0] + 6, side[1] + 3, { steps: 4 }); await page.mouse.up();
    await page.waitForFunction(() => window.verslicer.state.objects[2].volumes[0].painted.color);
    await calm(page);
    await shot(page, '9-paint-dark');
    step('painted with a second filament');
    await slice(page);
    await page.waitForTimeout(400);
    await shot(page, '10-preview-dark');
    assert.equal(await page.locator('.vs-frame-pair-print .vs-frame-do').innerText(), 'Export G-code file');
    const [file] = await Promise.all([page.waitForEvent('download'), page.locator('.vs-frame-pair-print .vs-frame-do').click()]);
    assert.match(fs.readFileSync(await file.path(), 'utf8'), /T1/);
    step('two-colour print on a non-Bambu printer');
    await page.context().close();
  },

  async cancel() {
    const page = await visit();
    await state(page, () => localStorage.setItem('vs.printer', JSON.stringify({ vendor: 'BBL', model: 'Bambu Lab A1 mini', preset: 'Bambu Lab A1 mini 0.4 nozzle' })));
    await page.reload();
    await calm(page);
    // not a model: a clear message, nothing broken
    fs.writeFileSync(path.join(shots, 'notes.txt'), 'hello'); fs.writeFileSync(path.join(shots, 'broken.stl'), 'solid nothing here');
    await give(page, path.join(shots, 'notes.txt'));
    await shows(page, '.vs-cv-note', /notes\.txt/);
    await give(page, path.join(shots, 'broken.stl'));
    await answer(page, 'VerSlicer', 'ok');
    await page.locator('.vs-dialog [data-button="yes"]').click(); // "The file does not contain any geometry data."
    await calm(page);
    assert.equal(await state(page, () => window.verslicer.state.objects.length), 0);
    await benchy(page);
    await page.locator('.vs-frame-pair-slice .vs-frame-do').click();
    await page.waitForFunction(() => window.verslicer.state.progress.percent > 5);
    await shot(page, '11-slicing');
    await page.locator('.vs-cv-notes [data-action="slice.cancel"]').click();
    await page.waitForFunction(() => window.verslicer.state.phase === 'idle' && window.verslicer.state.idle && window.verslicer.state.objects.length === 1);
    await calm(page);
    step('cancel stops the engine and keeps the job');
    assert.deepEqual(await state(page, () => window.verslicer.state.objects.map((o) => o.name)), ['3DBenchy.drc']);
    await page.locator('#tabs [data-tab="prepare"]').click();
    await canvas(page);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => !window.verslicer.state.objects.length);
    await page.keyboard.press('Control+y');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 1);
    await calm(page);
    step('and the steps of undo');
    // too big: it is said at once, and nothing can be sliced; Preview tells why, and a link there repairs it
    await tell(page, '800%로 키워줘');
    await page.waitForFunction(() => window.verslicer.state.objects[0].instances[0].max[2] > 300);
    await page.locator('.vs-ai-close').click();
    await calm(page);
    await shows(page, '[data-id="outside"]', /3DBenchy/);
    assert.ok(await page.locator('.vs-frame-pair-slice .vs-frame-do').isDisabled(), 'as in the program');
    await page.locator('#tabs [data-tab="preview"]').click();
    await page.waitForFunction(() => window.verslicer.state.phase === 'error');
    await page.waitForTimeout(300);
    await shot(page, '12-too-big');
    await page.locator('[data-id="slice-error"] .vs-cv-link', { hasText: '플레이트에 맞게' }).click();
    await page.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return i.max[2] - i.min[2] <= 180; });
    await calm(page);
    step('too large: one press makes it fit');
    await page.context().close();
  },

  // What a review found: each step used to lose or mix up something.
  async jobs() {
    const page = await visit({ locale: 'en-US', serviceWorkers: 'block' }); // it would answer before the blocked requests below
    await choose(page, 'Bambu Lab P1S');
    await add(page, cube('one.stl'));
    await choose(page, 'Bambu Lab A1 mini');
    await samePrinter(page, 'Bambu Lab A1 mini 0.4 nozzle');
    await canvas(page);
    await page.keyboard.press('Control+z');
    await page.waitForFunction(() => !window.verslicer.state.objects.length);
    await calm(page);
    await samePrinter(page, 'Bambu Lab A1 mini 0.4 nozzle');
    await page.keyboard.press('Control+y');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 1);
    await calm(page);
    await samePrinter(page, 'Bambu Lab A1 mini 0.4 nozzle');
    step('undo takes back the model and leaves the printer alone');
    await choose(page, 'Bambu Lab P1S');
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');

    await page.route('**/profiles/Prusa.json*', (r) => r.abort());
    await choose(page, 'Prusa MK4S');
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    await shows(page, '.vs-side-card-printer', /P1S/);
    await page.unroute('**/profiles/Prusa.json*');
    step('a printer that cannot be loaded is not shown as chosen');

    await control(page, 'filament-add').click();
    await page.waitForFunction(() => window.verslicer.state.es.filaments.length === 2);
    await calm(page);
    await spool(page, 1, 'Bambu', 'Bambu PETG HF');
    await page.waitForFunction(() => /PETG/.test(window.verslicer.state.es.filaments[1]));
    await calm(page);
    const warm = () => state(page, () => String([window.verslicer.state.cfg.filament.nozzle_temperature].flat()[0]));
    await editSpool(page, 1);
    await field(page, 'nozzle_temperature', '.vs-set-window').or(page.locator('.vs-set-window [data-option="nozzle_temperature"] input')).first().fill('251');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => String([window.verslicer.state.cfg.filament.nozzle_temperature].flat()[0]) === '251');
    await calm(page);
    await page.keyboard.press('Escape');
    await page.locator('.vs-set-window').waitFor({ state: 'detached' });
    await editSpool(page, 0);
    await page.locator('.vs-dlg-changes').waitFor(); // "Transfer or discard changes"
    await page.keyboard.press('Escape');
    await calm(page);
    assert.equal(await warm(), '251');
    if (await page.locator('.vs-set-window').count()) await page.keyboard.press('Escape');
    step('looking at another spool asks before unsaved changes go');

    const look = () => state(page, async () => { const s = window.verslicer.state, e = await window.verslicer.engine.call('state'); return { slot: s.slot, filament: e.filament, spools: e.filaments, temperature: String([(await window.verslicer.engine.call('config', { scope: 'filament' })).nozzle_temperature].flat()[0]), walls: s.cfg.print.wall_loops, supports: s.cfg.print.enable_support, objects: s.objects.map((o) => o.instances.map((i) => [i.plate, ...i.offset.map(Math.round)])) }; });
    await action(page, 'plate.add').click();
    await page.waitForFunction(() => window.verslicer.state.plates.length === 2);
    await calm(page);
    await add(page, cube('two.stl', 25));
    await supports(page, 'Support', true);
    const before = await look();
    assert.deepEqual(before.objects.map((o) => o[0][0]), [0, 1]);
    await page.locator('.vs-frame-pair-slice .vs-frame-do').click();
    await slicing(page);
    await page.locator('.vs-cv-notes [data-action="slice.cancel"]').click({ timeout: 2000 }).catch(() => {}); // it can be faster than us
    await calm(page);
    assert.deepEqual(await look(), before);
    step('cancel brings back both plates and the edited spool');

    await page.locator('#tabs [data-tab="prepare"]').click();
    await kept(page).catch(() => {});
    await restore(page);
    assert.deepEqual(await look(), before);
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    step('so does the restored job');

    await slice(page);
    await page.locator('#tabs [data-tab="prepare"]').click();
    await tell(page, 'it will hold a heavy load, make it strong');
    await page.locator('.vs-ai-review').waitFor();
    await page.locator('.vs-dialog [data-button="ok"]').click();
    await page.waitForFunction(() => window.verslicer.state.cfg.print.wall_loops === '4');
    await calm(page);
    await page.locator('.vs-ai-close').click();
    const undo = await state(page, () => window.verslicer.state.es.undo);
    // Faster than a hand: Cancel in the moment it appears.
    await state(page, () => { document.querySelector('.vs-frame-pair-slice .vs-frame-do').click(); return new Promise((r) => { const wait = () => { const b = document.querySelector('.vs-cv-notes [data-action="slice.cancel"]'); if (b) { b.click(); r(); } else setTimeout(wait, 1); }; wait(); }); });
    await calm(page);
    assert.equal(await state(page, () => window.verslicer.state.cfg.print.wall_loops), '4');
    assert.equal(await state(page, () => window.verslicer.state.es.undo), undo);
    step('cancel at once loses nothing, not even undo');

    await page.locator('#tabs [data-tab="prepare"]').click();
    await canvas(page);
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => !window.verslicer.state.selected.length);
    await page.mouse.click(...await at(page, TOP(1)));
    await page.waitForFunction(() => window.verslicer.state.selected.length === 1, undefined, { timeout: 5000 });
    step('models can still be picked after slicing');

    await control(page, 'preset-print').click();
    await page.locator('.vs-list-row', { hasText: '0.16mm' }).first().click();
    await page.locator('.vs-dlg-changes').waitFor();
    await page.locator('.vs-dialog [data-button="transfer"]').click();
    await page.waitForFunction(() => /^0\.16mm/.test(window.verslicer.state.es.print));
    await calm(page);
    assert.deepEqual(await state(page, () => [window.verslicer.state.cfg.print.enable_support, window.verslicer.state.cfg.print.wall_loops]), ['1', '4']);
    step('another layer height keeps the other settings');
    await page.context().close();
  },

  async words() {
    const page = await visit({ locale: 'en-US' });
    await choose(page, 'Bambu Lab P1S');
    await add(page, cube('one.stl'), cube('two.stl', 30));
    const sizes = () => state(page, () => window.verslicer.state.objects.map((o) => Math.round(o.instances[0].max[2] - o.instances[0].min[2])));
    await canvas(page);
    await page.keyboard.press('Escape'); // what was imported is selected
    await tell(page, 'scale 200%');
    await shows(page, '.vs-ai-rows', /several models/);
    assert.deepEqual(await sizes(), [20, 30]);
    await tell(page, "don't delete the model");
    assert.equal((await sizes()).length, 2);
    await page.locator('.vs-ai-close').click();
    step('nothing happens to an unnamed or a refused model');

    await give(page, cube('1.stl', 1));
    await answer(page, 'Object too small', 'yes');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 3 && window.verslicer.state.objects[2].instances[0].max[2] > 25);
    await calm(page);
    assert.deepEqual(await sizes(), [20, 30, 25]);
    step('inches: only the new model grows');

    // a file without a model, and one that stops the engine
    await give(page, { name: 'broken.stl', mimeType: 'model/stl', buffer: Buffer.from('not a model') });
    await answer(page, 'VerSlicer error', 'ok');
    await answer(page, 'does not contain any geometry data', 'yes');
    await calm(page);
    await kept(page).catch(() => {});
    await crashOnArrange(page);
    await canvas(page);
    await page.keyboard.press('a');
    await page.waitForFunction(() => window.restarts === 1 && window.verslicer.state.idle && window.verslicer.state.objects.length === 3, undefined, { timeout: 60_000 });
    await calm(page);
    await canvas(page);
    await page.keyboard.press('a');
    await page.waitForFunction(() => window.verslicer.state.es.undo > 0);
    step('a stopped engine is replaced and works on');
    await page.context().close();

    // links
    const job = (o) => `#job=${Buffer.from(JSON.stringify(o)).toString('base64url')}`;
    for (const query of [job(null), job({ p: 'constructor', s: 5 }), job([1])]) {
      const p = await visit({ locale: 'en-US' }, query);
      await p.waitForFunction(() => window.verslicer?.state.engineReady);
      await p.context().close();
    }
    const asked = await visit({ locale: 'en-US' }, '?model=https://models.example/100%25%.stl');
    await answer(asked, 'models.example', 'no');
    await asked.context().close();
    const sent = await visit({ locale: 'en-US' }, job({ v: 1, p: 'plain', s: { wall_loops: 6, machine_start_gcode: 'M112' } }));
    await choose(sent, 'Bambu Lab P1S');
    assert.equal(await state(sent, () => window.verslicer.state.cfg.print.wall_loops), '6', 'links that were sent keep working');
    await sent.context().close();
    step('odd links are harmless, settings links work, and a download names its site');

    // the page data fails once
    const context = await browser.newContext({ locale: 'en-US', serviceWorkers: 'block' }), slow = await context.newPage();
    let first = true;
    await slow.route('**/printers.json*', (r) => { if (first) { first = false; return r.abort(); } return r.continue(); });
    await slow.goto(site);
    const again = slow.getByRole('button', { name: 'Try again' }), widths = [360, 720, 721, 900, 1100, 1101, 1280, 1440];
    await again.waitFor();
    /** The middle of a button is not behind something else. */
    const free = (selector) => slow.evaluate((s) => { const b = typeof s === 'string' ? document.querySelector(s) : s, r = b.getBoundingClientRect(), hit = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2); return r.width > 0 && r.left >= 0 && r.right <= innerWidth && b.contains(hit); }, selector);
    for (const width of widths) { await slow.setViewportSize({ width, height: 720 }); assert.ok(await free('.vs-frame-splash button'), `"Try again" is covered at ${width} px`); }
    await again.click();
    await slow.waitForFunction(() => window.verslicer.state.engineReady, undefined, { timeout: 60_000 });
    await slow.locator('.vs-page-welcome').waitFor(); // the first visit opens the wizard
    await slow.keyboard.press('Escape');
    await slow.locator('#tabs [data-tab="prepare"]').click();
    for (const width of widths) {
      await slow.setViewportSize({ width, height: 720 });
      await slow.waitForTimeout(100);
      for (const s of ['.vs-frame-pair-slice .vs-frame-chevron', '.vs-frame-pair-print .vs-frame-chevron', '.vs-cv-corner [data-action="assistant.toggle"]']) assert.ok(await free(s), `${s} is covered at ${width} px`);
    }
    await context.close();
    step('"Try again" works after a lost connection; Slice, Print and the assistant are in reach at every width');
  },

  async projects() {
    // two spools on another printer of the same brand, and of a brand this page has not loaded yet
    for (const [printer, brand, spoolName] of [['Bambu Lab A1', 'BBL', 'Bambu PETG HF'], ['Prusa MK4S', 'Prusa', 'Prusa Generic PETG']]) {
      const maker = await visit({ locale: 'en-US' });
      await choose(maker, printer);
      await add(maker, cube('one.stl'), cube('two.stl', 25));
      const made = await maker.evaluate(async (alias) => { // the engine alone makes the file
        const { engine, state } = window.verslicer, name = state.presets.filament.find((f) => f.compatible && f.alias.startsWith(alias)).name;
        await engine.call('set_filament_count', { count: 2 });
        await engine.call('select_filament', { slot: 1, name });
        await engine.call('set_color', { slot: 1, color: '#123456' });
        await engine.call('set_options', { scope: 'print', values: { wall_loops: 6 } });
        await engine.call('set_object_options', { object: state.objects[1].id, values: { extruder: 2 } });
        const bytes = await engine.send('exportFile', { command: 'export_3mf', path: '/work/x.3mf', args: { gcode: false } }), now = await engine.call('state');
        return { bytes: [...bytes], filaments: now.filaments, colors: now.colors, print: now.print };
      }, spoolName);
      await maker.context().close();
      const reader = await visit({ locale: 'en-US' });
      await choose(reader, 'Bambu Lab P1S');
      await give(reader, { name: 'x.3mf', mimeType: 'model/3mf', buffer: Buffer.from(made.bytes) }); // on empty plates it opens as a project without a question
      await reader.waitForFunction(() => window.verslicer.state.objects.length === 2);
      await calm(reader);
      await samePrinter(reader, `${printer} 0.4 nozzle`);
      await shows(reader, '.vs-side-card-printer', new RegExp(printer.replace(/^Bambu Lab /, '')));
      const got = await reader.evaluate(async () => { const s = await window.verslicer.engine.call('state'); return { filaments: s.filaments, colors: s.colors, walls: window.verslicer.state.cfg.print.wall_loops, print: s.print }; });
      assert.deepEqual(got, { filaments: made.filaments, colors: made.colors, walls: '6', print: made.print }, brand);
      // the same file again, now with something on the plates: only its models, then as a project
      await give(reader, { name: 'x.3mf', mimeType: 'model/3mf', buffer: Buffer.from(made.bytes) });
      await answer(reader, 'Drop project file', 'ok');
      await reader.waitForFunction(() => window.verslicer.state.objects.length === 4);
      await calm(reader);
      await reader.context().close();
    }
    step('projects bring their printer, every spool and their settings; "Import geometry only" brings the models');
  },

  // What a project is made of: plates with settings of their own, parts, height ranges, pauses, the tower; saved, opened again, sliced, looked at.
  async files() {
    const page = await visit({ locale: 'en-US' });
    await choose(page, 'Bambu Lab P1S');
    const list = page.locator('.vs-obj-list'), rows = () => page.locator('.vs-obj-list .vs-tree-row .vs-tree-label').allInnerTexts(), row = (name) => page.locator('.vs-obj-list .vs-tree-row', { hasText: name }).first();
    const pick = async (kind, id) => { await page.locator(`.vs-frame-pair-${kind} .vs-frame-chevron`).click(); await page.locator(`[data-choose="${id}"]`).click(); };
    // two files as one object: a question with Auto-Drop
    const [dialog] = await Promise.all([page.waitForEvent('filechooser'), page.locator('.vs-cv-strip [data-action="add.models"]').click()]);
    await dialog.setFiles([cube('base.stl', 30), cube('top.stl', 10)]);
    await page.locator('.vs-ask', { hasText: 'single object with multiple parts' }).locator('[data-button="yes"]').click();
    await page.waitForFunction(() => window.verslicer.state.objects[0]?.volumes.length === 2);
    await calm(page);
    step('two files become the parts of one object');
    // a second filament for one part, a height range, a clone, a second plate
    await control(page, 'filament-add').click();
    await page.waitForFunction(() => window.verslicer.state.es.filaments.length === 2);
    await calm(page);
    await control(page, 'scope').click();
    await row('top.stl').click();
    await list.locator('[tabindex="0"]').or(list).first().focus();
    await page.keyboard.press('2');
    await page.waitForFunction(() => window.verslicer.state.objects[0].volumes[1].extruder === 2);
    await calm(page);
    await row('base').click({ button: 'right' });
    await choice(page, 'Height Range Modifier');
    await page.locator('.vs-obj-ranges input').first().waitFor();
    await calm(page);
    await row('Range 0.00').click();
    await field(page, 'layer_height').fill('0.12');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.verslicer.state.objects[0].ranges[0].config.layer_height === '0.12');
    await calm(page);
    await action(page, 'plate.add').click();
    await page.waitForFunction(() => window.verslicer.state.plate === 1);
    await calm(page);
    await add(page, cube('alone.stl', 25));
    await row('Plate 2').click();
    await page.locator('.vs-set-pane[data-tab="plate"] [data-line="print_sequence"] .vs-combo').click();
    await page.getByRole('option', { name: 'By object' }).click();
    await page.waitForFunction(() => window.verslicer.state.plateInfo[1].values.print_sequence === 'by object');
    await calm(page);
    await row('alone').click();
    await canvas(page);
    await page.keyboard.press('Control+k');
    await page.locator('.vs-obj-clone [data-button="ok"], .vs-dialog [data-button="ok"]').last().click();
    await page.waitForFunction(() => window.verslicer.state.objects.length === 3);
    await calm(page);
    step('filament of a part, height range, plate settings, clone');
    // all plates, one file with all of it
    await pick('slice', 'slice.all');
    await page.locator('.vs-frame-pair-slice .vs-frame-do').click();
    await page.locator('.vs-pv-stats').waitFor({ timeout: 120_000 });
    await calm(page);
    await shot(page, '18-all-plates');
    await pick('print', 'print.export_sliced_all');
    const [sliced] = await Promise.all([page.waitForEvent('download'), page.locator('.vs-frame-pair-print .vs-frame-do').click()]);
    assert.equal(sliced.suggestedFilename(), 'base.gcode.3mf');
    const all = await sliced.path(), text = fs.readFileSync(all).toString('latin1');
    assert.ok(['Metadata/plate_1.gcode', 'Metadata/plate_2.gcode'].every((n) => text.includes(n)));
    step('Slice all and one file for all plates');
    // a pause at a layer: the plate has to be sliced again, and the G-code has it
    await page.locator('.vs-pv-plates [data-plate="0"]').click();
    await calm(page);
    await canvas(page);
    await page.keyboard.press('Shift+G');
    await page.locator('.vs-pv-jump input').fill('50');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.verslicer.state.preview.high === 49);
    await page.locator('.vs-pv-layers [role="slider"]').first().focus();
    await page.keyboard.press('Shift+F10');
    await page.getByRole('menuitem', { name: 'Add Pause' }).click();
    await page.waitForFunction(() => window.verslicer.state.plateInfo[0].gcodes === 1);
    await calm(page);
    assert.ok(!await fresh(page));
    await slice(page);
    assert.match(await gcodeOf(page), /; PAUSE_PRINTING|M400 U1/);
    step('a pause on the layer slider');
    // saved, thrown away, opened again: everything is there
    const facts = () => state(page, () => { const s = window.verslicer.state; return { objects: s.objects.map((o) => [o.name, o.volumes.map((v) => [v.name, v.extruder]), o.ranges.map((r) => [r.from, r.to, r.config.layer_height]), o.instances.map((i) => [i.plate, ...i.offset.map((v) => Math.round(v * 10))])]), plates: s.plateInfo.map((p) => [p.values, p.gcodes]), colors: s.es.colors }; }), before = await facts();
    const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Control+s')]);
    await calm(page);
    assert.equal(await state(page, () => window.verslicer.state.project.dirty), false);
    const project = path.join(shots, 'base.3mf');
    fs.copyFileSync(await saved.path(), project);
    await menu(page, 'file', 'file.new');
    await page.waitForFunction(() => !window.verslicer.state.objects.length);
    await calm(page);
    assert.deepEqual(await state(page, () => [window.verslicer.state.plates.length, window.verslicer.state.es.undo]), [1, 0], 'a new project has no past');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
    await chooser.setFiles(project);
    await page.waitForFunction(() => window.verslicer.state.objects.length === 3);
    await calm(page);
    assert.deepEqual(await facts(), before);
    step('saved, New Project, opened again: all of it is there');
    // the sliced file is only looked at
    fs.copyFileSync(all, path.join(shots, 'base.gcode.3mf'));
    const [second] = await Promise.all([page.waitForEvent('filechooser'), page.keyboard.press('Control+o')]);
    await second.setFiles(path.join(shots, 'base.gcode.3mf'));
    await page.waitForFunction(() => window.verslicer.state.project.only === 'sliced' && window.verslicer.state.idle);
    assert.deepEqual(await state(page, () => [window.verslicer.state.tab, window.verslicer.state.objects.length, window.verslicer.state.plates.length, Object.keys(window.verslicer.state.results).length, window.verslicer.state.printer.model]), ['preview', 0, 2, 2, 'Bambu Lab P1S']);
    await shows(page, '.vs-pv-legend', /Total time:/);
    await shot(page, '19-sliced-file');
    await page.locator('#tabs [data-tab="prepare"]').click();
    await page.locator('.vs-ask').waitFor(); // it asks before another project begins
    await page.keyboard.press('Escape');
    step('a sliced file opens in Preview with its plates');
    await page.context().close();
  },

  async release() {
    const old = await visit({ locale: 'en-US' });
    await choose(old, 'Bambu Lab P1S');
    await add(old, cube('one.stl'));
    await old.waitForFunction(() => window.verslicer.state.offline, undefined, { timeout: 90_000 });
    // A frame is a navigation too, but must not become the stored start page.
    await old.evaluate(() => new Promise((r) => { const f = Object.assign(document.createElement('iframe'), { src: 'icon.svg', onload: () => { f.remove(); r(); } }); document.body.append(f); }));
    await old.context().setOffline(true);
    const alone = await old.context().newPage();
    await alone.goto(site);
    await alone.waitForFunction(() => window.verslicer?.state.engineReady, undefined, { timeout: 60_000 });
    await alone.close();
    await old.context().setOffline(false);
    step('the page starts without a connection, also after a frame was opened');
    release = 2; asked = [];
    const next = await old.context().newPage();
    next.on('pageerror', (e) => problems.push(`page error: ${e.message}`));
    await next.goto(site);
    await next.waitForFunction(() => window.verslicer.state.engineReady);
    assert.ok(asked.some((u) => u.includes('verslicer.wasm?v=newrelease00')), 'the new page loads the new engine');
    assert.ok(asked.some((u) => u.includes('printers.json?v=newrelease00')), 'and the new profiles');
    step('a new release never runs on old files');
    await old.bringToFront();
    await old.locator('.vs-frame-pair-slice .vs-frame-do').click();
    await slicing(old);
    await old.evaluate(() => window.verslicer.engine.restart());
    assert.ok(await old.evaluate(() => window.verslicer.engine.call('version')));
    step('a tab from before the release can still restart its engine');
    release = 1;
    await old.context().close();
  },

  // What a second review found.
  async again() {
    const page = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(page, 'Bambu Lab A1 mini');
    // a project with its own filament survives cancel, and its unknown printer does not take over
    const project = await page.evaluate(async () => { // the engine alone makes the files
      const { engine, state } = window.verslicer, pick = (a) => state.presets.filament.find((f) => f.compatible && f.alias === a).name;
      await engine.call('snapshot');
      await engine.call('set_filament_count', { count: 2 });
      await engine.call('select_filament', { slot: 1, name: pick('Bambu PETG HF') });
      await engine.call('set_options', { scope: 'filament', values: { nozzle_temperature: 262 }, index: 0 });
      await engine.call('save_preset', { scope: 'filament', name: 'Only here', slot: 1 });
      const { object } = await engine.call('add_shape', { kind: 'cube', size: 20 });
      await engine.call('set_object_options', { object, values: { extruder: 2 } });
      const known = [...await engine.send('exportFile', { command: 'export_3mf', path: '/work/x.3mf', args: { gcode: false } })];
      await engine.call('set_options', { scope: 'printer', values: { printer_model: 'Workshop CoreXY' } });
      const foreign = [...await engine.send('exportFile', { command: 'export_3mf', path: '/work/x.3mf', args: { gcode: false } })];
      return { known, foreign };
    });
    await page.context().close();
    const reader = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(reader, 'Bambu Lab A1 mini');
    const file = (bytes) => ({ name: 'theirs.3mf', mimeType: 'model/3mf', buffer: Buffer.from(bytes) });
    await give(reader, file(project.known));
    await reader.waitForFunction(() => window.verslicer.state.objects.length === 1);
    await calm(reader);
    const spools = () => reader.evaluate(async () => (await window.verslicer.engine.call('state')).filaments);
    const theirs = await spools();
    assert.match(theirs[1], /^Only here/);
    await reader.locator('.vs-frame-pair-slice .vs-frame-do').click();
    await slicing(reader);
    await reader.evaluate(() => document.querySelector('.vs-cv-notes [data-action="slice.cancel"]')?.click());
    await calm(reader);
    assert.deepEqual(await spools(), theirs);
    await reader.locator('#tabs [data-tab="prepare"]').click();
    await action(reader, 'object.add_instance').or(reader.locator('.vs-cv-strip [data-action="plate.add"]')).first().click(); // a change: a project that is as in its file is not asked about
    await emptyMenu(reader, SHAPE.en, 'shape.cube').catch(() => {});
    await calm(reader);
    await kept(reader).catch(() => {});
    await restore(reader);
    assert.deepEqual(await spools(), theirs);
    step('a project’s own filament survives cancel and reload');
    await give(reader, file(project.foreign));
    await reader.locator('.vs-dlg-drop [value="project"]').click({ force: true });
    await answer(reader, 'Drop project file', 'ok');
    await answer(reader, 'VerSlicer - Save', 'no');
    await shows(reader, '.vs-cv-note', /printer is not known/);
    await calm(reader);
    await samePrinter(reader, 'Bambu Lab A1 mini 0.4 nozzle');
    step('a project for an unknown printer brings only its models');
    await reader.context().close();

    // files: placed models stay, what does not fit is said
    const p = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(p, 'Bambu Lab A1 mini');
    await add(p, cube('mine.stl'));
    await action(p, 'tool.move').click();
    for (const [axis, value] of [['X', '30'], ['Y', '140']]) { await p.locator(`#gizmo-panel .vs-im-number[aria-label="Position ${axis}"]`).fill(value); await p.keyboard.press('Enter'); await calm(p); }
    await canvas(p);
    await p.keyboard.press('Escape');
    await give(p, cube('a.stl', 100), cube('b.stl', 100));
    await p.waitForFunction(() => window.verslicer.state.objects.length === 3);
    await calm(p);
    await shows(p, '.vs-cv-note', /beside the plate/);
    assert.deepEqual(await state(p, () => window.verslicer.state.objects[0].instances[0].offset.map(Math.round)), [30, 140, 10]);
    step('new files leave placed models alone and never hide each other');

    // typing from field to field
    await tab(p, 'Speed');
    await field(p, 'outer_wall_speed').click();
    await p.keyboard.press('Control+a');
    await p.keyboard.type('110');
    await field(p, 'inner_wall_speed').click();
    await p.keyboard.press('Control+a');
    await p.keyboard.type('123', { delay: 130 });
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => String([window.verslicer.state.cfg.print.inner_wall_speed].flat()[0]) === '123');
    assert.equal(await state(p, () => String([window.verslicer.state.cfg.print.outer_wall_speed].flat()[0])), '110');
    await calm(p);
    await canvas(p);
    await p.keyboard.press('Escape');
    await p.mouse.click(...await at(p, TOP(0)));
    await p.waitForFunction(() => window.verslicer.state.selected[0]?.object === window.verslicer.state.objects[0].id);
    await action(p, 'tool.scale').click();
    await p.locator('#gizmo-panel .vs-im-check', { hasText: 'Uniform scale' }).click();
    await p.locator('#gizmo-panel .vs-im-number[aria-label="Size X"]').click();
    await p.keyboard.press('Control+a');
    await p.keyboard.type('30');
    await p.keyboard.press('Tab');
    await p.waitForTimeout(600);
    await p.keyboard.press('Backspace');
    await p.keyboard.type('25');
    await p.keyboard.press('Tab');
    await p.waitForFunction(() => { const i = window.verslicer.state.objects[0].instances[0]; return Math.round(i.max[0] - i.min[0]) === 30 && Math.round(i.max[1] - i.min[1]) === 25; });
    assert.equal(await state(p, () => window.verslicer.state.objects.length), 3);
    step('numbers can be typed from field to field');

    // engine lost while offline, then "Try again"
    await calm(p);
    await kept(p).catch(() => {});
    await p.route('**/engine/verslicer.js*', (r) => r.abort());
    await crashOnArrange(p);
    await canvas(p);
    await p.keyboard.press('Escape');
    await p.keyboard.press('a');
    const retry = p.getByRole('button', { name: 'Try again' });
    await retry.waitFor({ timeout: 60_000 });
    await p.unroute('**/engine/verslicer.js*');
    await retry.click();
    await p.waitForFunction(() => window.verslicer.state.idle && !window.verslicer.state.engineError, undefined, { timeout: 60_000 });
    await calm(p);
    assert.equal((await p.evaluate(() => window.verslicer.engine.call('objects'))).objects.length, 3);
    assert.equal(await retry.count(), 0);
    step('"Try again" brings the job back into the new engine');
    await canvas(p);
    await p.mouse.click(...await at(p, TOP(0)));
    await p.waitForFunction(() => window.verslicer.state.selected.length === 1);
    await p.evaluate(() => document.querySelector('#view').dispatchEvent(new KeyboardEvent('keydown', { key: 'ㄱ', code: 'KeyR', bubbles: true }))); // what the Korean input source sends for R
    assert.equal(await state(p, () => window.verslicer.state.tool), 'rotate');
    step('shortcuts work with the Korean input source');
    await p.context().close();
  },

  // What a third review found.
  async third() {
    const page = await visit({ locale: 'en-US', serviceWorkers: 'block' });
    await choose(page, 'Bambu Lab P1S');
    await add(page, cube('one.stl'));
    // a switch that has the focus follows reset; undo is not for settings
    const box = field(page, 'enable_support'), on = (v) => page.waitForFunction((x) => window.verslicer.state.cfg.print.enable_support === x, v);
    const reset = () => page.locator('.vs-side-pages [data-line="enable_support"] .vs-set-reset').click();
    await supports(page, 'Support', true);
    await page.locator('[data-tool="undo"]').click();
    await page.waitForFunction(() => !window.verslicer.state.objects.length);
    await calm(page);
    await on('1');
    await page.locator('[data-tool="redo"]').click();
    await page.waitForFunction(() => window.verslicer.state.objects.length === 1);
    await calm(page);
    await reset();
    await on('0');
    await calm(page);
    await box.focus();
    await page.keyboard.press('Space');
    await on('1');
    await calm(page);
    await reset();
    await on('0');
    await page.waitForFunction(() => !document.querySelector('.vs-side-pages [data-line="enable_support"] input').checked, undefined, { timeout: 5000 });
    await calm(page);
    await supports(page, 'Support', true);
    await reset();
    await on('0');
    await page.waitForFunction(() => !document.querySelector('.vs-side-pages [data-line="enable_support"] input').checked, undefined, { timeout: 5000 });
    await calm(page);
    step('switches show what is set, also after reset, and undo leaves them alone');
    // printer G-code: line by line, kept over reload
    const printerWindow = async (name) => { await control(page, 'printer').hover(); await control(page, 'printer-edit').click(); await page.locator('.vs-set-window').waitFor(); await tab(page, name, '.vs-set-window'); };
    await printerWindow('Machine G-code');
    const code = await page.locator('.vs-set-window [data-line="machine_start_gcode"] textarea').inputValue();
    assert.ok(code.split('\n').length > 20);
    await page.locator('.vs-set-window [data-line="machine_start_gcode"] [aria-label="Edit Custom G-code"]').click();
    const editor = page.locator('.vs-dlg-code textarea').last();
    await editor.fill(`${code}\nM106 P3 S50 ; mine`);
    await page.locator('.vs-dialog-layer:last-child [data-button="ok"]').click();
    await page.waitForFunction(() => /mine/.test(window.verslicer.state.cfg.printer.machine_start_gcode));
    await calm(page);
    await page.keyboard.press('Escape');
    await page.locator('.vs-set-window').waitFor({ state: 'detached' });
    await kept(page).catch(() => {});
    await restore(page);
    assert.equal((await state(page, () => window.verslicer.state.cfg.printer.machine_start_gcode)).trim(), `${code}\nM106 P3 S50 ; mine`.trim());
    await slice(page);
    assert.match(await gcodeOf(page), /^G28[\s\S]*^M106 P3 S50 ; mine$/m);
    step('start G-code can be edited and survives a reload');
    // a failed slice on one plate and the result of another
    await page.locator('#tabs [data-tab="prepare"]').click();
    await action(page, 'plate.add').click();
    await page.waitForFunction(() => window.verslicer.state.plate === 1);
    await calm(page);
    await add(page, cube('huge.stl', 300));
    assert.ok(await page.locator('.vs-frame-pair-slice .vs-frame-do').isDisabled());
    await page.locator('#tabs [data-tab="preview"]').click();
    await page.waitForFunction(() => window.verslicer.state.phase === 'error');
    assert.ok(await page.locator('[data-id="slice-error"]').isVisible());
    await page.locator('.vs-pv-plates [data-plate="0"]').click();
    await page.waitForFunction(() => window.verslicer.state.plate === 0 && window.verslicer.state.phase === 'idle');
    await calm(page);
    assert.equal(await page.locator('[data-id="slice-error"]').count(), 0);
    assert.ok(await fresh(page), 'the result of the first plate is still there');
    assert.equal(await page.locator('.vs-frame-pair-print .vs-frame-do').isEnabled(), true);
    step('a failed plate does not spoil the others');
    // to another plate: dragged onto what is there, then arranged beside it
    await page.locator('#tabs [data-tab="prepare"]').click();
    await control(page, 'scope').click();
    await page.locator('.vs-obj-list .vs-tree-row', { hasText: 'huge.stl' }).click();
    await page.keyboard.press('Delete');
    await page.waitForFunction(() => window.verslicer.state.objects.length === 1);
    await calm(page);
    await page.locator('.vs-obj-list .vs-tree-row', { hasText: 'Plate 2' }).click();
    await page.waitForFunction(() => window.verslicer.state.plate === 1);
    await add(page, cube('two.stl', 40));
    await control(page, 'scope').click();
    await canvas(page);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Control+0');
    for (let i = 0; i < 6; i++) await page.keyboard.press('o'); // both plates in sight
    await page.waitForTimeout(300);
    const from = await at(page, TOP(0)), to = await at(page, '(() => { const [x, y] = view.plateOrigin(1); return [x + 128, y + 118, 20]; })()');
    await page.mouse.move(...from); await page.mouse.down(); await page.mouse.move(from[0] + 8, from[1], { steps: 3 }); await page.mouse.move(...to, { steps: 8 }); await page.mouse.up();
    await page.waitForFunction(() => window.verslicer.state.objects.every((o) => o.instances[0].plate === 1));
    await calm(page);
    await control(page, 'scope').click();
    await page.locator('.vs-obj-list .vs-tree-row', { hasText: 'Plate 2' }).click();
    await page.waitForFunction(() => window.verslicer.state.plate === 1);
    await calm(page);
    await canvas(page);
    await page.keyboard.press('Shift+A');
    await calm(page);
    await control(page, 'scope').click();
    const apart = () => state(page, () => { const [a, b] = window.verslicer.state.objects.map((o) => o.instances[0]); return a.max[0] <= b.min[0] || b.max[0] <= a.min[0] || a.max[1] <= b.min[1] || b.max[1] <= a.min[1]; });
    assert.ok(await apart());
    step('a model moved to another plate finds a free place');
    // an own printer preset stays the choice
    await printerWindow('Extruder');
    await field(page, 'retraction_length', '.vs-set-window').fill('1.1');
    await page.keyboard.press('Enter');
    await page.waitForFunction(() => window.verslicer.state.es.dirty.printer.changed.some((k) => k.startsWith('retraction_length')));
    await calm(page);
    await page.locator('.vs-set-window [data-control="preset-save"]').click();
    await page.locator('.vs-dlg-save input[type=text]').fill('My P1S');
    await page.locator('.vs-dlg-save [data-button="ok"]').click();
    await page.waitForFunction(() => window.verslicer.state.printer.preset === 'My P1S');
    await calm(page);
    await page.keyboard.press('Escape');
    await kept(page).catch(() => {});
    await restore(page);
    await samePrinter(page, 'My P1S');
    await shows(page, '.vs-side-card-printer', /My P1S/);
    await choose(page, 'Bambu Lab P1S');
    await samePrinter(page, 'Bambu Lab P1S 0.4 nozzle');
    step('an own printer preset can be saved, kept and left');
    await page.context().close();
  },

  async phone() {
    for (const [width, locale] of [[390, 'ko-KR'], [360, 'en-US'], [412, 'ko-KR']]) {
      const page = await visit({ viewport: { width, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2, locale }), ko = locale === 'ko-KR', name = `${width}px`;
      const fits = async (where) => { const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth); assert.ok(wide <= 0, `${name}, ${where}: the page scrolls sideways by ${wide}px`); };
      const sheet = () => page.locator('.vs-frame-opener').tap(), shut = () => page.locator('.vs-frame-close').tap();
      await page.waitForFunction(() => window.verslicer?.state.engineReady, undefined, { timeout: 60_000 });
      await page.locator('.vs-page-welcome').waitFor();
      await shot(page, `13-phone-printers-${width}`);
      await wizard(page, 'Bambu Lab A1 mini', 'tap');
      await calm(page);
      await sheet();
      await fits('sidebar');
      await shut();
      const touch = await page.context().newCDPSession(page), press = (type, points) => touch.send('Input.dispatchTouchEvent', { type, touchPoints: points }), box = await page.locator('#view').boundingBox();
      // a long press opens the menu
      const spot = { x: box.x + box.width * 0.25, y: box.y + box.height * 0.3, id: 1 };
      await press('touchStart', [spot]);
      await page.waitForTimeout(650);
      await press('touchEnd', []);
      await page.locator('.vs-menu-item', { hasText: ko ? HANDY.ko : HANDY.en }).tap();
      await page.locator('.vs-menu-item[data-action="handy.benchy"]').tap();
      await page.waitForFunction(() => window.verslicer.state.objects.length);
      await calm(page);
      await page.waitForTimeout(400);
      await shot(page, `14-phone-ready-${width}`);
      await fits('Prepare');
      await page.locator('.vs-frame-pair-slice .vs-frame-do').tap();
      await page.waitForFunction(() => window.verslicer.state.results[0] && window.verslicer.state.phase === 'idle', undefined, { timeout: 120_000 });
      await page.waitForTimeout(400);
      await shot(page, `15-phone-preview-${width}`);
      await fits('Preview');
      assert.ok(await page.locator('.vs-frame-pair-print .vs-frame-do').isEnabled());
      await sheet();
      await page.waitForTimeout(300);
      await shot(page, `16-phone-settings-${width}`);
      assert.ok(await field(page, 'layer_height').isVisible());
      await fits('settings');
      await shut();
      await page.locator('#tabs [data-tab="prepare"]').tap();
      const where = () => at(page, TOP(0).replace('o.max[2]]', 'o.max[2] * 0.6]'));
      await page.touchscreen.tap(...await where());
      await page.waitForFunction(() => window.verslicer.state.selected.length === 1);
      await action(page, 'tool.support').tap();
      await page.waitForTimeout(300);
      await shot(page, `17-phone-paint-${width}`);
      const [x, y] = await where(); // the model moved out from under the sheet
      assert.equal(await page.evaluate(([a, b]) => document.elementFromPoint(a, b)?.id, [x, y]), 'view', 'the model is not covered');
      // two fingers zoom, one paints
      const fingers = (n) => [{ x: x - n, y, id: 1 }, { x: x + n, y, id: 2 }], far = () => page.evaluate(() => window.verslicer.stage.cam.zoom), before = await far();
      await press('touchStart', fingers(10).slice(0, 1));
      await press('touchStart', fingers(10));
      for (const n of [20, 40, 60]) await press('touchMove', fingers(n));
      await press('touchEnd', []);
      await page.waitForTimeout(500);
      assert.ok(await far() > before * 1.25, 'pinching zooms');
      assert.ok(!await state(page, () => window.verslicer.state.objects[0].volumes[0].painted.support), 'pinching does not paint');
      await page.touchscreen.tap(...await at(page, TOP(0).replace('o.max[2]]', 'o.max[2] * 0.6]')));
      await page.waitForFunction(() => window.verslicer.state.objects[0].volumes[0].painted.support);
      await calm(page);
      await page.context().close();
      step(`phone ${name}, ${ko ? 'Korean' : 'English'}: choose, long press, slice, preview, settings, paint with one finger, zoom with two`);
    }
  },
};
let failed = 0;
for (const [name, run] of Object.entries(tests)) {
  if (only && only !== name) continue;
  try { await run(); } catch (e) {
    failed++;
    console.log(`✗ ${name}: ${e.message}`);
    for (const c of browser.contexts()) for (const p of c.pages()) { await p.screenshot({ path: path.join(shots, `failed-${name}.png`) }).catch(() => {}); console.log('  state:', await p.evaluate(() => { const s = window.verslicer?.state; return s && JSON.stringify({ phase: s.phase, busy: s.busy, error: s.error, engineError: s.engineError, ready: s.engineReady, printer: s.printerReady, objects: s.objects.length, notes: [...document.querySelectorAll('.vs-cv-note, .vs-dialog')].map((n) => n.innerText.slice(0, 200)) }); }).catch(() => '')); await c.close(); }
  }
}
await browser.close();
server.close();
const real = problems.filter((p) => !/404/.test(p) || !/favicon/.test(p));
if (real.length) console.log(`browser reported:\n  ${[...new Set(real)].slice(0, 12).join('\n  ')}`);
console.log(outside.size ? `requests to other sites: ${[...outside].join(', ')}` : 'no request left the site');
if (failed || outside.size || real.some((p) => p.startsWith('page error'))) { console.log('E2E FAILED'); process.exit(1); }
console.log('E2E OK');
