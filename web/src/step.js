// STEP files: OpenCASCADE (occt-import-js) turns them into meshes, in a worker of its own so that the page goes on. Loaded only when needed.
let worker = null, waiting = null; // waiting: { resolve, reject } of the one that is computed

function stop(error) { worker?.terminate(); worker = null; const w = waiting; waiting = null; w?.reject(error); }
/** A new file, or the same with other values, takes the place of what is still computed. */
function send(message) {
  if (waiting) stop(Object.assign(new Error('canceled'), { code: 'canceled' }));
  if (!worker) {
    worker = new Worker(new URL('./engine/step-worker.js', import.meta.url), { type: 'module' });
    worker.onmessage = ({ data: { result, error } }) => { const w = waiting; waiting = null; if (error === undefined) w?.resolve(result); else w?.reject(new Error(error)); };
    worker.onerror = (e) => stop(Object.assign(new Error(e.message || 'page_changed'), { code: navigator.onLine ? 'page_changed' : 'offline' }));
  }
  return new Promise((resolve, reject) => { waiting = { resolve, reject }; worker.postMessage(message); });
}

/** [{ name, positions, indices }], each a part of the one model. linear: how far the triangles may be from the surface, in mm; angle: in rad.
 *  split: the solids of a compound are parts of their own (Step::mesh). The desktop's usual values. */
export const readStep = (bytes, { linear = 0.003, angle = 0.5, split = false } = {}) => send({ bytes: new Uint8Array(bytes), linear, angle, split });
/** How many triangles that would give; the next call stops this one. */
export const countTriangles = (bytes, values) => send({ bytes: new Uint8Array(bytes), ...values, count: true });
/** Nobody waits for the answer any more. */
export const stopStep = () => { if (waiting) stop(Object.assign(new Error('canceled'), { code: 'canceled' })); };
