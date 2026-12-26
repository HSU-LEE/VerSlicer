// What core/ needs from the 3D view. The view attaches itself; without one (tests, no WebGL) nothing is drawn.
const nothing = {
  hasMesh: () => true,        // (volume) → bool; false makes core fetch the mesh
  setMesh() {},               // (volume, { positions, indices, … })
  setPaint() {},              // (volume, [{ kind, state, arrays }])
  dropMeshes() {},            // (Set of volumes that stay)
  forgetMeshes() {},          // the engine was replaced, all ids are new
  geometry: () => null,       // (volume) → { positions, indices }
  update() {},                // S.objects, S.plate or S.selected changed
  fit() {},                   // look at everything
  thumbnail: () => null,      // (plate, size) → { width, height, pixels }
};
export let scene = nothing;
/** view: any of the functions above; what it leaves out does nothing. */
export const attachScene = (view) => (scene = view ? { ...nothing, ...view } : nothing);
