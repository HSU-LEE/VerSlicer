# PLAN. Making the web app the same as the VerSlicer desktop program

Base: commit `8b614735`, specs `01` to `08` in this folder. A reference like `04 §5.7` means section 5.7 of `04-canvas.md`. File paths without a directory are in `src/slic3r/GUI/`.

Marks: **[web]** possible in a browser with today's engine · **[engine]** needs a new or wider engine command (E-numbers, section 3.6) · **[no]** impossible in a browser (N-numbers, section 6 says what stands there instead).

Contents: 0 decisions and traps · 1 gap table · 2 module structure and interfaces · 3 tokens, widgets, engine commands · 4 stages · 5 where today's web features go · 6 what stands in place of [no] items · 7 phones · 8 tests · 9 contradictions checked against the code · 10 dialogs no spec describes

---

## 0. Decisions and traps

### 0.1 Questions for the owner

Work can start with the default. Each is confined to one place in the code, so a different answer later is cheap, except D1 and D5.

| # | Question | Default taken here | Why |
|---|---|---|---|
| D1 | The desktop offers **only the 12 Bambu Lab printers** and refuses to slice or export for others. The site offers 366 models of 62 vendors. | **Keep all brands**, with one constant `BRANDS = 'all' \| 'bbl'` in `core/presets.js`. Layout and behaviour of the lists are the desktop's. | Following the program would take the site away from everyone with another printer and make `test:vendors` pointless. It is the one point where "identical" removes something people use. |
| D2 | Selected row of an open drop-down is `#363636` on `#3A3F43` in light mode, almost unreadable (`Widgets/DropDown.cpp:44-47`). | `#FFE0CC` in light, `#3A3F43` in dark | It is a desktop defect; fix it there too. |
| D3 | Old teal `#009687` is left in canvas panels, legend hover, checkboxes, tab bars (9.5). | Copy it, as token `--vs-legacy-teal` | It is what the program looks like today; one line changes it later. |
| D4 | Desktop defects that give wrong results: temperature test presets for PA-CF, PET-CF, Custom are shifted by one (07 §6.4.1); mode switch flashes blue while pressed; nozzle/chamber temperature warnings never appear (03 §10); plate list not rebuilt when the count is equal (02 §14.3). | Do what was meant | A copied wrong temperature can spoil a print. |
| D5 | Undo: on the desktop it covers models, plates and selection, **not** printer, filament and process settings. On the web it covers settings too. | As the desktop (done in stage 3). | "Identical". The assistant's changes keep their own "Undo last AI change". |
| D6 | Menu bar. The Mac program uses the system menu bar, which a page cannot fill. | macOS visitors: a strip in the title bar colour with `VerSlicer File Edit View Calibration Smart Print Help` and the project title. All others and phones: the program's own `BBLTopbar` (01 §2.2), with Smart Print added between View and Preferences. One menu model, two renderers. | Each visitor sees the program as it looks on that system. |
| D7 | Smart Print is off after installation and works for Bambu printers only. Today's weak-spot search works for all. | As the program: off, with the "Enable Smart Print" question; Bambu only | |
| D8 | HarmonyOS Sans: `resources/fonts/OFL.txt` covers **NanumGothic only**. | Serve NanumGothic (subset); for Latin `"HarmonyOS Sans SC", system-ui` without shipping the file, until the licence is checked | Publishing a font without a checked licence is a legal risk. |

### 0.2 Traps found while planning (beyond 08 §11)

1. **`sw.js` would break with iframes.** It treats every `mode === 'navigate'` request as the start page and stores the answer under the site's address (`web/public/sw.js:18-27`). An iframe is a navigation too: opening Home or the wizard would overwrite the stored start page, and the app would open as that page when offline. Test `request.destination === 'document'` as well. Must land before the first iframe.
2. `test/unit/i18n.test.mjs` reads `src/*.js` only, not subfolders. Make it recursive when the first folder appears, or missing texts go unnoticed.
3. Unit tests run in Node: a module they import must not `import './x.css'`. All CSS is therefore listed in `styles/index.css`.
4. `.github/workflows/web.yml` starts only for listed paths. Add `src/slic3r/GUI/**`, `resources/images/**`, `resources/web/**`, `resources/calib/**`, `resources/handy_models/**`, `resources/printers/**`, `resources/fonts/**`, `resources/data/**`.
5. These spec files live in a temporary folder. Copy `01`-`08`, `03-*.json` and this plan to `web/spec/` in the first commit, or later workers do not have them.
6. PNG and WebP do not change `VITE_DATA_VERSION`; icons go into `icons.json`, which does.
7. `select_print` and `select_filament {name}` drop unsaved changes silently: only `core/presets.js` may call them.
8. The worker answers nothing during a slice. No panel may await the engine while `S.phase === 'slicing'`.

---

## 1. Gap table

"Web today": what 08 describes, before stage 1. "St." = stage in section 4; behind it ✓ = done, ◐ = done as far as said in the list below, nothing = still to do. "Module" = owner file in section 2.

**State after stages 2 to 4** (with rows 59, 60, 61, 107, 134, 138, 159 of stage 5). Still missing in rows with ◐:

| # | Missing |
|---|---|
| 54 | the counts are stored; they do nothing until the grouping of filaments (E8, stage 6) |
| 75 | "Explain with AI" (stage 7) |
| 112 | assembly positions; the objects stand as on the plate (E11, stage 6) |
| 122 | Text and SVG as parts (E14, stage 6) |
| 127 | "Invalidate cut info", "Delete all connectors" and the question when a part of a cut piece is deleted (E11, stage 5) |
| 146 | cut to parts; flip and the lower half are done in the page (E11, stage 5) |
| 149, 151, 152 | gap fill, triangle, height range, remap, edge detection (E11, stage 5) |
| 158 | by error, one part of several, live preview (E11, stage 5) |
| 195 | account row and what needs the Smart Print assistant (stage 7) |

Rows without a mark: 15, 16, 132, 153-156 (stage 6), 125, 126, 147, 148, 157 (stage 5), 36, 37, 184, 185, 187-192, 194, 196 (stage 7).

### 1.1 Window, title bar, tabs, slice and print buttons (01)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 1 | Vertical stack: title/top bar 30, tab strip 36, page; min 760 x 490 (01 §1) | bar 52, job column, drawers | new shell; below the minimum the phone layout | [web] | 1 ✓ | `frame/shell.js` |
| 2 | Splash 360 x 260 with status texts (01 §1.3, 07 §10.1) | text in the page | engine loading screen, real download % in the status line | [web] | 1 ✓ | `frame/splash.js` |
| 3 | Title `*Name`, "Untitled" | file name | same rules, also `document.title` | [web] | 1 ✓ | `frame/topbar.js` |
| 4 | Top bar: File, drop-down, Save, Undo, Redo, Calibration, title, hover fill (01 §2.2) | own bar | D6; Undo/Redo/Calibration only on Prepare | [web] | 1 ✓ | `frame/topbar.js` |
| 5 | Maximise | none | Fullscreen API | [web] | 4 ✓ | `frame/topbar.js` |
| 6 | Minimise, close, quit | none | N1 | [no] | 1 ✓ | |
| 7 | Tabs Home, Prepare, Preview, Device, Multi-device, Calibration; 136/40 x 36, colours (01 §5) | Prepare/Preview switch | tab strip; Bambu-only tabs come and go with the printer | [web] | 1 ✓ | `frame/tabs.js` |
| 8 | Labels fold to icons from the last tab (01 §5.3) | none | same rule with ResizeObserver | [web] | 1 ✓ | `frame/tabs.js` |
| 9 | Tab key Prepare/Preview; Preview starts slicing (01 §5.4) | Preview disabled without result | as desktop | [web] | 1 ✓ | `frame/tabs.js`, `core/slicing.js` |
| 10 | Slice button with chevron and list (Slice all, Slice plate), enabled rules (01 §6) | one button | same geometry; list only changes the label | [web] | 1 ✓ | `frame/slicebar.js` |
| 11 | Slice all | none | one plate after the other, results kept in the page (3.5) | [web] | 3 ✓ | `core/slicing.js` |
| 12 | Print button list, 9 entries for Bambu, 2 for others; preselection and enabled rules (01 §6.3-6.5) | Export dialog | all entries; export entries work, the rest N2, N3 | [web]/[no] | 1 ✓ | `frame/slicebar.js` |
| 13 | Export plate sliced file, G-code file | present | from the button and menu, desktop names | [web] | 1 ✓ | `core/files.js` |
| 14 | Export all sliced file | none | E3 | [engine] | 3 ✓ | `core/files.js` |
| 15 | Hover panel "Filament-Saving / Convenience / Custom Mode" on two-nozzle printers (01 §6.7) | none | panel; Convenience always "(Sync with printer)" | [engine] E8 | 6 | `frame/slicebar.js` |
| 16 | Filament grouping dialog before slicing (01 §6.6, 10.5 here) | none | drag between two boxes | [engine] E8 | 6 | `dialogs/filament-map.js` |
| 17 | Window position and size restored | browser | N1 | [no] | - | |
| 18 | Close check: project, presets, queue | `beforeunload` | generic browser question only | [no] text | 1 ✓ | `core/session.js` |

### 1.2 Menus and shortcuts (01 §3-4, 04 §7, 04 §15, 05 §12)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 19 | Menu look: icons 16, separators, submenus, ticks, disabled, key column | popover list | `ui/menu.js` | [web] | 1 ✓ | `ui/menu.js` |
| 20 | File: New Project, Open, Save, Save as | New job, Open, Save as 3MF | same names, dirty state, `.3mf` in place with a file handle where the browser has one | [web] | 1 ✓ | `frame/menus.js`, `core/files.js` |
| 21 | New Window (greyed by default) | none | `window.open` | [web] | 4 ✓ | `frame/menus.js` |
| 22 | Recent files, up to 18, newest first | one last job | stored copies in IndexedDB with picture and date | [web] | 4 ✓ | `core/recent.js` |
| 23 | Import models | present | title, filter, order of questions (row 128) | [web] | 1 ✓ | `core/files.js` |
| 24 | Import Zip Archive with "Archive preview" dialog (06 §14.7) | none | unzip in the page | [web] | 2 ✓ | `dialogs/zip.js` |
| 25 | Import Configs, conflict and result dialogs (01 §10.4) | none | `.json` as user file; `.zip .orca_printer .orca_filament .orca_bundle` unzip in the page, then E13 | [engine] | 4 ✓ | `core/presets.js` |
| 26 | Export all objects as one STL / STLs / one DRC / DRCs | one STL per object | E12 (several files as ZIP or downloads) | [engine], STLs [web] | 3 ✓ | `core/files.js` |
| 27 | Export Generic 3MF | none | E3 flag | [engine] | 3 ✓ | `core/files.js` |
| 28 | Export toolpaths as OBJ (visible range, `.obj` + `.mtl`) | none | in the page from the toolpaths | [web] | 3 ✓ | `preview/export-obj.js` |
| 29 | Export Preset Bundle dialog, 5 kinds (10.1 here) | none | own presets are files in the page: zip them | [web] | 4 ✓ | `dialogs/export-configs.js` |
| 30 | Preset Bundle dialog (10.2 here) | none | iframe; list own imported bundles; cloud parts N4 | [web]/[no] | 4 ✓ | `pages/preset-bundle.js` |
| 31 | Edit: Undo, Redo, Select all, Deselect, Delete, Delete all, Clone (01 §3.5) | undo, redo, delete | menu + canvas keys; inside text fields the browser's own edit commands | [web]; Clone E5 | 2 ✓ | `frame/menus.js` |
| 32 | Cut, Copy, Paste of objects, parts, height ranges | none | E5 | [engine] | 3 ✓ | `core/clipboard.js` |
| 33 | Duplicate Current Plate | none | E4 | [engine] | 3 ✓ | `core/plates.js` |
| 34 | View: 7 views, perspective/orthogonal, Auto Perspective, G-code window, navigator, gridlines, reset layout, labels, overhang, outline (01 §3.6) | iso, top, front, right | all, saved as preferences | [web] | 1 ✓ | `canvas/camera.js`, `frame/menus.js` |
| 35 | Preferences menu entry | none | row 175 | [web] | 4 ✓ | `pages/preferences.js` |
| 36 | Calibration menu, 9 tests + guide | none | entries in stage 1 (disabled outside Prepare), dialogs row 184 | [engine] | 7 | `calib/` |
| 37 | Smart Print menu, 11 entries | none | rows 187-194; account and printer control N4, N5 | mixed | 7 | `smart/` |
| 38 | Help: Shortcuts, Setup Wizard, Tip of the Day, Updates, About | shortcuts, about | rows 171-183 | [web] | 4 ✓ | `pages/` |
| 39 | Help: Show Configuration Folder, Open Network Test | none | N6, N7 | [no] | 4 ✓ | |
| 40 | Frame shortcuts C+O S I R G F, C+Shift+S, C+Shift+G, C+, / C+P | other keys, several collide | desktop table replaces ours; matched by `e.code` so that Korean input works | [web] | 1 ✓ | `frame/shortcuts.js` |
| 41 | C+N, C+T, C+W, Ctrl+Tab, C+1…8, C+M | none | N8; menu entry and navigator do the same | [no] | 1 ✓ | |
| 42 | Canvas keys (04 §7), 0-9 filament with 500 ms wait, arrows 10/1 mm, PgUp/PgDn 45° | M R S F C P A O | all, only while the canvas has the focus | [web] | 1-2 ✓ | `canvas/keys.js` |
| 43 | Preview keys (05 §12) | arrows, Shift = 10 | step 5, L, C, Home, End, Shift+G | [web] | 1 ✓ | `preview/keys.js` |
| 44 | Keyboard Shortcuts dialog, 5 pages (01 §4.3, 04 §15) | own list | desktop list, generated from one data file | [web] | 1 ✓ | `pages/shortcuts.js` |
| 45 | 3Dconnexion settings | none | N9 | [no] | - | |

### 1.3 Sidebar (02)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 46 | Left dock 390, resizable, movable right or floating; collapse button, Shift+Tab, state kept | column 404 | dock left/right, resize, collapse, stored; floating as a draggable panel | [web] | 1; right/float 4 ✓ | `sidebar/sidebar.js` |
| 47 | Printer title bar (icon, sync, settings), click collapses | none | same; sync N5; gear opens the wizard page 24 | [web]/[no] | 1 ✓ | `sidebar/printer.js` |
| 48 | Printer card: cover, combo, pencil on hover, width rule | popover | same | [web] | 1 ✓ | `sidebar/printer.js` |
| 49 | Printer list: groups Project, User, Bundle, System (one row per **model**), Unsupported, two command rows | search over all | same groups; only printers ticked in the wizard | [web] | 1; ticks 4 ✓ | `sidebar/printer.js` |
| 50 | Create Printer/Nozzle dialog (10.3 here) | none | E13 | [engine] | 4 ✓ | `dialogs/create-printer.js` |
| 51 | Nozzle card with diameter list and material | in popover | same; "Configuration incompatible" box | [web] | 1 ✓ | `sidebar/printer.js` |
| 52 | Plate card, list per model, big preview after 400 ms | list | pictures `bed_*.png`, `not_support_bed_type` from the profile, last choice per printer | [web] | 1 ✓ | `sidebar/printer.js` |
| 53 | Two-nozzle groups, Switch diameter question | none | same | [web] | 2 ✓ | `sidebar/nozzles.js` |
| 54 | AMS count popup | none | stored; grouping effect E8 | [engine] | 6 ◐ | `sidebar/nozzles.js` |
| 55 | Printer sync button and its messages | none | N5 | [no] | 1 ✓ | `sidebar/printer.js` |
| 56 | Filament title bar: Flushing volumes, −, +, AMS sync, gear | add/remove in popover | same; AMS N5 | [web]/[no] | 1 ✓ | `sidebar/filaments.js` |
| 57 | Filament rows in 2 columns, swatch with number, combo with vendor submenus, order rules, badge | popover | same | [web]; colour squares E13 | 1 ✓ | `sidebar/filaments.js` |
| 58 | Added slot copies the last preset, fixed 16-colour cycle, choosing a preset takes its colour | engine palette of 8 | send `set_color` | [web]; colour E13 | 1 ✓ | `sidebar/filaments.js` |
| 59 | Colour picker: system dialog; official Bambu picker with names | `input type=color` | official picker from `filaments_color_codes.json` | [web] + E13 `filament_id` | 2 ✓ | `dialogs/color-picker.js` |
| 60 | Several colours / gradient per filament | none | E13 | [engine] | 5 ✓ | `sidebar/filaments.js` |
| 61 | Up to 64 filaments | 16 | E13 | [engine] | 5 ✓ | engine |
| 62 | Row menu Edit, Delete (any slot), Merge with | none | E6 | [web] / [engine] | 2 / 3 ✓ | `sidebar/filaments.js` |
| 63 | Flushing volumes dialog | none | `WipingDialog.html` in an iframe; E13 defaults | [web] + [engine] | 2 ✓ | `dialogs/flush.js` |
| 64 | Auto flush after changing: all / color / off | always | E13 switch | [engine] | 4 ✓ | engine |
| 65 | Process title bar: Global/Objects switch, blinking arrow, mode icon, 3-stop slider, table, compare | none | same; Objects in stage 2 | [web] | 1 / 2 ✓ | `sidebar/process.js` |
| 66 | Preset row: undo, combo, save, delete, search | in drawer | same | [web] | 1 ✓ | `settings/preset-bar.js` |
| 67 | Search in preset (380 x 400, fuzzy, score > 90) | search by symptom | desktop search; symptoms stay with the assistant | [web] | 1 ✓ | `settings/search.js` |
| 68 | Object search box, C+F, 410 x 450 list | none | same | [web] | 2 ✓ | `objects/search.js` |

### 1.4 Settings pages and preset dialogs (03)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 69 | Process tabs Quality, Strength, Speed, Support, Multimaterial, Others: every group, icon, order | 8 own groups | drawn from `03-settings.json` | [web] | 1 ✓ | `settings/pages.js` |
| 70 | Simple / Advanced / Expert / Developer, start value Advanced | none | mode from `03-options.json` (the engine reports 10 developer options as expert) | [web] | 1 ✓ | `settings/pages.js` |
| 71 | Show/enable rules (03 §9), silent corrections | none | port as data + functions | [web] | 1 ✓ | `core/config-rules.js` |
| 72 | 40 or so warning questions (03 §10) | none | port | [web] | 2 ✓ | `core/config-checks.js` |
| 73 | Label colours, one reset arrow, tab colour, `* ` mark | "Reset to…" | same. There is no "back to system" arrow (9.4) | [web] | 1 ✓ | `settings/field.js` |
| 74 | Controls: unit inside, spin left, combo arrow left, icon choices, open combos, X/Y pairs, colour, code box | plain | same | [web] | 1 ✓ | `ui/`, `settings/field.js` |
| 75 | Tooltip with key, default, range; wiki link; "Explain with AI" on right click | "?" | same | [web] | 1; AI 7 ◐ | `settings/field.js` |
| 76 | Material settings window: 7 pages, overrides with check box, variant switch | group "Filament" | dialog 750 x 600, live changes | [web] | 2 ✓ | `settings/window.js` |
| 77 | Printer settings window: 6 pages, one Extruder page per extruder | group "Printer" | same; `extruders_count` E13 | [web] + [engine] | 2 ✓ | `settings/window.js` |
| 78 | Edit Custom G-code with placeholder tree (03 §11.1) | text box | from `03-placeholders.json` | [web] | 2 ✓ | `dialogs/gcode-editor.js` |
| 79 | Save preset with live name check | name field | same; "Preset Inside Project", "Detach" E13 | [web] + [engine] | 1 / 4 ✓ | `dialogs/save-preset.js` |
| 80 | Transfer or discard changes | "Stay / Discard" | table old/new; Transfer, Discard, Save | [web] | 1 ✓ | `dialogs/unsaved.js` |
| 81 | Compare presets, transfer left to right | none | E13 `preset_values` | [engine] | 4 ✓ | `dialogs/compare.js` |
| 82 | Delete preset, inherited-by refusal | delete | same texts | [web] | 1 ✓ | `core/presets.js` |
| 83 | Bed shape dialog (rectangle, circle, STL outline) | none | same; texture and model files E13 | [web] + [engine] | 4 ✓ | `dialogs/bed-shape.js` |
| 84 | Ramming dialog with chart | none | same | [web] | 4 ✓ | `dialogs/ramming.js` |
| 85 | Compatible printers / process profiles, "All" + "Set…" | none | same | [web] | 4 ✓ | `settings/window.js` |
| 86 | Temperature safety check on save/close | none | same | [web] | 2 ✓ | `core/config-checks.js` |
| 87 | Per-printer memory of process, filaments, colours, plate | bed, filament | extend | [web] | 1 ✓ | `core/presets.js` |
| 88 | Plate page: bed type, skirt start angle, sequence, spiral, filament order (03 §9.2) | none | E4 | [engine] | 3 ✓ | `settings/pages.js` |
| 89 | Object, part, layer pages with "Frequent" (03 §9.3-9.5), `lock_normal`, mixed values | object settings | same; layer E9 | [web] / [engine] | 2 / 5 ✓ | `settings/pages.js` |
| 90 | Post-processing scripts | shown | field can be edited and saved, never run: N10 | [no] to run | 1 ✓ | `settings/field.js` |

### 1.5 3D view of Prepare (04)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 91 | Background, light, object colours, selected look with corner brackets, modifiers, unprintable, outside part darker (04 §2, §9.1) | own colours, blue glow | desktop shader values | [web] | 1 ✓ | `canvas/viewport.js`, `canvas/materials.js` |
| 92 | All plates in one scene, columns ⌈√n⌉, step 1.2, up to 36 | one plate at a time | plate offsets added by the page | [web] | 1 ✓ | `canvas/plates.js` |
| 93 | Plate: bed model, grid, excluded area, plate-type picture, axes | flat plate | same | [web] | 1 ✓ | `canvas/plates.js` |
| 94 | Plate icons (close, orient, arrange, lock, settings, front), number, name, tooltips | numbered buttons | drawn on the bed plane, clickable; lock, front, keep objects E4 | [web] + [engine] | 1 / 3 ✓ | `canvas/plates.js` |
| 95 | Plate Settings and Edit Plate Name dialogs | none | name [web]; rest E4 | mixed | 1 / 3 ✓ | `dialogs/plate-settings.js` |
| 96 | Top toolbar, 9 items, shrink rule, tooltips after 500 ms (04 §3) | side tools | same | [web]; layer height E9 | 1 ✓ | `canvas/toolbar.js` |
| 97 | Arrange panel (6 rows), over all plates, locked plates | arrange | panel stage 1 with spacing, rotate; rest E7 | [web] / [engine] | 1 / 3 ✓ | `canvas/arrange-panel.js` |
| 98 | Auto orient selected / all / plate | best side down | same | [web] | 1 ✓ | `core/actions.js` |
| 99 | Add / remove instance | one more | shifted by 5 % of the bed | [web] | 1 ✓ | `core/actions.js` |
| 100 | Gizmo bar, 14 tools, enabled rules, keys (04 §4) | 7 tools | all icons in stage 1; tools of later stages disabled | mixed | 1 ✓ | `canvas/gizmobar.js` |
| 101 | Mouse, wheel, touchpad style, selection rectangle, Alt = part, double click, sinking (04 §6) | click, orbit | same with its preferences | [web] | 1 ✓ | `canvas/input.js` |
| 102 | Navigation cube, 26 zones, animation | none | same | [web] | 1 ✓ | `canvas/navcube.js` |
| 103 | Bottom-left buttons: menu, assistant, voice, fit | zoom buttons | same | [web] | 1 ✓ | `canvas/corner.js` |
| 104 | Canvas menu: navigator, zoom button, overhangs, outline, perspective, axes, gridlines, labels | none | same | [web] | 1 ✓ | `canvas/corner.js` |
| 105 | Labels on objects, overhang view, outline | overhang only | same | [web] | 1 ✓ | `canvas/overlays.js` |
| 106 | Prime tower visible and draggable | not shown | E4 (engine always places it by itself, 9.16) | [engine] | 3 ✓ | `canvas/plates.js` |
| 107 | By-object clearance outline, height limit | none | outline [web]; exact test E11 | mixed | 5 ✓ | `canvas/overlays.js` |
| 108 | Notifications: look, order, fading, texts (04 §13, 07 §13) | toast, cards | one stack for everything | [web] | 1 ✓ | `canvas/notify.js` |
| 109 | Slicing progress notification with daily tip (10.4 here) | progress in the foot | same | [web] | 1 ✓ | `canvas/notify.js` |
| 110 | Object info box with size, volume, triangles, errors, (Repair) | part of the foot | same | [web] | 1 ✓ | `canvas/notify.js` |
| 111 | Context menus: empty, plate, object, part, text, SVG, instance, several (04 §11, 06 §9) | none | section 1.6 | mixed | 2 ✓ | `objects/menus.js` |
| 112 | Assembly view: return, filament strip, control bar, explosion, info (04 §12) | none | view [web]; positions E11 | mixed | 6 ◐ | `canvas/assembly.js` |

### 1.6 Objects, parts, import, export, undo (06)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 113 | Tree plate → object → part / layers / instances, "Outside" | flat list | same | [web] | 2 ✓ | `objects/tree.js` |
| 114 | 8 columns with icons, tooltips, clicks, multi-selection rules, keys (06 §3-6) | buttons | same; missing marks E10 | [web] + [engine] | 2 ✓ | `objects/tree.js` |
| 115 | Rename in place with name check | field | same (object and part both) | [web] | 2 ✓ | `objects/tree.js` |
| 116 | Filament list in the cell, digit keys | select | same | [web] | 2 ✓ | `objects/tree.js` |
| 117 | Drag to reorder objects and parts | none | E10 | [engine] | 3 ✓ | `objects/tree.js` |
| 118 | Instances: set number, fill bed, set as individual objects | one more | number [web]; rest E5 | mixed | 2 / 3 ✓ | `core/actions.js` |
| 119 | Clone dialog: independent objects, auto arrange, Fill | duplicate = instances | E5 | [engine] | 3 ✓ | `dialogs/clone.js` |
| 120 | Center, Drop, Mirror X/Y/Z, Printable, Split to objects/parts | partly | same | [web] | 2 ✓ | `core/actions.js` |
| 121 | Auto Drop off (floating objects) | always on | E10 | [engine] | 3 ✓ | `core/actions.js` |
| 122 | Add part / negative / modifier / blocker / enforcer: Load…, 6 shapes, Text, SVG | 4 kinds, cube | shapes and sizes [web]; Load… E5; Text, SVG E14 | mixed | 2 / 3 / 6 ◐ | `core/actions.js` |
| 123 | Change type, last solid part refused | present | texts | [web] | 2 ✓ | `core/actions.js` |
| 124 | Handy models, 8 files, String Hell question | Benchy | copy `resources/handy_models` | [web] | 2 ✓ | `core/files.js` |
| 125 | Assemble, Mesh boolean (menu), Subdivision, unit conversion, Replace 3D file, Fix model per part | repair, halve triangles | E5, E11 | [engine] | 5 | `core/actions.js` |
| 126 | Reload from disk, Reload All | none | N11 | [no] / file handle | 5 | `core/files.js` |
| 127 | Cut info: locks, invalidate, delete connectors dialogs | none | E11 | [engine] | 5 ◐ | `objects/tree.js` |
| 128 | Import checks: zero volume, too small, multi-part, too large, several files, no geometry (06 §14.2) | inches question | same order and texts; "one object" E5 | [web] + [engine] | 2 / 3 ✓ | `core/files.js` |
| 129 | 3MF: "Open as project / Import geometry only", Load behaviour | question | same dialog | [web] | 2 ✓ | `dialogs/drop-project.js` |
| 130 | 3MF messages: versions, own presets, changed G-code (06 §17.2) | `config_error` | E12 details | [engine] | 3 ✓ | `core/files.js` |
| 131 | STEP dialog; default 0.003 mm / 0.5 rad | 0.0005 of size / 0.3 | use the desktop's values | [web] | 1; dialog 4 ✓ | `step.js`, `dialogs/step.js` |
| 132 | OBJ colours dialog | colours dropped | E12 + `ObjColorUtils.cpp` | [engine] | 6 | `dialogs/obj-color.js` |
| 133 | Open a G-code or sliced 3MF in Preview only | none | E3 `load_gcode` | [engine] | 3 ✓ | `core/files.js` |
| 134 | USD, ABC, PLY | none | PLY possible with three.js; USD, ABC N12 | [web]/[no] | 5 ✓ | `core/files.js` |
| 135 | Export STL/DRC of a selection, negative parts subtracted | solid parts only | E12 | [engine] | 3 ✓ | `core/files.js` |
| 136 | Object settings: copy, paste, own-setting lock, tip dialogs | partly | same | [web] | 2 ✓ | `core/actions.js` |
| 136a | Flush Options menu (infill, object, support) for objects on a multi-filament plate | none | `set_object_options`, enabled with the prime tower | [web] | 2 ✓ | `objects/menus.js` |
| 137 | Object table dialog, 440 px side panel, sorting, copy down a column | none | same | [web] | 2 ✓ | `objects/table.js` |
| 138 | Height ranges with panel under the list | kept from projects | E9 | [engine] | 5 ✓ | `objects/ranges.js` |
| 139 | Undo: step per action, own stack inside a tool, selection restored, memory limit | 40 steps with presets | E1 | [engine] | 3 ✓ | `core/history.js` |
| 140 | Restore question after a crash: "Previous unsaved project detected, do you want to restore it?" (`Plater.cpp:5516`) | "Pick up where you left off" card | the dialog, from the stored session | [web] | 1 ✓ | `core/session.js` |
| 141 | Unsaved project question with "Remember my choice." | none | same | [web] | 1 ✓ | `dialogs/ask.js` |

### 1.7 Gizmos (04 §5, 06 §18-19)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 142 | Move: world/object coordinates, X Y Z, hint arrow, 1 mm snap | X/Y | same | [web] | 1 ✓ | `gizmos/move.js` |
| 143 | Rotate: relative, absolute, snap rings | 90° steps, numbers | same | [web] | 1 ✓ | `gizmos/rotate.js` |
| 144 | Scale: %, size, uniform, corner cubes, single-sided | uniform | same | [web] | 1 ✓ | `gizmos/scale.js` |
| 145 | Lay on face: plates on every flat hull face | click a face | hull in the page (three.js `ConvexHull`), E11 later if too slow | [web] | 1 ✓ | `gizmos/flatten.js` |
| 146 | Cut: any plane, keep, place on cut, flip, draw line | horizontal | plane [web]; lower part, flip, parts E11 | mixed | 1 / 5 ◐ | `gizmos/cut.js` |
| 147 | Cut: connectors, dovetail, contours | none | E11 | [engine] | 5 | `gizmos/cut-connectors.js` |
| 148 | Mesh Boolean tool | none | E11 | [engine] | 5 | `gizmos/boolean.js` |
| 149 | Support painting: circle, sphere, fill, gap fill, overhangs only, highlight, section view | circle, whole face | [web] but gap fill E11 | mixed | 1 / 5 ◐ | `gizmos/paint.js` |
| 150 | Seam painting with "Vertical" | circle | same | [web] | 1 ✓ | `gizmos/paint.js` |
| 151 | Fuzzy skin painting | none | command exists; triangle E11 | [web]/[engine] | 1 / 5 ◐ | `gizmos/paint.js` |
| 152 | Colour painting: 8 per row, triangle, height range, gap fill, remap, edge detection | circle, fill | [web] for circle, sphere, fill; rest E11 | mixed | 1 / 5 ◐ | `gizmos/paint.js` |
| 153 | Text tool, all rows, styles, fonts | none | E14; bundled fonts + "open font file"; system fonts through Local Font Access | [engine] | 6 | `gizmos/emboss.js` |
| 154 | SVG tool | plain 10 mm mesh | E14; reload from disk N11 | [engine] | 6 | `gizmos/svg.js` |
| 155 | Measure, edit to scale | none | E15 | [engine] | 6 | `gizmos/measure.js` |
| 156 | Assemble by faces or points | none | E15 | [engine] | 6 | `gizmos/assemble.js` |
| 157 | Brim ears | none | E11 | [engine] | 5 | `gizmos/brim-ears.js` |
| 158 | Simplify window with live preview, wireframe | halve | ratio [web]; error mode, part, preview E11 | mixed | 2 / 5 ◐ | `gizmos/simplify.js` |
| 159 | Variable layer height with 70 px bar, adaptive, smooth | none | E9 | [engine] | 5 ✓ | `gizmos/layer-height.js` |

### 1.8 Preview (05)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 160 | Legend: dark window, fold, code button, 16 view types (05 §2) | own panel, 7-8 modes | all 16; Speed, Acceleration, Jerk, Flow, Pressure Advance need E2 | [web] / [engine] | 1 / 3 ✓ | `preview/legend.js` |
| 161 | Role colours, 11-step palette, value rounding | own colours | desktop tables | [web] | 1 ✓ | `toolpaths.js` |
| 162 | Line Type table with time, %, m, g, eye; options Travel, Wipe, Retract, Unretract, Seams, Filament Changes | ticks, travel | same | [web] | 1 ✓ | `preview/legend.js` |
| 163 | Filament and Summary views, Model/Support/Flushed/Tower split | totals | split E2 | [web] / [engine] | 1 / 3 ✓ | `preview/legend.js` |
| 164 | Time block, cost, Settings block of bare G-code, custom G-code table | time, grams | E2, E3 | mixed | 1 / 3 ✓ | `preview/legend.js` |
| 165 | Paths as beads, travel beads, diamonds for options, shells at 20 %, layers below grey while stepping | prisms, thin travel | same | [web] | 1 ✓ | `toolpaths.js`, `preview/scene.js` |
| 166 | Layer slider: two thumbs, active plus, labels, hover time, one-layer mode, Jump to Layer | one thumb | same | [web] | 1 ✓ | `preview/layer-slider.js` |
| 167 | Slider menu: Pause, Custom G-code, Template, Change Filament; ticks, bands, edit, delete | none | E4 `plate_gcode` | [engine] | 3 ✓ | `preview/layer-slider.js` |
| 168 | Moves slider in steps, tool marker, position window folded/unfolded, speed profile | ‰ slider | same; hotend STL shipped | [web]; two rows E2 | 1 / 3 ✓ | `preview/moves.js` |
| 169 | G-code window with colours | one line | same | [web] | 1 ✓ | `preview/gcode-window.js` |
| 170 | Plate list with pictures and states; all-plates button and Statistics of All Plates | none in Preview | results per plate in the page (3.5); statistics from them | [web]; split E2 | 1 / 3 ✓ | `preview/plate-list.js` |

Also in Preview: red canvas background when paths leave the plate ([web], stage 1); warnings of 05 §10 (paths off the plate or too high [web] stage 1; conflict with names, filament/plate, two-nozzle limits E2 stage 3), filament grouping block for two nozzles (E8, stage 6), "Auto slice after changes" ([web], stage 4). Stealth time: not to be built, 9.13.

### 1.9 Pages, Preferences, first run (07)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 171 | Home: New, Open, Recently opened, context menu | recent card | desktop HTML in an iframe with shim | [web]; cloud N4, folder N6 | 4 ✓ | `pages/home.js` |
| 172 | Setup wizard 1 → 21 → 22; pages 23, 24 alone | printer popover | desktop HTML; region, stealth, plug-in pages skipped (N4) | [web] | 4 ✓ | `pages/wizard.js` |
| 173 | Create / Edit Filament, Add Preset, success dialogs (10.3) | none | E13 | [engine] | 4 ✓ | `dialogs/create-filament.js` |
| 174 | First run order | direct start | splash → Home → wizard | [web] | 4 ✓ | `main.js` |
| 175 | Preferences: 7 tabs, every row of 07 §7 | none | all rows; those of N13 greyed with a reason | mixed | 4 ✓ | `pages/preferences.js` |
| 176 | Device tab, Bambu: side tabs, status, storage, firmware, HMS | none | shell in "No printer" state + N2 card | [no] | 4 ✓ | `pages/device.js` |
| 177 | Device tab, other brands: printer's web page | none | `missing_connection.html`; with an address N3 | [web]/[no] | 4 ✓ | `pages/device.js` |
| 178 | Multi-device: Device, Task Sending, Task Sent | none | empty shell + N2 card | [no] | 4 ✓ | `pages/multi-device.js` |
| 179 | Calibration tab: two start pages | none | texts and pictures; buttons N14 | [web]/[no] | 4 ✓ | `pages/calibration.js` |
| 180 | About, License Info | dialog | desktop content, web version and commit, source link | [web] | 4 ✓ | `pages/about.js` |
| 181 | Tip of the day, tips under progress | none | `hints.ini` as data | [web] | 4 ✓ | `canvas/tips.js` |
| 182 | Check for Updates | none | compare with the published version; "This is the newest version." or reload | [web] | 4 ✓ | `pages/updates.js` |
| 183 | Language list, units, dark mode, default page | ko/en, theme button | 21 languages exist in the catalogue: ship ko and en now, others as extra files per language | [web] | 4 ✓ | `i18n.js`, `pages/preferences.js` |

Not to build, although the source contains them: Smart Print tab button, simple three-tab layout, Project tab, stealth-time button, AI Coach cards and beginner checklist, setup bar, orient options window, "Sync info" button, physical printers, resin tools and menus, "Shared profiles" notification (its link leads nowhere, 07 §13.5), Max Volumetric Speed side tab, third Home card, status-bar help texts, "Debug" group of Preferences.

### 1.10 Calibration, Smart Print, assistant (07 §6.4, §9)

| # | Desktop | Web today | To do | Mark | St. | Module |
|---|---|---|---|---|---|---|
| 184 | Temperature, Max flowrate, PA (tower, line, pattern), Retraction, Cornering, Input Shaping x 2, VFA | none | dialogs + `slice {calib}` E16 | [engine] | 7 | `calib/` |
| 185 | Flow ratio, 4 kinds | none | loading, scaling, settings | [web] | 7 | `calib/flow.js` |
| 186 | Calibration Guide link | none | link | [web] | 1 ✓ | `frame/menus.js` |
| 187 | Smart Print page, workflow, preview, batch dialogs | weak spots, purpose | E17 | [engine] | 7 | `smart/` |
| 188 | Smart slice, Quick apply, Analyze all | none | E17 + existing commands | [engine] | 7 | `smart/flow.js` |
| 189 | One-click Print | none | ends at "G-code is ready on this plate"; sending N2 | [no] to send | 7 | `smart/flow.js` |
| 190 | History, "What VerSlicer learned", print result question, learning approval | question after 45 min | desktop dialogs on browser storage; move `vs.lessons` over | [web] | 7 | `smart/history.js` |
| 191 | Privacy & data, backup import/export | none | JSON file instead of a folder | [web] | 7 | `smart/privacy.js` |
| 192 | Export report JSON | none | from E17 | [engine] | 7 | `smart/flow.js` |
| 193 | Bambu sign-in/out, AI printer control, printer scan | none | N4, N5 | [no] | 7 ✓ | |
| 194 | Undo last AI change | toast undo | snapshot taken before each change of the assistant | [web] | 7 | `assistant/panel.js` |
| 195 | Assistant pane right, 340: account row, Explain/Change, model, New chat, bubbles, quick replies, status | drawer | same layout; "Connect" = the visitor's Claude key (N15) | [web] | 1 / 7 ◐ | `assistant/panel.js` |
| 196 | "Apply these changes?" review dialog, first-use notice | review card | desktop dialogs; notice names Anthropic and what is sent | [web] | 7 | `assistant/review.js` |
| 197 | Voice input | present | mic button of row 103 | [web] | 1 ✓ | `assistant/voice.js` |
| 198 | MakerWorld search, import, print offer | none | N16; direct links to open sites keep working | [no] | 7 ✓ | `assistant/panel.js` |

---

## 2. Modules, owners, interfaces

### 2.1 Rules that make parallel work possible

1. **One file, one owner.** Nobody edits a file of another owner; ask for a change or use the interface.
2. Stage 1a creates **every file of the tree as an empty stub** with its exports, so `main.js`, `styles/index.css` and the engine's file list never need a second editor.
3. A feature registers itself: actions, panels, gizmos and notifications go into registries (2.4). Menus, toolbar, context menus and keys only name an action's id.
4. Drawing reads `S`; changes go through `core/`. Only `core/` talks to the engine.
5. Each folder has its own `texts.js` (page-only wording) and its own stylesheet with a class prefix. Desktop wording is written in the code as `tr('Slice plate')`; no list to maintain.
6. Icons are named in the code (`icon('toolbar_move')`); the build script collects every string in `src/` that is a file name in `resources/images`.

### 2.2 Tree and owners

Files marked = stay at their path and keep their tests.

```
web/
  index.html                 A   mount points only (2.3)
  spec/                      M   specs, settings.json, options.json (reduced: control, developer mode,
                                 show_when, enabled_when, icons, height, full_width), placeholders.json
  scripts/build-data.mjs     M   + icons.json, wizard profile, copies of resources/web, beds, hotends, calib, handy models
  public/sw.js               M   = plus the iframe fix (0.2.1)
  src/
    main.js                  A   start order, mounts, first run
    state.js =               A   S, $, esc, patch, first; icon() moves to ui/icons.js
    store.js = step.js =     A
    engine/client.js = worker.js =  A   worker grows ops for new exports
    i18n.js =                A   tr, trMessage, t, addTexts, context: tr('Left', 'Camera')
    understand.js = words.js = ai.js =   K
    settings.js =            E   data half only: index, isVector, changed, labelOf
    toolpaths.js =           I   buildSegments stays pure; colours, range, options
    core/     (no DOM)
      queue.js        A   queued, change, failed, revive
      actions-registry.js A  registry of 2.4
      bus.js          A   events
      history.js      A   undo, redo, dirty flag of the project
      presets.js      D   printers, filaments, process, wizard choice, per-printer memory, BRANDS
      config-rules.js E   show/enable rules, silent corrections
      config-checks.js E  questions of 03 §10
      files.js        A   import, export, project, handy models
      recent.js session.js  A
      slicing.js      I   slice, slice all, results per plate, cancel, auto slice
      plates.js       G   add, delete, rename, order, lock, settings, gcode by height
      actions.js      F   object and part operations
      clipboard.js    F
      prefs.js        J   the app config keys of 07 §7 with defaults
    ui/               B   tokens, widgets, menu, popup, dialog, icons, im (canvas panel controls)
    styles/index.css  B   @import of every stylesheet, written once in 1a
    frame/            C   shell, splash, topbar, menus, tabs, slicebar, shortcuts, phone
    sidebar/          D   sidebar, printer, nozzles, filaments, process
    settings/         E   preset-bar, pages, field, search, window
    objects/          F   tree, search, menus, table, ranges
    canvas/           G   viewport, materials, meshes, camera, input, keys, plates, toolbar, gizmobar,
                          arrange-panel, navcube, corner, overlays, notify, tips, assembly
    gizmos/           H   one file per tool, gizmo.js (base), handles.js
    preview/          I   scene, legend, layer-slider, moves, gcode-window, plate-list, export-obj, keys
    dialogs/          by feature: ask, about B · save-preset, unsaved, compare, gcode-editor, bed-shape,
                          ramming E · color-picker, flush, filament-map, create-printer, create-filament D ·
                          clone, zip, step, obj-color, drop-project F · plate-settings G · export-configs J
    pages/            J   frame.js (iframe shim host), home, wizard, preset-bundle, preferences, device,
                          multi-device, calibration, shortcuts, about, updates, limits.js (section 6)
    smart/ assistant/ calib/   K
  engine/src/
    engine.cpp        L1  bindings, info, undo; class moves to job.hpp in 1a without changing behaviour
    cmd_presets.cpp   L1  E6, E13      cmd_slice.cpp L1  E2, E3, E16
    cmd_plates.cpp    L1  E4, E7, E8   cmd_model.cpp L2  E5, E10, E12
    cmd_layers.cpp    L2  E9           cmd_tools.cpp L2  E11
    cmd_emboss.cpp    L3  E14          cmd_measure.cpp L3 E15        cmd_smart.cpp L3 E17
  test/                      M   (scenarios: section 8)
```

Owners are roles: A core, B widgets, C frame, D presets and sidebar, E settings, F objects, G canvas, H gizmos, I preview, J pages, K assistant, L1-L3 engine, M data and tests. One person can hold several; two people never share one.

### 2.3 Mount points

```html
<body><div id="app">
  <header id="topbar"></header>  <nav id="tabs"></nav>
  <main>
    <section id="page-editor">            <!-- Prepare and Preview share it -->
      <aside id="sidebar"></aside>
      <div id="stage"><canvas id="view"></canvas><div id="overlay"></div></div>
      <aside id="assistant" hidden></aside>
    </section>
    <section id="page-home" hidden></section> <section id="page-device" hidden></section>
    <section id="page-multi" hidden></section> <section id="page-calibration" hidden></section>
    <section id="page-smart" hidden></section>
  </main>
  <footer id="phonebar" hidden></footer>
</div><div id="layers"></div></body>       <!-- menus, popups, dialogs, tooltips -->
```

Canvas panels (toolbar, gizmo panels, legend, sliders, notifications) are HTML in `#overlay`, placed with the desktop's numbers. The desktop draws them with ImGui inside the canvas; HTML gives the same picture and can be read, focused and tested. Only what lies in the 3D scene (plate icons, handles, cube, tool marker) is drawn with three.js.

### 2.4 Interfaces

```js
// core/bus.js — events; payloads are plain data
on(name, fn) → off;  emit(name, data)
// 'job'       {what:['objects','config','plates','presets'], plates:[n]}   the engine's job changed and S is up to date
// 'selection' | 'plate' | 'tab' {from,to} | 'mode' | 'tool' {id} | 'theme' | 'prefs' {key} | 'printer'
// 'result' {plate} | 'progress' {plate,percent,text} | 'dirty'

// core/queue.js
change(name, action, { objects=true, config=true, undo=true, plates='current'|'all'|[n] }) → Promise<boolean>
// name = the desktop's undo name ("Move Object"); plates = whose result becomes stale. Rolls back on failure.
ask(name, args)                 // reading command in the same queue; never from inside an action

// core/actions-registry.js — everything a menu, button or key can start
define({ id:'edit.clone', label:()=>tr('Clone selected'), icon:'menu_copy', keys:{mac:'⌘K', other:'Ctrl+K'},
         when:'canvas'|'frame'|'preview'|'list', shown:()=>bool, enabled:()=>bool, checked:()=>bool,
         run:(ctx)=>…, limit:'N2' })      // limit: [no] item, run opens limits.show('N2')
run(id, ctx);  get(id)
// Not built yet: enabled returns false. An id used in a menu but not defined fails a unit test.

// ui/menu.js            openMenu(items, {x,y}|element) → Promise;  item = id | '-' | {label, items} | {id, ctx, label}
// ui/dialog.js          openDialog({title, body:Element, buttons, width, modal, onClose}) → handle
// dialogs/ask.js        ask({icon, title, text, buttons:['yes','no','cancel'], remember:'key'}) → 'yes'…
// ui/popup.js           popup(element, {below|right, gap, onClose})   closes on outside click, Esc
// ui/im.js              slider, drag, check, combo, tabs, iconButton, helpIcon(rows): controls of canvas panels

// canvas/notify.js      notify({id, level:'regular'|'info'|'important'|'warning'|'serious'|'error'|'progress',
//                               text, link:{text, run}, seconds, tab:'prepare'|'preview'|'both'});  dismiss(id)

// canvas/viewport.js — the only owner of the renderer
view.scene, view.camera, view.request()            // draw on demand
view.pick(x, y, {parts}) → {object, instance, volume, plate, icon, face, point, normal}
view.project(point) → [x, y, front];  view.plateOrigin(n);  view.thumbnail(plate, size) → {width,height,pixels}
view.layer(name) → THREE.Group                     // 'preview', 'gizmo', 'overlay': each owner fills its own group

// gizmos/gizmo.js — one object per tool
export default { id, icon, key, order, tooltip, inBar:()=>bool, enabled:(sel)=>bool, reason:()=>string,
  enter(ctx), leave(), panel(host), pointer(type, event, hit)→handled, wheel(e)→handled, key(e)→handled, draw(group) }

// settings/pages.js     mountPages(host, {tab:'print'|'filament'|'printer'|'plate'|'object'|'part'|'layer', target})
// settings/field.js     field({key, scope, index, target}) → Element;  commits through core
// core/slicing.js       slicePlate(n); sliceAll(); cancel(); result(n) → {summary, moves, gcode(), stale, seconds}
// pages/frame.js        framePage(host, 'homepage', {onMessage, lang}) → {send(obj), close()}
// pages/limits.js       show('N2');  text('N2') → {title, why, buttons}
// core/prefs.js         pref(key), setPref(key, value)   desktop key names, stored as vs.pref.<key>
```

### 2.5 Shared state: who writes what

| Slice of `S` | Written by | Content |
|---|---|---|
| `es, cfg, base, presets, objects, plates, plate` | `core/queue.js` (reread after a change) | mirror of the engine |
| `printer, printerReady, slot, installed` | `core/presets.js` | |
| `selected [{object, instance, volume?}]`, `selKind` | `canvas/input.js`, `objects/tree.js` through `select()` in `core/actions.js` | |
| `results {plate: …}, phase, progress, error` | `core/slicing.js` | replaces `result, previous, stale` |
| `tab, tool, scope 'global'\|'objects', mode, page{tab}` | `frame/tabs.js`, `canvas/gizmobar.js`, `sidebar/process.js`, `settings/pages.js` | |
| `preview {type, range, one, active, step, hidden, options, folded}` | `preview/` | |
| `project {name, dirty, handle, only 'gcode'}` | `core/files.js`, `core/history.js` | |
| `chat, proposal, aiBusy, aiMode` | `assistant/` | |

Until the end of stage 1 `S.result`, `S.stale` and `S.view` stay as getters over the new fields, because `window.verslicer.state` is what the tests read.

---

## 3. Tokens, widgets, data, engine commands

### 3.1 Tokens (`ui/tokens.css`, first file to be written)

Take 01 §7.3 as it is, and add what the canvas needs:

```css
:root{ --vs-legacy-teal:#009687;
  --vs-im-bg:#FFFFFF; --vs-im-text:#323A3D; --vs-im-line:#EDEDED; --vs-im-btn:#FFFFFF; --vs-im-hover:#EEEEEE;
  --vs-toolbar-bg:rgba(255,255,255,.8); --vs-tool-icon:#2B3436; --vs-tool-off:#C8C8C8; --vs-popup:#FAFAFA;
  --vs-canvas:#E7E7E7; --vs-canvas-bad:#C0310A; --vs-legend:rgba(26,26,26,.8); --vs-tip:rgba(26,26,26,.8);
  --vs-x:#FF3C5B; --vs-y:#64C818; --vs-z:#2F88E9;
  --vs-note-text:#333333; --vs-note-warn:#F59B16; --vs-note-error:#E14747;
  --vs-slider:#FFFFFF; --vs-slider-groove:#CECECE; }
/* dark */
{ --vs-im-bg:#2D2D31; --vs-im-text:rgba(255,255,255,.88); --vs-im-line:#3D3D45; --vs-im-btn:#3E3E45; --vs-im-hover:#49494E;
  --vs-toolbar-bg:#3C3C41; --vs-tool-icon:#B6B6B6; --vs-tool-off:#4C4C55; --vs-popup:#393C42;
  --vs-canvas:#54545A; --vs-note-text:#E0E0E0; --vs-slider:#414147; --vs-slider-groove:#2D2D31; }
```

- Dark mode: `<html data-theme>`, from `prefers-color-scheme`. The preference "Enable dark mode" is shown on Windows only (9.11).
- `--vs-drop-checked`: `#FFE0CC` light, `#3A3F43` dark (D2).
- `resources/web/include/global.css` has the same button types and styles; it is used inside the iframes, the page has its own classes with the same names (`ButtonStyleConfirm ButtonTypeChoice`).
- Fonts: D8. Sizes 10-16 px as `--vs-body-14` and `--vs-head-14`. Inputs on touch devices 16 px.
- Allowed additions to the desktop's look: a visible keyboard focus ring where the desktop shows none, `prefers-reduced-motion` for cube and blinking.

### 3.2 Icons

`build-data.mjs` writes `icons.json` (`name → svg text`) for the used names and their `_dark`, `_hover`, `_disabled`, `_focused` files; the 303 icons named in the specs are about 380 KB before compression. `icon(name, size)` returns an `<img>` with a data address (so ids inside SVG files cannot collide). In dark mode it uses `<name>_dark` when that file exists, else the text replacements of `BitmapCache.cpp:325-352` (01 §7.1). Canvas toolbar icons in the normal state are one colour: CSS mask with `--vs-tool-icon`; hover and pressed show the original.

### 3.3 Widgets (`ui/`), with the desktop's measures

| Class | Spec | Notes |
|---|---|---|
| `Button` 5 types x 4 styles | 01 §9.1 | real `<button>` |
| `TextInput`, `SpinInput`, `ComboBox`, `DropDown` | 01 §9.2-9.5, 02 §2 | `role=combobox/listbox`; the list also takes groups, submenus, icons, tooltips, disabled rows |
| `CheckBox`, `Radio`, `RadioGroup`, `SwitchButton`, `ModeSwitch`, `MultiSwitch` | 01 §9.6-9.10 | native input under the picture |
| `StaticBox`, `LabeledBox`, `StaticLine`, `TitleBar`, `TabCtrl`, `SideTabs`, `ProgressBar` | 01 §9.11, 02 §3, 03 §3, 07 §4.1 | |
| `Menu`, `Popup`, `Tooltip` | 04 §3.1, §10.3 | tooltip dark, 500 ms on the toolbar, native delay elsewhere |
| `Dialog`, `DialogButtons`, `MessageDialog` | 01 §9.12-9.13 | focus trap, Esc, stack; `inert` behind |
| `Tree`, `Grid` | 06 §3-4, §12 | used by object list, compare, unsaved, zip, placeholders |
| `im.*` | 04 §5.1-5.2 | slider + number, section view row, help icon, tool icon button |
| `ColorField` | 06 §3, 02 §6.2 | number, stripes, gradient, white border rule |

`web/widgets.html` (built only for tests) shows every widget in every state, light and dark; it is the first thing to review by eye next to the program.

### 3.4 Data the build adds

| File | From |
|---|---|
| `icons.json`, `beds/*.png`, plate strips `bbl_bed_*`, `orca_bed_*` | `resources/images` |
| `beds.json` + bed models, `hotend.stl` files | `resources/profiles/*`, `resources/printers/*.json` |
| `wizard.json` | the object of 07 §8.5, from profiles |
| `pages/homepage, guide/{1,21,22,23,24}, include, data, image, flush, orca, dialog/PresetBundleDialog` | `resources/web`, unchanged except one added line that loads `shim.js` first; without `swiper` demos and `test.js` |
| `calib/`, `handy/`, `tips.json`, `filament-colors.json`, `fonts/` | `resources/…`, fetched on demand |
| `ko.json` | all GUI source files; keep `msgctxt` (key `Camera\u0004Left`); show English where the catalogue has none, as the desktop does |

A unit test compares `spec/settings.json` with the pages the script reads from `Tab.cpp`, so a new desktop setting is noticed.

### 3.5 Results of several plates without new engine work

After each slice the page already holds the summary and the toolpath arrays. `core/slicing.js` keeps them per plate, stores the G-code text (and, for Bambu printers, the finished `.gcode.3mf`) in the origin's file storage, and marks a plate stale only when a change names it. So "Slice all", switching plates, the plate list and the statistics need no change in the engine; only a file with **several** sliced plates does (E3). Arrays of plates not on show are dropped above a memory limit and rebuilt with `load_gcode` when needed.

### 3.6 Engine commands

All libslic3r parts exist and are compiled unless noted.

| # | Commands | Base | St. |
|---|---|---|---|
| E1 | `snapshot {name, scope:'all'\|'model'}` (default `all`, so today's tests stay), `history` → names; tool stack `begin_tool`, `end_tool {name}`; selection stored as opaque JSON | `Snapshot` in `engine.cpp:85` | 3 |
| E2 | `toolpaths`: separate `feedrate`, `actual_feedrate`, `acceleration`, `jerk`, `pressure_advance`, `cp_color_id`; summary per filament `model, support, flush, tower`; `total_extruder_changes`; warnings as data with object ids and heights | `GCodeProcessor.hpp:170-204` | 3 |
| E3 | `export_3mf {plates:[…], gcode:true}` from light per-plate records + G-code files; `generic:true`; `load_gcode {path}` and sliced 3MF | `bbs_3mf`, `GCodeProcessor::process_file` | 3 |
| E4 | `plate_config {plate, values?}`, `plate_gcode {plate, items?}`, `duplicate_plate`, `move_plate`, `lock_plate`, `remove_plate {keep_objects}` (also corrects the current plate, 08 §11.5), `prime_tower {plate, x?, y?}` | `m_plate_own`, `place_prime_tower` | 3 |
| E5 | `clone {items, count}`, `copy`, `paste`, `fill_bed`, `instances_to_objects`, `assemble`, `add_part_file {object, type, path}`, `load_file {single_object}` | `Model`, `ModelObject::merge` | 3; assemble 5 |
| E6 | `remove_filament {slot, into?}` with paint, tool changes, support filament, flush matrix | `Plater.cpp:16813-16867` | 3 |
| E7 | `arrange {all_plates, multi_material, align_y, avoid_region, locked}` | `Arrange.hpp` | 3 |
| E8 | filament map get/set per plate and mode; `statistics_by_extruder`; AMS counts | `m_result`, `Print::get_filament_maps` | 6 |
| E9 | height ranges get/set/options; `layer_profile` get/set/adaptive/smooth | `layer_config_ranges`, `Slicing.hpp:153` | 5 |
| E10 | `objects`: `open_edges`, `repaired`, `splittable`, `is_text`, `is_svg`, `is_cut`, `is_connector` per part, `auto_drop`, `sinking`, `variable_height`, `locked`; `reorder`; `transform {auto_drop}` | `ModelObject`, `ModelInstance` | 3 |
| E11 | cut: lower part, flip, to parts, connectors, dovetail, contours, keep paint, cut links; `boolean`; `subdivide`; `convert_units`; `replace_mesh`; `repair {volume}`; `simplify {error, volume, preview}`; paint `triangle, height, gap, remap, edges`; `brim_ears`; clearance polygons; assembly positions | `CutUtils`, `MeshBoolean`, `TriangleSelector` | 5; assembly 6 |
| E12 | `export_mesh {items, format:'stl'\|'drc', bits}` with negative parts subtracted; `load_file` answer: kind, version, unknown keys, replaced values, changed G-code, zero-volume count; OBJ colours | `Format/DRC.hpp`, `ObjColorUtils.cpp` (**put back into the build**) | 3; colours 6 |
| E13 | `presets` fields `filament_id, default_filament_colour, description, inherits, project`; `preset_values {scope,name}`; `save_preset {in_project, detach}`; `import_presets {paths}`; `create_printer`, `create_filament`; `set_extruders`; `flush_defaults`, auto switch; several colours; up to 64 filaments; `definitions.mode` = developer; bed files | `PresetBundle.hpp:207,421`, `CreatePresetsDialog.cpp` | 1 (fields), 4, 5 |
| E14 | `emboss_text`, `emboss_svg` create/update, warnings, style in the 3MF | `Emboss.hpp`, nanosvg | 6 |
| E15 | `features {object}` for vertex, edge, circle, plane; `measure {a,b}` | `Measure.hpp:119` | 6 |
| E16 | `slice {calib:{…}}` → `Print::set_calib_params`; PA pattern G-codes | `calib.cpp`, `Print.cpp:418` | 7 |
| E17 | `smart_plan {plate}` → mesh, score, headline, insights, changes; `smart_report` | `libslic3r/BambuSmartPrint/*` | 7 |

`engine.cpp` is one class in one file today. Splitting it (1a) is what lets three people add commands at the same time.

---

## 4. Stages

Every stage ends with: `npm test`, `test:engine`, `e2e` green; screenshots light and dark next to the program's; nothing that worked before is missing (section 5); published from `main`.

### Stage 1. Prepare and Preview look and work like the program

**1a, groundwork, no visible change.** Old page still runs and the ten old e2e scenarios still pass.
- `spec/` copied; `core/` cut out of `app.js` along the table in 08 §9.3; stubs for every file; registries; `job.hpp` split; `sw.js` fix; i18n and icons in the build script; recursive i18n test; workflow paths.
- `ui/tokens.css`, all widgets, `widgets.html`.

**1b, the new shell**, on a branch until complete, then merged at once: two layouts side by side would help nobody.
- C: top bar, all menus (later items disabled), tabs, slice and print buttons, shortcuts, splash, phone frame.
- D: printer, nozzle, plate, filament blocks, process bar. E: preset row, six process pages with rules, search, save, unsaved-changes dialog.
- G: viewport with all plates, toolbar, cube, corner buttons, input, labels, notifications. H: Move, Rotate, Scale, Lay on face, plane cut, four painting tools.
- I: legend with the types that need no engine work, two-thumb layer slider, one-layer mode, moves slider, marker, position window, G-code window, plate list.
- K: today's assistant in the new pane. A: restore question, new/open/save, desktop messages.
- Device, Multi-device and Calibration tabs show their page with the explanation of section 6; Home shows New, Open, Recent as plain HTML until stage 4.
- Material and Printer settings open as windows with today's fields, so nothing is lost before stage 2.

Done when: a visitor who knows the program finds printer, filament, plate, process, slice, preview and export without help; e2e scenarios of section 8 rewritten; phone scenario passes at 360, 390, 412 px.

### Stage 2. Objects and complete settings
Global/Objects switch, object tree, search, context menus, object/part pages, object table, simplify, Material and Printer settings windows, G-code editor, flushing volumes, all questions of 03 §10, import checks, zip, drop-project dialog, two-nozzle block. Everything [web]. The old settings drawer and objects drawer are deleted here.

### Stage 3. Plates, results, project (engine E1-E7, E10, E12)
Slice all, statistics, all export entries, plate settings, lock, order, duplicate, draggable prime tower, pause/colour change/custom G-code on the layer slider, remaining view types, clipboard, clone, delete/merge filament, arrange options, undo as on the desktop (D5), G-code files in Preview, 3MF messages.

### Stage 4. Pages (can run at the same time as stage 3; no shared files)
Home and wizard from the desktop's HTML, installed printers and filaments, Preferences with all rows, recent files, About, updates, tips, Device/Multi-device/Calibration tabs in their final form, Preset Bundle, export/import of presets, create printer/filament, compare, bed shape, ramming, dock right/floating.

### Stage 5. Editing tools (E9, E11)
Variable layer height, height ranges, full cut, boolean, assemble, subdivision, units, replace, repair per part, remaining painting tools, brim ears, simplify by error, multi-colour filaments, 64 slots, by-object clearance.

### Stage 6. Text, SVG, measuring, assembly (E8, E14, E15)
Text and SVG tools, Measure, Assemble, assembly view, OBJ colours, filament grouping for two nozzles.

### Stage 7. Calibration and Smart Print (E16, E17)
Flow ratio first (no engine work), then the other tests; Smart Print page, dialogs, history, privacy; assistant review, notice, "Explain with AI", undo of AI changes. Until then the assistant works as in stage 1.

### Stage 8. Closing check
Walk through sections 1.1-1.10 row by row with the program open; every row gets "same", "differs because …" or an issue. README table "Differences from the Mac app" rewritten to section 6. Old `view.js`, `app.js`, `TEXT` leftovers and getters removed. Sizes, start time and memory compared with today.

### Order inside stage 1
B first (tokens, widgets) and A at the same time (core, registries). C, D, E, G, H, I start when the stubs and `ui/` exist; they meet only in `S`, the bus and the registry. Engine work in stage 1 is only the split and the three `presets` fields.

---

## 5. Where today's web features go

Nothing may disappear without a line here.

| Today | From stage 1 on |
|---|---|
| Sentence with clickable words | removed; printer, filament, plate, process, support and brim are in the sidebar at the desktop's places |
| Purpose choices | in the assistant ("장식용으로 뽑을 거야"), as on the desktop, which has the same profiles only there; Smart Print later |
| Weak spots with pins and fix buttons | search keeps running for the assistant; warnings as notifications; stage 7 "Model insights". Pins go; the overhang view replaces the red paint |
| Settings by symptom ("거미줄") | assistant; the search box follows the desktop |
| "Only changed" filter | orange labels and tab names, unsaved-changes table |
| Request field, review card, voice, Claude key | assistant pane |
| Sample Benchy | "Add Handy models" ▸ "3DBenchy" (stage 1: in the canvas menu that opens on empty space) |
| Pick up where you left off | restore question (row 140) and Recent files |
| "How did it come out?" | Smart Print "Print result" (stage 7); in stage 1 the same question as a notification |
| Lessons per printer | kept in storage, shown under "What VerSlicer learned…" |
| Error card with fix buttons | error notification with links ("Jump to", and the fix as link) |
| Copy a settings link | leaves the menu, the desktop has none; **links already sent keep working** (`?model=`, `#job=`, `?lang=`) |
| Theme and language buttons | system theme; Preferences ▸ Language |
| Get the Mac app, source code | About dialog and the pages of section 6 |
| Several printers with pictures and search | wizard page 24 (stage 4); until then the printer list has a search field on top |
| Old shortcuts (C+K settings, C+E export, C+D duplicate, 1/2, `/`) | replaced by the desktop's; a one-time notice says so |

---

## 6. What stands in place of the impossible

Principle: **the item stays at its place with its name and icon.** A desktop item that is greyed there is greyed here. An item that would work on the desktop but cannot work in a browser is clickable and opens a dialog: title = the item's name, one sentence why, then the nearest way that works. `pages/limits.js` holds all texts; no other file words them.

| # | Items | Why | Shown instead |
|---|---|---|---|
| N1 | Minimise, close, quit, window position, Dock menu, own text in the close warning | the browser owns its window | the buttons are left out (on macOS they are not the program's own either) |
| N2 | Device tab (Bambu), Multi-device tab, Print plate, Print all, Send, Send all, Send to Multi-device, Smart Print sending | printers speak MQTT and FTP on the home network with their own certificates; a page has no such connections | **Device tab**: the program's page in its "No printer" state (side tabs Status, Storage, Firmware, Assistant(HMS); header "No printer"), and over the camera area a card, texts below. **Print buttons**: same dialog, first button saves the sliced file |
| N3 | Print to OctoPrint, Klipper and others; their web page in the Device tab; upload queue (C+J) | plain-http addresses in the home network are refused from an https page, most hosts refuse foreign pages and frames | "Printer Connection" page of the program; if the preset has an address, a button that opens it in a new tab |
| N4 | Bambu Lab sign-in, cloud presets, cloud bundles, login region, stealth mode, network plug-in | needs the program's native plug-in | menu entry with dialog; the Bambu section on Home is hidden the way the page itself supports (`providers:["orca"]`); wizard pages 11, 4orca, 5 are skipped |
| N5 | Printer sync, AMS sync, AI printer control, "Scan Bambu printers" | reads the connected printer | button shows the program's own state "not connected" with the program's message, without the "Device Page" button |
| N6 | Show Configuration Folder, Open Containing Folder, Open Folder. | no file manager access | first: dialog offering to download all own presets and settings as one file; the other two are left out |
| N7 | Open Network Test | no DNS, ping or foreign answers | dialog |
| N8 | C+N, C+T, C+W, Ctrl+Tab, C+1…8, ⌘M | kept by the browser | works when VerSlicer is installed as an app; the shortcuts page says so at its foot; views through menu and cube |
| N9 | 3Dconnexion mouse and its settings window | native driver | no window; its row in the shortcuts page is left out |
| N10 | Post-processing scripts | cannot start programs | field stays editable; note under it that scripts run only in the program |
| N11 | Reload from disk, Reload All, Reload SVG | a page cannot read a path again | Chrome and Edge: file handle kept from opening, one permission question. Others: "Please select a file", as the program does for a missing file |
| N12 | USD, ABC | converted by macOS | left out of the filter; dropped file: the program's "Unknown file format." text |
| N13 | Preferences rows: single instance, downloads folder, Bambu Connect updates, all of Online except built-in presets, Associate, Skip AMS check, Allow Abnormal Storage, Reload plug-in | see N1-N5 | rows visible, disabled, tooltip with the reason; tab Associate only on Windows, as in the program |
| N14 | Calibration tab: Manual, Auto-Calibration, Manage Result | the printer runs them | start pages complete; buttons open a dialog that leads to the Calibration **menu**, whose tests work here |
| N15 | Connect ChatGPT | sign-in returns to an address on the computer that only the program can listen to | "Connect" with the visitor's own Claude key; without it the built-in rules |
| N16 | MakerWorld search and download | the site does not allow foreign pages | assistant answers with the link; drop the downloaded file here |
| N17 | "Print with Bambu Connect" | needs the file's path on the disk | saves the `.gcode.3mf` and shows the steps, as today |

**Texts** (others follow the same pattern):

| Key | English | Korean |
|---|---|---|
| N2 title | Your browser can't reach the printer | 브라우저에서는 프린터에 연결할 수 없습니다 |
| N2 text | A web page isn't allowed to talk to printers on your home network, so status, camera and direct printing work only in the VerSlicer app for Mac. You can still print this job: | 웹 페이지는 집 안 네트워크의 프린터와 통신할 수 없습니다. 상태 보기, 카메라, 바로 출력은 Mac용 VerSlicer에서만 됩니다. 이 작업은 다음 방법으로 출력할 수 있습니다. |
| N2 steps | 1. Save the sliced file. 2. Open Bambu Connect and drop the file on it, or copy the file to the printer's memory card. | 1. 슬라이스한 파일을 저장하세요. 2. Bambu Connect를 열고 파일을 끌어다 놓거나, 파일을 프린터의 메모리 카드에 복사하세요. |
| N2 buttons | Export plate sliced file · Get the Mac app | 플레이트 슬라이스 파일 내보내기 · Mac 앱 받기 |
| N3 | This printer is controlled through its own web page. VerSlicer can't show that page inside a browser tab. | 이 프린터는 자체 웹 페이지로 조작합니다. 브라우저 안에서는 VerSlicer가 그 페이지를 보여 줄 수 없습니다. |
| N3 button | Open printer page | 프린터 페이지 열기 |
| N4 | Signing in to Bambu Lab works only in the VerSlicer app for Mac. Slicing and exporting work here without an account. | Bambu Lab 로그인은 Mac용 VerSlicer에서만 됩니다. 슬라이스와 내보내기는 계정 없이 여기서 할 수 있습니다. |
| N6 | A web page can't open folders. You can save your presets and settings as one file. | 웹 페이지는 폴더를 열 수 없습니다. 사전 설정과 환경 설정을 파일 하나로 저장할 수 있습니다. |
| N10 | Scripts run only in the VerSlicer app for Mac. They are saved with the preset. | 스크립트는 Mac용 VerSlicer에서만 실행됩니다. 입력한 내용은 사전 설정에 저장됩니다. |
| N14 | This calibration runs on a connected printer. The tests in the Calibration menu work here: slice one, print it, and enter the best value. | 이 보정은 연결된 프린터에서 실행됩니다. 교정 메뉴의 테스트는 여기서도 됩니다. 슬라이스해서 출력한 뒤 가장 좋은 값을 입력하세요. |

"Export plate sliced file" is disabled in the card until the plate is sliced; then the card offers "Slice plate" instead.

---

## 7. Phones

The desktop has no phone layout; its smallest window is 760 x 490. Rule: **below 760 px width or 490 px height the phone frame is used** (today 720), above it the desktop layout, on tablets with the sidebar folded at first when the width is under 1024. Same parts, same names, same order; only their containers change. One file, `frame/phone.js`, plus `styles/phone.css`.

| Part | On a phone |
|---|---|
| Top bar | the `BBLTopbar` form, 44 px high: File, drop-down, Undo, Redo, title. Save and Calibration are in the menus |
| Tab strip | Home, Prepare, Preview, Device…: icons 44 px, the selected one with its label (the desktop's own folding rule) |
| Slice and Print buttons | fixed bar at the bottom, 48 px high, with safe-area margin; chevron lists open upwards |
| Sidebar | the bar's left button (icon `process`, name of the printer) opens it as a full-height sheet; printer, filament and process keep their order; combos open as bottom sheets with a search field when longer than 12 rows |
| Settings pages | page tabs scroll sideways (the desktop hides tabs on the left; on touch scrolling is the equivalent); field below label under 400 px |
| 3D view | everything between tabs and bottom bar; toolbar and gizmo bar are one strip that scrolls sideways, icons 44 px |
| Gizmo panels, Arrange, legend | bottom sheet, half height, 3D view stays visible; legend starts folded to its bar |
| Layer slider | right edge, 44 px touch width; moves slider above the bottom bar |
| Position and G-code window | folded; G-code window as a sheet |
| Plate list | row along the top of the view |
| Corner buttons, cube | cube 96 px, buttons 44 px |
| Context menus | long press (500 ms) instead of right click, also on the layer slider's thumb; as bottom sheet. Every entry is also reachable from the object list's "⋯" button |
| Object list | in the sidebar sheet, scope "Objects"; row height 44, columns: name, printable, filament, ⋯ |
| Dialogs | full width, buttons at the bottom; 750 x 600 windows fill the screen |
| Iframe pages | own stylesheet added by the shim: Home tiles 2 per row, left column hidden; wizard one column, filament columns one after the other |
| Touch | one finger orbits, on a selected object moves it; two fingers pan and zoom; while painting one finger paints and two move the view (as today). Inputs 16 px so that iOS does not zoom in |
| Not offered | selection rectangle, hover panels (their content opens on tap), wheel actions (sliders do the same) |

While a sheet is open the rest is `inert`, as today. Landscape phones: sidebar sheet at the left half, view at the right.

---

## 8. Tests

### 8.1 e2e: the ten scenarios

All are rewritten at the clicks, none loses its point. First the helpers (`choose, add, pick, tell, slice, idle, calm, kept, look`), then the scenarios. `window.verslicer = {state, engine, stage}` stays; `stage.project/select/camera/orbit` stay on the new viewport. `idle()` must no longer wait for `S.spots` alone, because the weak-spot search stops being part of every change in stage 7: wait for `S.idle`, set by `core/queue.js`.

Selectors: use action ids and roles instead of layout: `[data-action="slice.plate"]`, `[data-key="layer_height"]`, `getByRole('tab', {name})`. Then a later change of place does not break a test.

| Scenario | Changes | New meaning or value |
|---|---|---|
| `first` | printer from the combo; Benchy from Handy models; purpose through the assistant; three exports from menu and Print button; layer slider with two thumbs | "undo restores the purpose" becomes "Undo last AI change restores it" from stage 3 on (D5) |
| `experts` | search in preset row (by name; symptom search is asserted through the assistant); "all eight groups" → six process pages + two windows; scale, rotate, cut, paint through gizmo panels; plates by icon | own preset saved with the name-check dialog |
| `cancel` | cancel on the progress notification; "too large: one press" → link in the error notification or the import question "Object too large" | |
| `jobs` | unsaved filament changes → "Transfer or discard changes"; two plates visible together | "undo of a printer change" → from stage 3: undo leaves the printer alone, model still fits; page and engine agree |
| `words` | runs in the assistant pane; shared links, inches question ("Object too small") | widths 8 sizes: assistant and print buttons never covered |
| `projects` | "Open as project / Import geometry only" | |
| `release` | + an iframe page opened before going offline must not replace the start page (0.2.1) | new assertion |
| `again` | typing from field to field in the new pages; Korean input source with the desktop's keys | |
| `third` | "switches follow undo" → "switches follow reset"; G-code through the editor dialog; "a failed plate does not spoil the others" now with the plate list | |
| `phone` | new frame, 360 / 390 / 412 px and landscape; pinch and one-finger paint stay; long press opens the menu | |

**New scenarios**: `menus` (every menu entry exists in the desktop's order, enabled states, no undefined action), `settings` (modes, 20 show/enable rules, 6 questions, reset arrows), `objects` (tree, rename, multi-select, filament, table), `preview` (view types, one-layer mode, G-code window, plate list, Slice all), `pages` (home, wizard, preferences, about, every N-dialog), `gizmos` (each tool once with undo), `calibration` (stage 7: each test slices and its G-code contains the changing command), `dark` (screenshots of the main pages). "No request leaves the site" stays and covers the iframes.

### 8.2 Unit tests

| File | Fate |
|---|---|
| `toolpaths.test`, `understand.test`, `ai.test` | stay |
| `words.test` | the test "sentence words read the settings" goes with the sentence; the other four stay |
| `i18n.test` | recursive; "> 100" replaced by "every used key exists, no unused key"; new: every `tr()` text exists in a desktop source file |
| new | `config-rules` (table of cases from 03 §9), `config-checks`, `actions` (ids in menus are defined, no two actions share a key in one place), `settings-spec` (3.4), `presets` (order and groups of lists), `slicing-results` (stale marks per plate), `zip` |

### 8.3 Engine tests

`engine.mjs`, `towers.mjs`, `regressions.mjs` (31 cases) and `vendors.mjs` **all stay unchanged**. New commands are additions, and old ones keep their defaults: `snapshot` without `scope` still stores presets (`regressions.mjs:373-377` relies on it), `remove_plate` without `keep_objects` still deletes, `duplicate` still makes instances. No test uses `remove_plate` today; add one for the wrong current plate. `layout.json` is read by the engine test: keep producing it until the test reads `spec/settings.json`. Each E-command brings one test in `test/commands/`, one file per `cmd_*.cpp`.

### 8.4 Looking at it

The page is compared with the program by eye: per stage a set of screenshots of page and program at 1200 x 800, light and dark, Korean and English. The program's pictures have to be taken on a Mac; this environment cannot run it.

---

## 9. Contradictions between the specs, checked in the code

| # | Specs say | Code | Valid |
|---|---|---|---|
| 1 | Colour of changed settings: `#FD6F28` (06 §1) / `#F1754E` (01, 02, 03) | `GUI_App.cpp:3861` `#F1754E` in both modes; `#FD6F28` is returned only by another function (`GUI_App.cpp:3855`) | **`#F1754E`** |
| 2 | C+F focuses the settings search (01 §4.1, 07 §12) / the object search (02 §9.7, 03 §13) | `MainFrame.cpp:734` calls `Sidebar::can_search()`; `Sidebar::priv::can_search` (`Plater.cpp:781`) focuses the object search box; the settings call is commented out (`Field.cpp:242`) | **object search**, only in Objects scope |
| 3 | Delete preset: No is the default (02 §10.4) / Yes (03 §11.5) | `wxNO_DEFAULT` is passed (`Tab.cpp:6850`) but `MsgDialog` never reads it | **Yes** is highlighted |
| 4 | Two reset arrows, saved and system (08 §10.1) / one (03 §6) | `#define DISABLE_UNDO_SYS` in `Tab.cpp:85` and `OG_CustomCtrl.cpp:24` | **one** |
| 5 | Teal `#009688` (04) / `#009687` (05) | `ImVec4(0, 0.59, 0.53, 1)` = 0, 150, 135 | **`#009687`** on the canvas; `#009688` only in the Multi-device tables |
| 6 | Missing recent file is removed (06 §17.1, 07 §3.1) / stays (01 §10.3) | the box has only OK, removal needs `wxID_YES` (`MainFrame.cpp:4381-4404`) | **stays**; remove it on the web, since that was meant |
| 7 | Delete all asks "All objects will be removed, continue?" (04 §7) / asks nothing (06 §13.6) | `EVT_GLTOOLBAR_DELETE_ALL` → `delete_all_objects_from_model`, no question; `reset_with_confirm` is commented out (`Plater.cpp:5293-5294`) | **no question** |
| 8 | Smart Print is on by default, so Print plate is enabled without slicing (01 §6.5) / off (07 §9.1) | `AppConfig.cpp:463-464` sets it false | **off**: Print plate needs a sliced plate on a new installation |
| 9 | Smart Print is a visible tab, Multi-device only when switched on, a Project tab exists (08 §10) / hidden, on, none (01, 07) | `SlicePilotSimpleLayout.cpp:83-85`; `AppConfig.cpp:267-268`; no `ProjectPanel` in `MainFrame.cpp` | **01 and 07** |
| 10 | Text tool: key T (04 §4) / C+T (06 §18, `GLGizmoEmboss.cpp:727`) | shortcut value 20, compared with key − 64 or − 96 (`GLGizmosManager.cpp:512`) | **plain T**, also with nothing selected |
| 11 | Linux: dark mode is a preference (01 §7.1) / follows the system (07 §0.1) | set from the system at start (`GUI_App.cpp:2965-2968`); the preference exists only under `_WIN32` (`Preferences.cpp:1399`) | **follows the system** except on Windows |
| 12 | Notification shortened above 2 lines, at least 2 lines high (07 §13.1) / above 6, at least 3 (04 §13.1) | `NotificationManager.cpp:604-618`: up to 6 lines are shown in full, height max(lines, 2) + 1 | **04** |
| 13 | "Show stealth mode" button when `silent_mode` is on (05 §2.7) / the option never survives reading a preset (03 §9.7) | `PrintConfig.cpp:8039` ignores it, default false | the button **never appears**; do not build |
| 14 | Clone is [web] with `duplicate` (01 §3.5, 04 §11.6) / needs the engine (06 §13.7) | `Selection::clone` copies and pastes independent objects (`Selection.cpp:517`) | **[engine]** E5 |
| 15 | Layer Time needs the engine (08 §10.2) / [web] (05) | `toolpaths` sends time per move (`engine.cpp:211, 220`) | **[web]**: sum per layer |
| 16 | Prime tower can be moved with `set_options` (04 §10.5) / always automatic (08 §2.6) | `place_prime_tower` sets the position at every slice (`engine.cpp:1210-1298`) | **[engine]** E4 |
| 17 | Calibration needs new commands throughout (01, 08) / Flow ratio does not (07 §6.4.4) | loading, scaling, settings only, no `Calib_Params` | **07** |
| 18 | File ▸ Export Preset Bundle uses `ExportPresetDialog` HTML (07 §16) | `MainFrame::export_config` opens the native `ExportConfigsDialog` (`MainFrame.cpp:3827`); the HTML one opens only from the Preset Bundle dialog (`PresetBundleDialog.cpp:334`) | see 10.1, 10.2 |
| 19 | Export of presets [web] (01) / [engine] (08) | the page holds own presets as files | **[web]** |
| 20 | Search entries `page : group : setting` (02 §9.6) / `Group : Label`, page only if ambiguous (03 §12) | `Search.cpp:208` | **03** |
| 21 | Mode is kept as `user_mode` (02 §9.3) / reset to Advanced at each start (01 §0.3) | `SlicePilotSimpleLayout.cpp:95-99` saves Advanced after start | **reset at start** |
| 22 | Undo steps have names shown in a list (06 §16, 08 §7.2) / no undo tooltips (01 §2.2) | no undo/redo toolbar on the canvas in this fork | names are **not visible**; keep them for later, low priority |
| 23 | Clone key in the list on macOS C+M (06 §6.1) / C+K (01, 04) | both are registered, but the main window takes ⌘M first and minimises (`MainFrame.cpp:697-700`) | **C+K** everywhere |
| 24 | Check for Updates [no] (01) / [web] (07) | an open tab can run an older version until it is reloaded (`sw.js`) | **[web]**, compare with the published version |
| 25 | Smart Print analysis: [engine] (01) / [web] (07 §2.3) | the rules need plate metrics that no command returns | **[engine]** E17 |
| 26 | "14 expert settings" for process (08) / 14 expert + 10 developer over all pages (03) | the engine folds developer into expert | use the JSON of 03 |

Not contradictions although they look like it: plate list 100 (picture) and 110 (button) px; switch height "+6 then +2" and "+8"; plate deletion keeps objects on the desktop and deletes them on the web (E4).

---

## 10. Dialogs no spec describes

Read from the source while planning; enough to build them, texts come through `tr()`.

**10.1 Export Preset Bundle** / 프리셋 번들 내보내기 (`CreatePresetsDialog.cpp:3535-4400`). About 600 x 600, top line. "Presets" with five radio rows: "Printer config bundle(.orca_printer)", "Filament bundle(.orca_filament)", "Printer presets(.zip)", "Filament presets(.zip)", "Process presets(.zip)"; the first two with an explaining second line. Below: "Please select a type you want to export", which changes with the choice (:3867-3905), and a list of names with check boxes in three columns, at most 660 x 400, scrolling. OK, Cancel. Nothing ticked: "Please select at least one printer or filament." Result box "Export successful" or the failure texts of :3618-3630. The page writes one download instead of asking for a folder.

**10.2 Preset Bundle** / 프리셋 번들 (`PresetBundleDialog.cpp`, `resources/web/dialog/PresetBundleDialog`). 820 x 660. "Refresh"; upper table Name, Type, Version, Update; lower table Name, Type of the selected bundle; "Export Presets" (hidden until allowed), "Close". Context menu "Open folder in explorer" (N6), "Delete bundle", "Unsubscribe bundle" (cloud, N4). Messages: `request_bundles`, `refresh_bundles`, `update_bundle`, `top_row_menu_action`, `export_page`, `close_page`. In the browser only bundles imported from files appear.

**10.3 Create dialogs** (`CreatePresetsDialog.cpp`)
- **Create Printer/Nozzle** (:1573-2980). Two steps with `step_1`, `step_2_ready` (20 px) and a 50 px line: "Create Printer" – "Import Preset". Step 1: "Create Type" (Create Printer / Create Nozzle for Existing Printer); "Printer": vendor and model lists 200 x 24, check box "Can't find my printer model" with two text fields; "Nozzle Diameter" with "Can't find my nozzle diameter"; "Bed Shape" Rectangle; "Printable Space" X, Y 200 mm; "Origin" X, Y 0; "Hot Bed STL", "Hot Bed SVG" with "Load..."; "Max Print Height" 200. Step 2: "Printer Preset" (vendor 150, model 280), "Presets" (Create from Template / Create Based on Current Printer), check lists "Filament Preset Template" and "Process Preset Template" with "Select All" / "Deselect All"; "Create". Checks and messages :3313-3410, :2758-2910. Success: "Printer Created" – "Please go to printer settings to edit your presets", button "Printer Setting".
- **Create Filament** (:657-1210), 600 x 480: "Vendor" (list or "Can't find vendor I want"), "Type", "Serial" ("e.g. Basic, Matte, Silk, Marble"); "Filament Preset": Create Based on Current Filament / Copy Current Filament Preset; list "We could create the filament presets for your following printer:". Vendor names: list at :43.
- **Edit Filament** (:4408-4815): basic information, tree of presets per printer with "Edit Preset", "Delete Preset", "+ Add Preset"; deleting the last one removes the filament. **Add Preset** (:4816-4990): printer, "Copy preset from filament".

**10.4 Slicing progress notification** (`SlicingProgressNotification.cpp:195-480`). Same width as other notifications, padding 15, no border. Upper part 58 px + 15 px per extra line: status text; bar 4 px high, `#D9D9D9` with `#FF8F4A`; below it `42%`; at the right a 38 px cancel button. Then a 1 px line `#EEEEEE` and the daily tip, 125 px high. Finished: 38 px check icon and bold "Slice ok." with a close button; cancelled: bold "Slicing Canceled". After a cancel the web engine restarts, which takes a moment: keep the notification with "Slicing Canceled" until it is ready again.

**10.5 Filament grouping** (`FilamentMapDialog.cpp`, `FilamentMapPanel.cpp`). 580 wide. Capsules "Auto", "Custom", and in plate settings "Same as Global". Auto: two cards Filament-Saving Mode, Convenience Mode ("(Sync with printer)", disabled). Custom: "We will slice according to this grouping method:", boxes "Left Nozzle" and "Right Nozzle" 260 wide with draggable filaments, a swap button between them, "Tip: You can drag the filaments to reassign them to different nozzles.". Check box "Don't remind me again"; OK, Cancel.

Not looked at in detail by anyone, because they need a connected printer: send dialogs (`SelectMachine.cpp`, `SendToPrinter.cpp`), AMS material dialogs, firmware pages beyond their empty state.
