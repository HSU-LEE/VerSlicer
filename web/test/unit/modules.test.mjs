import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { parseAst } from 'vite';

// There is no linter here. With many files and owners this finds the two usual slips: a name nobody declared, and an
// import of something its module does not export.
const src = fileURLToPath(new URL('../../src', import.meta.url));
const files = fs.readdirSync(src, { recursive: true }).filter((f) => f.endsWith('.js')).map((f) => path.join(src, f));
const GLOBALS = new Set(`undefined NaN Infinity arguments globalThis window self document navigator location history localStorage indexedDB caches performance console crypto screen innerWidth innerHeight devicePixelRatio
  fetch atob btoa prompt matchMedia getComputedStyle postMessage requestAnimationFrame cancelAnimationFrame setTimeout clearTimeout setInterval clearInterval queueMicrotask structuredClone addEventListener removeEventListener
  Object Array String Number Boolean Symbol BigInt Math JSON Date RegExp Map Set WeakMap WeakSet WeakRef Promise Proxy Reflect Intl Error TypeError RangeError parseInt parseFloat isNaN isFinite encodeURIComponent decodeURIComponent
  ArrayBuffer DataView Int8Array Uint8Array Uint8ClampedArray Int16Array Uint16Array Int32Array Uint32Array Float32Array Float64Array
  URL URLSearchParams Blob File FileReader FormData Response Request Headers TextEncoder TextDecoder DecompressionStream CompressionStream TransformStream MessageChannel FontFace WebAssembly Worker Event EventTarget CustomEvent KeyboardEvent PointerEvent MouseEvent AbortController
  Node Element HTMLElement HTMLInputElement Image ImageData OffscreenCanvas createImageBitmap Path2D CSS DOMParser ResizeObserver IntersectionObserver MutationObserver DOMMatrix DOMRect Notification CSSStyleSheet NodeFilter`.split(/\s+/));

const trees = new Map(files.map((f) => [f, parseAst(fs.readFileSync(f, 'utf8'))]));
function walk(node, visit, parent = null, key = '') {
  if (Array.isArray(node)) { for (const n of node) walk(n, visit, parent, key); return; }
  if (!node || typeof node.type !== 'string') return;
  visit(node, parent, key);
  for (const [k, v] of Object.entries(node)) if (v && typeof v === 'object') walk(v, visit, node, k);
}
function names(pattern, out) { // what a declaration declares
  if (!pattern) return;
  if (pattern.type === 'Identifier') out.add(pattern.name);
  else if (pattern.type === 'ObjectPattern') for (const p of pattern.properties) names(p.value ?? p.argument, out);
  else if (pattern.type === 'ArrayPattern') for (const p of pattern.elements) names(p, out);
  else names(pattern.left ?? pattern.argument, out);
}
const from = (file, n) => path.resolve(path.dirname(file), n.source.value);
function exported(file) {
  const out = new Set();
  for (const n of trees.get(file).body) {
    if (n.type === 'ExportAllDeclaration') { if (n.exported) out.add(n.exported.name); else for (const name of trees.has(from(file, n)) ? exported(from(file, n)) : []) if (name !== 'default') out.add(name); }
    if (n.type === 'ExportDefaultDeclaration') out.add('default');
    if (n.type !== 'ExportNamedDeclaration') continue;
    for (const s of n.specifiers) out.add(s.exported.name);
    if (n.declaration?.declarations) for (const d of n.declaration.declarations) names(d.id, out); else if (n.declaration) out.add(n.declaration.id.name);
  }
  return out;
}

test('every name is declared somewhere in its file', () => {
  const missing = [];
  for (const [file, tree] of trees) {
    const known = new Set(GLOBALS), used = new Map();
    walk(tree, (n, parent, key) => {
      if (n.type === 'VariableDeclarator') names(n.id, known);
      if (/Function|Class/.test(n.type)) { if (n.id) known.add(n.id.name); for (const p of n.params ?? []) names(p, known); }
      if (n.type === 'CatchClause') names(n.param, known);
      if (/^Import.*Specifier$/.test(n.type)) known.add(n.local.name);
      const label = parent && ((parent.type === 'MemberExpression' && key === 'property' && !parent.computed) || (/^(Property|MethodDefinition|PropertyDefinition)$/.test(parent.type) && key === 'key' && !parent.computed && !parent.shorthand)
        || /^(ImportSpecifier|ExportSpecifier|ExportAllDeclaration|MetaProperty|LabeledStatement|BreakStatement|ContinueStatement)$/.test(parent.type));
      if (n.type === 'Identifier' && !label) used.set(n.name, n.start);
    });
    for (const [name] of used) if (!known.has(name)) missing.push(`${path.relative(src, file)}: ${name}`);
  }
  assert.deepEqual(missing, []);
});

test('every import exists', () => {
  const wrong = [];
  for (const [file, tree] of trees) for (const n of tree.body) {
    const name = n.source?.value;
    if (!name?.startsWith('.') || !name.endsWith('.js')) continue;
    if (!trees.has(from(file, n))) { wrong.push(`${path.relative(src, file)}: no file ${name}`); continue; }
    const there = exported(from(file, n));
    for (const s of n.specifiers ?? []) {
      const wanted = s.type === 'ImportDefaultSpecifier' ? 'default' : (s.imported ?? (n.type === 'ExportNamedDeclaration' ? s.local : null))?.name;
      if (wanted && !there.has(wanted)) wrong.push(`${path.relative(src, file)}: ${name} has no ${wanted}`);
    }
  }
  assert.deepEqual(wrong, []);
});

test('nothing is imported in vain', () => {
  const idle = [];
  for (const [file, tree] of trees) {
    const local = new Set(), used = new Set();
    walk(tree, (n, parent) => { if (/^Import.*Specifier$/.test(n.type)) local.add(n.local.name); else if (n.type === 'Identifier' && !/^Import/.test(parent?.type ?? '')) used.add(n.name); });
    for (const name of local) if (!used.has(name)) idle.push(`${path.relative(src, file)}: ${name}`);
  }
  assert.deepEqual(idle, []);
});
