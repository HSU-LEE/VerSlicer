// Generates web/public/data from the desktop sources, so both apps share one truth:
//   layout.json          settings pages/groups, read from src/slic3r/GUI/Tab.cpp
//   settings.json        the desktop's settings pages in full, from web/spec (control, mode, rules, icons)
//   placeholders.json    names for the custom G-code editor
//   ko.json en.json      Korean strings of the program, and the English ones it shows in another wording than its source
//   icons.json           the icons of resources/images that src/ names, with their _dark, _hover … files
//   tips.json            tips of the day
//   printers.json        every printer model with its nozzle variants, bed and hotend files
//   profiles/<v>.json    one vendor's profile files, fetched only when a printer needs them
//   covers/ beds/ handy/ fonts/   pictures, bed models, handy models; fetched when shown
// "node scripts/build-data.mjs icons words" makes only these parts and leaves the rest.
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// Nozzles for which no bundled print profile fits: they would be sliced with the engine's generic values.
// test/vendors.mjs fails when one is missing here.
const NO_PROFILE = /^(RatRig V-Core 4 [345]00 0\.8 nozzle|iQ TiQ[28] 0\.(25|6|8) Nozzle)$/;
const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const out = path.resolve(here, '../public/data');
const read = (p) => fs.readFile(path.join(repo, p), 'utf8');
const write = async (name, data) => {
  const file = path.join(out, name);
  await fs.mkdir(path.dirname(file), { recursive: true });
  await fs.writeFile(file, typeof data === 'string' ? data : JSON.stringify(data));
};

// ---- settings layout ---------------------------------------------------------------------------

function functionBody(src, signature) {
  const start = src.indexOf(signature);
  if (start < 0) throw new Error(`Tab.cpp changed: "${signature}" not found`);
  let depth = 0;
  for (let i = src.indexOf('{', start); i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return src.slice(start, i);
  }
  throw new Error(`Unbalanced braces after ${signature}`);
}

function parsePages(body, axesExpand = true) {
  body = body.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:"])\/\/.*$/gm, '$1');
  const pages = [];
  let page = null, group = null, row = null;
  const token = new RegExp([
    /add_options_page\(\s*(?:L\("([^"]+)"\)|(page_name))/,
    /new_optgroup\(\s*(?:L\("([^"]*)"\)|"([^"]*)")/,
    /(?:Line\s+\w+\s*=\s*\{|\bline\s*=\s*\{)\s*(?:L\("([^"]*)"\)|"([^"]*)")/,
    /append_option_line\(\s*optgroup\s*,\s*"([a-z0-9_]+)"(\s*\+\s*axis)?/,
    /append_single_option_line\(\s*"([a-zA-Z0-9_]+)"/,
    /get_option\(\s*"([a-zA-Z0-9_]+)"/,
    /append_line\(\s*(\w*line)\s*\)/,
    /create_line_with_widget\(\s*optgroup\.get\(\)\s*,\s*"([a-z0-9_]+)"/,
    /"(filament_[a-z_]+)"\s*(?=[,}\s])/,
  ].map((r) => r.source).join('|'), 'g');
  const add = (key, label) => {
    if (!group) return;
    if (pages.some((p) => p.groups.some((g) => g.rows.some((r) => r.keys.includes(key))))) return;
    if (label && row && row.label === label) { row.keys.push(key); return; }
    const r = { label: label || '', keys: [key] };
    group.rows.push(r);
    if (label) row = r;
  };
  let lineLabel = '';
  for (const m of body.matchAll(token)) {
    if (m[1] || m[2]) { page = { title: m[1] || 'Extruder', groups: [] }; pages.push(page); group = null; row = null; lineLabel = ''; }
    else if (m[3] !== undefined || m[4] !== undefined) {
      if (!page) continue;
      group = { title: m[3] ?? m[4] ?? '', rows: [] }; page.groups.push(group); row = null; lineLabel = '';
    }
    else if (m[5] !== undefined || m[6] !== undefined) { lineLabel = m[5] ?? m[6] ?? ''; row = null; }
    else if (m[7]) { if (m[8] && axesExpand) for (const a of 'xyze') add(m[7] + a); else add(m[7]); }
    else if (m[9]) add(m[9]);
    else if (m[10]) add(m[10], lineLabel);
    else if (m[11]) { lineLabel = ''; row = null; }
    else if (m[12]) add(m[12]);
    else if (m[13]) add(m[13]);
  }
  for (const p of pages) p.groups = p.groups.filter((g) => g.rows.length);
  return pages.filter((p) => p.groups.length);
}

/** The settings pages of Tab.cpp: { print, filament, printer: [{ title, groups: [{ title, rows: [{ label, keys }] }] }] } */
export async function readLayout() {
  const src = await read('src/slic3r/GUI/Tab.cpp');
  const print = parsePages(functionBody(src, 'void TabPrint::build()'));
  const filament = [
    ...parsePages(functionBody(src, 'void TabFilament::build()')),
    ...parsePages(functionBody(src, 'void TabFilament::add_filament_overrides_page()')),
  ];
  const printer = [
    ...parsePages(functionBody(src, 'void TabPrinter::build_fff()')),
    // The speed axes come from a vector declared above their group: name them in place instead.
    ...parsePages(functionBody(src, 'PageShp TabPrinter::build_kinematics_page()')
      .replace(/speed_axes\{[^}]*\}/, 'speed_axes{}').replace('optgroup, speed_axis', 'optgroup, "machine_max_speed_" + axis')),
    ...parsePages(functionBody(src, 'void TabPrinter::build_unregular_pages(')),
  ];
  const layout = { print, filament, printer };
  for (const [scope, pages] of Object.entries(layout)) {
    const count = pages.flatMap((p) => p.groups.flatMap((g) => g.rows.flatMap((r) => r.keys))).length;
    if (count < 40) throw new Error(`Only ${count} ${scope} settings found: the Tab.cpp parser needs updating`);
  }
  return layout;
}
async function buildLayout() {
  const layout = await readLayout();
  for (const [scope, pages] of Object.entries(layout)) console.log(`layout: ${scope} ${pages.length} pages`);
  await write('layout.json', layout);
}

// ---- translations ------------------------------------------------------------------------------

function parsePo(text) {
  const map = new Map();
  for (const block of text.split(/\n\s*\n/)) {
    if (/^#,.*fuzzy/m.test(block) || /^#~/m.test(block)) continue;
    const field = (name) => {
      const m = block.match(new RegExp(`^${name} ((?:"(?:[^"\\\\]|\\\\.)*"\\s*)+)`, 'm'));
      return m ? [...m[1].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse(`"${x[1]}"`)).join('') : null;
    };
    const id = field('msgid'), str = field('msgstr') ?? field('msgstr\\[0\\]');
    const context = field('msgctxt'); // as in a .mo file: "Camera\u0004Left"
    if (id && str) map.set(context ? `${context}\u0004${id}` : id, str);
  }
  return map;
}

/** Every C++ string literal of a source text, neighbours joined as the compiler does. */
function* literals(src) {
  for (const m of src.replace(/\\\r?\n/g, '').matchAll(/(?:"(?:[^"\\\n]|\\.)*"\s*)+/g)) {
    try { yield [...m[0].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse(`"${x[1].replace(/\\x[0-9a-fA-F]{2}/g, '')}"`)).join(''); } catch { /* C escape JSON lacks */ }
  }
}
const sources = async (dir) => (await fs.readdir(path.join(repo, dir), { recursive: true })).filter((f) => /\.(cpp|hpp|mm)$/.test(f)).sort().map((f) => `${dir}/${f}`);

/** The entries of a catalogue that the program uses. Its own English catalogue rewords some of the source texts. */
export async function readWords(language, used) {
  const words = {};
  for (const [id, str] of parsePo(await read(`localization/i18n/${language}/OrcaSlicer_${language}.po`))) if (str !== id && (!used || used.has(id.split('\u0004').pop()))) words[id] = str;
  return words;
}
async function buildWords() {
  const files = [...await sources('src/slic3r'), ...await sources('src/libslic3r')], used = new Set();
  for (const f of files) for (const text of literals((await read(f)).replace(/^\s*\/\/.*$/gm, ''))) used.add(text);
  for (const { text } of await tips()) used.add(text);
  // The web pages of the desktop (Home, wizard) bring their own texts. Entries nobody uses any more stay out.
  for (const language of ['ko', 'en']) {
    const words = await readWords(language, used);
    console.log(`${language}: ${Object.keys(words).length} catalogue entries for ${files.length} source files`);
    await write(`${language}.json`, words);
  }
}

// ---- icons, tips, settings ---------------------------------------------------------------------

async function buildIcons() {
  const dir = path.join(repo, 'resources/images'), have = new Set(await fs.readdir(dir)), names = new Set(), src = path.resolve(here, '../src');
  // Icons are found by their full name in quotes: write 'menu_obj_cube', never `menu_obj_${kind}`.
  for (const f of await fs.readdir(src, { recursive: true })) if (f.endsWith('.js'))
    for (const m of (await fs.readFile(path.join(src, f), 'utf8')).matchAll(/(['"`])([\w.-]+)\1/g)) names.add(m[2]);
  for (const m of JSON.stringify(await spec('03-settings.json')).matchAll(/"icon":"([^"]+)"/g)) names.add(m[1]);
  const icons = {}, pictures = [], variant = /^(.+?)(?:_(?:dark|hover|disabled|disable|focused|active))*\.svg$/, files = new Map(); // name -> its files
  for (const f of have) if (f.endsWith('.svg')) for (const name of new Set([f.slice(0, -4), variant.exec(f)[1]])) files.set(name, [...files.get(name) ?? [], f.slice(0, -4)]);
  for (const name of [...names].sort()) {
    if (/\.png$/.test(name) && have.has(name)) { pictures.push(name); continue; }
    for (const file of files.get(name) ?? []) icons[file] ??= (await fs.readFile(path.join(dir, `${file}.svg`), 'utf8')).replace(/<\?xml[^>]*>|<!DOCTYPE[^>]*>|<!--[\s\S]*?-->/g, '').replace(/>\s+</g, '><').trim();
  }
  for (const [name, svg] of Object.entries(icons)) if (svg.length > 100_000) delete icons[name]; // the program's logo with a picture inside: the word is found, not the icon
  await write('icons.json', icons);
  await copy(pictures.map((f) => [path.join(dir, f), `images/${f}`]));
  console.log(`icons: ${Object.keys(icons).length}, ${(JSON.stringify(icons).length / 1024).toFixed(0)} KB, ${pictures.length} pictures`);
}
const copy = async (list) => { for (const [from, to] of list) { await fs.mkdir(path.dirname(path.join(out, to)), { recursive: true }); await fs.copyFile(from, path.join(out, to)); } };

/** resources/data/hints.ini: [{ id, text, link?, settings?, plater?, … }]; text is English, as the catalogue knows it. */
async function tips() {
  const list = [];
  for (const block of (await read('resources/data/hints.ini')).replace(/^#.*$/gm, '').split(/^\[hint:/m).slice(1)) {
    const tip = { id: block.slice(0, block.indexOf(']')) };
    for (const m of block.matchAll(/^(\w+) *= *(.*)$/gm)) tip[m[1]] = m[2].trim().replaceAll('\\n', '\n');
    if (tip.text) list.push(tip);
  }
  return list;
}

const spec = async (name) => JSON.parse(await fs.readFile(path.resolve(here, '../spec', name), 'utf8'));
/** The pages of the settings and what the engine does not tell about an option. */
async function buildSettings() {
  const KEEP = ['control', 'mode', 'show_when', 'enabled_when', 'value_icons', 'gui_type'], options = {};
  for (const [key, o] of Object.entries(await spec('03-options.json'))) options[key] = Object.fromEntries(KEEP.filter((k) => o[k] !== undefined).map((k) => [k, o[k]]));
  const pages = await spec('03-settings.json');
  await write('settings.json', { pages, options });
  await write('placeholders.json', await spec('03-placeholders.json'));
  await write('tips.json', await tips());
  console.log(`settings: ${pages.length} pages, ${Object.keys(options).length} options`);
}

async function buildFiles() {
  const images = path.join(repo, 'resources/images'), models = path.join(repo, 'resources/handy_models'), fonts = path.join(repo, 'resources/fonts');
  await copy((await fs.readdir(images)).filter((f) => /^(big_)?bed_.*\.png$|^(bbl|orca)_bed_.*\.svg$/.test(f)).map((f) => [path.join(images, f), `beds/${f}`]));
  await copy((await fs.readdir(models)).map((f) => [path.join(models, f), `handy/${f}`]));
  await copy([[path.join(models, '3DBenchy.drc'), 'samples/benchy.drc'], [path.join(repo, 'resources/profiles/hotend.stl'), 'beds/hotend.stl']]);
  await copy(['NanumGothic-Regular.ttf', 'NanumGothic-Bold.ttf', 'OFL.txt'].map((f) => [path.join(fonts, f), `fonts/${f}`])); // OFL.txt covers this font only
}

// ---- profiles ----------------------------------------------------------------------------------

const jsonOf = async (p) => JSON.parse((await fs.readFile(p, 'utf8')).replace(/^\uFEFF/, ''));

async function buildProfiles() {
  const root = path.join(repo, 'resources/profiles');
  const vendors = (await fs.readdir(root)).filter((f) => f.endsWith('.json') && f !== 'blacklist.json').sort();
  const catalogue = [];
  let covers = 0;
  for (const file of vendors) {
    const id = file.slice(0, -5);
    const index = await jsonOf(path.join(root, file));
    if (!index.machine_list && !index.filament_list) continue;
    const files = { [file]: index };
    for (const list of ['machine_model_list', 'machine_list', 'process_list', 'filament_list'])
      for (const { sub_path } of index[list] ?? []) {
        try { files[`${id}/${sub_path}`] = await jsonOf(path.join(root, id, sub_path)); }
        catch (e) { console.warn(`skip ${id}/${sub_path}: ${e.message}`); }
      }
    await write(`profiles/${id}.json`, files);

    const presets = (index.machine_list ?? []).map((m) => files[`${id}/${m.sub_path}`]).filter((m) => m?.instantiation === 'true');
    for (const { name, sub_path } of index.machine_model_list ?? []) {
      const model = files[`${id}/${sub_path}`];
      if (!model || (model.machine_tech && model.machine_tech !== 'FFF')) continue;
      const variants = presets.filter((p) => p.printer_model === name && !NO_PROFILE.test(p.name))
        .map((p) => ({ nozzle: String(p.printer_variant ?? [].concat(p.nozzle_diameter ?? '0.4')[0]), preset: p.name }));
      if (!variants.length) continue;
      const entry = { vendor: id, vendorName: index.name ?? id, model: name, variants };
      try {
        const cover = path.join(root, id, `${name}_cover.png`);
        const stat = await fs.stat(cover);
        if (stat.size < 200_000) {
          entry.cover = `covers/${covers++}.png`;
          await fs.mkdir(path.join(out, 'covers'), { recursive: true });
          await fs.copyFile(cover, path.join(out, entry.cover));
        }
      } catch { /* no picture */ }
      // Files of the plate and the tool head in the 3D view. The path is under data/.
      for (const [field, key] of [['bedModel', 'bed_model'], ['bedTexture', 'bed_texture'], ['hotend', 'hotend_model']]) {
        const from = model[key] && path.join(root, id, model[key]);
        if (!from || !await fs.access(from).then(() => true, () => false)) continue;
        entry[field] = `beds/${id}/${model[key]}`;
        await copy([[from, entry[field]]]);
      }
      catalogue.push(entry);
    }
  }
  console.log(`profiles: ${vendors.length} vendors, ${catalogue.length} printer models, ${covers} pictures`);
  await write('printers.json', catalogue);
}

const PARTS = { layout: buildLayout, settings: buildSettings, words: buildWords, icons: buildIcons, files: buildFiles, profiles: buildProfiles };
async function main(wanted) {
  for (const w of wanted) if (!PARTS[w]) throw new Error(`Unknown part "${w}": ${Object.keys(PARTS).join(', ')}`);
  if (!wanted.length) await fs.rm(out, { recursive: true, force: true });
  for (const [name, build] of Object.entries(PARTS)) if (!wanted.length || wanted.includes(name)) await build();
}
if (process.argv[1] === fileURLToPath(import.meta.url)) await main(process.argv.slice(2)); // not when a test imports it
