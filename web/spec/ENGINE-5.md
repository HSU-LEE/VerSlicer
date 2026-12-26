# Engine commands: presets, editing tools, two nozzles, OBJ colours

For whoever builds the page's side; goes on from `ENGINE-3.md`, whose words hold here too. Every command goes through `engine.call(name, args)`. Everything is an addition: commands that were there take and answer what they did. Source: `engine/src/engine.cpp`; tests: `test/regressions.mjs`, the cases below "E13", "E11" and "E8".

Done: E13, E11, E8, the OBJ colours of E12. Nothing of these is half there. Left out: see "Limits" at the end.

## E13. Presets, printers, filaments, purge volumes

### Lists and values

**`presets`**: each entry has more fields.

| Field | For | Meaning |
|---|---|---|
| `inherits` | all | name of the parent; `''` for the program's own presets and for detached ones |
| `project` | all | it is inside the project ("Preset Inside Project") and has no file |
| `description` | all | the line below the preset row; often empty |
| `bundle` | those of a bundle | id of the bundle. Their `name` is `_local/<id>/<name>`: pass that name to commands, show `alias` |
| `compatible_printers` | not for the program's own | list of printer presets, `[]` for all |
| `filament_id`, `default_filament_colour` | filaments | `'GFA00'`; the colour is `''` when the preset has none |
| `variant` | printers | `'0.4'`; `model` was there before |

**`preset_values { scope, name, saved? }`** → `{ name, user, project, inherits, parent, description, values }`. Values as in `config`, of any preset, nothing is chosen. The chosen preset answers with what is changed in it (as the program's Compare presets does); `saved: true` gives it as it was saved. `parent` is the name of the parent as it is found now (renamed ones too).
Transfer from left to right: `select_print { name: right }`, then `set_options` with the ticked values of the left.

**`definitions`**: `mode` can be `'develop'` now (33 settings, before they said `'expert'`). It is the word the page uses for S.mode.

### Saving

**`save_preset { scope, name, slot?, detach?, in_project? }`** → as `state`.
- `detach: true`: without a parent, all values in the file (`…/process/base/<name>.json`). A preset of that name that is there loses its parent.
- `in_project: true`: no file; it is written into the 3MF (also into the kept job) and comes back with `load_file { as_project: true }`. For a name that is there it stays what it is, as in the program.
- New: a copy of one of the program's filaments that fits every printer (`… @System`) fits only the current printer, as in the program.

**`clear { project: true }`** for New Project: presets inside the old project go too; what used them gets their parent. `load_file { as_project, replace }` does it by itself. Plain `clear` keeps them.

### Import and export

**`import_presets { paths, check?, overwrite? }`**. Write the files into the engine's file system first, with their own ending: `.json`, `.zip`, `.orca_printer`, `.orca_filament`, `.orca_bundle`.

```js
await engine.call('import_presets', { paths: ['/work/a.zip'], check: true });          // only looks
// { presets: [{ file: 'My process.json', name: 'My process', scope: 'print', bundle: '', exists: true, problem: '' }] }
await engine.call('import_presets', { paths: ['/work/a.zip'], overwrite: ['My process'] });
// { count: 1, presets: [{ …, imported: true }], kept: [], replaced: [] }
```

- `exists`: one of the visitor's has this name; ask, and put the names that may be replaced into `overwrite` (`true`: all). Without it they stay, and `kept` names them.
- `problem`: `''`, `'system_name'` (a preset of the program), `'no_parent'` (its printer is not loaded: the program's hint "Make sure you have added the corresponding printer before importing the configs."), `'not_a_preset'`.
- An archive with `bundle_structure.json` (all `.orca_…` files) becomes a bundle: its presets have names of their own, `exists` is always false. `count` is the number for "There are %d configs imported."
- `replaced`: `[{ preset, key, from, to }]`, values this version does not know. Error `bad_file` for a broken archive; nothing is imported then.
- What is changed and not saved stays. The files are under `/data/user`, so `userFiles` keeps them.

**`bundles`** → `[{ id, name, type: 'Local', version, author, description, imported, printers: [names], filaments: [names], presets: [names] }]`, for the page Preset Bundle (`list_bundles`). **`remove_bundle { id }`** → as `state`, with `changed` (a preset in use was in it).

**`export_list { printers? }`** → what the dialog Export Preset Bundle offers. Pass the installed printer presets in `printers`; the visitor's own are always there.

```js
// { printers: [{ name: 'My One 0.4 nozzle', user: true, filaments: […], processes: […] }], filaments: [{ name: 'Any PLA Silk', presets: […] }] }
```
"Printer config bundle": all of `printers`. "Printer presets": those with `user`. "Process presets": those with `processes` and not `user`. Both filament kinds: `filaments`.

**`export_presets { kind, path, name | names, printers? }`** → `{ path, files }`, one archive. `kind`: `printer_bundle` (one `name`; end the file with `.orca_printer`), `filament_bundle` (one `name`, `.orca_filament`), `printers`, `filaments`, `processes` (`names`, `.zip`; the program calls them "Printer presets.zip", "Filament presets.zip", "Process presets.zip"). Address and password of a print server are left out. Error `nothing_chosen`.

### Create Printer / Nozzle

The files of the maker have to be in the engine: `engine.send('vendor', { files })` as `loadVendor()` does, `load_profiles` is not needed. The templates are inside the engine.

**`printer_base { vendor, model, variant, template? }`** for page 2 → `{ printer, nozzles, area, height, filaments: [{ name, type, user }], processes: [{ name, user }] }`. `template: true` lists "Create from Template" instead of "Create Based on Current Printer". `vendor: 'Custom'` is a printer of the visitor. About 2 s for Bambu Lab. Errors `no_vendor`, `no_printer`.

**`create_printer`**

```js
await engine.call('create_printer', { vendor: 'BBL', model: 'Bambu Lab P1S', variant: '0.4', template: false,       // what it is made from
  new_vendor: 'My', new_model: 'One', size: [220, 220], origin: [0, 0], height: 200, bed_model: '', bed_texture: '',  // Create Printer
  // or instead of that line:  printer: 'Bambu Lab P1S'                                                              // Create Nozzle for Existing Printer: its printer_model
  nozzle: '0.4', filaments: ['Bambu PLA Basic @BBL X1C'], processes: ['0.20mm Standard @BBL X1C'], check: false, overwrite: false });
// { created: true, printer: 'My One 0.4 nozzle', model: 'My One', filaments: ['Bambu PLA Basic @My One 0.4 nozzle'], processes: ['0.20mm Standard @My One 0.4 nozzle'],
//   exists: { printer: false, presets: [] } }
```

- `check: true` makes nothing and only says the names and what is there. When something is there and `overwrite` is not `true`, `created` is false and nothing was made: ask, then call again with `overwrite: true`.
- The chosen printer and what is changed stay. Go to the new one with `select_printer { name: printer }`; the program does that and opens "Printer Created". Read `presets` and keep the files (`keepPresets()`) first. `printers.json` does not know the model: find such printers in `presets.printer` (`user`, `model`, `variant`).
- Errors: `bad_nozzle`, `empty_name`, `bad_name`, `bad_area`, `no_filament`, `no_process`, `no_printer`, `no_vendor`, `system_name` (the program has this printer with this nozzle: offer to switch to it).
- `system_name` only knows the makers that are loaded; look into `printers.json` as well.
- Made from a Bambu Lab printer it is no Bambu Lab printer any more (in the program too): `slice` asks for `G92 E0` in the G-code between layers, or for relative extrusion to be off. Show that error as it is.
- `select_printer { name }` then takes the filament and process made for it.

### Create Filament

**`filament_bases { type, printers }`**: `printers` are the installed printer presets (their makers loaded); the visitor's own come by themselves. 

```js
// { types: ['ABS', …],                                                                                     // for "Type"
//   filaments: [{ name: 'Bambu PLA Basic', filament_id: 'GFA00', from: [{ printer: 'Bambu Lab P1S 0.4 nozzle', preset: 'Bambu PLA Basic @BBL X1C' }] }],   // Create Based on Current Filament
//   printers: [{ printer: 'Bambu Lab P1S 0.4 nozzle', presets: ['Bambu PLA Basic @BBL X1C', …] }] }          // Copy Current Filament Preset, and Add Preset
```
0.4 mm nozzles first, as in the program. `type: ''` gives `types` alone.

**`create_filament { vendor, type, serial, from, check?, overwrite? }`** → `{ created, name: 'Any PLA Silk', filament_id: 'Pfb69a87', presets: ['Any PLA Silk @Bambu Lab P1S 0.4 nozzle'], exists: [names], alias_exists }`. `from` is the ticked part of a `from` list above, or `[{ printer, preset }]` for the other kind. `alias_exists`: the question "The Filament name %s you created already exists. …"; call with `check: true` first. `exists` as with printers.
"Add Preset" in Edit Filament: the same command with `name` and `filament_id` of the filament instead of `serial`.
Errors: `empty_name`, `bad_name`, `reserved_vendor` (Bambu, Generic), `vendor_is_number`, `nothing_chosen`, `system_name`.
Edit Filament lists the entries of `presets.filament` with the same `filament_id` and `user`, by their `compatible_printers`; `delete_preset` takes them away.

### Filaments and purge volumes

- `set_filament_count` and `state().printer.max_filaments`: up to 64 (a printer with several tools: as many as tools). Colour painting knows 16, as in the program.
- **`set_color { slot, colors: ['#FF0000', '#00FF00'], gradient? }`** for several colours; `{ slot, color }` for one as before. `state()` has `multi_colors: [['#FFB07A'], ['#FF0000', '#00FF00']]` and `gradients: [false, true]`. Kept in the 3MF and by undo. Purge volumes use the first colour, as in the program.
- **`auto_flush { mode?, now? }`** → `{ mode }`: the preference "Auto flush after changing...": `'all'` (default), `'color'`, `'disabled'`. Not kept by the engine: send it after every start. A new slot always gets volumes. `now: true` works out the whole table; call it (with `'all'`) after `long_retractions_when_cut`, `filament_long_retractions_when_cut` and `nozzle_volume_type` were changed.
- **`flush_defaults`** → `{ nozzles: [{ matrix: [0, 231, 465, 0], least: [63, 63] }], max }`: what "Re-calculate" would give, without setting it. `least` is what each filament needs at this nozzle in any case. The multiplier the program starts with is 0.3.

### Printer settings

**`set_extruders { count }`** → as `state`. All lists of the printer get this length, and as many filament slots. `single_extruder` as long as `single_extruder_multi_material` is on; `bad_count` outside 1 to 64. When somebody turns `single_extruder_multi_material` on, call `set_extruders { count: 1 }` first, as the program does. The number is the length of `nozzle_diameter`; to reset it set the length of the saved preset. It is a change of the printer preset like any other (`dirty.printer`).

**`bed_file { path, name }`** → `{ path: '/data/user/default/beds/My bed.stl', kind: 'model' }`. Takes `.stl` as the model, `.png` and `.svg` as the picture, from a file you wrote into the engine before. Then `set_options { scope: 'printer', values: { bed_custom_model: path } }` (or `bed_custom_texture`) and read it for the 3D view with `engine.send('read', { path })`. Errors `bad_format`, `bad_file`. 
**The worker has to change for it**: `userFiles` reads every file as text, which breaks a picture or model. Return a `Uint8Array` for files that do not end with `.json` or `.info`; IndexedDB keeps it, and `restoreUserFiles` can already write it. Skip those in `readOwn()`.

## E11. Editing tools

Coordinates of planes and points are those of the plate (as `matrix` and `offset` of a copy) unless said otherwise. Matrices are column-major.
`keep_paint: true` puts paint back on the changed shape: the preference "Keep painted feature after mesh change" (`keep_painting`). Without it the paint of that part is gone. The page takes the snapshot, as always.

**Shapes that are only shown.** `cut_preview`, `simplify { preview }`, `paint { preview }` and `obj_colors` answer with numbers of an object that is not in the list. `engine.mesh(object, volume)` and `painted(object, volume, …)` know them until the next such command.

### Cut

**`cut`** without `mode` is the short one of stage 1. With `mode` it is the program's.

```js
await engine.call('cut', { object, instance, matrix, mode: 'planar',             // or 'dovetail'
  keep_upper: true, keep_lower: true, place_upper: true, place_lower: false,      // "Keep", "Place on cut"
  flip_upper: false, flip_lower: false, as_parts: false,                          // "Flip", "Cut to parts"
  keep_paint: false, beside: false, connector_name: tr('Connector'),
  connectors: [{ pos: [92, 100, 15], type: 'plug', style: 'prism', shape: 'circle', size: 2.5, depth: 3, size_tolerance: 0, depth_tolerance: 0.1, angle: 0, bulge: 0.15, space: 0.3 }] });
// { made: [{ object: 41, instance: 44, open: [] }, { object: 52, instance: 55, open: [] }], open_edges: 0 }
```

- `matrix`: the plane. Its z axis points to the upper part. No scale in it.
- What is left out has the value above, as in the program's window.
- The parts stay where they were, one in the other, as in the program (looked at there: it then warns that they are too close). `beside: true` puts them next to each other; or call `arrange { all_plates: false }`.
- Connector: `type` `plug`, `dowel`, `snap`; `style` `prism`, `frustum` (plugs only); `shape` `triangle`, `square`, `hexagon`, `circle` (a snap is always round). `size` is the diameter, `depth` and the tolerances in mm, `angle` in degrees; `bulge` and `space` (shares of the radius) are for snaps. The values above are the program's defaults. `pos` is moved onto the plane. With connectors both parts are kept and `as_parts` does not count. Each dowel is an object of its own.
- `open_edges`: ask "Non-manifold edges be caused by cut tool, do you want to fix it now?" and call `repair { object, volume }` for those in `open`.
- Errors, nothing is changed then: `nothing_kept`, `cut_missed`, `one_side`, `bad_connector: <problem>`, `bad_groove`, `groove_misses`, `no_connectors_here`.

**Dovetail**: `mode: 'dovetail', groove: { depth, width, flap_angle: 60, angle: 0, depth_tolerance: 0.1, width_tolerance: 0.1 }`, angles in degrees (30 to 120, 0 to 15 in the program). The groove runs along the y axis of the plane. The program starts with a depth of half the size of its handles (at least 1 mm) and a width of four times that.

**`cut_preview`** takes the same and cuts nothing.

```js
// { mode: 'planar', valid: true, object: 90, parts: [{ volume: 91, upper: true, modifier: false, matrix: […16], triangles: 20 }, …],
//   connectors: [{ problem: '' }], section?: [[ring, hole…], …] }
```
- `parts` are the single pieces, to be drawn in the two colours and clicked. For the program's "Cut by contours" pass `upper_parts: [0, 2]`, the places in this list that shall go up, to `cut_preview` and to `cut`; `null` for what the plane says. All pieces of a side become one part, modifiers go where they touch. Names get `_A` and `_B`.
- `connectors[k].problem`: `outside_cut`, `outside_model`, `overlap`, `same_side` (between two pieces that stay together). The cut is refused while there is one.
- `valid: false` with `problem`: `one_side` or `groove_misses`.
- `section: true` adds the outlines of the cut in mm in the plane (x, y of `matrix`).

**`cut_info { object, action? }`** → `{ related: [objects], removed: [objects] }`. Without `action` it says which objects come from the same cut. `'invalidate'` is "Invalidate cut info", `'delete_connectors'` "Delete all connectors"; both do it for all of them, dowels go away. `objects` has `cut_id` for each object, the same text for related ones, `''` for others.

### Boolean

**`boolean { object, source, tool, operation, delete_tool?, keep_paint? }`** → `{ object, volume, removed }`. The tool Mesh Boolean: `operation` `union`, `difference` (source minus tool), `intersection`. The result takes the place, name (`cube - union`), kind and settings of `source`. Union always takes `tool` away, the others with `delete_tool` ("Delete input"). `boolean_failed`: "Unable to perform boolean operation on selected parts".

**`mesh_boolean { object, keep_paint? }`** → `{ object, instance, volume, subtracted, reason, part }`. "Mesh boolean" of the menu: all parts and copies become one object with one part, negative parts taken away. `subtracted: false`: only the solid parts were put together; `reason` is `empty`, `not_a_volume`, `self_intersection`, `no_intersection` or `''`, `part` the name for the text.

### Shape of parts

- **`subdivide { object, volume?, keep_paint?, check? }`** → `{ before, after, done: [volumes], broken: [{ volume, name }] }`. `check: true` only counts: the program asks above a million. `broken`: '"%s" part's mesh contains errors. Please repair it first.'
- **`convert_units { items: [{ object, volume? }], unit: 'inch' | 'meter', back? }`** → `{ made: [{ object, from, instances, volumes }] }`. The objects get new numbers and go to the end of the list. Parts have `from_inches`, `from_meters` and `builtin` in `objects`: the menu offers "Restore to inches" when it is set.
- **`replace_mesh { object, volume?, path, name?, keep_paint? }`** → `{ object, volume, name }`. Same place, settings and kind. For a mesh of the page (STEP) make an object with `addMesh` and pass `from: <that object>` instead of `path`; it goes away. `more_than_one_volume`, `no_model_in_file`. "Replace all with 3D files" is one call for each part.
- **`repair { object, volume?, parts?, keep_paint? }`** → `{ fixed, removed, open_edges, parts: [{ volume, name, open_edges }] }` with `volume` or `parts: true` (the whole object part by part). As the program: a part in several pieces becomes several parts, flat pieces go. All parts have new numbers after a change. An error leaves the object as it was. Without both it is the command of stage 1.
- **`simplify { object, volume?, error | count | ratio, preview?, keep_paint? }`** → `{ before, after, preview?: { object, volume } }`. One part, the first without `volume`. `error` is the largest distance in mm: the program's five steps are 0.001 (Extra high), 0.01, 0.1, 0.5, 1 (Extra low). `preview: true` only shows the result, in coordinates of the part; the same call without it takes that result without working it out again. `simplify { object, ratio }` alone is the command of stage 1. It sends progress; to stop it, stop the engine as with a slice.

### Painting

`paint` takes more. What was there is unchanged.

| `shape` | Program | Arguments |
|---|---|---|
| `circle`, `sphere` | brush | `radius`; a stroke may have `to: [x, y, z]`, the next point of the line on the same part: no gaps when the mouse is quick |
| `fill` | smart fill | `angle`, `overhang` |
| `triangle` | Triangle | one triangle of the mesh as it is painted now |
| `bucket` | Fill | everything of the same paint. With `angle` it stops at edges ("Edge detection" and its angle); without, or `null`, it does not |
| `height` | Height range | `strokes: [{ z }]`, `height`. All solid parts, `volume` limits it. `z` on the plate, from there upwards |

- `split: false`: whole triangles only. `clip: { normal, offset }`: a section view; what lies before the plane (`normal · p > offset`) cannot be painted.
- `preview: true` with `fill`, `triangle`, `bucket` paints nothing and answers `{ triangles, preview: { object, volume } | null }`: the triangles that would be taken, to be drawn under the mouse.
- **`paint { object, volume?, kind, gap: 2 }`** → `{ filled }`: Gap fill. Patches smaller than `gap` mm² (0 to 5 in the program) take the paint around them.
- **`remap_paint { object, map: { "1": 3 } }`** → as `set_object_options`: "Remap filaments". Filaments from 1; painted places and the filament of the parts.

### Brim ears

**`brim_ears { object, instance?, points?, auto? }`** → `{ object, points: [{ at: [x, y], size, valid }], size, brim_type, shown }`.
- `points: [{ at, size? }]` replaces all; `auto: { angle: 125, radius: 1, size }` adds those of "Auto-generate points" ("Max angle", "Detection radius", "Head diameter"). The numbers are the program's defaults, `size` in the answer the usual diameter.
- `valid: false`: it touches neither the model nor another ear ("%d invalid brim ears"). `shown: false`: the brim type is not "painted", the ears will not be printed; `set_object_options { brim_type: 'painted' }`.
- Kept in the 3MF. `objects` has their number in `brim_ears`.

### Printing by object

**`clearance { plate?, always? }`** → `{ plate, by_object, ok, radius, items: [{ object, instance, name, outline: [[x, y], …], height, limit, too_close, excluded }] }`.
`outline` is the room of a copy, its hull and `radius` around it: draw it while a model is dragged (move it along; ask again after the drag). `too_close`: two outlines meet. `limit`: how high it may be when it is higher than that, else `null`. `excluded`: over an area that cannot be printed. Empty while the plate does not print by object, unless `always`. The same rules as `slice`, which refuses then.

### Assembly view

**`assembly { items?: [{ object, instance, matrix }] }`** → `{ items: [{ object, instance, matrix, to_assembly }] }`. Every copy has a second place there; it is where the copy came in, seen over all plates side by side (plate 1 at its place in the grid), and does not follow it on the plate. The size does. `matrix` is the place in that view, `to_assembly` the way a copy goes when the view is pulled apart: a copy moves by `to_assembly * (ratio - 1)`, a part by its own offset times that. Kept in the 3MF and by undo.

## E8. Two nozzles

**`filament_map { plate?, mode?, map?, all?, project? }`** reads or sets which nozzle prints which filament.

```js
await engine.call('filament_map', { plate: 0, mode: 'manual', map: [1, 2, 2] });      // 1 left, 2 right, one for each filament
// { plate: 0, nozzles: 2, own_mode: 'manual', mode: 'manual', map: [1, 2, 2], filaments: [1, 2, 3], project: { mode: 'auto', map: [1, 1, 1] }, problems: [] }
```
- `mode`: `'auto'` is "Filament-Saving Mode", `'manual'` "Custom Mode", `null` "Same as Global". `'match'` ("Convenience Mode") gives `needs_printer`: it goes by what a connected printer has loaded. `all: true` sets every plate ("Slice all"), `project: true` the global setting.
- After slicing in `auto` the plate's `map` is what came out.
- `problems: [{ filament, nozzle, type }]`: "The %s nozzle can not print %s." Only in manual mode; do not slice then.
- `one_nozzle` on other printers, `bad_map`. Kept in the 3MF for each plate.
- Differs on purpose: a plate set to "Same as Global" forgets its own map. In the program it keeps it and prints it while the dialog shows the global one.

**`ams_counts { counts? }`** → `{ counts: [{ four: 1, one: 0 }, { four: 0, one: 2 }] }`, left nozzle first: AMS units with four slots (0 to 4) and with one (0 to 8). They limit how many filaments `auto` gives a nozzle. Part of the project; the program also remembers them, so send them after a start.

**`slice`** has `grouping` on such printers:
`{ mode, map, now, single, best }`, the last three `{ flush, filament_changes, extruder_changes }` with grams of purged filament. For the legend: less than one nozzle would need = `single - now`, more than the best grouping = `now - best`.

## E12. Colours of OBJ files

Write the `.obj` and its `.mtl` (under the name the file asks for) into one folder of the engine.

**`obj_colors { path, count? }`** → `{ colors, kind, problem, material?, groups: [{ color: '#FF0000', share, nearest, distance }], preview: { object, volume } }`.
- `colors: false`: nothing to ask, just load it. `kind`: `faces` (materials) or `vertices`.
- `groups`: at most 16, as many as fit best; the first answer is the "Recommended" number. `count` for another number. `nearest`: the filament (from 1) the program's "Match" would take.
- `problem`: `lost_material` ("MTL file exist error, could not find the material:" + `material`), `faces_without_color` ("Some faces don't have color defined."). Then it can only be loaded without colours.
- `painted(preview.object, preview.volume, 'color', k)` is group k (from 1); what no group has painted belongs to the first.

**`load_file { path, name, obj_map: [3, 2] }`**: a filament for each group, in the order of the last `obj_colors` for this file. Add filaments and their colours before. `bad_map`. Without `obj_map` colours are dropped as before.
The program first adds a filament for each group and then matches; for that call `set_filament_count` and `set_color` with the colours of the groups, then `obj_colors` again for `nearest`.
Grouping is k-means in Lab like the program's, but not its library: for photographs groups can differ slightly. Textures are not read, here and there.

## Limits and differences

- After a cut the parts stand in one another, as in the program. A model whose bottom was taken away by `boolean` is put down; the program leaves it in the air.
- `replace_mesh`: a file is placed by its own coordinates against those of the mesh before, as in the program. Two exports of one model match; a shape of the program replaced by a file made far from its origin moves away.
- `create_printer` from a Bambu Lab printer makes one that is no Bambu Lab printer any more (in the program too). It slices only when its G-code between layers has `G92 E0` or relative extrusion is off; the error of `slice` says so.
- `filament_map`: "Convenience Mode" needs a connected printer. Non-Bambu printers with several tools take the map, but the program's own dialog is for two-nozzle Bambu printers.
- The desktop command line that is here for comparing crashes on printers with two nozzles; `filament_map` and `grouping` are checked against the G-code, not against it. Cut and brim ears were compared with it: the same filament to 0.1 %, times within 0.4 %.
- Painting on a large mesh reads and writes the paint of the part for each call. Send the points of one drag together where possible.
- `simplify`, `subdivide`, `boolean` and `mesh_boolean` cannot be stopped except like a slice.
- `deps_src/mcut` runs its work on the spot when it is compiled for WebAssembly without threads; the desktop is not touched.
- The templates of "Create from Template" are part of the engine (`--embed-file resources/profiles_template`), 70 kB.
