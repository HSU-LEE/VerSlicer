// Generates web/public/data from the desktop sources, so both apps share one truth:
//   layout.json          settings pages/groups, read from src/slic3r/GUI/Tab.cpp
//   ko.json              Korean strings the page uses, from the desktop catalogue
//   printers.json        every printer model with its nozzle variants
//   profiles/<v>.json    one vendor's profile files, fetched only when a printer needs them
//   covers/<n>.webp|png  printer pictures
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

async function buildLayout() {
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
    console.log(`layout: ${scope} ${pages.length} pages, ${count} settings`);
  }
  await write('layout.json', layout);
  return layout;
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
    if (id && str) map.set(id, str);
  }
  return map;
}

async function buildKorean() {
  const po = parsePo(await read('localization/i18n/ko/OrcaSlicer_ko.po'));
  // Only strings that can reach the page: setting texts, tab titles, engine messages.
  const sources = await Promise.all([
    'src/libslic3r/PrintConfig.cpp', 'src/libslic3r/Print.cpp', 'src/libslic3r/PrintObject.cpp', 'src/libslic3r/GCode.cpp',
    'src/libslic3r/PrintApply.cpp', 'src/libslic3r/ExtrusionEntity.cpp', 'src/libslic3r/PrintConfig.hpp', 'src/libslic3r/Preset.cpp',
    'src/libslic3r/Model.cpp', 'src/libslic3r/Format/bbs_3mf.cpp', 'src/libslic3r/GCode/WipeTower2.cpp', 'src/libslic3r/GCode/WipeTower.cpp', 'src/libslic3r/Support/TreeSupport.cpp',
    'src/libslic3r/Support/SupportMaterial.cpp', 'src/libslic3r/PlaceholderParser.cpp', 'src/libslic3r/Config.cpp', 'src/libslic3r/Flow.cpp',
    'src/slic3r/GUI/Tab.cpp', 'src/slic3r/GUI/Assistant/AssistantPurposeProfiles.cpp', 'src/slic3r/GUI/Assistant/AssistantWeakSpots.cpp',
  ].map((p) => read(p)));
  const used = new Set();
  for (const src of sources)
    for (const m of src.matchAll(/(?:"(?:[^"\\\n]|\\.)*"\s*)+/g)) {
      try { used.add([...m[0].matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => JSON.parse(`"${x[1].replace(/\\x[0-9a-fA-F]{2}/g, '')}"`)).join('')); } catch { /* C escape JSON lacks */ }
    }
  const ko = {};
  for (const [id, str] of po) if (used.has(id)) ko[id] = str;
  console.log(`ko: ${Object.keys(ko).length} of ${po.size} catalogue entries`);
  await write('ko.json', ko);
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
      catalogue.push(entry);
    }
  }
  console.log(`profiles: ${vendors.length} vendors, ${catalogue.length} printer models, ${covers} pictures`);
  await write('printers.json', catalogue);
}

await fs.rm(out, { recursive: true, force: true });
await buildLayout();
await buildKorean();
await buildProfiles();
await fs.mkdir(path.join(out, 'samples'), { recursive: true });
await fs.copyFile(path.join(repo, 'resources/handy_models/3DBenchy.drc'), path.join(out, 'samples/benchy.drc'));
