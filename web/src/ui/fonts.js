// NanumGothic, the font of the program on a Korean system (data/fonts, OFL.txt beside the files): 4 MB in two files. On a
// first visit these would take the line from the engine, so they wait for it; until then the page has the font of the system.

const FACES = [['Regular', '400', 'local("NanumGothic")'], ['Bold', '700', 'local("NanumGothic Bold"), local("NanumGothicBold")']];
const face = (weight, src) => new FontFace('NanumGothic', src, { weight, display: 'swap' });

/** base: address of the page; free: a promise, the line is free. Resolves when the font is there, or cannot be had. */
export async function koreanFont(base, free) {
  const files = FACES.map(([file, weight, local]) => ({ weight, local, url: `${base}data/fonts/NanumGothic-${file}.ttf` }));
  const get = (src) => Promise.all(files.map((f) => face(f.weight, src(f)).load())).then((faces) => { for (const f of faces) document.fonts.add(f); return true; }, () => false);
  if (await get((f) => f.local)) return true;
  const kept = await Promise.all(files.map((f) => globalThis.caches?.match(f.url))).catch(() => [null]); // by the service worker, on an earlier visit
  if (!kept.every(Boolean)) await free;
  return get((f) => `url("${f.url}")`);
}
