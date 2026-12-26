import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';

import { TEXT, WARNINGS } from '../../src/i18n.js';

const root = new URL('../../../', import.meta.url);

test('every interface text has Korean and English with the same blanks', () => {
  const blanks = (s) => [...String(s).matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort().join();
  for (const [key, both] of Object.entries(TEXT)) {
    assert.equal(both.length, 2, key);
    assert.ok(both[0] && both[1], key);
    assert.equal(blanks(both[0]), blanks(both[1]), key);
  }
});

test('every warning code of the engine is put into words', () => {
  const read = (file) => fs.readFileSync(new URL(file, root), 'utf8');
  const names = Object.fromEntries([...read('src/libslic3r/GCode/GCodeProcessor.hpp').matchAll(/^#define ([A-Z_]+) +"([a-z_]+)"/gm)].map((m) => [m[1], m[2]]));
  const codes = [...read('src/libslic3r/GCode/GCodeProcessor.cpp').matchAll(/warning\.msg += ([A-Z_]+);/g)].map((m) => names[m[1]]);
  for (const m of read('web/engine/src/engine.cpp').matchAll(/m_warnings\.push_back\(\{\{"text", "([a-z_]+)"/g)) codes.push(m[1]);
  assert.ok(codes.length >= 7, codes.join());
  for (const code of codes) assert.ok(code in WARNINGS, code);
});

const src = new URL('web/src/', root);
const code = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(new URL(f, src), 'utf8')]);
// Each folder brings its own wording in a texts.js.
for (const [f] of code) if (/(^|\/)texts\.js$/.test(f)) await import(new URL(f, src));

test('every text the page asks for exists', () => {
  const wanted = new Set();
  for (const [, text] of code) {
    for (const m of text.matchAll(/\bt\('(\w+)'/g)) wanted.add(m[1]);
    for (const m of text.matchAll(/const FRIENDLY = \{(.*?)\};/gs)) for (const v of m[1].matchAll(/: '(\w+)'/g)) wanted.add(v[1]);
  }
  for (const m of fs.readFileSync(new URL('web/index.html', root), 'utf8').matchAll(/data-t(?:-\w+)?="(\w+)"/g)) wanted.add(m[1]);
  assert.ok(wanted.size > 100);
  assert.deepEqual([...wanted].filter((k) => !TEXT[k]), []);
});

// ---- the desktop's wording ------------------------------------------------------------------------

const unquote = (s) => s.replace(/\\(u\{?[0-9a-fA-F]+\}?|x[0-9a-fA-F]{2}|.)/g, (_, c) => (c[0] === 'n' ? '\n' : c[0] === 't' ? '\t' : c[0] === 'u' && c.length > 1 ? String.fromCodePoint(parseInt(c.replace(/[u{}]/g, ''), 16)) : c));
const joined = (text) => [...text.matchAll(/(?:"(?:[^"\\\n]|\\.)*"\s*)+/g)].map((m) => [...m[0].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => unquote(x[1])).join(''));
const desktop = new Set();
for (const dir of ['src/slic3r/', 'src/libslic3r/']) for (const f of fs.readdirSync(new URL(dir, root), { recursive: true })) if (/\.(cpp|hpp|mm)$/.test(f)) for (const text of joined(fs.readFileSync(new URL(dir + f, root), 'utf8'))) desktop.add(text);
for (const text of joined(fs.readFileSync(new URL('localization/i18n/ko/OrcaSlicer_ko.po', root), 'utf8').replace(/^msg(id|str|ctxt) /gm, ''))) desktop.add(text);

test("every tr('…') is a text of the desktop program", () => {
  const unknown = [];
  for (const [f, text] of code) for (const m of text.matchAll(/\btr\(\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")\s*[,)]/g)) { const t = unquote(m[1] ?? m[2]); if (!desktop.has(t)) unknown.push(`${f}: ${t}`); }
  assert.deepEqual(unknown, [], 'page-only wording belongs into a texts.js');
});

test("the names of the commands are the desktop's", async () => {
  const { all } = await import('../../src/core/actions-registry.js');
  await import('../../src/core/commands.js');
  const unknown = all().filter((a) => typeof a.label !== 'function').map((a) => [a.label].flat()[0].replace(/…$/, '')).filter((label) => !desktop.has(label));
  assert.deepEqual(unknown, []);
});

test('several texts of the engine are translated line by line, one text of several lines as a whole', async () => {
  const { lang, trLines } = await import('../../src/i18n.js'), before = lang.engine;
  lang.engine = { '%1% is too close to others.': '%1%: 너무 가깝습니다.', 'Temperatures do not match.': '온도가 맞지 않습니다.', 'First line.\nSecond line.\n': '첫째 줄.\n둘째 줄.\n' };
  assert.equal(trLines('Temperatures do not match.\ntwo is too close to others.\n'), '온도가 맞지 않습니다.\ntwo: 너무 가깝습니다.');
  assert.equal(trLines('First line.\nSecond line.\n'), '첫째 줄.\n둘째 줄.');
  lang.engine = before;
});
