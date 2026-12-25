// Runs libslic3r (WebAssembly) off the main thread. One request at a time, answered in order.
let engine = null;

const post = (msg, transfer) => self.postMessage(msg, transfer ?? []);

async function download(url) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${url}`);
  // Hosts that compress on the fly give no usable length: the build writes the real size next to the file.
  const total = Number(self.wasmSize) || Number(res.headers.get('content-length')) || 0;
  const reader = res.body.getReader();
  const parts = [];
  let got = 0, last = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    got += value.length;
    if (got - last > 250_000) { last = got; post({ event: 'download', got, total }); }
  }
  post({ event: 'download', got, total: got });
  return new Blob(parts, { type: 'application/wasm' }).arrayBuffer();
}

const ops = {
  async start({ base, wasmModule, wasmSize, release }) {
    self.wasmSize = wasmSize;
    const factory = (await import(/* @vite-ignore */ `${base}engine/verslicer.js?v=${release}`)).default;
    let module = wasmModule;
    if (!module) {
      const bytes = await download(`${base}engine/verslicer.wasm?v=${release}`);
      post({ event: 'compiling' });
      module = await WebAssembly.compile(bytes);
    }
    engine = await factory({
      instantiateWasm(imports, done) {
        WebAssembly.instantiate(module, imports).then((instance) => done(instance, module), (e) => post({ event: 'fatal', error: String(e) }));
        return {};
      },
      onProgress: (percent, text) => post({ event: 'progress', percent, text }),
      print: () => {},
      printErr: (text) => console.warn('[engine]', text),
    });
    return { module: wasmModule ? null : module, version: call('version') };
  },

  call: ({ name, args }) => call(name, args),

  // files: { "BBL.json": {...}, "BBL/machine/….json": {...} } as built by scripts/build-data.mjs
  vendor({ files }) {
    for (const [name, content] of Object.entries(files)) write(`/data/system/${name}`, JSON.stringify(content));
  },

  // The user's own presets, stored by the page between visits.
  userFiles() {
    const out = {};
    walk('/data/user', (path) => { out[path] = engine.FS.readFile(path, { encoding: 'utf8' }); });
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
  thumbnail({ width, height, pixels }) { engine.setThumbnail(width, height, pixels); },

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

function call(name, args = {}) {
  const answer = JSON.parse(engine.call(name, JSON.stringify(args)));
  if (answer.ok) return answer.result;
  const error = new Error(answer.error);
  error.code = answer.out_of_memory ? 'out_of_memory' : answer.error;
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
