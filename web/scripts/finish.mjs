// After `vite build`: stamp the service worker and write the files GitHub Pages expects.
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dist = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../dist');
const hash = createHash('sha256');
async function walk(dir) {
  for (const e of (await fs.readdir(dir, { withFileTypes: true })).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) await walk(p);
    else if (e.name !== 'sw.js') hash.update(path.relative(dist, p)).update(await fs.readFile(p));
  }
}
await walk(dist);
const version = hash.digest('hex').slice(0, 12);
const sw = path.join(dist, 'sw.js');
await fs.writeFile(sw, (await fs.readFile(sw, 'utf8')).replace("const VERSION = 'dev'", `const VERSION = '${version}'`));
await fs.writeFile(path.join(dist, '.nojekyll'), '');
for (const need of ['engine/verslicer.js', 'engine/verslicer.wasm', 'data/printers.json', 'data/samples/benchy.drc'])
  await fs.access(path.join(dist, need)).catch(() => { throw new Error(`dist/${need} is missing: run "npm run data" and web/engine/build.sh first`); });
console.log(`site ready: ${version}`);
