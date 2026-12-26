// STEP files: OpenCASCADE (occt-import-js) turns them into meshes. Loaded only when needed.
import occtUrl from 'occt-import-js/dist/occt-import-js.wasm?url';

let occt = null;

/** linear: how far the triangles may be from the surface, in mm; angle: in rad. The desktop's usual values. */
export async function readStep(bytes, { linear = 0.003, angle = 0.5 } = {}) {
  if (!occt) {
    const { default: factory } = await import('occt-import-js');
    occt = factory({ locateFile: () => occtUrl }).catch((e) => { occt = null; throw e; });
  }
  const result = (await occt).ReadStepFile(new Uint8Array(bytes), {
    linearUnit: 'millimeter', linearDeflectionType: 'absolute_value', linearDeflection: linear, angularDeflection: angle,
  });
  if (!result.success || !result.meshes.length) throw new Error('no_model_in_file');
  return result.meshes.map((m) => ({
    name: m.name,
    positions: Float32Array.from(m.attributes.position.array),
    indices: Uint32Array.from(m.index.array),
  }));
}
