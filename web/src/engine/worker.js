// Runs libslic3r (WebAssembly) off the main thread. One request at a time, answered in order.
let engine = null, going = ''; // going: an address of the page that is gone when the running slice is to stop

const post = (msg, transfer) => self.postMessage(msg, transfer ?? []);

/** Compiles while it downloads, and tells how much is there. */
async function compile(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  const total = Number(res.headers.get('content-length')) || 0; // of no use where the host compresses: the page knows better
  let got = 0, last = 0;
  const counted = res.body.pipeThrough(new TransformStream({
    transform(part, out) { got += part.length; if (got - last > 250_000) { last = got; post({ event: 'download', got, total }); } out.enqueue(part); },
    flush() { post({ event: 'download', got, total: got }); post({ event: 'compiling' }); },
  }));
  return WebAssembly.compileStreaming(new Response(counted, { headers: { 'Content-Type': 'application/wasm' } }));
}

const ops = {
  async start({ base, wasmModule, release }) {
    const [{ default: factory }, module] = await Promise.all([import(/* @vite-ignore */ `${base}engine/verslicer.js?v=${release}`), wasmModule ?? compile(`${base}engine/verslicer.wasm?v=${release}`)]);
    engine = await factory({
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then((instance) => done(instance, module), (e) => post({ event: 'fatal', error: String(e) }));
        return {};
      },
      onProgress: (percent, text) => post({ event: 'progress', percent, text }),
      shouldStop: () => going && !reachable(going),
      print: () => {},
      printErr: (text) => console.warn('[engine]', text),
    });
    return { module: wasmModule ? null : module, version: call('version') };
  },

  call({ name, args, going: url = '' }) { going = url; try { return call(name, args); } finally { going = ''; } },

  // files: { "BBL.json": {...}, "BBL/machine/….json": {...} } as built by scripts/build-data.mjs
  vendor({ files }) {
    for (const [name, content] of Object.entries(files)) write(`/data/system/${name}`, JSON.stringify(content));
  },

  // The user's own presets, stored by the page between visits.
  userFiles() {
    const out = {};
    walk('/data/user', (path) => { out[path] = /\.(json|info)$/.test(path) ? engine.FS.readFile(path, { encoding: 'utf8' }) : engine.FS.readFile(path); }); // pictures and models of beds as bytes
    return out;
  },
  restoreUserFiles({ files }) { for (const [path, text] of Object.entries(files)) if (path.startsWith('/data/user/')) write(path, text); },

  load({ name, bytes, args }) {
    const path = `/work/in${/\.[a-z0-9]+$/i.exec(name)?.[0].toLowerCase() ?? ''}`;
    write(path, new Uint8Array(bytes));
    try { return call('load_file', { path, name, ...args }); }
    finally { try { engine.FS.unlink(path); } catch { /* already gone */ } }
  },
  addMesh({ name, positions, indices, into, last }) { return engine.addMesh(name, positions, indices, into, last); },
  mesh({ object, volume }) { return share(engine.mesh(object, volume)); },
  painted({ object, volume, kind, state }) { return share(engine.painted(object, volume, kind, state)); },
  toolpaths() { return share(engine.toolpaths()); },
  /** names: 'acceleration,jerk' … (spec/ENGINE-3.md, 7): one number for each move of toolpaths(). */
  toolpathValues({ names }) { return share(engine.toolpathValues(names)); },
  thumbnail({ width, height, pixels }) { engine.setThumbnail(width, height, pixels); },

  /** A file for a command that reads one: add_part_file, load_gcode … Give its bytes away with the transfer list. */
  write({ path, bytes }) { write(path, new Uint8Array(bytes)); },
  remove({ paths }) { for (const path of paths) try { engine.FS.unlink(path); } catch { /* already gone */ } },
  read({ path, remove }) {
    const bytes = engine.FS.readFile(path);
    if (remove) engine.FS.unlink(path);
    return { value: bytes, transfer: [bytes.buffer] };
  },
  exportFile({ command, args, path }) {
    call(command, { ...args, path });
    return ops.read({ path, remove: true });
  },
};

/** Asked in the middle of a computation, so it has to be answered at once. */
function reachable(url) {
  const x = new self.XMLHttpRequest();
  try { x.open('GET', url, false); x.send(); return x.status !== 404; } catch { return false; }
}

function call(name, args = {}) {
  const answer = JSON.parse(engine.call(name, JSON.stringify(args)));
  if (answer.ok) return answer.result;
  const error = new Error(answer.error);
  error.code = answer.out_of_memory ? 'out_of_memory' : answer.error; // 'canceled' when a slice was stopped
  throw error;
}

function write(path, data) {
  const dir = path.slice(0, path.lastIndexOf('/'));
  engine.FS.mkdirTree(dir);
  engine.FS.writeFile(path, data);
}

function walk(dir, visit) {
  let names = [];
  try { names = engine.FS.readdir(dir); } catch { return; }
  for (const n of names) {
    if (n === '.' || n === '..') continue;
    const path = `${dir}/${n}`;
    if (engine.FS.isDir(engine.FS.stat(path).mode)) walk(path, visit); else visit(path);
  }
}

const share = (arrays) => ({ value: arrays, transfer: Object.values(arrays).map((a) => a.buffer) });

let queue = Promise.resolve();
self.onmessage = ({ data: { id, op, args } }) => {
  queue = queue.then(async () => {
    try {
      const result = await ops[op](args ?? {});
      const packed = result?.transfer ? result : { value: result };
      post({ id, result: packed.value }, packed.transfer);
    } catch (e) {
      // A trap or an exhausted heap leaves the module unusable: say so, the page starts a new one.
      const dead = e instanceof WebAssembly.RuntimeError || /out of memory|Aborted/i.test(String(e?.message));
      post({ id, error: String(e?.message ?? e), code: dead ? 'crashed' : e?.code });
    }
  });
};
