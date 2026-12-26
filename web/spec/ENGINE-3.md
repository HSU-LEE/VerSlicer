# Engine commands of stage 3

For whoever builds the page's side. Every command goes through `engine.call(name, args)`; the answer is the `result`, an error is thrown as `error`. All of them are additions: the commands of stage 1 take and answer what they did. Source: `engine/src/engine.cpp`; each command has a test in `test/regressions.mjs` (the cases under "stage 3") that looks into the G-code or the 3MF.

Words: `plate` counts from 0 and is the current plate when left out. `slot` counts from 0, `extruder` (a filament) from 1. An `item` is `{ object }`, `{ object, instance }` or `{ object, volume }`. A place on a plate is in mm from that plate's origin. Settings are read as strings or lists of strings, as in `config`.

Done: E1, E2, E3, E4, E5, E6, E7, E9, E10, E12 (without OBJ colours, stage 6). Nothing of these is half there.

## 0. Changes to existing commands

| Command | New |
|---|---|
| `slice` | A model completely beside its plate is left out and the rest is printed; `left_out: [{ object, instance, name }]` says which. One across the edge still stops it (`outside_bed`), and so does a plate where nothing else is left. |
| `slice` | `extruder_changes`. Each of `filaments` has `model`, `support`, `flush`, `tower`, each `[m, g]`; their sum is `m` and `g`. Warnings carry data, see section 7. |
| `objects` | `plate_info: [{ name, locked, values, gcodes }]`, one for each plate. |
| `objects`, each object | `repaired` (errors mended on loading), `is_cut`, `has_connectors`, `variable_height`, `height_ranges` (how many) |
| each of its `volumes` | `open_edges`, `repaired`, `splittable`, `is_text`, `is_svg`, `is_connector` |
| each of its `instances` | `auto_drop`, `sinking` |
| `transform` | `auto_drop: false` keeps a copy in the air, `true` drops it at once. Kept in the 3MF. |
| `set_filament_count` | paint and the filament orders of plates follow too |
| `add_plate` | `adopt: true`: models standing where the new plate comes belong to it, as on the desktop. Answer `{ plate, adopted: [{ object, instance }] }` |
| `load_file` | more in the answer and `single_object`, section 8 |
| `set_options` | does not take away what `plate_config` set for a plate |

`arrange` without the new options answers `{ left_out: 0, locked: true }` on a locked plate and leaves the place of a prime tower that was put somewhere by hand.

After the page was built on them (stages 2 to 4):

| Command | New |
|---|---|
| `validate { plate?, mixed_temperatures? }` | what would stop a slice of a plate, and what the program warns of before slicing (`Print::validate`): `{ plate, error, warning }`, each `null` or `{ text, key, objects: [{ object, instance?, name }] }`. About 30 ms for a Benchy. |
| `slice` | takes `mixed_temperatures: true` ("Remove mixed temperature restriction"). `objects` of an error are `{ object, instance?, name }` when it comes from `validate`. |
| `slice` | can be stopped: the engine asks `Module.shouldStop()` about ten times a second and then fails with `canceled`; everything else in it stays. `version` says `stoppable: true`. |
| `prime_tower` | `mesh: { points, faces }` of the real tower with ribs and brim once the plate is sliced, seen from `x, y` |
| `objects` | `plate_info` has `tower: [x, y]` for one that was put there by hand, else `null` |
| `load_file` | `without_models: true` takes a sliced 3MF, which has none |
| `transform` | a copy or part that is only moved falls only out of the air; pushed down it sinks into the plate, as in the program (`do_move`) |
| `height_ranges` | ranges may lie on one another (the lower one counts), and the limits of the nozzle are only advice |
| `arrange { only }` | where another plate is the neighbour, what has no room goes beside the last plate, not onto the next one |
| `duplicate_plate` | takes up models that stand where the new plate comes, like `add_plate { adopt: true }` |

## 1. Plates (E4)

**`plate_config { plate?, values? }`** reads or changes what a plate has of its own. Keys: `curr_bed_type`, `skirt_start_angle`, `print_sequence`, `spiral_mode`, `first_layer_print_sequence`, `other_layers_print_sequence`, `other_layers_print_sequence_nums`. `null` gives a key back to the job.

```js
await engine.call('plate_config', { plate: 0, values: { print_sequence: 'by layer', curr_bed_type: 'Textured PEI Plate' } });
// { plate: 0, name: '', locked: false, plate_types: true, filaments: [1, 2],
//   values: { curr_bed_type: 'Textured PEI Plate', print_sequence: 'by layer' },
//   effective: { curr_bed_type: 'Textured PEI Plate', print_sequence: 'by layer', skirt_start_angle: '-135', spiral_mode: '0' } }
```

- `values` is what the plate has, `effective` what holds for it, `filaments` what its models need. `plate_types: false`: the printer has no choice of plates, `curr_bed_type` is refused.
- `first_layer_print_sequence`: every filament once, `[2, 1]`; `[0]` or `null` is automatic. `other_layers_print_sequence`: for each range from, to and every filament, in one list, `[2, 100, 2, 1]`, with the number of ranges in `..._nums`. Else `bad_order`.
- Setting `spiral_mode` to true also gives the models of the plate the values of a vase, and later new models on it; the page asks before, as the program does.
- What was set here stays when the plate becomes empty and wins over the job. After a 3MF was opened (also the kept job) it counts as set by the project, so `set_options` on the same key takes it away: pass `keep_plates: true` there, as the program behaves.
- `skirt_start_angle` is not written into a 3MF; the program does not either.

**`plate_gcode { plate?, items? }`** reads or replaces what happens at a height. `type`: `pause`, `custom`, `template`, `tool_change`, `color_change`.

```js
await engine.call('plate_gcode', { items: [{ z: 4, type: 'pause', extra: 'magnet' }, { z: 12, type: 'tool_change', extruder: 2 }] });
// { plate: 0, items: [{ z: 4, type: 'pause', extruder: 1, color: '', extra: 'magnet' }, { z: 12, type: 'tool_change', extruder: 2, color: '#2E7D6B', extra: '' }] }
```

`extra` is the message of a pause or the text of custom G-code. One item for a height, the last one counts. `tool_change` works while the plate's models are of one filament (the program offers it only then) and not when printing by object. Errors: `bad_height`, `No such filament slot`, `Unknown kind: …`.

**`duplicate_plate { plate? }`** → `{ plate: 2, made: [{ object: 39, from: 7 }] }`. Models of their own at the same places on a new last plate; settings of the plate are not copied and the current plate stays, as in the program. Error `too_many_plates` (36).

**`move_plate { plate?, to }`** → `{ plate: 0, order: [1, 2, 0] }`. `order[n]` is the new number of plate n. Everything goes with it, also the result; the moved plate becomes the current one. "Move to front" is `to: 0`.

**`lock_plate { plate?, locked? }`** → `{ plate: 0, locked: true }`; without `locked` it changes over. Only arranging and filling look at the lock. Kept in the 3MF. The page asks `locked` itself before `orient`.

**`remove_plate { plate, keep_objects? }`** → `{ plate: 0, kept: [{ object, instance }] }`. `plate` is the current one afterwards. With `keep_objects: true` (the program's way) the models stand beside the last plate, 1.2 plates further; they belong to that plate, are not printed, and `add_plate { adopt: true }` takes them up again. Without it they are deleted as before.

**`prime_tower { plate?, x?, y? }`** reads the tower or puts it somewhere; `x: null` lets it look for a place again.

```js
await engine.call('prime_tower', { x: 30, y: 150 });
// { plate: 0, shown: true, auto: false, x: 30, y: 150, width: 35, depth: 11, height: 20, brim: 3, no_room: false, sliced: false }
```

`shown: false` (and then no place): this plate prints without one. `x, y` is the front left corner without the brim. Outside the plate it is moved in. Put by hand it stays, also on a model: the conflict comes as a warning of `slice`. The size is an estimate until `sliced: true`. Takes about a tenth of a second for a Benchy: ask after a change, not while dragging. Both places go into the 3MF; opened again they are where it starts looking, not fixed.

## 2. Copies and parts (E5)

- **`copy { items }`** → `{ kind: 'objects', count: 1 }` or `kind: 'parts'`. `{ object }` means all its copies. Parts come from one object; give `instance` with them if it has several. Objects and parts together: `mixed_selection`. The clipboard outlives `clear` and undo.
- **`paste { object?, instance? }`** → `{ made: [{ object: 74, instances: [83] }] }` or, for parts, `{ made: [{ object, volume }] }`. Models become objects of their own on the current plate at the nearest free place, several of them as they stood to each other. Parts need `object`; inside the same model they lie exactly on the original, else beside the model, as in the program. `clipboard_empty`.
- **`clone { items, count }`** → `{ made: […] }`, all in one list. It is copy and paste; for parts all go into the first item's object. The dialog's "Auto arrange" is an `arrange { all_plates: false }` after it.
- **`fill_bed { object, instance?, instances?, gap?, rotate? }`** → `{ added: 15, made: [{ object, instance }] }`. `instances: true`: copies of the same object (the "Fill" button of the Clone dialog), else objects of their own named `cube 1`, `cube 2` … The object's plate becomes the current one, other models stay. For exactly what the program does with "Fill", call `arrange { all_plates: false }` after it (it can then throw one out again).
- **`instances_to_objects { object, instances? }`** → `{ made: [{ object: 121, instance: 131 }] }`. Without a list all but the first.
- **`assemble { items, name? }`** → `{ object: 133, instance: 136 }`. Of an object without `instance` the first copy is taken and all are removed, as in the program. Pass the name (`tr('Assembly')`). `one_model` for less than two.
- **`add_part_file { object, type, path, name? }`** → `{ object: 176, volume: 206 }`. `type`: `part`, `negative`, `modifier`, `support_blocker`, `support_enforcer`. The part lies as in its file, seen from the model's first part. All models of the file become one part. STEP: use `addMesh` and `set_part_type`.

## 3. Steps (E1)

```js
await engine.call('snapshot', { name: 'Move Object', scope: 'model', selection });   // before the change
await engine.call('history');                    // { undo: ['Move Object'], redo: [], tool: false }     newest first
await engine.call('undo', { details: true, selection: now });   // { done: true, name: 'Move Object', scope: 'model', selection }
```

- `scope: 'model'` keeps models, plates and what plates have of their own; settings stay as they are, like in the program. `'all'` (default) is the step of before, with printer, presets and settings.
- `selection` is any JSON; `undo` brings back the one of the step and keeps yours for `redo`. Without `details` the answer is `true` or `false` as before.
- `steps: 3` goes back three at once; `scope` in the answer is `'all'` if one of them was. After `'model'` only `objects` has to be read again.
- **`begin_tool { selection? }`** … `snapshot`, `undo`, `redo` … **`end_tool { name }`** → `{ changed }`. Inside a tool the steps count for themselves; in the end they are one step called `name`, or none if everything was undone, and then redo is still there. `end_tool { cancel: true }` gives back what was before. `tool_open`, `no_tool`.
- 40 steps, as before. No limit by memory: meshes are shared, a step costs what is painted.

## 4. Filaments (E6)

**`remove_filament { slot, into? }`** answers like `state`. The later ones move up in models, parts, height ranges, paint, support filaments, filament changes, orders of plates and purge volumes. What used it gets `into` (a slot as it is before; this is "Merge with"), else the first one; painted places get the filament of the part. Errors: `last_filament` (one for each nozzle has to stay: two on an H2D), `No such filament slot`. Take a snapshot with `scope: 'all'`.

Differs from the program on purpose: wall and infill filaments of the settings move up too, and the support filament of a part stays with the part (the program writes it into the object).

## 5. Arranging (E7)

**`arrange { all_plates, gap?, rotate?, multi_material?, align_y?, avoid_region?, only? }`**. One of `all_plates`, `multi_material`, `align_y`, `avoid_region` in the call chooses the program's way (`ArrangeJob`); without any of them it is the arranging of stage 1.

```js
await engine.call('arrange', { all_plates: true, gap: 0, rotate: false, multi_material: true, align_y: false, avoid_region: false });
// { left_out: 1, names: ['cube'], plates: 2, plate: 0, locked: false }
```

- `gap: 0` is automatic. `multi_material` is true by default. `align_y` counts only without `rotate`. `avoid_region` only does something on printers that scan the first layer.
- `all_plates: true`: every plate that is not locked and prints in the order of the job; new plates are made, empty ones at the end taken away. `false`: the current plate, and only what stands on it; what waits beside it is left alone unless `only` names it.
- What does not fit stands beside the last plate. The object list takes the new order. `locked: true`: there was no plate to fill.
- Compared with the program on twelve plates of different size: all places equal to 0.1 mm.

## 6. Objects (E10)

**`reorder { object, to }`** and **`reorder { object, volume, to }`** → `null`. `to` is the place in the whole list, for parts among those of the same type. `bad_place`. The list is the order of printing by object.

## 7. Results (E2, E3)

**`engine.toolpathValues('acceleration,jerk')`** (a function beside `toolpaths()`) → `{ acceleration: Float32Array, jerk: Float32Array }`, one entry for a move. Names: `feedrate`, `actual_feedrate`, `flow`, `actual_flow`, `acceleration`, `jerk`, `pressure_advance`, `layer_duration`, `color` (number of the colour change), `object` (label in the G-code). Ask only for what is shown: 4 bytes a move each. The worker needs a message for it.

Warnings of `slice`, besides `text`, `critical`, `key`, `params`:

| `text` | Data |
|---|---|
| paths that cross, `kind: 'conflict'` | `objects: [{ name, tower, object?, instance? }]`, `height` (bottom of the layer), `layer` (always -1: the program works it out in its viewer, the page from `height`) |
| `nozzle_cannot_reach` | `nozzles: [{ nozzle, filaments, objects: [{ object, instance, name }], too_high }]`, numbers from 0 |
| `filament_not_for_plate` | `filaments` (from 0), `plate_type` |
| those of one model | `objects: [{ object, name }]` |

**`export_3mf { path, plates: [{ plate, gcode }] }`** → `{ path, plates: 2 }`: one file with the G-code of several plates. Bambu printers only. Write each plate's G-code into the engine's file system first; `gcode` may be left out for the plate sliced last. The engine keeps the rest (time, filaments, first layer, picture) for each plate since it was sliced and moves it along with the plate. It cannot tell whether that is still true: ask `fresh(plate)`. After a reload it is gone, then `not_sliced`: slice again.

**`export_3mf { path, generic: true }`**: "Export Generic 3MF", all meshes in the one model file.

**`load_gcode { path, name?, plate?, to? }`** opens a G-code file or one plate of a sliced 3MF. The answer is like that of `slice`, and `toolpaths()` works; besides it has `plate`, `plates` (those in the file), `printer`, `print`, `filament_names`, `colors`, `bed_type`, `area`, `height`. The G-code of a 3MF is written to `to` (`/work/loaded.gcode`). Models and settings stay, but the last result is gone; the page clears the job first if it opens the file as the program does. It also brings back the arrays of a plate that was sliced earlier. `no_gcode`, `bad_file`.

## 8. Files (E12)

**`export_mesh { path, items?, format?, bits? }`** → `{ path, triangles: 12, subtracted: true }`. `format` `stl` (default) or `drc`, `bits` 0 (default, exact) or 8 to 30. Without items everything; objects with all their copies at their places, plates side by side. Negative parts are taken away; `subtracted: false` means that failed and only the solid parts are in the file (the program's text "Unable to perform boolean operation on model meshes. …"). A part comes without its object's place.

**`load_file`** also answers:

```js
// { …, kind: 'project', application: 'BambuStudio-02.06.00.51', app_version: '3.2.2', file_version: '3.2.0.2', zero_volume: 0, multipart: false,
//   unknown_keys: ['future_thing'], replaced: [{ key: 'seam_position', from: 'somewhere', to: 'aligned' }],
//   invalid: [{ key: 'wall_loops', text: '…' }], own_presets: ['My machine'], changed_gcode: ['machine_start_gcode'] }
```

- `kind`: `project`, `geometry` (a 3MF without settings) or `model`. The six fields from `application` on are only there for a 3MF; `app_version` is empty when another program wrote it (`application` then says which; our own files name BambuStudio there too).
- `zero_volume`: so many models without volume were left out. All of them: `no_model_in_file`.
- `multipart: true`: several models at different heights. The page asks and loads the file again with `single_object: true`, then they are the parts of one object.

## 9. Layers (E9)

**`height_ranges { object, ranges? }`** reads or replaces the whole list.

```js
await engine.call('height_ranges', { object, ranges: [{ from: 0, to: 2, config: { layer_height: 0.12 } }] });
// { object, ranges: [{ from: 0, to: 2, config: { layer_height: '0.12', extruder: '0' } }], min: 0.08, max: 0.28, layer_height: 0.2, height: 20 }
```

`layer_height` and `extruder` (0: that of the object) are always there. Errors: `bad_range`, `bad_layer_height` (0), or the text of an impossible value. The rules for adding a range after another (`ObjectList::add_layer_range_after_current`) are the page's.

**`layer_profile { object, … }`** → `{ object, profile, variable, layers, min, max, layer_height, first, height }`. `profile` is z, height, z, height … up to the top; `layers` are the tops of the layers it makes, for the bar.

| Argument | Does |
|---|---|
| – | reads |
| `adaptive: 0.5` | from the shape; 0 fine to 1 fast |
| `smooth: { radius: 5, keep_min: false }` | radius 1 to 10 |
| `edit: { z, action, strength?, band? }` | `decrease`, `increase`, `reduce` (towards the usual height), `smooth`; defaults 0.005 and 2 mm. A call for each step of a held button, about 5 ms for a Benchy |
| `values: […]` | sets a profile; `bad_profile` |
| `reset: true` | back to equal layers |

The first layer keeps its height. A layer above the last bit of a round top can be empty and is not in the G-code. A change of the model's height makes the profile void, as in the program.

## 10. Limits

- `export_3mf` loses memory: `_BBS_3MF_Exporter` in `src/libslic3r/Format/bbs_3mf.cpp` never frees the buffer it packs each object (1 MB or more) and each plate's G-code (its packed size) in. It was so before and cannot be mended from here; `mz_free(ppBuf)` after both `mz_zip_reader_end(&archive)` would. Until then: do not save after every small change.
- Paste and clone look for a place where the whole model is free. The program only looks at the middle, and with two or more models on the plate it puts the copy exactly on the original unless "Auto arrange" is ticked. Several copies of one object keep their distances; the program lays them on one another.
- `fill_bed` can take long: about 11 s for a Benchy on a P1S (19 more), and it sends no progress and cannot be stopped except like a slice. More than 100 go on a plain grid, which is quick. Show that it works.
- Undo does not know whether a result is still true; everything counts as not sliced after it.
- The splitting mark is worked out once for each mesh; after `repair` or `simplify` it can be out of date.
- Colours of OBJ files, filament maps of two nozzles and the statistics by nozzle come in stage 6.
