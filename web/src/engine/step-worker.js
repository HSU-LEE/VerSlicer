// Runs OpenCASCADE off the main thread: step.js.
import factory from 'occt-import-js';
import wasm from 'occt-import-js/dist/occt-import-js.wasm?url';
import { partsOf } from './step-parts.js';

let occt = null;
self.onmessage = async ({ data: { bytes, linear, angle, split, count } }) => {
  try {
    occt ??= await factory({ locateFile: () => wasm });
    const result = occt.ReadStepFile(bytes, { linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: linear, angularDeflection: angle });
    if (!result.success || !result.meshes.length) throw new Error('no_model_in_file');
    if (count) { self.postMessage({ result: result.meshes.reduce((n, m) => n + m.index.array.length / 3, 0) }); return; }
    const parts = partsOf({ root: result.root, meshes: result.meshes.map((m) => ({ positions: Float32Array.from(m.attributes.position.array), indices: Uint32Array.from(m.index.array) })) }, split);
    self.postMessage({ result: parts }, parts.flatMap((p) => [p.positions.buffer, p.indices.buffer]));
  } catch (e) { occt = null; self.postMessage({ error: String(e?.message ?? e) }); }
};
