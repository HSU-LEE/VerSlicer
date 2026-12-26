// Vite for tests and for looking at a page: no reload while somebody edits, any number at the same time, all icons of the
// program also when data/icons.json does not have them yet.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createServer } from 'vite';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'), images = path.resolve(web, '../resources/images');
export const CHROMIUM = { args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] };

/** The generated files a fresh checkout does not have, and the fonts of the program for comparing. */
const extras = { name: 'extras', configureServer(server) {
  server.middlewares.use((req, res, next) => {
    const url = decodeURIComponent(req.url.split('?')[0]), font = /^\/ref\/fonts\/([\w-]+\.ttf)$/.exec(url), picture = /^\/data\/images\/([\w-]+\.png)$/.exec(url);
    if (font) { res.setHeader('Content-Type', 'font/ttf'); res.end(fs.readFileSync(path.resolve(web, '../resources/fonts', font[1]))); return; }
    if (picture && fs.existsSync(path.join(images, picture[1]))) { res.setHeader('Content-Type', 'image/png'); res.end(fs.readFileSync(path.join(images, picture[1]))); return; }
    if (url !== '/data/icons.json') { next(); return; }
    res.setHeader('Content-Type', 'application/json'); // all of them: a page shows icons that src/ does not name yet
    res.end(JSON.stringify(Object.fromEntries(fs.readdirSync(images).filter((f) => f.endsWith('.svg')).map((f) => [f.slice(0, -4), fs.readFileSync(path.join(images, f), 'utf8').replace(/<\?xml[^>]*>/, '')]))));
  });
} };
/** port 0: any free one. Answers { url, close }. */
export async function serve(port = 0) {
  const server = await createServer({ root: web, logLevel: 'error', plugins: [extras], server: { port, host: '127.0.0.1', hmr: false, watch: null }, optimizeDeps: { noDiscovery: true, include: ['@anthropic-ai/sdk'] } });
  await server.listen();
  return { url: `http://127.0.0.1:${server.httpServer.address().port}/`, close: () => server.close() };
}
