# 08. The web app as it is today

Source: `/home/user/VerSlicer/web` at commit `8b614735`. Paths below are relative to `web/` unless they start with `src/slic3r`, `src/libslic3r` or `resources`.
Marks: **[web]** possible in the page with the existing engine, **[engine]** needs a new or extended engine command, **[no]** impossible in a browser.

Contents: 1 parts · 2 engine commands · 3 worker ops · 4 state `S` · 5 modules · 6 features of the page · 7 mechanisms (change/undo, slicing, session, presets, i18n, service worker, phone) · 8 tests · 9 what stays, what goes · 10 features the desktop has and the web lacks · 11 traps

---

## 1. Parts and build

| Part | File | Lines |
| --- | --- | --- |
| Page markup | `index.html` | 123; all static containers and 24 inline SVG symbols `#i-*` |
| Style | `src/style.css` | 420; tokens on `:root` and `[data-theme="dark"]` |
| Controller | `src/app.js` | 1304 |
| Drawing of HTML | `src/view.js` | 348 |
| Settings drawer | `src/settings.js` | 122 |
| 3D view | `src/stage.js` | 473 |
| Layer preview | `src/toolpaths.js` | 173 |
| State + DOM helpers | `src/state.js` | 59 |
| Texts | `src/i18n.js` | 93 (283 keys, 9 warning codes) |
| Built-in requests | `src/understand.js` | 172 |
| Sentence words | `src/words.js` | 91 |
| Claude connection | `src/ai.js` | 107 |
| Storage | `src/store.js` | 35 |
| STEP import | `src/step.js` | 20 (occt-import-js, loaded on demand, 7.6 MB wasm) |
| Worker client / worker | `src/engine/client.js`, `src/engine/worker.js` | 74 / 124 |
| Engine command layer | `engine/src/engine.cpp` | 1993 |
| Engine replacements | `engine/src/engine_stubs.cpp` | 96 (STEP, SVG extrude 10 mm, SLA off, malloc) |
| Generated data | `scripts/build-data.mjs` → `public/data/` | not committed |
| After build | `scripts/finish.mjs` | stamps `dist/sw.js`, writes `.nojekyll`, checks files |

- Vanilla ES modules, Vite 8, `three` 0.188.0, `@anthropic-ai/sdk` 1.25.0, `occt-import-js` 0.0.23 (`package.json:18-25`). No framework. `base: './'` so the site works under `/VerSlicer/` (`vite.config.js:14`).
- Engine: libslic3r with the desktop's own source list, minus `Format/STEP.cpp Format/svg.cpp Shape/TextShape.cpp ObjColorUtils.cpp SLA/Hollowing.cpp BlacklistedLibraryCheck.cpp pchheader.cpp` (`engine/CMakeLists.txt:66-77`). So `Emboss.cpp`, `Measure.cpp`, `MeshBoolean.cpp`, `calib.cpp`, `Slicing.cpp`, `Format/DRC.cpp`, `Format/OBJ.cpp` ARE compiled in; they only lack commands. From the GUI folder only six `Assistant/*.cpp` files are compiled (`CMakeLists.txt:86-90`), with `ASSISTANT_HEADLESS_TEST`.
- Single-threaded build (`st`). GitHub Pages cannot send the COOP/COEP headers that `mt` needs. Memory 128 MB to 4 GB. Exceptions are native wasm (Chrome 95, Edge 95, Firefox 100, Safari 16.4).
- `public/data/`: `layout.json` (settings pages), `ko.json` (1917 strings), `printers.json` (366 models of 62 vendors), `profiles/<vendor>.json` (15 MB in all, one file per vendor), `covers/N.png` (11 MB), `samples/benchy.drc`.
- `printers.json` entry: `{vendor, vendorName, model, variants:[{nozzle:"0.4", preset:"… 0.4 nozzle"}], cover?:"covers/0.png"}`.

---

## 2. Engine commands: `engine.call(name, args)` 

Registered in `engine.cpp:1644-1967`. Wire format: `{"ok":true,"result":…}` or `{"ok":false,"error":"…","canceled"?,"out_of_memory"?}` (`:149-167`). Lengths in mm, matrices column-major 16 numbers (three.js order), rotations in radians, coordinates relative to the plate the copy stands on (each plate has its own origin; the page never sees the desktop's side-by-side plate offsets). Ids are the libslic3r `ObjectID` numbers of `ModelObject` / `ModelVolume` / `ModelInstance`; they change when a project is loaded or the engine restarts, but survive undo.

"Page" column: ● used by the page, ○ exists but unused.

### 2.1 Information

| Command | Arguments | Result | Page |
| --- | --- | --- | --- |
| `version` | – | `{app, compat}` | ● |
| `definitions` | – | `{key: {scope: print\|filament\|printer\|project, type, label, full_label, category, tooltip, unit, mode: simple\|advanced\|expert, nullable?, multiline?, readonly?, code?, min?, max?, ratio_over?, values?, labels?, color?, one_string?, default?}}` (`:633-663`). `type` ∈ float, floats, int, ints, string, strings, percent, percents, float_or_percent, floats_or_percents, point, points, point3, points_groups, bool, bools, enum, enums, other. `project` scope holds only `curr_bed_type, filament_colour, flush_volumes_matrix, flush_multiplier`. Numbers per mode: process 53 simple / 279 advanced / 14 expert, filament 48 / 69 / 5, printer 30 / 101 / 21. **`mode` is already delivered and unused**: the desktop's Simple/Advanced/Expert switch is [web] | ● |
| `state` | – | see 2.7 | ● |
| `presets` | – | `{print:[…], filament:[…], printer:[…]}`, each `{name, alias, compatible, user}`; filament also `type, vendor`; printer also `model` (`:580-594`). All presets of every loaded vendor are visible: there is no "installed" list as in the desktop's setup wizard | ● |
| `config` | `{scope: print\|filament\|printer\|project}` | `{key: string \| string[]}` of the EDITED preset. Vectors are arrays of strings; nullable gives `"nil"` | ● |
| `base_config` | `{scope, system?:false}` | the same of the SAVED selected preset; `system:true` of its parent system preset (needed for the desktop's two reset arrows) | ● (`system` ○) |
| `objects` | – | see 2.7 | ● |
| `weak_spots` | – | per object on the current plate: `{object, name, spots:[{id, severity: high\|medium\|low, what, fix, …}], height_mm, overhang, contact, fits, scale_to_fit}`; ids `too_big steep_overhangs small_base may_tip_over thin_parts tiny_details` + `open_mesh` (`:1143-1160`) | ● |
| `purposes` | – | `[{id, title, why, options}]`, ids `decorative functional toy vase prototype gift` | ● |
| `find_setting` | `{query, limit?:12}` | `[{key, score}]`, the desktop assistant's search | ○ |

### 2.2 Presets and settings

| Command | Arguments | Result / behaviour | Page |
| --- | --- | --- | --- |
| `load_profiles` | – | `{printers, previous}`; rereads `/data/system` and `/data/user`; keeps presets that came inside a project (`:433-455`) | ● |
| `select_printer` | `{name, keep?:false}` | `state`. Without `keep` also selects the default process and filament, resets bed type to the printer's default, makes every slot compatible, drops plate-own bed types, recomputes purge volumes (`:457-517`) | ● (`keep` ○) |
| `select_print` | `{name}` | `state`. **Discards unsaved process changes** without asking | ● |
| `select_filament` | `{slot?:0, name?}` | `state`. With `name`: puts the preset into the slot. Without: makes the slot's preset the edited one (no-op when it already is). Discards unsaved filament changes | ● |
| `set_filament_count` | `{count 1..16}` | `state`. Clamped to the number of tools on multi-tool printers. Adds at / removes from the END only | ● |
| `set_color` | `{slot, color:"#RRGGBB"}` | `state`; recomputes purge volumes of that slot | ● |
| `set_options` | `{scope, values:{key:value}, index?:-1, force?:false, keep_plates?:false}` | `state`. All or none. `index` sets one element of a vector. Validates the whole config; on a bad value it restores and fails, unless the config was invalid before and `force` is given. Without `keep_plates` it erases the same keys from plate-own settings (`:1705-1733`) | ● |
| `reset_options` | `{scope, keys?, system?:false}` | `state`; `system:true` resets to the parent system preset | ● (`system` ○) |
| `save_preset` | `{scope, name, slot?:0}` | `state`; errors `empty_name`, `bad_name` (`<>[]:/\|?*"`), `system_name`. Overwrites an own preset silently | ● |
| `delete_preset` | `{scope, name}` | `state` + `changed` (whether the job changed); falls back to the parent | ● |

### 2.3 Models

| Command | Arguments | Result / behaviour | Page |
| --- | --- | --- | --- |
| `load_file` | `{path, name, as_project?, replace?, restore?, plates_of?, keep_plates?, scale?:1}` | `{project, printer?, printer_model?, config_error?, pauses, plate_settings, plates, ids}` (`:717-837`). STL, 3MF, OBJ, AMF, DRC, SVG by extension. Models without positions go to the plate centre | ● (`scale`, `keep_plates` ○) |
| `add_shape` | `{kind: cube\|cylinder\|sphere\|cone\|torus\|disc, size?:20, name?, object?, type?: part\|negative\|modifier\|support_blocker\|support_enforcer}` | `{object, volume?}`; with `object` it becomes a part, placed at the centre of the object's box | ● (torus, disc ○) |
| `transform` | `{object, instance \| volume, matrix? , offset?, rotation?, scale?, mirror?, printable?, plate?, drop?:true}` | the object's JSON. A volume takes `matrix` only. `drop` = put on the bed | ● with matrix / offset / plate; `volume`, `printable`, `rotation`, `scale`, `mirror`, `drop:false` ○ |
| `rename` | `{object, volume?, name}` | null | ● (volume ○) |
| `duplicate` | `{object, instance?, count 1..200}` | `{object, added:[instance ids]}`: copies are INSTANCES, side by side in X | ● |
| `remove` | `{object, volume?, instance?}` | null; error `last_part` | ● |
| `clear` | – | null; also back to one plate | ● |
| `set_part_type` | `{object, volume, type}` | null | ● |
| `set_object_options` | `{object, volume?, values:{key: value\|null}}` | the object's JSON; null removes the override. Works for any key of any scope | ● for objects; for parts only `extruder` |
| `split` | `{object, into?: objects\|parts}` | `{count}`; error `already_has_parts` | ● |
| `cut` | `{object, instance, matrix, upper?, lower?, place_on_cut?}` | `{ids}`; plane = XY plane of `matrix`, any orientation is accepted; error `cut_missed` | ● horizontal only |
| `orient` | `{object}` | the object's JSON (auto orientation) | ● |
| `lay_flat` | `{object, instance, normal}` | the object's JSON; `normal` in plate coordinates | ● |
| `arrange` | `{only?:[object or instance ids], rotate?:false, gap?:0}` | `{left_out}`, current plate only. With `only` the rest stays and what does not fit goes beside the plate | ● (`rotate`, `gap` ○) |
| `paint` | `{object, volume, instance, kind: support\|seam\|color\|fuzzy, state, radius?:2, shape?: circle\|sphere\|fill, angle?:30, overhang?:0, strokes:[{face, point, eye}]}` or `{…, clear:true}` | null. Points in volume coordinates | ● (fuzzy, sphere, angle, overhang ○) |
| `repair` | `{object}` | `{fixed, open_edges}`; clears paint of repaired parts | ● |
| `simplify` | `{object, ratio 0.01..1}` | `{before, after}`; clears paint | ● always 0.5 |
| `export_stl` | `{object, path}` | `{path}` | ● |

### 2.4 Plates

| Command | Arguments | Behaviour | Page |
| --- | --- | --- | --- |
| `set_plate` | `{plate}` | selects; keeps the slice result | ● |
| `add_plate` | – | `{plate}`; appended and selected | ● |
| `rename_plate` | `{plate, name}` | | ○ |
| `remove_plate` | `{plate}` | deletes its copies too; error `last_plate` | ● current plate only |

Plate-own settings (`curr_bed_type, print_sequence, spiral_mode, first_layer_print_sequence, other_layers_print_sequence, other_layers_print_sequence_nums`) and G-code by height are read from and written to 3MF files and honoured when slicing (`:780-790, 1343-1356, 1497-1500`), but **no command reads or sets them** except indirectly through `set_options` (erases) and the last model leaving a plate (`forget_empty_plate`, `:1022`).

### 2.5 Undo

| Command | Behaviour |
| --- | --- |
| `snapshot` | pushes the whole job (model, plates, names of presets, edited configs, project config), at most 40, clears redo (`:1928`) |
| `undo`, `redo` | true/false |
| `drop_redo`, `drop_snapshot` (○) | tidy up after a failed change |

### 2.6 Slicing and files

- `slice` `{}` → failure `{done:false, error, key?, objects?}` or the summary below. Synchronous: the worker answers nothing else meanwhile. It builds a fresh `Print` every time (no reuse of earlier steps), slices the current plate only, and keeps ONE result (`m_result`, `m_sliced_plate`).
  Error codes: `filament_missing`, `empty_plate`, `outside_bed` (+objects), `empty_first_layer` (+objects); otherwise the engine's English sentence, often with `key`.
  Summary (`:1437-1472`): `done, time, prepare_time, grams, meters, cost, filaments:[{extruder,m,g,cost}], roles:[{role,name,time,m,g}], types:{moveType: seconds}, layers, filament_changes, moves, supports, wipe_tower, warnings:[{text,critical,key?,params?}], gcode:"/work/plate.gcode", gcode_size, outside, file_name, total_weight`. Normal mode times only, no silent mode.
  Warnings the engine adds itself: `no_room_for_tower, nozzle_cannot_reach, toolpath_outside, filament_not_for_plate` + codes of `GCodeProcessor`.
  The prime tower is placed automatically (`place_prime_tower`, `:1210`); the user cannot move it.
- `export_3mf` `{path, gcode?:false}` → `{path}`; `gcode:true` = the sliced plate as `.gcode.3mf`, error `not_sliced`; otherwise the whole project.
- Progress arrives as worker event `progress {percent, text}` (English text).

### 2.7 Shapes of the two big answers

`state` (`:596-626`): `printer {name, model, area:[[x,y]…], excluded:[[x,y]…], height, nozzles:[…], flavor, multi_beds, max_filaments, bbl}`, `print`, `filament` (edited one), `filaments:[name per slot]`, `colors:[…]`, `bed_type` (of the current plate), `dirty {print|filament|printer: {changed:[keys ≠ saved preset], differs:[keys ≠ parent system preset]}}`, `undo`, `redo` (counts), `sliced`.

`objects` (`:667-708`): `{objects:[…], plate, plates:[names], undo, redo, sliced}`; object = `{id, name, extruder, config:{own settings}, open_edges, volume_mm3, triangles, volumes:[{id, name, type, matrix, triangles, extruder (0 = as object), painted:{support,seam,color,fuzzy}, config}], instances:[{id, plate, matrix, offset, rotation, scale, mirror, min, max, printable}]}`.
Not in the answer: height ranges (`layer_config_ranges`), variable layer height profile, brim ears, text/SVG data, cut groups.

---

## 3. Worker ops: `engine.send(op, args)` (`src/engine/worker.js:24-83`)

| Op | Arguments | Result |
| --- | --- | --- |
| `start` | `{base, wasmModule?, wasmSize, release}` | `{module, version}`; posts events `download {got,total}`, `compiling` |
| `call` | `{name, args}` | the command's result |
| `vendor` | `{files}` | writes `/data/system/…`; follow with `load_profiles` |
| `userFiles` / `restoreUserFiles` | – / `{files}` | own presets as `{path: text}` under `/data/user/` |
| `load` | `{name, bytes, args}` (transfer) | writes a temp file, runs `load_file` |
| `addMesh` | `{name, positions, indices, into, last}` | object id; for STEP solids |
| `mesh` | `{object, volume}` | `{positions: Float32Array, indices: Uint32Array}` in volume coordinates |
| `painted` | `{object, volume, kind, state}` | the same shape, painted facets only |
| `toolpaths` | – | one entry per move: `pos(3), width, height, feed (actual), fan, temp, flow, time` Float32; `type, role, extruder` Uint8; `line, layer` Uint32 |
| `thumbnail` | `{width, height, pixels}` | sets the plate picture, RGBA bottom row first |
| `read` | `{path, remove?}` | bytes, e.g. the G-code |
| `exportFile` | `{command, args, path}` | runs `export_3mf` / `export_stl`, returns bytes |

Requests are answered strictly in order. `Engine` (`client.js`) also has `start()`, `restart()` (terminate, start again with the compiled module, resend loaded vendors), `stop()`, `vendors` Map, and events `download, compiling, progress, crashed, fatal`. Error codes: `canceled`, `crashed`, `out_of_memory`, or the engine's text.

---

## 4. Shared state `S` (`src/state.js:12-30` + fields added later)

| Group | Fields |
| --- | --- |
| Engine | `engineReady, engineError, download, compiling, version, offline, busy` (text), `noWebgl` |
| Data | `printers, layout, defs, purposes` |
| Printer | `printer {vendor, model, preset}`, `printerReady` |
| Mirror of the engine | `es` (= `state`), `cfg {print, filament, printer, project}`, `base {print, filament, printer}`, `presets`, `objects, plate, plates` |
| Job | `fileName, modelUrl, pending` (files waiting for a printer), `selected [{object, instance}]`, `slot` (filament being edited) |
| Slicing | `phase idle\|slicing\|error, progress, error {message, code, key, objects}, wantSlice, result, previous, stale, seconds` |
| Preview | `view prepare\|preview, layers, layer, move 0..1000, colorBy, range, hidden Set, travel, code` |
| Tools | `tool, paint {kind, state, radius, shape}, cut, cutBoth, keepRatio` |
| Web-only design | `purpose, purposeKeys, spots, lesson, feedback, panel, cat, query, onlyChanged, scope, showAll, aiMode, chat, proposal, aiBusy` |
| Other | `recent, wantRecent, kept` (time of last save), `link, theme` |

`patch(box, html)` (`state.js:33-55`) replaces HTML without disturbing the focused field: a number being typed is not overwritten, and `data-sent` marks a value already sent. Any new settings panel that is redrawn from state needs this or the same behaviour (tests `again`, `third`).

---

## 5. Modules: what each knows about the DOM

| Module | DOM knowledge | Depends on | Pure? |
| --- | --- | --- | --- |
| `engine/client.js`, `engine/worker.js` | none | – | yes |
| `store.js` | none (`indexedDB`, `localStorage`) | – | yes |
| `i18n.js` | none | – | yes |
| `understand.js`, `words.js` | none | – | yes, unit-tested |
| `toolpaths.js` | none, needs three | three | `buildSegments` is pure and used by Node tests |
| `step.js` | none | occt | yes |
| `ai.js` | none | S, `settings.search/show` | yes; reads `S.aiMode, es, cfg, objects, spots, result` |
| `state.js` | reads `<html data-theme>`, `innerWidth <= 720` (`phone()`), pointer type, `navigator.platform`; helpers `$ $$ esc icon patch` | store | helpers |
| `stage.js` | only its canvas and the canvas's parent (size via ResizeObserver) | three | class with events, see below |
| `settings.js` | half and half: `indexSettings, search, show, labelOf, catOf, isVector, changed, changedRows, explain` are data; `field` returns HTML; `renderSettings` writes `#settings #cats #scope #hits #opts #setFoot` | S, i18n, understand, words | split it |
| `view.js` | everything: `#sentence #checks #pins #result #layers #moves #layer #layerOut #foot #dock #assistant #aiNote #connect #talk #objects #objList #tools #toolPanel #lang #keys #app #job #stage #undo #redo #fileName #modelTag #drop #note #view #plates #feedback #fbList .ask-inline .all-settings [data-view] [data-aimode] [data-t] [data-t-ph] [data-t-label]`. No engine calls | S, i18n, words, settings, toolpaths, ai | no |
| `app.js` | one delegated listener each for `click, submit, input, change, keydown, dragover/dragleave/drop` on `document`, dispatching on about 75 `data-*` attributes and ids; dialogs `#export #keysDialog #infoDialog`; `#toast #pop #popList #scrim #menuList #file #layer #move #codeLine #cutOut` | all | engine logic and UI mixed |

### `Stage` (`stage.js`) interface

- Methods: `setPlate({area, excluded, name, height})`, `theme({stage, plate, plateLine, plateLine2, plateSide, onPlate, risk})`, `setObjects(objects, plate, colors)`, `setMesh/hasMesh/dropMeshes/forgetMeshes`, `setPaint(volume, layers)`, `select(items, quiet)`, `selected()`, `setTool(none|move|rotate|scale|flat|cut|paint)`, `setCut(0..1) → z`, `bounds()`, `showOverhang(angle)`, `setPaths(moves, colors)`, `clearPaths()`, `showPaths(on)`, `fit()`, `zoomBy(f)`, `look(iso|top|front|right)`, `project(point) → [x, y, front]`, `thumbnail(512) → {width, height, pixels}`, `resize()`, `draw()`, property `locked`.
- Events: `drawn, select, dragging, transformed {object, instance, matrix}[], face {object, instance, normal}, paintstart, paint {object, instance, volume, face, point, eye}, paintend, paintcancel`.
- Behaviour: Z up; perspective camera 38°; `OrbitControls` (left = rotate, right = pan, wheel = zoom, no damping); draws on demand only; click selects, Shift/Ctrl/Cmd click adds; click on nothing deselects; one plate at a time, 10 mm and 50 mm grid, printer name written on the plate, excluded area in red; selection = blue emissive glow; `TransformControls` for move (X/Y), rotate, scale (always uniform); parts of other types translucent (`#8a939a` negative, `#7a6fd0` modifier, `#c8434f` blocker, `#2f8f83` enforcer); paint shown as an extra mesh; overhang shader; outside the plate darker.
- `Toolpaths`: instanced prisms, `show(layer, part)` always draws layers 0..layer, `paint(role|extruder|feed|height|width|flow|fan|temp) → {min, max}`, `setRole(role, on)`, `travel.visible`, `heightOf(layer)`, `lineOf(segment)`. Role colours `ROLE_COLOR` and ramp are the web's own, not the desktop's.

---

## 6. Features the page has today

Layout desktop: bar 52 px; job column 404 px; 3D stage; right drawer 424 px (settings, assistant or objects, one at a time) (`style.css:35, 80-81`). Colours: light sheet `#ffffff`, ink `#16242f`, blue `#1259b0`, orange button `#ff7a14`; dark sheet `#253540`, stage `#1b2831`, orange `#ff8a33`.

1. **Top bar** (`index.html:51-63`): file menu, logo, file name, Prepare/Preview, undo, redo, shortcuts, theme, language.
2. **File menu** (`app.js:991-1006`): Open a file; New job; Save as 3MF project (with a model); Copy a settings link, My presets (with a printer); Get the Mac app; Source code; About.
3. **Job sentence** (`view.js:42-60`): words printer, filament, purpose, layer height, support, brim, "N settings of your own". Each opens a popover:
   - printer: nozzle variants, bed plate, search over all printers, 14 popular ones with pictures
   - filament: slots, colour, add, remove last, search
   - purpose: 7 choices; layer: compatible process presets by height; support: none/tree/regular; brim: auto/none/5/10 mm
   A pending proposal is shown in the sentence as deleted and inserted words.
4. **Ask field** and **assistant drawer**: `understand()` turns Korean/English into settings and actions; review card with ticks, then Apply; "Explain" / "Change" mode; voice input (Web Speech); optional Claude key (tools `find_settings`, `propose_changes`, `model_action`).
5. **Weak spot checks** with fix buttons and numbered pins on the model; overhangs painted red.
6. **Settings drawer** (`settings.js:84-113`): 8 groups (Quality, Strength, Speed, Support, Multi, Others, Filament, Printer), search by name, symptom or key, "changed only", whole job / selected object, "?" explanation, "Reset to …" per row, Reset all, Save as my preset. 90 rows, then a button for all.
7. **Model tools** (`view.js:274-299`): Move, Rotate, Scale, Lay flat, Cut, Paint, Arrange, Objects, Delete, with panels: position X/Y and centre; rotation by numbers and 90° steps, best side down; size, keep proportions, percent, fit to plate, mirror (X only); cut height 1..99 %, keep both; paint supports/seam/colour, add/block/erase, brush 0.4..12 mm, whole face, clear all.
8. **Objects drawer** (`view.js:253-272`): select, rename, filament per object/part, part type, delete part, one more, split to objects/parts, repair, halve triangles, STL, settings for this object, add region (cube as other filament, negative, blocker, enforcer), move to plate, shapes cube/cylinder/sphere/cone, add plate, delete this plate.
9. **Plates** as numbered buttons when there is more than one.
10. **Slice**: button, progress with Cancel, error card with fix buttons (arrange, fit, halve triangles, best side down), "Show this setting".
11. **Preview**: time, material, layers, difference to the last slice, warnings, colour by 7 or 8 modes, line types with ticks, time and grams, travel; layer slider, move slider, G-code line.
12. **Export**: `.gcode.3mf`, `.gcode`, `.3mf`; for Bambu printers steps for Bambu Connect (drop the file by hand).
13. **Files**: picker, drag and drop, several at once; STL 3MF STEP STP OBJ AMF DRC SVG; question "use its settings too?" for projects; "Scale by 25.4" for tiny STL/OBJ; sample Benchy.
14. **Links**: `?model=https://…` (asks first), `#job=…` (purpose + changed print settings, never code), `?lang=ko|en`.
15. **Session**: the last job is offered as "Pick up where you left off".
16. **Learning**: "How did it come out last time?" 45 min after an export; lessons per printer.
17. **Shortcuts** (`app.js:1179-1209`): Cmd/Ctrl+K settings, +O open, +S project, +Z / +Shift+Z (Ctrl+Y not on Mac), +Enter slice, +E export, +D duplicate; `/` settings, T assistant, 0 fit, 1/2 prepare/preview, M R S F C P tools, A arrange, O objects, Del, arrows for layers (Shift: ten), Esc. Single letters can be switched off. Works with the Korean input source through `e.code`.
    These collide with the desktop: there Ctrl+K = clone, Ctrl+E = labels, Ctrl+D = delete all, Ctrl+R = slice, Ctrl+0..6 = views, P = seam paint, O = zoom out, T = text (`src/slic3r/GUI/KBShortcutsDialog.cpp:171-306`). The page must take the desktop's.
    Browsers keep Ctrl/Cmd+N, +T, +W and Ctrl+Tab for themselves: **[no]** for New Project (Ctrl+N) and "Switch table page" (Ctrl+Tab) in a normal tab; only the installed app may get some of them.

---

## 7. Mechanisms

### 7.1 Every change goes through `change()` (`app.js:148-186`)

`change(action, {message, objects=true, config=true, undoable=true})`:
1. waits its turn in one promise chain (`queued`); never call `queued`/`change` and await it from inside an action (deadlock)
2. cancels a running slice (which restarts the engine)
3. `snapshot`, runs `action`, rereads config (8 calls) and objects, marks `S.result` stale, clears an error, looks for weak spots after 60 ms, toast with Undo, `saveSoon()`, `render()`
4. on an error: `undo` + `drop_redo`, reread, toast; on `crashed`/`out_of_memory`: `revive()`. Returns false on failure.

`setOptions([{scope,key,to}])` (`:191-209`) writes vector settings to every nozzle variant alike (except `machine_max/min*`), one value to index 0 when the vector has one entry, percent signs added. The desktop shows one column or tab per extruder/variant: this function must learn an index. [web], the command has `index`.
`readObjects()` (`:60-77`) fetches only meshes and paint whose stamp changed.

### 7.2 Undo compared with the desktop

- Web: one stack of 40, in the engine, holding models AND settings, printer and filaments. Lost when a slice that already runs is cancelled, and after a crash or a reload.
- Desktop: `UndoRedo::take_snapshot(name, model, selection, gizmos, plate_list, …)` (`src/slic3r/Utils/UndoRedo.hpp:137-153`): model, selection, tools and plates, not presets; steps have names shown in a list; a second stack inside a tool. Parity: names and a history list are [engine] (`snapshot {name}`, a list, jump to a step); leaving settings out of undo is also [engine]. Decide first: undoing settings is something the web does better, and three tests rely on it.

### 7.3 Slicing, cancel, crash (`app.js:550-618`)

`slice()`: save the session → thumbnail 512 px from the stage → `slice` → `toolpaths` → preview. `sliceRun` numbers make late answers harmless. The engine cannot be interrupted: cancel terminates the worker, starts a new one from the compiled module and restores the job (`revive`), which takes the time of `load_profiles` plus reopening the 3MF. Changing any setting while slicing does the same.
Result: one plate. `hasResult()` = result exists and belongs to the plate on show. Every engine command that calls `touch()` drops it, also on other plates; the page only greys it out as `stale`.

### 7.4 Session (`app.js:471-545`)

- When: 1.5 s after a change, 5 s at the latest; when the tab is hidden; before each slice. Stored in IndexedDB `verslicer` / `kv` / key `session`.
- What: `{name, date, printer, print, filaments, colors, bed, diff{print,filament,printer}, purpose, purposeKeys, plate, slot, modelUrl, platesOf, bytes (3MF)}`.
- Restore: select printer → `load_file` with `as_project, restore, replace, plates_of` → reselect presets that differ → replay `diff` with `force, keep_plates` → plate → reread. Missing presets are named in a toast.
- `S.kept` is what tests wait for. An engine that lost the job never overwrites the stored one.

### 7.5 What is stored

IndexedDB: `session`, `presets` (own presets as files). localStorage `vs.*`: `printer, theme, lang, singleKeys, lastPrint, lessons, claudeKey, bed.<model>, filament.<printer preset>`. Keep these names, or visitors lose their job and presets.

### 7.6 Own presets

`save_preset` / `delete_preset`, then `keepUserPresets()` = `userFiles` → IndexedDB. Restored by `restoreUserFiles` before `load_profiles` at start and in `revive`. Changing the filament slot with unsaved changes asks "Stay / Discard and go" (`pickSlot`, `:1102`). Changing the process keeps the user's changed settings (`d.process`, `:1040`); changing the printer drops them. The desktop shows `UnsavedChangesDialog` instead (Transfer / Discard / Save): [web] with `dirty`, `config`, `base_config`.

### 7.7 Start

`main()` → theme and language → Stage (without WebGL `blindStage()`, a Proxy that does nothing) → `loadData()` (printers, layout, ko, size) → worker → own presets → `definitions`, `purposes` → `indexSettings()` → `choosePrinter()` if one is stored → recent job or waiting slice. Profiles: `OrcaFilamentLibrary` + the printer's vendor are fetched when first needed, then `load_profiles`.

### 7.8 Languages

- `TEXT[key] = [Korean, English]`, `t(key, {n})`, `L([ko, en])`. Page starts in Korean when `navigator.language` is Korean, else English.
- Engine and desktop texts: `tr(english)` looks into `data/ko.json`; `trMessage` also matches filled-in `%1%`/`%s` patterns, walking the whole catalogue for each message.
- `build-data.mjs:119-138` copies from `localization/i18n/ko/OrcaSlicer_ko.po` only strings that occur in 20 listed source files. Of the GUI only `Tab.cpp` and two Assistant files are listed. **To show desktop wording, add** `MainFrame.cpp, Plater.cpp, GLCanvas3D.cpp, GCodeViewer.cpp, GUI_Factories.cpp, GUI_ObjectList.cpp, OG_CustomCtrl.cpp, ConfigManipulation.cpp, KBShortcutsDialog.cpp, SavePresetDialog.cpp, UnsavedChangesDialog.cpp, PlateSettingsDialog.cpp, WipeTowerDialog.cpp, Preferences.cpp, Gizmos/*.cpp, PartPlate.cpp`. Then new code can use `tr('Slice plate')` and needs no `TEXT` entries.
- Gaps of the parser: fuzzy entries are skipped; `msgctxt` is ignored, so two entries with the same English text ("Left" as camera view) overwrite each other; ellipsis added in C++ (`+ dots`) is not part of the string.
- `layout.json` is parsed from `Tab.cpp` with regular expressions: pages → groups → rows `{label, keys}`. It loses page and group icons, separators, full-width/height, `option_path` help links, per-extruder pages (one page "Extruder") and all show/hide/enable logic (`toggle_line`, `toggle_option`, `ConfigManipulation.cpp`, 183 uses). Of 624 settings in `definitions`, 560 are in the layout. The drawer adds 26 more that the parser did not find (process ones under "Others", e.g. `raft_expansion`, `ironing_expansion`, `silent_mode`, `default_bed_type`, `extruder_colour`, `printer nozzle_height`): check each against the desktop part before showing it, some are never shown there.

### 7.9 Service worker (`public/sw.js`, `scripts/finish.mjs`)

- Cache `verslicer-<hash of dist>`. Page itself: network first, stored copy offline. All else on the same origin: cache first, then network and store.
- No `skipWaiting`: a new version waits until old tabs are closed. Old caches are deleted on activate.
- Generated files keep their names and carry `?v=VITE_DATA_VERSION` (hash of `public/engine` + `public/data` without pictures), so a new page never runs on old data. After the first visit `keepFiles()` fetches everything loaded so far once more, so that it is stored (`S.offline = true`).
- For the rebuild: icons that are loaded later (dark variants, tool icons) are not offline until seen once. Put them into the bundle (import or sprite), or list them for `keepFiles`.
- PNG and WebP under `public/data` do not change the version; SVG do.

### 7.10 Phone layout (`style.css:256-317, 405-416`)

- Break points: ≤1180 px job column 352 px and drawer over the stage; ≤720 px one column: bar, stage 42 dvh (min 230 px), job sheet, dock (Assistant, Settings, Slice); ≤720 px and ≤500 px high side by side; ≤419 and ≤359 px smaller bar.
- Drawers fill the screen; `#job #stage #dock` become `inert`; popovers become bottom sheets with a scrim; touch targets 44 px; 16 px inputs against iOS zoom; layer slider horizontal; one finger paints, two zoom.
- The desktop has no phone layout. Something must stand in for it: suggestion in section 9.4.

---

## 8. Tests

| Command | What | Needs the page's DOM? |
| --- | --- | --- |
| `npm test` | `test/unit/`: `ai` 5, `i18n` 3, `toolpaths` 4, `understand` 13, `words` 5 tests | no, but `i18n.test` reads `index.html` and `src/*.js` for `data-t*="key"` and `t('key')` (not subfolders) and requires >100 of them |
| `npm run test:engine` | `engine.mjs`, `towers.mjs`, `regressions.mjs` (31 cases) in Node | no. Uses the commands of section 2, `layout.json` (fewer than 12 unknown keys), `buildSegments` |
| `npm run test:vendors` | slices with every printer variant | no |
| `npm run e2e` | Playwright on `dist/`, 10 scenarios | yes |

CI (`.github/workflows/web.yml`) runs all of them on pull requests and before each deploy; a push to `main` publishes. It starts only for changes in `web/ src/libslic3r/ src/slic3r/GUI/Assistant/ src/slic3r/GUI/Tab.cpp deps_src/ resources/profiles/ localization/i18n/ko/`: **add every GUI file and `resources/images`** once the page reads them.

### 8.1 What `e2e.mjs` relies on

Hooks that must stay, whatever the layout: `window.verslicer = {state, engine, stage}`; `S.printerReady, busy, phase, spots, objects, plate, plates, es, cfg, result, stale, layers, seconds, progress, error, engineError, engineReady, chat, proposal, selected, slot, tool, printer, presets, kept, offline`; `stage.project/select/camera/orbit`; `engine.call/send/restart`. `idle()` waits for `S.spots` to be set, so the weak-spot search must keep running or `idle()` must change.

Selectors used, by function:

| Function | Selectors |
| --- | --- |
| Choose a printer | `.word[data-word=printer]`, `#pq`, `[data-printer="…"]`, `#pop [data-variant]` |
| Files | `#file`, `[data-sample]`, `#infoBody [value=yes\|no]`, `[data-recent]`, `#toast`, `#toast button` |
| Words | `.word[data-word=filament\|purpose\|support\|layer]`, `[data-purpose]`, `[data-choice="support:tree"]`, `#pop [data-process]`, `[data-addfilament]`, `[data-slot]`, `#fq`, `#popList [data-filament]`, `#sentence` |
| Settings | key `/`, `#q`, `.opt`, `[data-cat]`, `#o-<key>`, `[data-savepreset]`, `#presetForm input`, `[name=printer]`, `.btn-yes`, `#settings [data-close]` |
| Tools | `[data-tool=move\|rotate\|scale\|cut\|paint\|arrange\|objects]`, `[data-percent]`, `[data-size]`, `#keepRatio`, `[data-turn]`, `[data-act=cut]`, `[data-paintkind]`, `[data-paintstate]` |
| Objects, plates | `[data-shape]`, `[data-addplate]`, `[data-plate]`, `#objList [data-pickobj]`, `[data-toplate]`, `#objects [data-close]` |
| Slicing | `#foot [data-slice]`, `#foot [data-cancel]`, `#foot [data-export]`, `#export [data-save=print\|gcode\|project]`, `#foot [role=alert]`, `[data-view=prepare]`, `[data-retry]`, `[data-fix=too_big]` |
| Preview | `#layer`, `#codeLine`, `#colorBy` |
| Assistant | `#askInline`, `#askMain`, `.review`, `[data-apply]`, `[data-ask] input`, `#assistant [data-close]` |
| General | `#undo`, `#view` (canvas), `#lang`, `#dock [data-slice]`, `#dock [data-open=settings]`, `.view-tools`, `#note` |

### 8.2 What each scenario protects (keep the point, change the clicks)

- `first`: choose, sample, purpose + undo, supports, slice, layer slider and G-code line, three exports, stale result, assistant, reload restores, project opens elsewhere
- `experts`: search by symptom, all groups, save preset, scale, turn, undo, cut, shapes, plates, paint with the mouse, two colours
- `cancel`: bad files, cancel keeps the job, too large → one press
- `jobs`: undo of a printer change, printer that cannot load, unsaved filament changes ask first, two plates and spool survive cancel and reload, picking after slicing, another layer height keeps other settings
- `words`: ambiguous or refused requests, inches, crashed engine is replaced, odd links, `Try again` never covered at 8 widths
- `projects`: every spool and setting of a project, also of another brand
- `release`: new release never mixes with old files
- `again`: project's own filament, unknown printer, placed models stay, typing from field to field, retry offline, Korean input source
- `third`: switches follow undo, G-code fields keep line breaks, a failed plate does not spoil others, own printer preset
- `phone`: narrow screens, one finger paints, two zoom
- End of run: any page error, or any request that leaves the site, fails the run: **no web fonts or icons from other servers**

Every scenario starts with the helpers `choose, add, pick, tell, slice, idle, calm, kept, look` (`e2e.mjs:52-91`). Rewrite these ten first; about half of the assertions then hold unchanged, because they read `window.verslicer.state`.

---

## 9. If the whole layout is replaced

### 9.1 Stay as they are

- `engine/client.js`, `engine/worker.js`, `store.js`, `step.js`, `understand.js`, `words.js` (`sameValue`, `num`, `purposeOptions`; the sentence phrases become unused), `ai.js`
- `public/sw.js`, `scripts/finish.mjs`, `vite.config.js`, manifest
- `engine.cpp` as a base: every command stays, new ones are added
- all engine tests, unit tests of `understand, words, toolpaths, ai`

### 9.2 Keep, but extend

- **`state.js`**: keep `S`, `$`, `esc`, `patch`. Replace `icon()` (desktop SVG files instead of `#i-*`). Drop `purpose*, lesson, feedback, panel…` when their UI goes. Add: current top tab, sidebar open/collapsed, settings mode, active settings tab, object table state, results per plate.
- **`i18n.js`**: keep the mechanism and `WARNINGS`. Most `TEXT` entries go; desktop strings come through `tr()`. Lower the ">100" in `i18n.test` accordingly.
- **`settings.js`**: keep the data half (index, search, `show`, `changed`, `changedRows`, `isVector`, `field` as a start). Rewrite `renderSettings` as tabs, pages and groups in the desktop's order. `CATS` and "Others" catch-all go.
- **`stage.js`**: keep renderer, meshes, paint skins, picking, painting strokes, thumbnail, touch handling. Rewrite: all plates side by side in one scene (columns = `ceil(sqrt(n))`, gap 20 % of the plate size, `src/slic3r/GUI/PartPlate.hpp:38-50`, `PartPlate.cpp:55, 3834-3835`; the engine answers plate coordinates, so the stage adds the offset), plate look and plate buttons, desktop gizmo handles, scale per axis, move in Z, selection box and outline, rectangle selection, part selection, camera views and orthographic view, navigator cube.
- **`toolpaths.js`**: keep `buildSegments` (3 test files import it) and the instancing. Change: colours of the desktop, layer RANGE with two thumbs, one-layer mode, single travel/retract/seam/tool-change marks, legend steps.
- **`build-data.mjs`**: keep; add GUI string sources, icons from `resources/images` (copy the needed ones; the folder has 37 MB), icons and lines in `layout.json`, and a parser or a hand-written table for the toggle rules.

### 9.3 Rewrite

- `index.html` (all containers), `style.css` (all), `view.js` (all; `duration()`, `errorCard` texts and `warnings()` can be carried over)
- `app.js`: its engine half is worth keeping and should first move into a module without DOM, for example `job.js`:

| Move out unchanged | Lines | DOM touch to replace by a callback |
| --- | --- | --- |
| `boxOf, readConfig, readObjects, readPaint` | 43-86 | – |
| `queued, failed, change, FRIENDLY, friendly` | 148-188 | `toast`, `render` |
| `setOptions, resolveChanges, purposeChanges, applyPurpose` | 190-236 | – |
| `loadVendor, choosePrinter, switchPrinter, syncPrinter, syncSlot, showPlate` | 240-324 | `render` |
| `addFiles, openPending, openFile, looksLikeProject, followProject, saveFile` | 330-469 | `openWord`, `askYesNo`, `setView`, `toast` |
| `saveSoon … openSession, keepUserPresets` | 471-546 | `render`, `toast` |
| `sendThumbnail, slice, cancelSlice, revive` | 550-618 | `closePop`, `setTool`, `setView`, `document.title` |
| `transformItems, about, rotateBy, scaleBy, place, actions, undo, paintEvents` | 657-745 | `setView`, `close`, `phone`, `toast` |
| `startEngine, loadData, main, keepFiles, readLink, applyLink, fetchModel` | 867-910, 1235-1302 | `render`, dialog |

  To rewrite: panels and popovers (912-1014), the click/input/change dispatch (1016-1177), shortcuts (1179-1209), assistant UI (747-863).
- `test/e2e.mjs`: helpers and clicks; the scenarios stay (8.2)
- `web/README.md`: table "Differences from the Mac app"

### 9.4 Open decisions for the owner's rule "identical to the program"

- Web-only features without a desktop counterpart: sentence, purpose popover, settings links, recent job card, voice notes. The desktop has its own places for the similar ones: **Smart Print** tab (weak spots, purpose, learning, feedback) and assistant chat panel. The logic (`weak_spots`, `purposes`, lessons, `understand`, `ai`) should move there instead of being deleted.
- Session restore has no visible place on the desktop except "Recent files" / Home and the restore question after a crash.
- Phones: keep a compact arrangement of the same parts (tabs on top, sidebar as a full-screen sheet, slice button fixed at the bottom). The tests for 360-412 px and pinch must go on passing.

---

## 10. What the desktop has and the web lacks

Names from `src/slic3r/GUI/MainFrame.cpp` (menus 2613-3700, tabs 1028-1381), `GLCanvas3D.cpp:6730-6948` (toolbar), `Gizmos/GLGizmosManager.hpp:74-98`, `GCodeViewer.cpp:990-1087`, `GUI_Factories.cpp`. Details belong to the other parity files; here only what it takes.

### 10.1 [web] The engine can do it already

| Desktop feature | With |
| --- | --- |
| Top tabs Home, Prepare, Preview, Device, Calibration, Smart Print (Multi-device only when switched on, `MainFrame.cpp:1363`) as frame | page |
| Menus File, Edit, View, Calibration, Smart Print, Help | page |
| Settings tabs with pages and groups; Simple/Advanced/Expert | `layout.json`, `definitions.mode` |
| Two reset arrows (to saved, to system value) | `base_config`/`reset_options` with `system:true`, `dirty.differs` |
| Unsaved changes dialog (Transfer, Discard, Save) | `dirty`, `set_options`, `save_preset` |
| Enabling and hiding of settings by other settings | port `ConfigManipulation::toggle_print_fff_options` and `Tab*::toggle_options` to JS |
| Object table with parts, printable tick, filament, own settings for parts too | `objects`, `transform {printable}`, `set_object_options {volume}` |
| Gizmo for fuzzy skin paint; sphere brush; fill angle; overhang limit | `paint` |
| Cut at any angle; tilt | `cut` takes any plane |
| Simplify with a slider | `simplify {ratio}` (no preview or undo of steps) |
| Primitives torus and disc; Orca handy models | `add_shape`; copy `resources/handy_models` |
| Mirror X/Y/Z, scale per axis, move Z, move parts | `transform` |
| Arrange with rotation and spacing | `arrange {rotate, gap}` |
| Plate name, plate buttons, delete any plate | `rename_plate`, `remove_plate` (see trap 5) |
| Camera views, orthographic, navigator, labels, wireframe, grid, outline, overhang | stage |
| Preview: Summary, two-thumb slider, one-layer mode, G-code window, Filament colouring | `toolpaths`, `read` |
| Purge volumes table | `set_options` scope project `flush_volumes_matrix, flush_multiplier` |
| Bed type choice, filament colour, add filament | present |
| Export all objects as STLs | `export_stl` per object |
| Select all, deselect, delete all, copy/paste of whole objects by `duplicate` | partly: a copy is an instance, not an own object |
| Printer and filament choice as in the setup wizard, installed lists | `printers.json`, `presets`, own list in localStorage |
| Preferences (language, theme, units, mouse), Shortcuts dialog, About, Tip of the day | page |

### 10.2 [engine] Needs a new or wider command

All libslic3r parts named here are already compiled into the wasm unless noted.

| Desktop feature | New command (basis) |
| --- | --- |
| Results of every plate kept; **Slice all**; statistics and export of all plates | results per plate instead of one `m_result`; `slice {plate}`; `export_3mf` with several sliced plates |
| Plate settings dialog (bed type, order, spiral vase per plate) | `plate_config` get/set on `m_plate_own[p].config` |
| Pause, colour change, custom G-code, filament change at a layer (right click on the layer slider) | get/set on `m_plate_own[p].gcode` |
| Move the prime tower by hand | get/set `wipe_tower_x/y` per plate; today always automatic |
| Height range modifier | get/set `ModelObject::layer_config_ranges` + in `objects` |
| Variable layer height (Adaptive, Smooth, brush) | `layer_height_profile`; `Slicing.hpp:153-181` |
| Brim ears | `ModelObject::brim_points` |
| Text and SVG gizmo | `Emboss::text2shapes` (`Emboss.hpp:155`) + `create_font_file(bytes)`; fonts: only bundled ones (`resources/fonts`), system fonts only through a Chromium permission |
| Mesh boolean | `MeshBoolean::mcut::make_boolean` (`MeshBoolean.hpp:99`) |
| Measure, Assembly gizmo | `Measure::Measuring` (`Measure.hpp:119`) |
| Cut with connectors, dowels, groove, cut to parts | more attributes for `Cut` (`CutUtils.hpp`), `cut_id` in `objects` |
| Triangle brush, bucket fill, gap fill, height range, section view in painting | `TriangleSelector::POINTER, GAP_FILL, HEIGHT_RANGE`, `bucket_fill_select_triangles` (`TriangleSelector.hpp:52-59, 322`), clipping plane |
| Assemble / merge objects, instance to own object, set number of copies, fill bed, convert units, replace or reload a part, subdivision | `ModelObject::merge, merge_volumes, convert_units, add_instance`; new commands |
| Copy/paste across plates as own objects, duplicate plate | clone command |
| Delete a filament in the middle, merge filament into another | count command only cuts the end; paint and `extruder` numbers must be renumbered |
| Lay flat by showing the possible faces | list of planes (as `GLGizmoFlatten::update_planes`) |
| Arrange over several plates, arrange settings, lock plates; auto-orient all | `arrange` works on the current plate only |
| Undo history with names | `snapshot {name}` + list |
| Preview: Actual Speed vs Speed, Actual Flow, Acceleration, Jerk, Pressure Advance, Layer Time (linear, log), Tool | fields exist in `MoveVertex` (`GCodeProcessor.hpp:170-204`: `feedrate, acceleration, jerk, pressure_advance, layer_duration`); add to `toolpaths()` |
| Marks for retract, unretract, wipe, seams, filament changes | types are delivered already; drawing is [web] |
| Silent mode time; time per layer | `print_statistics.modes[1]`, `layer_duration` |
| Opening a `.gcode` / `.gcode.3mf` in Preview | `GCodeProcessor::process_file` |
| Import Configs, Export Preset Bundle | `PresetBundle::import_json_presets`, `export_current_configs` (`PresetBundle.hpp:207, 421`) |
| Export one STL of everything, DRC, generic 3MF, toolpaths as OBJ | `store_drc` (`Format/DRC.hpp:20`), `store_obj`; toolpaths OBJ can be made in the page |
| Calibration: temperature, flow ratio passes, YOLO, pressure advance, max flowrate, retraction, cornering, input shaping, VFA | generators `calib.cpp` are compiled in; the set-up lives in `Plater::calib_*` and `Calib_Cornering` (`src/slic3r/GUI/Plater.cpp:12886-13800`) and must be ported; models `resources/calib` (2.2 MB) |
| Compatibility and "different from system" marks per preset, installed filaments, preset notes | more fields in `presets` |
| Project info, auxiliary files (Project tab), multi-colour OBJ import | 3MF reader keeps them; no command. `ObjColorUtils.cpp` is not compiled |
| STEP import quality dialog | page: `linearDeflection`, `angularDeflection` of occt in `step.js:12` ([web]) |

### 10.3 [no] Not possible in a browser

| Feature | Why | What to show instead |
| --- | --- | --- |
| Device tab: status, camera, AMS, temperature, control, print history; Multi-device | printers speak MQTT/FTP/RTSP on the LAN with own certificates; a page has no sockets, and https pages may not call plain-http devices | the tab with a short explanation and a link to the Mac app |
| Print plate / Send to printer, upload to OctoPrint, Klipper etc. | the same; hosts send no CORS headers | "Print plate" saves the print file and explains Bambu Connect, as today |
| Bambu Lab sign-in, cloud presets, printer sync, AMS sync | native network plug-in and account login | disabled entry with the reason |
| Handing a file to Bambu Connect | a page cannot pass a file path to another program | save + drop |
| ChatGPT account of the assistant | the sign-in returns to `http://127.0.0.1:<port>` of the program (`Assistant/ChatGptAccount.cpp:1189`) | built-in rules or a Claude API key |
| MakerWorld search and download, model mall | no CORS | link |
| New window with own process, Show Configuration Folder, 3Dconnexion settings, post-processing scripts, desktop integration, network test | native processes and file system | leave out |
| Reload from disk without asking | no lasting file access (Chromium's File System Access only) | ask for the file again |
| Resin (SLA) printing | OpenVDB is not in the wasm build (`engine_stubs.cpp:58-94`); `build-data.mjs:164` leaves out non-FFF printers | leave out |

---

## 11. Traps for whoever rebuilds the page

1. The worker is busy for the whole slice. Every panel must draw from `S`, never wait for `engine.call` while `S.phase === 'slicing'`. `ONE_MODEL` (`app.js:1019`) lists what is refused meanwhile.
2. Any awaited `engine.call` outside `queued()` can hit an engine that is being replaced; it then fails with code `canceled`, which must be silent.
3. `select_print` and `select_filament {name}` throw away unsaved changes. The page has to ask before.
4. `state.dirty.filament` is about ONE edited filament (as on the desktop), not about every slot.
5. `remove_plate` for a plate BEFORE the current one does not shift `m_plate` (`engine.cpp:1920-1923`): with four plates, on plate 3, deleting plate 1 leaves the selection on the former plate 4. Today only the current plate can be deleted, so it does not show; the desktop's delete button on each plate would hit it. Fix it in the engine or call `set_plate` afterwards.
6. All slice results go when anything is touched (`touch()`), even another plate's. The desktop invalidates one plate.
7. `definitions` tooltips and labels are English; always pass through `tr()`.
8. Strings of G-code settings must go through `set_options` untouched (`index: 0` for filament ones): commas and semicolons are data.
9. Vector values: `S.cfg[scope][key]` may be a string or an array. Use `first()`, `isVector()`.
10. `render()` redraws everything on each change with `innerHTML`; a tree of 500 settings and an object table needs `patch()` or partial drawing, or focus and scroll position are lost.
11. In CSS `[hidden] { display: none !important; }` is relied on everywhere.
12. The page must run without WebGL (`blindStage`), without storage (private window), offline, and with keyboard only; labels, `aria-pressed` and `role` attributes exist today and some tests read them.
