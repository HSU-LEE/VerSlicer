// Main-thread side of the engine worker.
export class EngineError extends Error {
  constructor(message, code) { super(message); this.code = code ?? message; }
}

export class Engine extends EventTarget {
  #worker = null;
  #pending = new Map();
  #next = 1;
  #module = null;   // compiled WebAssembly, reused when the worker is replaced
  #base;
  #version;
  #running = null;  // the slice that runs: { url, done }
  started = false;  // has run at least once on this page
  stoppable = false; // it looks now and then whether a slice is to be stopped
  vendors = new Map(); // vendor id -> profile files, so a new worker gets them back

  constructor(base, version) { super(); this.#base = base; this.#version = version; }

  async start() {
    this.#worker = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
    this.#worker.onmessage = ({ data }) => this.#receive(data);
    this.#worker.onerror = (e) => this.#failAll(new EngineError(e.message || 'worker failed', 'crashed'));
    const { module, version } = await this.send('start', { base: this.#base, wasmModule: this.#module, release: this.#version }).catch((e) => { this.stop(); throw e; }); // one that did not start never answers
    if (module) this.#module = module;
    this.started = true;
    this.stoppable = Boolean(version?.stoppable);
    return version;
  }

  /** Slices the current plate; args: { mixed_temperatures }. While it computes the worker takes no messages; it only looks whether this address still leads to something. */
  slice(args = {}) {
    const url = URL.createObjectURL(new Blob(['go on'])), answer = this.send('call', { name: 'slice', args, going: url }), mine = this.#running = { url, done: answer.then(() => true, () => true) };
    return answer.finally(() => { URL.revokeObjectURL(url); if (this.#running === mine) this.#running = null; });
  }
  /** Stops it and keeps everything else. False: it does not hear, only restart() helps. */
  async stopSlice(patience = 5000) {
    if (!this.#running) return true;
    if (!this.stoppable) return false;
    URL.revokeObjectURL(this.#running.url);
    return Promise.race([this.#running.done, new Promise((r) => { setTimeout(() => r(false), patience); })]);
  }

  // Replaces an engine that died or does not hear any more. It knows nothing of the job then.
  async restart() {
    this.stop();
    const version = await this.start();
    for (const files of this.vendors.values()) await this.send('vendor', { files });
    return version;
  }

  stop() {
    this.#worker?.terminate();
    this.#worker = null;
    this.#failAll(new EngineError('canceled', 'canceled'));
  }

  send(op, args, transfer = []) {
    if (!this.#worker) return Promise.reject(new EngineError('engine is not running', 'canceled'));
    const id = this.#next++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#worker.postMessage({ id, op, args }, transfer);
    });
  }

  call(name, args) { return this.send('call', { name, args }); }

  #receive({ id, event, result, error, code, ...rest }) {
    if (event) {
      if (event === 'fatal') this.#failAll(new EngineError(rest.error, 'crashed'));
      this.dispatchEvent(new CustomEvent(event, { detail: rest }));
      return;
    }
    const waiting = this.#pending.get(id);
    if (!waiting) return;
    this.#pending.delete(id);
    if (error !== undefined) {
      waiting.reject(new EngineError(error, code));
      if (code === 'crashed') this.dispatchEvent(new CustomEvent('crashed', { detail: { error } }));
    } else waiting.resolve(result);
  }

  #failAll(error) {
    const all = [...this.#pending.values()];
    this.#pending.clear();
    for (const p of all) p.reject(error);
  }
}
