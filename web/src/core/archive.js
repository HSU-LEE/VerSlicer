// ZIP files and what a 3MF says about itself, read in the page. Pure: bytes in, plain data out.

const text = (bytes) => new TextDecoder().decode(bytes);

/** The files of a ZIP: [{ name, size, read() → Promise<Uint8Array> }]; folders are left out. Throws when it is none. */
export function entries(buffer) {
  const bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer), view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 65_558 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0 || view.getUint32(end, true) !== 0x06054b50) throw new Error('not_a_zip');
  const list = [];
  let at = view.getUint32(end + 16, true);
  for (let n = view.getUint16(end + 10, true); n > 0 && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; n--) {
    const flags = view.getUint16(at + 8, true), method = view.getUint16(at + 10, true), packed = view.getUint32(at + 20, true), size = view.getUint32(at + 24, true);
    const long = view.getUint16(at + 28, true), raw = bytes.subarray(at + 46, at + 46 + long), start = view.getUint32(at + 42, true);
    const name = (flags & 0x800 ? text(raw) : old(raw)).replaceAll('\\', '/');
    at += 46 + long + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    if (name.endsWith('/')) continue;
    list.push({ name, size, read: async () => {
      if (flags & 1) throw new Error('encrypted');
      const from = start + 30 + view.getUint16(start + 26, true) + view.getUint16(start + 28, true), body = bytes.subarray(from, from + packed);
      if (method === 0) return body.slice();
      if (method !== 8) throw new Error('unknown_packing');
      return new Uint8Array(await new Response(new Blob([body]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer());
    } });
  }
  return list;
}
let sums = null;
function crc32(bytes) {
  sums ??= Uint32Array.from({ length: 256 }, (_, n) => { for (let k = 0; k < 8; k++) n = n & 1 ? (n >>> 1) ^ 0xedb88320 : n >>> 1; return n; });
  let c = -1;
  for (const b of bytes) c = sums[(c ^ b) & 255] ^ (c >>> 8);
  return ~c >>> 0;
}
/** A ZIP of files as they are, not packed: [{ name, bytes }] → Blob. For several files at once: a page can save only one without being asked. */
export function zip(files) {
  const parts = [], list = [], now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1), date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
  let at = 0;
  const head = (size, fill) => { const view = new DataView(new ArrayBuffer(size)); fill(view); return new Uint8Array(view.buffer); };
  for (const { name, bytes } of files) {
    const raw = new TextEncoder().encode(name), sum = crc32(bytes);
    const same = (view, from) => { view.setUint16(from, 20, true); view.setUint16(from + 2, 0x800, true); view.setUint16(from + 6, time, true); view.setUint16(from + 8, date, true); view.setUint32(from + 10, sum, true); view.setUint32(from + 14, bytes.length, true); view.setUint32(from + 18, bytes.length, true); view.setUint16(from + 22, raw.length, true); };
    parts.push(head(30, (v) => { v.setUint32(0, 0x04034b50, true); same(v, 4); }), raw, bytes);
    const offset = at;
    list.push(head(46, (v) => { v.setUint32(0, 0x02014b50, true); v.setUint16(4, 20, true); same(v, 6); v.setUint32(42, offset, true); }), raw);
    at += 30 + raw.length + bytes.length;
  }
  const size = list.reduce((n, a) => n + a.length, 0);
  return new Blob([...parts, ...list, head(22, (v) => { v.setUint32(0, 0x06054b50, true); v.setUint16(8, files.length, true); v.setUint16(10, files.length, true); v.setUint32(12, size, true); v.setUint32(16, at, true); })], { type: 'application/zip' });
}

/** Names without the UTF-8 flag: what macOS and Korean Windows write in practice. */
function old(raw) {
  for (const kind of ['utf-8', 'euc-kr']) try { return new TextDecoder(kind, { fatal: true }).decode(raw); } catch { /* the next */ }
  return String.fromCharCode(...raw);
}

/** Who wrote a 3MF, and what it carries: { from: 'own' | 'bambu' | 'prusa' | 'other', version, config: the project's settings or null, models: it has some,
 *  gcodes: the plates with G-code, from 0, broken: it is no ZIP, or only a part of one } (bbs_3mf.cpp). */
export async function about3mf(buffer) {
  const facts = { from: 'other', version: '', config: null, models: true, gcodes: [] };
  let files;
  try { files = entries(buffer); } catch { return { ...facts, broken: true }; }
  facts.gcodes = files.map((f) => /^metadata\/plate_(\d+)\.gcode$/i.exec(f.name)?.[1] - 1).filter((n) => n >= 0).sort((a, b) => a - b);
  const find = (name) => files.find((f) => f.name.toLowerCase() === name), model = find('3d/3dmodel.model'), config = find('metadata/project_settings.config');
  try {
    // The names stand in front of the meshes.
    const whole = model ? await model.read() : new Uint8Array(), head = text(whole.subarray(0, 20_000)), meta = (name) => new RegExp(`<metadata name="${name}"[^>]*>([^<]*)<`).exec(head)?.[1].trim();
    const own = meta('Verslicer') ?? meta('OrcaSlicer'), app = meta('Application') ?? '';
    if (own !== undefined) Object.assign(facts, { from: 'own', version: own, foreign: meta('Verslicer') === undefined });
    else if (app.includes('PrusaSlicer')) facts.from = 'prusa';
    else if (/^(BambuStudio|OrcaSlicer|VerSlicer)-/i.test(app)) Object.assign(facts, { from: 'bambu', version: app.slice(app.indexOf('-') + 1) });
    if (facts.gcodes.length) facts.models = /<object\b/.test(text(whole)); // the sliced file has plates and G-code only
    if (config) facts.config = JSON.parse(text(await config.read()));
  } catch (e) { console.warn('3mf', e); }
  return facts;
}

const numbers = (v) => String(v ?? '').split(/[.-]/).map((x) => Number.parseInt(x, 10) || 0);
/** Like a - b, for versions such as 02.06.00.51. */
export function compareVersions(a, b) {
  const x = numbers(a), y = numbers(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) if ((x[i] ?? 0) !== (y[i] ?? 0)) return (x[i] ?? 0) - (y[i] ?? 0);
  return 0;
}

/** What the program says when it opens such a file as a project (Plater.cpp, "BBS: version check"): { title, text: [text, …values], more? } in English, or null.
 *  known: (key) → does this engine have the setting?   ours: { app: '3.2.2', compat: '02.06.00.51' } */
export function openingMessage({ from, version, foreign, config }, ours, known = () => true) {
  const strange = () => Object.keys(config).some((k) => !known(k));
  if (from === 'prusa') return { title: 'Load 3MF', text: ['The 3MF is not supported by VerSlicer, loading geometry data only.'] };
  if (from === 'own') {
    if (!config) return { title: 'Load 3MF', text: ['The 3MF file was generated by an old VerSlicer version, loading geometry data only.'] };
    if (foreign || compareVersions(version, ours.app) <= 0) return null; // OrcaSlicer counts its versions on its own
    if (strange()) return { title: 'Newer 3MF version', text: ["The 3MF file version %s is newer than %s's version %s, found the following unrecognized keys:", version, 'VerSlicer', ours.app], more: "You'd better upgrade your software.\n" };
    return numbers(version)[1] === numbers(ours.app)[1] ? null : { title: 'Newer 3MF version', text: ["The 3MF file version %s is newer than %s's version %s, we suggest to upgrade your software.", version, 'VerSlicer', ours.app] };
  }
  if (from !== 'bambu') return null;
  if (compareVersions(version, '2.3.2') <= 0) return config ? null : { title: 'Load 3MF', text: ['The 3MF file was generated by an older version, loading geometry data only.'] };
  if (!config) return { title: 'Load 3MF', text: ['The 3MF file was generated by BambuStudio, loading geometry data only.'] };
  if (compareVersions(version, ours.compat) <= 0) return { title: 'BambuStudio Project', text: ['The 3MF was created by BambuStudio. Some settings may differ from VerSlicer.'] };
  if (strange()) return { title: 'BambuStudio Project', text: ['The 3MF was created by BambuStudio (version %s), which is newer than the compatible version %s. Found unrecognized settings:', version, ours.compat], more: "You'd better upgrade your software.\n" };
  return { title: 'BambuStudio Project', text: ['The 3MF was created by BambuStudio (version %s), which is newer than the compatible version %s. Some settings may not be fully compatible.', version, ours.compat] };
}
