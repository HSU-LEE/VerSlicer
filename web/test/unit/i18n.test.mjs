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
