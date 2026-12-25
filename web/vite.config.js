import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from 'vite';

// One version for the generated files, whose names stay the same from release to release.
const hash = createHash('sha256');
for (const dir of ['public/engine', 'public/data']) if (fs.existsSync(dir))
  for (const f of fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && !/\.(png|webp)$/.test(e.name)).map((e) => path.join(e.parentPath, e.name)).sort()) hash.update(f).update(fs.readFileSync(f));
process.env.VITE_DATA_VERSION = hash.digest('hex').slice(0, 12);

export default defineConfig({
  base: './', // works on any path: GitHub Pages serves the site from /VerSlicer/
  build: { target: 'es2022', chunkSizeWarningLimit: 1200 },
  worker: { format: 'es' },
});
