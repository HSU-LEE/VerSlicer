// STEP files: OpenCASCADE (occt-import-js) turns them into meshes. Loaded only when needed.
import occtUrl from 'occt-import-js/dist/occt-import-js.wasm?url';

let occt = null;

export async function readStep(bytes) {
  if (!occt) {
    const { default: factory } = await import('occt-import-js');
    occt = factory({ locateFile: () => occtUrl }).catch((e) => { occt = null; throw e; });
  }
  const result = (await occt).ReadStepFile(new Uint8Array(bytes), {
    linearUnit: 'millimeter', linearDeflectionType: 'bounding_box_ratio', linearDeflection: 0.0005, angularDeflection: 0.3,
  });
  if (!result.success || !result.meshes.length) throw new Error('no_model_in_file');
  return result.meshes.map((m) => ({
    name: m.name,
    positions: Float32Array.from(m.attributes.position.array),
    indices: Uint32Array.from(m.index.array),
  }));
}
