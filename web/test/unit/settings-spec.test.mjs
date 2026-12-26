import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import { readLayout } from '../../scripts/build-data.mjs';

// The page draws its settings from web/spec. A setting that is new in the desktop's Tab.cpp has to be added there.
const spec = (name) => JSON.parse(fs.readFileSync(new URL(`../../spec/${name}`, import.meta.url), 'utf8'));
const pages = spec('03-settings.json'), options = spec('03-options.json');
const keys = new Set(pages.flatMap((p) => p.groups.flatMap((g) => g.lines.flatMap((l) => l.options ?? []))));

test('every setting of the desktop pages is in the specification', async () => {
  const layout = Object.values(await readLayout()).flat().flatMap((p) => p.groups.flatMap((g) => g.rows.flatMap((r) => r.keys)));
  assert.ok(layout.length > 500);
  assert.deepEqual(layout.filter((k) => !keys.has(k)), []);
});

test('every setting has a control and a mode', () => {
  assert.deepEqual([...keys].filter((k) => !options[k]?.control || !['simple', 'advanced', 'expert', 'develop'].includes(options[k].mode)), []);
});
