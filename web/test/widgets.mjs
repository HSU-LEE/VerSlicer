// The widgets of src/ui in a browser: sizes measured in the running program, keyboard, focus, screen-reader names.
//   node test/widgets.mjs                 the test, pictures in test/shots/widgets-*.png
//   node test/widgets.mjs serve [port]    only the server, to look at /widgets.html
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { CHROMIUM, serve } from './server.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));

const serving = process.argv[2] === 'serve', server = await serve(serving ? Number(process.argv[3] ?? 5190) : 0), base = `${server.url}widgets.html`;
if (serving) console.log(base);
else {
  const { chromium } = createRequire(import.meta.url)('playwright');
  const browser = await chromium.launch(CHROMIUM);
  try { await run(browser); } finally { await browser.close(); await server.close(); }
}

async function run(browser) {
  const shots = path.join(here, 'shots');
  fs.mkdirSync(shots, { recursive: true });
  const errors = [];
  async function open(query, options = {}) {
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 }, ...options });
    page.on('pageerror', (e) => errors.push(String(e)));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(`${base}?${query}`);
    await page.waitForSelector('body[data-ready]');
    return page;
  }
  for (const theme of ['light', 'dark']) { const p = await open(`theme=${theme}&ref`); await p.screenshot({ path: path.join(shots, `widgets-${theme}.png`), fullPage: true }); await p.close(); }

  const page = await open('theme=light&lang=ko&ref'), w = (id) => page.locator(`[data-w="${id}"] > :last-child`);
  const box = async (at) => { const b = await (typeof at === 'string' ? w(at) : at).boundingBox(); return [Math.round(b.width), Math.round(b.height)]; };
  const style = (at, name) => (typeof at === 'string' ? w(at) : at).evaluate((n, k) => getComputedStyle(n)[k], name);
  const said = async (what) => { const v = await page.evaluate(() => window.said?.splice(0) ?? []); return what ? v.filter((x) => x[0] === what).map((x) => x.slice(1)) : v; };
  const focused = () => page.evaluate(() => { const n = document.activeElement; return n.getAttribute('aria-label') || n.textContent || n.tagName; });
  const key = (...keys) => keys.reduce((p, k) => p.then(() => page.keyboard.press(k)), Promise.resolve());
  const step = async (name, fn) => { try { await fn(); console.log(`ok   ${name}`); } catch (e) { process.exitCode = 1; console.log(`FAIL ${name}\n     ${String(e.message ?? e).split('\n').slice(0, 12).join('\n     ')}`); await page.keyboard.press('Escape'); await page.keyboard.press('Escape'); await said(); } };

  await step('sizes', async () => {
    const sizes = { 'button-choice-confirm': [100, 32], 'button-window-regular': [58, 24], 'button-parameter-regular': [120, 26], text: [120, 31], spin: [120, 31], combo: [120, 31], 'check-on': [18, 18], toggle: [27, 16], 'mode-advanced': [48, 20], title: [390, 30], tabs: [390, 31], 'color-one': [20, 20], 'color-wide': [44, 20] };
    for (const [id, size] of Object.entries(sizes)) { const target = { title: '.vs-title', tabs: '.vs-tabs' }[id]; assert.deepEqual(await box(target ? w(id).locator(target) : id), size, id); }
    const pill = await box('pill');
    assert.equal(pill[1], 24); assert.ok(Math.abs(pill[0] - 70) <= 1, `switch ${pill[0]}, the program 70`);
  });
  await step('colours in light and dark', async () => {
    const colours = async (p, id, name) => p.locator(`[data-w="${id}"] > :last-child`).evaluate((n, k) => getComputedStyle(n)[k], name);
    assert.equal(await style('button-choice-confirm', 'backgroundColor'), 'rgb(255, 143, 74)');
    assert.equal(await style('button-choice-confirm-focus', 'borderColor'), 'rgb(255, 200, 154)');
    assert.equal(await style('button-choice-alert-hover', 'backgroundColor'), 'rgb(225, 71, 71)');
    assert.equal(await style('text-off', 'backgroundColor'), 'rgb(240, 240, 241)');
    const dark = await open('theme=dark');
    assert.equal(await colours(dark, 'button-choice-confirm', 'backgroundColor'), 'rgb(230, 122, 46)');
    assert.equal(await colours(dark, 'button-choice-regular', 'backgroundColor'), 'rgb(62, 62, 69)');
    assert.equal(await colours(dark, 'text', 'borderTopColor'), 'rgb(74, 74, 81)');
    const before = await dark.locator('[data-w="icon-button"] img').getAttribute('src');
    await dark.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
    await dark.waitForFunction((old) => document.querySelector('[data-w="icon-button"] img').src !== old, before);
    await dark.close();
  });

  await step('text field: Enter and leaving hand the value over once, a refused one comes back', async () => {
    const field = w('text').locator('input');
    await field.click(); await field.fill('0.5'); await key('Enter', 'Tab');
    assert.deepEqual(await said('text'), [['0.5']]);
    await w('text').locator('.vs-unit').click();
    assert.equal(await focused(), 'width');
    const number = w('text-parse').locator('input');
    await number.fill('x'); await key('Tab'); assert.equal(await number.inputValue(), '1.5');
    await number.fill('2'); await key('Tab'); assert.deepEqual(await said('number'), [[2]]);
  });
  await step('spin box: arrows, buttons, limits, repeat', async () => {
    const field = w('spin').locator('input'), up = w('spin').locator('.vs-spin-half').first();
    await field.click(); await key('ArrowUp', 'ArrowUp', 'ArrowDown');
    assert.deepEqual(await said('spin'), [[3], [4], [3]]);
    await up.click(); assert.equal(await field.inputValue(), '4'); assert.equal(await focused(), 'walls');
    await up.hover(); await page.mouse.down(); await page.waitForTimeout(1300); await page.mouse.up();
    assert.equal(await field.inputValue(), '9');
    await field.fill('12a'); await key('Enter'); assert.equal(await field.inputValue(), '9');
    assert.equal(await field.getAttribute('aria-valuenow'), '9');
  });

  await step('combo box: place, rows, keyboard, focus stays', async () => {
    await said();
    const combo = w('combo'), list = page.locator('.vs-list').first();
    await combo.focus(); await key('ArrowDown');
    assert.deepEqual(await said('combo'), [['back']]); // changes at once, without opening
    await combo.click();
    const a = await combo.boundingBox(), b = await list.boundingBox();
    assert.equal(Math.round(Math.min(Math.abs(b.y - a.y - a.height), Math.abs(a.y - b.y - b.height))), 6);
    assert.deepEqual([b.width, b.height], [120, 150]); // five rows of 30 px, as wide as the box
    assert.equal(await list.locator('[aria-selected=true]').textContent(), '뒤쪽 정렬');
    await key('Escape'); assert.equal(await list.count(), 0); assert.equal(await focused(), 'seam: 뒤쪽 정렬');
    await key('Enter', 'Home', 'ArrowDown');
    assert.equal(await combo.getAttribute('aria-expanded'), 'true');
    assert.equal(await page.locator(`#${await combo.getAttribute('aria-activedescendant')}`).textContent(), '정렬');
    await key('Enter');
    assert.deepEqual(await said('combo'), [['aligned']]); assert.equal(await focused(), 'seam: 정렬');
    await combo.click(); await combo.click(); assert.equal(await list.count(), 0); // the second click closes
    await combo.click(); await page.mouse.click(5, 5); assert.equal(await list.count(), 0);
  });
  await step('combo box: heading, second list, disabled row, command', async () => {
    const combo = w('combo-groups'), lists = page.locator('.vs-list');
    await combo.click();
    await lists.first().getByText('Bambu', { exact: true }).hover();
    const main = await lists.first().boundingBox(), row = await lists.first().getByText('Bambu', { exact: true }).locator('..').boundingBox(), sub = await lists.nth(1).boundingBox();
    assert.equal(Math.round(main.x + main.width - sub.x), 5); assert.equal(Math.round(sub.y), Math.round(row.y));
    await lists.nth(1).getByText('Bambu PETG HF').click();
    assert.deepEqual(await said('filament'), [['petg']]); assert.equal(await lists.count(), 0);
    await key('Enter', 'Home', 'ArrowRight', 'End', 'Enter');
    assert.deepEqual(await said('filament'), [['abs']]);
    await combo.click(); await lists.getByText('Not for this printer').click({ force: true }); assert.equal(await lists.count(), 1);
    await lists.getByText('-- 필라멘트 추가/제거 --').click();
    assert.deepEqual(await said(), [['command']]); assert.match(await combo.textContent(), /Bambu ABS/);
  });
  await step('combo box: 366 rows show fifteen and a half, letters find a row', async () => {
    await w('combo-many').click();
    const rows = page.locator('.vs-list-rows');
    assert.ok((await rows.boundingBox()).height <= 465);
    assert.ok(await page.locator('[aria-selected=true].vs-list-row').evaluate((n) => { const r = n.getBoundingClientRect(), b = n.parentNode.getBoundingClientRect(); return r.top >= b.top && r.bottom <= b.bottom; }));
    await page.keyboard.type('printer 300'); await key('Enter');
    assert.deepEqual(await said('many'), [[299]]);
    // Some time after a letter Space chooses again.
    await w('combo').click(); await key('End'); await page.keyboard.type('x'); await page.waitForTimeout(900); await key('Space');
    assert.equal(await page.locator('.vs-list').count(), 0); await said();
  });
  await step('editable combo box', async () => {
    const field = w('combo-edit').locator('input');
    await field.fill('0.35'); await key('Enter'); assert.deepEqual(await said('edit'), [['0.35']]);
    await w('combo-edit').locator('.vs-combo-icon').click(); await page.locator('.vs-list').getByText('0.6').click();
    assert.deepEqual(await said('edit'), [[0.6]]); assert.equal(await field.inputValue(), '0.6');
  });

  await step('check box, radio, switches by keyboard and mouse', async () => {
    await said();
    await w('check-label').click(); await key('Space'); assert.deepEqual(await said('check'), [[true], [false]]);
    const half = w('check-half'); await half.click(); assert.equal(await half.evaluate((n) => n.half), false);
    const radio = w('radio').locator('input');
    await radio.first().focus(); await key('ArrowDown', 'ArrowDown'); assert.deepEqual(await said('radio'), [['project'], ['user']]);
    await w('pill').click(); await key('Space'); assert.deepEqual(await said('pill'), [[true], [false]]);
    const mode = w('mode-advanced'), r = await mode.boundingBox();
    await page.mouse.click(r.x + 44, r.y + 10); await page.mouse.click(r.x + 3, r.y + 10);
    assert.deepEqual(await said('mode'), [['expert'], ['simple']]);
    await key('ArrowRight'); assert.deepEqual(await said('mode'), [['advanced']]);
    assert.equal(await mode.locator('input').getAttribute('aria-valuetext'), '고급 설정');
    await w('segments').getByRole('radio').first().focus(); await key('ArrowRight'); assert.deepEqual(await said('segments'), [['Custom']]);
  });
  await step('tabs: arrows, the line under the chosen one, folding', async () => {
    const tabs = w('tabs').getByRole('tab');
    await tabs.first().click(); await key('ArrowRight', 'End'); assert.deepEqual(await said('tab'), [[1], [5]]);
    assert.equal(await tabs.last().getAttribute('aria-selected'), 'true'); assert.equal(await focused(), '기타');
    const shown = await w('tabs-narrow').getByRole('tab').allTextContents();
    assert.ok(shown.includes('다중 재료') && shown.includes('기타') && !shown.includes('품질'), String(shown));
    const title = w('title-folds'); await title.getByText('프린터').click(); await title.getByRole('button', { name: 'settings' }).click();
    assert.deepEqual(await said(), [['fold', false], ['settings']]);
  });

  await step('tree: selection, keyboard, folding, renaming', async () => {
    const tree = w('tree').locator('.vs-tree'), rows = tree.locator('.vs-tree-row'), row = (t) => rows.filter({ hasText: t });
    assert.equal(await rows.count(), 6);
    await row('starter_cube').locator('.vs-tree-label').click(); assert.deepEqual(await said('select'), [[['o2']]]);
    await key('Home'); await key('Shift+ArrowDown'); assert.deepEqual((await said('select')).at(-1), [['p1', 'o1']]);
    await key('ArrowDown', 'ArrowUp', 'ArrowLeft'); assert.equal(await rows.count(), 4);
    await key('ArrowRight'); assert.equal(await rows.count(), 6);
    await row('정육면체').locator('.vs-tree-label').click(); await key('F2');
    const field = tree.locator('.vs-tree-field'); assert.equal(await field.inputValue(), '정육면체');
    await field.fill(''); await key('Enter'); assert.equal(await field.count(), 1); // refused
    await field.fill('Cube 2'); await key('Enter'); assert.deepEqual((await said('rename')).at(-1), ['o1', 'Cube 2']);
    assert.equal(await tree.evaluate((n) => n === document.activeElement), true);
    await row('원기둥').getByRole('button', { name: 'filament' }).click(); assert.deepEqual(await said('fila'), [['v1']]);
    await row('원기둥').locator('.vs-tree-label').click({ button: 'right' });
    await page.getByRole('menuitem', { name: 'Delete' }).click(); assert.deepEqual(await said('delete'), [[['v1']]]);
  });
  await step('grid: cells by arrows, into a field and back', async () => {
    const grid = w('grid');
    await grid.getByText('Cube').click(); await key('ArrowRight', 'ArrowDown'); assert.deepEqual((await said('at')).at(-1), [[2, 'height']]);
    await key('Enter'); assert.equal(await focused(), 'height'); await page.keyboard.type('0.3'); await key('Enter');
    assert.deepEqual(await said('cell'), [[2, '0.3']]);
    await key('Escape'); assert.equal(await page.evaluate(() => document.activeElement.tagName), 'TD');
    await grid.getByRole('button', { name: 'Name' }).click(); await grid.getByRole('button', { name: 'Name' }).click();
    assert.deepEqual(await said('sort'), [[{ id: 'name', down: false }], [{ id: 'name', down: true }]]);
  });

  await step('menu: rows, submenu, checked entries, focus return', async () => {
    const button = w('menu'), item = (name) => page.getByRole('menuitem', { name });
    await button.click();
    const menu = page.locator('.vs-menu').first();
    assert.equal(await menu.locator('> *').count(), 5); // the lines at the ends and the double one are gone
    assert.equal((await item('기본 모델 추가').boundingBox()).height, 25);
    assert.equal(await item('나중에').getAttribute('aria-disabled'), 'true'); // an action nobody has built yet
    await key('ArrowDown', 'ArrowRight'); assert.equal(await focused(), '정육면체');
    const a = await menu.boundingBox(), b = await page.locator('.vs-menu').nth(1).boundingBox();
    assert.deepEqual([Math.round(a.x + a.width - b.x), Math.round(b.y - a.y)], [1, 0]);
    await key('ArrowLeft'); assert.equal(await focused(), '기본 모델 추가'); assert.equal(await page.locator('.vs-menu').count(), 1);
    await key('ArrowDown', 'ArrowDown'); assert.equal(await focused(), '이름표 보기'); // over the disabled one
    await key('Enter'); assert.equal(await page.evaluate(() => window.names), true); assert.equal(await focused(), 'openMenu');
    await button.click(); assert.equal(await page.getByRole('menuitemcheckbox').getAttribute('aria-checked'), 'true');
    await page.locator('.vs-menu').dispatchEvent('keydown', { key: '이', bubbles: true }); assert.equal(await focused(), '이름표 보기'); await key('Escape'); assert.equal(await page.locator('.vs-menu').count(), 0); assert.equal(await focused(), 'openMenu');
    await said();
    const wide = await page.evaluate(async () => { const ui = await import('/src/ui/index.js'); ui.openMenu([{ label: 'a long name '.repeat(40), run() {} }], { x: 10, y: 10 }); const { width } = document.querySelector('.vs-menu').getBoundingClientRect(); ui.closePopups(); return width; });
    assert.ok(wide <= 600, `a menu ${wide} px wide`);
    await w('context').click({ button: 'right' }); await item('기본 모델 추가').hover(); await item('정육면체').click(); assert.deepEqual(await said(), [['cube']]);
  });

  await step('message box: picture, buttons, keys, "Remember my choice"', async () => {
    const button = w('ask'), dialog = page.getByRole('alertdialog');
    await button.click();
    assert.equal(await dialog.getAttribute('aria-modal'), 'true');
    assert.equal(await focused(), '예');
    const yes = await dialog.getByRole('button', { name: '예', exact: true }).boundingBox(), no = await dialog.getByRole('button', { name: '아니오' }).boundingBox(), whole = await dialog.boundingBox();
    assert.deepEqual([yes.width, yes.height, no.x - yes.x - yes.width, Math.round(whole.y + whole.height - no.y - no.height)], [100, 32, 10, 11]);
    assert.equal(await dialog.locator('.vs-dialog-body img').evaluate((n) => n.width), 64);
    assert.equal(await page.locator('main').evaluate((n) => n.inert), true);
    await key('ArrowLeft'); assert.equal(await focused(), '취소'); await key('ArrowRight', 'ArrowRight'); assert.equal(await focused(), '아니오');
    await key('Escape'); assert.deepEqual(await said('ask'), [['cancel']]); assert.equal(await focused(), 'ask'); assert.equal(await page.locator('main').evaluate((n) => n.inert), false);
    await button.click(); await dialog.locator('.vs-ask-text').click(); await key('Enter'); assert.deepEqual(await said('ask'), [['yes']]); // the default button, wherever somebody clicked
    await button.click(); await dialog.getByText('선택 기억하기.').click(); await dialog.getByRole('button', { name: '아니오' }).click(); assert.deepEqual(await said('ask'), [['no']]);
    await button.click(); await page.waitForTimeout(100); assert.deepEqual(await said('ask'), [['no']]); assert.equal(await dialog.count(), 0); // answered by itself
  });
  await step('dialog: first field, focus trap, list and second dialog on top, Enter', async () => {
    await w('dialog').click();
    const dialog = page.getByRole('dialog');
    assert.equal(await focused(), 'name');
    const stops = new Set(); for (let i = 0; i < 12; i++) { await key('Tab'); stops.add(await page.evaluate(() => document.activeElement.closest('.vs-dialog') !== null)); }
    assert.deepEqual([...stops], [true]);
    await dialog.getByRole('combobox').click(); await page.locator('.vs-list').getByText('무작위').click(); assert.match(await dialog.getByRole('combobox').textContent(), /무작위/);
    await dialog.getByRole('combobox').click(); await key('Escape'); assert.equal(await dialog.count(), 1); // Esc closed the list only
    await dialog.getByRole('button', { name: 'ask' }).click(); assert.equal(await page.getByRole('alertdialog').count(), 1);
    await key('Escape'); assert.equal(await focused(), 'ask'); assert.equal(await dialog.count(), 1);
    await dialog.getByRole('textbox').click(); await key('Enter'); assert.deepEqual(await said('dialog'), [['ok']]); assert.equal(await focused(), 'openDialog');
    // Moved to the corner, then the window gets smaller: it stays inside.
    await w('dialog').click(); const title = await dialog.locator('.vs-dialog-caption').boundingBox();
    await page.mouse.move(title.x + 50, title.y + 10); await page.mouse.down(); await page.mouse.move(1150, 780, { steps: 3 }); await page.mouse.up();
    await page.setViewportSize({ width: 900, height: 600 }); await page.waitForTimeout(100);
    const at = await dialog.boundingBox(); assert.ok(at.x + at.width <= 901 && at.y + at.height <= 601, JSON.stringify(at));
    await key('Escape'); await page.setViewportSize({ width: 1200, height: 800 }); await said();
    await w('about').click(); assert.equal(await page.evaluate(() => document.activeElement.classList.contains('vs-about')), true, 'not the link at the end'); await dialog.getByRole('button', { name: '라이선스 정보' }).click(); assert.equal(await page.locator('.vs-license').count(), 1);
    await key('Escape', 'Escape'); assert.equal(await dialog.count(), 0);
  });
  await step('tooltips: pointer, keyboard, cut labels', async () => {
    const tip = page.locator('.vs-tooltip');
    await w('icon-button').hover(); await tip.waitFor(); assert.equal(await tip.textContent(), '현재 프로세스 저장');
    await page.mouse.move(2, 2); assert.equal(await tip.count(), 0);
    await w('button-cut').hover(); await tip.waitFor(); assert.match(await tip.textContent(), /^A label that is far too long/);
    await page.mouse.move(2, 2);
    await w('button-expanded').locator('button').focus(); await key('Tab'); await tip.waitFor(); assert.equal(await focused(), '현재 프로세스 저장');
  });

  await step('canvas panels: slider and number together, drag, tools', async () => {
    const paint = w('im-paint'), brush = paint.getByRole('spinbutton', { name: '붓 크기' });
    assert.equal(await brush.inputValue(), '1.00');
    await brush.click(); await page.keyboard.type('3'); await key('Enter'); assert.deepEqual((await said('brush')).at(-1), [3]);
    assert.equal(await paint.getByRole('slider', { name: '붓 크기' }).inputValue(), '3');
    await paint.getByRole('slider', { name: '붓 크기' }).focus(); await key('ArrowRight'); assert.equal(await brush.inputValue(), '3.01');
    const r = await w('im-scale').getByRole('spinbutton').first().boundingBox();
    assert.deepEqual([r.width, r.height], [61, 21]);
    await said(); await page.mouse.move(r.x + 20, r.y + 10); await page.mouse.down(); await page.mouse.move(r.x + 60, r.y + 10, { steps: 4 }); await page.mouse.up();
    assert.deepEqual(await said('im'), [[102]]); // 40 px, 0.05 each
    await paint.getByRole('radio').first().focus(); await key('ArrowRight'); assert.deepEqual(await said('tool'), [['sphere']]);
    await paint.getByRole('slider', { name: '단면도' }).focus(); await key('End'); await paint.getByRole('button', { name: '방향 초기화' }).click(); assert.equal((await said('reset')).length, 1);
    await w('im-scale').getByRole('combobox').click(); await page.locator('.vs-im-list').getByText('객체 좌표').click(); assert.deepEqual(await said('axes'), [['object']]);
    await paint.locator('.vs-im-help').hover(); await page.locator('.vs-tooltip-canvas').waitFor();
  });
  await step('everything that can be used has a name', async () => {
    const nameless = await page.evaluate(() => [...document.querySelectorAll('button, input, [role]')].filter((n) => n.matches('button, [role=combobox], [role=switch], [role=tab], [role=radio], input[type=checkbox], input[role=spinbutton]') && !n.closest('[aria-hidden=true]')).filter((n) => !(n.getAttribute('aria-label') || n.textContent.trim() || n.closest('label')?.textContent.trim())).map((n) => `${n.closest('[data-w]')?.dataset.w}: ${n.outerHTML.slice(0, 80)}`));
    assert.deepEqual(nameless.filter((n) => !/^(spin-unit|spin-off|card)/.test(n)), []);
  });
  await page.close();

  await step('phone: a list and a menu are sheets, a dialog takes the width', async () => {
    const phone = await open('theme=light&lang=ko', { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }), p = (id) => phone.locator(`[data-w="${id}"] > :last-child`);
    await p('combo-many').tap();
    const sheet = await phone.locator('.vs-list').boundingBox(); assert.deepEqual([sheet.x, Math.round(sheet.y + sheet.height)], [0, 844]);
    await phone.locator('.vs-list-search').fill('Printer 21'); assert.equal(await phone.locator('.vs-list-row:visible').count(), 11);
    await phone.locator('.vs-list-row:visible').first().tap(); assert.match(await p('combo-many').textContent(), /Printer 21/);
    await p('combo-many').tap(); await phone.locator('.vs-list-search').fill('Printer 30'); await phone.keyboard.press('Enter'); assert.match(await p('combo-many').textContent(), /Printer 30$/);
    // A finger held on a row of the tree opens its menu, also where the browser has no contextmenu event.
    await p('tree').scrollIntoViewIfNeeded();
    const row = await p('tree').locator('.vs-tree-label').nth(1).boundingBox(), touch = await phone.context().newCDPSession(phone);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: row.x + 8, y: row.y + 8 }] }); await phone.waitForTimeout(700);
    assert.equal(await phone.locator('.vs-menu').count(), 1);
    await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] }); await phone.waitForTimeout(100);
    assert.equal(await phone.locator('.vs-menu').count(), 1); await phone.keyboard.press('Escape');
    await p('ask-info').tap(); assert.equal((await phone.getByRole('alertdialog').boundingBox()).width, 390); await phone.getByRole('button', { name: '확인' }).last().tap();
    await phone.close();
  });
  assert.deepEqual(errors, [], 'errors in the page');
  console.log(process.exitCode ? 'widgets: some steps failed' : 'widgets: all good');
}
