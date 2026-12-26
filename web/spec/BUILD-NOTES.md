# Notes for building the page

> **Read `spec/REVIEW.md` too.** It lists differences from the program the owner's side has seen and how the result is judged. Whoever integrates or compares works through it completely and reports each point.

State after stages 2 to 4. PLAN.md says what is wanted, with marks at the rows that are done; this file says what is there. Where they differ, this file is right. Section 5 goes from the oldest to the newest: later parts correct earlier ones.

## 1. Run it, look at it, test it

All in `web/`. The page is `index.html` + `src/main.js`.

```bash
node test/look.mjs out.png --en                     # picture of the page: P1S, Benchy, 1440x900; about 3 s, no build
node test/look.mjs out.png --dark --size 390x844    # a phone (touch), dark
node test/look.mjs out.png --slice                  # sliced, on the Preview tab
node test/look.mjs out.png --model cube --do "await run('plate.add'); return S.plates.length"
node test/look.mjs serve 5180                       # only the server, then open the address it prints
node test/widgets.mjs                               # test of ui/; "serve" shows /widgets.html
node test/parts/canvas.mjs                          # one part of the page in a browser; npm run test:parts runs all
npm test                                            # under a second: run it before you hand over
npm run build && node test/e2e.mjs first            # one scenario on the built site
/opt/vw/ref/program.sh                              # the real program, read its header; ready pictures in /opt/vw/ref/shots
```

- `--do` is the body of an async function with `S`, `run(id, ctx)` and `load('core/actions.js')`. What it returns and every page error is printed.
- `node test/parts/mixed.mjs` does commands of all kinds in a random order and looks whether page, engine, undo, file and kept job still agree: run it after changes in `core/`.
- `test/server.mjs` begins on Prepare; `serve(0, { home: true })` begins with Home, as for a visitor. In tests that open a file dialog say `page.on('filechooser', () => {})` once: Playwright switches its listening on with the first listener, and begun with the click it can come too late.
- `test/server.mjs` (used by both scripts) serves `src/` without reloading while others edit, any number at a time, and with **all** icons of the program. Own Playwright scripts: `import { CHROMIUM, serve } from './server.mjs'`.
- In the page and in tests: `window.verslicer = { state: S, engine, stage }`; `stage` is `view` of `canvas/viewport.js`. Wait for `state.idle`, not for a time.
- `main.js` imports every module. **A syntax error or a missing export in one file blanks the page for everybody**; an error thrown in a `mount()` only loses that part. Run `npm test` after each file (`modules.test.mjs` finds undeclared names, imports that do not exist, idle imports).
- Generated data (`public/data`) is not committed: `npm run data`, or parts: `node scripts/build-data.mjs icons words`. After naming new icons run the `icons` part, or the built page lacks them (`look.mjs` does not show that).

## 2. Who has what

| Folder | Role | Classes start with | Page-only text keys start with | Stylesheet |
|---|---|---|---|---|
| `core/` | A (D presets, E config-*, F actions clipboard, G plates, I slicing, J prefs) | no DOM | – | – |
| `ui/`, `dialogs/ask.js`, `dialogs/about.js` | B | `vs-` | – | `ui/*.css` |
| `frame/` | C | `vs-frame-` | `fr` | `frame.css`, `phone.css` |
| `sidebar/` | D | `vs-side-` | `sd` | `sidebar.css` |
| `settings/` | E | `vs-set-` | `st` | `settings.css` |
| `objects/` | F | `vs-obj-` | `ob` | `objects.css` |
| `canvas/` | G | `vs-cv-` | `cv` | `canvas.css` |
| `gizmos/` | H | `vs-giz-` | `gz` | `gizmos.css` |
| `preview/` | I | `vs-pv-` | `pv` | `preview.css` |
| `dialogs/<one>` | by feature, PLAN 2.2 | `vs-dlg-` | those of your folder | **the stylesheet and texts.js of your own folder** |
| `pages/` | J | `vs-page-` | `pg` | `pages.css` |
| `smart/` `assistant/` `calib/` | K | `vs-smart-` `vs-ai-` `vs-calib-` | `sm` `as` `cb` | of the same name |

- Two texts with one key throw while loading and blank the page; the prefixes above prevent it. 
- `styles/dialogs.css` and `dialogs/texts.js` are role B's alone, so that several dialog authors do not write one file.
- Nobody edits `main.js`, `texts.js`, `styles/index.css`, `package.json`, `core/commands.js` or `test/server.mjs` for a feature; they already name every file of the tree. Need something there: ask role A.

## 3. How a module gets into the page

1. With a place in the page: `export function mount(host)`. `main.js` calls it once, **before** the engine has started, in the order of its list `PARTS`: `S.es` is null, `S.printers` is empty. Build the frame there and draw on events. Hosts: `#topbar #tabs #sidebar #view #overlay #assistant #page-home …`. Several parts share `#overlay` and `#tabs`: append your own box, never empty the host.
2. Without one (dialogs, `pages/preferences.js`, `canvas/camera.js`, `calib/` …): already loaded by `main.js`; call `define()` at the top level of the module.
3. `sidebar/sidebar.js` mounts `printer nozzles filaments process`, then `objects/tree.js`, `settings/preset-bar.js` and `settings/pages.js`. So D, E and F see their blocks from the first day.

Still stubs: `dialogs/{filament-map,obj-color}.js`, `calib/`, `smart/{page,flow,privacy}.js`, and the tools with `built: false`. The owner replaces the inside, the exports stay.

## 4. Interfaces, one example each

### Changing the job: `core/`

Only `core/` talks to the engine. Everything that changes the job is a function there and goes through one queue.

```js
import { applyOptions, resetOptions, applyToObject } from '../core/options.js';
await applyOptions([{ scope: 'print', key: 'wall_loops', to: 4 }]);     // true, or false: failed, rolled back, already told
await applyToObject(object, { sparse_infill_density: 30 }, volume);     // null as value gives the key back to the preset

import { change, ask, inTurn } from '../core/queue.js';                 // inside core/ only
export const drop = (id) => change('Drop', () => engine.call('drop', { object: id }), { config: false, plates: 'current' });
const values = await ask('config', { scope: 'print' });                 // reading; rejects { code: 'busy' } while it slices
```

- First argument of `change` is the desktop's undo name. The answer is what the action returns; nothing (also `null`, the usual answer of the engine) becomes `true`. So `if (await change(…))` is safe.
- `config: false` when only models change, `objects: false` when only settings do. `plates` says whose slicing result becomes stale: default all with `config`, else the current one; `[]` for none; `[0, 2]`.
- Never wait for `change`, `ask`, `inTurn`, `queued` **inside** an action: it waits for itself for ever. Call `engine.call` there.
- `config: false` is a step of undo, with settings it is none, as in the program; `undo: true` forces one. `first: true`: another project begins, nothing leads back.
- While it slices, `change` and undo stop the slice and go on; the engine stays the same one. Everything else in the queue (`ask`, `inTurn`, `selectPlate`, `renamePlate`, saving, own presets, exports that need the engine) is refused with `busy`, so that Cancel always comes through. Grey such controls while `S.phase === 'slicing'`.
- Do not write into `S.es, S.cfg, S.objects, S.plates, S.results`: they are copies and are read again after each change.

### Events and questions: `core/bus.js`

```js
import { on, emit, answer } from '../core/bus.js';
const off = on('job', ({ what, plates }) => { if (what.includes('config')) draw(); });
answer('unsaved', async ({ scope, preset, next, changed, transfer }) => 'discard');      // main.js does this once per question
```

| Event | Data | When |
|---|---|---|
| `job` | `{ what: ['objects','config','plates','presets'], plates }` | after every change, undo, project; `S` is up to date |
| `state` | – (`{ download: true }` while loading) | busy, phase, error, ready, project name: anything else that is drawn. Comes often, draw cheaply |
| `selection` | – | `S.selected` is another one, also when undo or deleting took something out |
| `plate` | `{ plate }` | another current plate, however that came about |
| `printer` | – | another printer; plate size, lists |
| `tab` `tool` `mode` `theme` `prefs` | `{ from, to }` `{ id }` – `{ theme }` `{ key, value }` | written by tabs, gizmobar, settings/pages, main, prefs |
| `slicing` `progress` `result` | `{ plate }` `{ plate, percent, text }` `{ plate }` | a failed slice has no `result`: `state` with `S.phase === 'error'` and `S.error { message, code, key, objects, plate }` |
| `goto` | `{ tab }` | wants another tab; only `frame/tabs.js` obeys. Use it instead of writing `S.tab` |
| `notice` | `{ level, text, undo?, link?: { text, run }, code? }` | something to tell; `canvas/notify.js` shows it. Any module may emit it |
| `project` | – | another project took the place: new or opened. Drop what was said about the one before |
| `data` `started` | – | printers, settings and words are there, the engine may still load; the engine runs and has its printer |
| `loading` | `{ name, cancel }` | a file is read; `name: null` at the end |
| `opened` `needPrinter` `limit` `spots` `dirty` | see `core/files.js`, `actions-registry.js`, `spots.js` | `opened` has `files` |

Between `plate`/`selection` and the `job` that follows, results are not marked stale yet: draw results on `job`, `result` and `plate`.

Questions: `unsaved` → `'transfer' | 'discard' | 'cancel'`, `saveProject` → `'yes' | 'no' | 'cancel'`, `openProject` and `projectOrModels` → `'project' | 'models' | 'cancel'`, `restore` and `download` → bool. Those about files (`severalFiles multipart zeroVolume tooSmall tooLarge gcodeAlone previewOnly noGcode keepChanges loadedProject step` …) stand in `dialogs/drop-project.js` and `dialogs/step.js`.

### Actions: `core/actions-registry.js`, `core/commands.js`

```js
import { define, run, isEnabled, labelOf, keyText, get, pressed } from '../core/actions-registry.js';
define({ id: 'view.top', enabled: () => S.tab === 'prepare', run: () => look('top') });    // completes the entry of commands.js
openMenu(['edit.undo', '-', { id: 'plate.delete', ctx: { plate: 2 } }], button);           // menus name ids only
if (pressed(event, ['canvas'], ctx)) return;                                               // keys, by the place that has the focus
```

- `commands.js` declares every command of the desktop with label, icon and keys. Do not invent an id it has, do not repeat its label or keys. Later fields replace earlier ones. Without `run` it is there but greyed; with `limit: 'N2'` and no `run` it opens the explanation.
- An id in quotes that nobody declared fails `npm test`.
- `enabled(ctx)` is asked while drawing: no engine calls in it.
- Already working: file new/open/import/save, export plate file and G-code, undo, redo, delete, select, slice plate/all/cancel, plate add/delete/arrange, orient, instances, center, mirror, split, STL, the shapes, the handy models, preference switches of the View menu, About.
- `pressed()` does not look at the focus: keep it away from text fields (`event.target.matches('input, textarea, select, [contenteditable]')`) and from open dialogs (`dialogOpen()`, `popupOpen()` of `ui/`).

### Presets: `core/presets.js`

```js
await choosePrinter('BBL', 'Bambu Lab P1S', 'Bambu Lab P1S 0.4 nozzle');
await chooseProcess(name);          // asks 'unsaved' by itself when settings were changed; false: the user stayed
await chooseFilament(slot, name);   // the same; that slot is then S.slot, the one being edited
await editSlot(slot);               // edits another slot without choosing a filament
const keep = await leaving('printer', next, false);   // before choosePrinter, which itself asks nothing; null: stay
try { await savePresets({ print: 'My 0.2' }); } catch (e) { show(friendly(e)); }   // rejects: bad_name, system_name, busy
```

The dialog for `unsaved` (E) may have Save: it calls `savePresets()` itself and then answers `'discard'`. `transfer: false` means: hide that button. Lists are in `S.presets.{print,filament,printer}`, `S.printers`; changed keys in `S.es.dirty[scope].changed`.

### Settings: `S.pages`, `S.options`, `S.defs`

`S.pages` (`[{ tab: 'print', page: 'Quality', icon, groups: [{ title, icon, lines: [{ options: ['layer_height'], path }] }] }]`) and `S.options[key]` (`control, mode, show_when, enabled_when, value_icons`) come from `spec/`; `S.defs[key]` (`type, min, max, values, labels, tooltip, unit, scope`) from the engine. Value now `S.cfg[scope][key]`, of the preset `S.base[scope][key]`, both strings or lists of strings. `readValue(def, text)` turns typed text into a value inside the limits, or `null`. `settings/pages.js` writes `S.mode` and `S.page`, `sidebar/process.js` writes `S.scope` (`'global' | 'objects'`).

### Slicing: `core/slicing.js`

```js
const r = result(plate);     // last result or null: { summary, moves, stale, seconds, previous, gcode(), sliced3mf() }
const f = fresh(plate);      // the same, only while it is true
if (r && r !== shown) { shown = r; build(r.moves); }     // a new slice is a new object
const bytes = await r.gcode();                            // Uint8Array, no engine needed
```

`moves` can be `{}` when memory was short; the result is stale then.

### Selection and models: `core/actions.js`, `core/plates.js`

```js
select([{ object: 21, instance: 30 }]);  // the only way to select; volume: 24 for a part
targets();                               // the selection, or the only model of the plate
await paint(new Map([['21:30:24', [{ face, point, eye }]]]), { kind: 'support', state: 1, radius: 2, shape: 'circle' });
await selectPlate(1);
```

The selection can hold models of several plates; `everything()` and `copiesOf()` mean the plate on show.

### 3D: `canvas/viewport.js`, `gizmos/gizmo.js`

```js
import { view } from '../canvas/viewport.js';
const g = view.layer('preview'); g.add(mesh); view.request();         // your own group; nothing is drawn without request()
const hit = view.pick(x, y);     // { object, instance, volume, plate, icon, face, point, normal, local, eye }; object null: only a plate
const [ox, oy] = view.plateOrigin(hit.plate);                          // plate coordinate = scene coordinate - origin
export default gizmo({ id: 'move', icon: 'toolbar_move', order: 1, tooltip: 'Move',
  enter({ view, selection }) {}, refresh(ctx) {}, leave() {}, panel(host) { host.append(im.panel({ label: tr('Move') }, …)); },
  pointer(type, event, hit) { return type === 'down' && grab(hit); }, draw(group) { group.add(arrows); } });
```

- `local` and `eye` of a hit are what `paint()` takes as `point` and `eye`.
- A tool is greyed while `built: false`; leave the line out when it works. `S.tool` is `'none'` or the id; `selectTool(id)` toggles; `gizmobar.js` defines `tool.<id>` for all.
- `draw()` gets an emptied group after `enter` and after each `refresh`. Dispose of your geometries in `leave()`. The panel's host is `#gizmo-panel`; it is filled once, on opening.
- `pointer('move')` also comes without a pressed button (hover). `true` on `'down'` keeps the pointer until `'up'` or `'cancel'`.
- `three.js` uses z up everywhere. In Preview the models are hidden and `preview/scene.js` draws, shells included.
- G: `mount()` must keep calling `attachScene()`; `thumbnail(plate, size)` is still missing and goes into the exported files.

### Widgets: `ui/index.js`

The comment at its top has every signature. Setting a property draws and does not call back.

```js
import { comboBox, button, openDialog, openMenu, contextMenu, ask, im } from '../ui/index.js';
host.append(comboBox({ items: [{ value: 'a', label: 'A' }], value: 'a', onChange: (value) => save(value) }));
if (await ask({ title: tr('Delete'), text: tr('Are you sure?'), buttons: ['yes', 'no'] }) === 'yes') …     // Esc gives 'cancel'
```

Colours only through `var(--vs-…)`. `icon('menu_copy', 16)`: names in full and in quotes. Phone layout has one rule, `narrow()` (= `isPhone` of `frame/phone.js`): under 760 px wide or 490 px high.

### Words, preferences, limits

```js
tr('Slice plate');  tr('Left', 'Camera');      // must be a text of the desktop source, or npm test fails
t('cvNoRoom', { n: 2 });                       // page-only: canvas/texts.js, addTexts({ cvNoRoom: ['…{n}…', '…{n}…'] })
pref('show_axes');  setPref('show_axes', false);   // a key that is not in DEFAULTS of core/prefs.js throws; J adds it
```

Compose Korean labels at drawing time, not at module level: the language and the catalogue are known only after loading. (`label: () => tr('…')`)

## 5. Since stage 1b

- `tr()` answers in both languages: `data/ko.json`, or `data/en.json` with the texts the program words differently in English. No own table of English spellings any more.
- Event `started`: the engine runs and has its printer, at the start or after "Try again". The splash also comes back when the engine is lost later.
- `S.selKind` is `'plate'` without a selection, else `'object'` or `'part'`.
- Models keep the ending of their file in the name (`one.stl`); use `baseName()` or `KINDS` for file names. New shapes are a tenth of the plate wide: `addShape(kind, name, 20)` in tests that need a known size.
- `core/actions.js`: `setInstances setPrintable drop setFilament ownSettings setOwnSettings`; `addPart` answers with the new part, ready for `select()`. `keepAndReload()` of `core/session.js` loads the page again with the same job.
- `objects/menus.js`: `menuFor(kind)`, `primitives(type)`, `toObjects()`; an entry of a menu may override `keys` and `icon`.
- Text fields keep what somebody is typing when a new value comes from outside.
- `notify({ whole: true })` is never folded. Errors about one action go after 40 s, warnings after 20 s.
- Vite does not watch in the test server: start `look.mjs` again after an edit.

### After the comparison with the program (stage 1)

- The first view, New Project and Ctrl+0 are the same: from the front, the plate fitted. The iso view in `/opt/vw/ref/shots` comes from starting the program with a file. A later change of the canvas size keeps the zoom.
- The first visit opens the setup wizard by itself (`main.js`, `pages/wizard.js`). Tests that click right after the start go through it or choose a printer.
- Clicking a submenu does not mark its first entry, the keyboard does. Selected rows of the object list use the colour of menus.
- `openDialog()` always takes the focus, so Esc works from the first moment.
- `notify()`: the same words of the same level stand there once, the one with a link wins.
- On a phone a tool moves the model out from under its sheet (`uncover()` in `canvas/gizmobar.js`).
- Pictures side by side: `/opt/vw/ref/compare/sbs-*.png`, the program left.

### After the review of all parts

Queue and job (`core/`):

- Functions that count or look for room before they call `change()` go through `afterOthers(run)`: of two fast clicks the second has to see what the first did.
- `change(name, action, { risky: true })` for what often fails (imports): the sliced file is taken out of the engine first, so that a result on show stays usable. The action receives `now(id)`: a slice that had to be stopped leaves a new engine, in which objects, copies and parts have other numbers.
- `plates` of a change of models: `stale(items)` in `core/actions.js`, `staleAll(ids)` elsewhere. An object with copies on several plates makes the results of all of them old.
- `rescue(plates)` answers with the plates whose sliced file is gone now. `cancel()` answers with a Map of old and new numbers.
- `removeEverything()` empties all plates, `removeAll()` the one on show. `touched()` marks the project as changed without a step of undo, `place()` and `clean(place)` are for saving while somebody goes on working.
- The kept job names its tab (a Web Lock while it is open) and carries the locked plates. Own presets are merged with what other tabs saved (`store.update()`).
- The service worker takes `{ keep: [urls] }` from the started page and only then drops older releases.
- Undo to a preset that was deleted ends on its parent with the values of that time (engine, `restore()`).

Engine:

- `transform`, `lay_flat`, `cut`, `orient`, `split` put each copy on the plate by itself; one that was sunk into the plate stays sunk unless `transform` gets nothing else to do. Projects are read with models that are sunk or float, as in the program.
- `transformItems(items, make, true)`: the other copies of the objects follow (size, mirror, turns around X and Y). `lay_flat` does it by itself.
- `slice` answers per filament with `model`, `support`, `flush`, `tower` as `[m, g]`, with `extruder_changes`, and with a `cost` that has the time of the printer in it.
- A broken 3MF is an error; the page still looks at the ZIP first (`about3mf().broken`). Text after a number is refused in `set_options`.

Page:

- Undo and Redo work by key wherever the focus is, except in text fields. On a Mac the program has them in the 3D view only.
- `ui/fonts.js`: on a first visit NanumGothic is asked for after the engine; the event `font` says when it is there. Whoever measured text before draws again.
- `single(fn)` of `ui/` is for buttons that save a file; `longPress()` and `byKeyboard()` for context menus; `trCount(one, many, n)` for texts with a number.
- `tree()` does not draw between press and click: new rows would take the click away.
- `--vs-keyboard` is the height of the on-screen keyboard; sheets and dialogs stand above it.
- What the assistant may set, and how far: `assistant/limits.js`.

### After stages 2 to 4

Undo, project, files (`core/`):

- A step of undo holds models, plates and the selection, never settings, printer or filaments (D5). `whole(name, action)` inside an action: nothing stays when it fails, settings included. An action gives up silently with `throw GIVE_UP`. An error "No such object" and the like is not shown: the thing went with the command before.
- `core/history.js`: a tool whose steps become one when it is left needs only a line in `NAMES`; the event `tool` does the rest.
- `core/import.js` has the questions of `Plater::load_files` in their order, `core/sliced.js` the G-code files and sliced 3MF. `S.project.only` is `'gcode'` or `'sliced'` then: results never become stale, nothing can be added. `S.project.titled`: named after an imported model, its name stands in the title.
- `engine.slice(args)`, `engine.stopSlice()`: the running slice looks now and then whether an address of the page still leads to something (`engine/client.js`). Only an engine that does not hear within five seconds is replaced.
- STEP files are read in a worker of their own (`engine/step-worker.js`).
- `core/session.js` keeps one job for each tab. A page that is loaded again for another language stays "saved" when it was.
- `trLines()` of `i18n.js` for what the engine says in several lines.
- `core/validation.js`: after every change the engine is asked whether the plate could be sliced. `verdict(plate)` is `{ error, warning }` or null while it is not known; `canSlice()` of `core/clearance.js` puts it together with models over the edge and printing by object. Slice is greyed then, and the message stands in Prepare, as in the program.

Plates:

- Lock and settings of a plate are in the engine and in `S.plateInfo[plate]`: `{ locked, values, gcodes, tower }`. Functions in `core/plates.js`; `lockPlate` has to be waited for.
- Deleting a plate leaves its models beside the plates; a new plate takes up what stands where it comes. `placeOf(copy)` is `'in' | 'partly' | 'out'`; what is out is not printed.
- `canvas/tower.js` is the prime tower. It is chosen instead of models (`pickedTower()`), dragged, moved by keys and with the tool Move, whose selection has the kind `'tower'` then.
- `core/clearance.js` and `canvas/ground.js`: printing by object, outlines, height limits, the line around a sunk model.
- `core/plate-gcode.js`: pauses and the like at a height; `preview/layer-menu.js` the menu for them. `core/layer-profile.js`: variable layer height.

Objects:

- `S.layers` and `chosenLayers()`: chosen height ranges. `setFilament`, `ownSettings`, `setOwnSettings` take rows `{ object, volume }` or `{ object, range }`.
- `core/clipboard.js` copy, paste, clone. `objects/order.js` where rows may be dragged to. `ui/tree.js` has `canDrag canDrop onDrop`.
- `view.hidden`: parts the assembly view shows as black glass.

Presets:

- `core/own-presets.js`: printers and filaments the visitor makes, import, export, bundles, pictures and models of beds (`spec/ENGINE-5.md`, E13). A printer of the visitor's own has `S.printer.vendor === ''`: look it up with `entryOf()`, not in `S.printers`.
- `S.es.multi_colors` and `S.es.gradients`: filaments of several colours. Up to 64 filaments.

Pages:

- The page begins with Home, unless Preferences say Prepare or the address brings a model or settings. The first visit opens `pages/wizard.js`. There are no iframes.
- `sidebar/dock.js`: the sidebar left, right or free. `canvas/frames.js`: FPS cap, FPS overlay, FXAA.
- A menu that opens under a resting pointer belongs to the keyboard until the pointer moves; else a submenu could open by itself and take the Esc.

Different from the program on purpose: ticks of the layer slider and "Duplicate Current Plate" are steps of undo; opening Preview with something that cannot be sliced says why, the program shows an empty view.

## 6. Still open

- `spec/ENGINE-5.md` describes the engine after the next merge: of it only E13 is in this engine. E11, E8 and the colours of OBJ files come with that merge, and the page does not use them yet.
- Greyed until then: mesh boolean, subdivision, units, replace, simplify and repair of one part, invalidate cut info, connectors, "Keep painted feature after mesh change".
- A project for a printer that no profile knows brings only its models.
- "Loading" with Cancel ends a STEP file at once; other files the engine reads to their end first, then everything is taken back. Filling a bed cannot be stopped.
- Not tried in Firefox and Safari, above all stopping a slice; there the engine is replaced when it does not stop.
- NanumGothic is served whole, 4 MB per weight, to Korean visitors (`ui/fonts.js`). A subset would need another name: OFL.txt reserves this one.
