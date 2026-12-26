# VerSlicer on the web

The slicing engine of the desktop app (`src/libslic3r`) compiled to WebAssembly, with a page around it. Everything runs in the visitor's browser: there is no server, no account and no upload. The site is static and is served from GitHub Pages.

## How it fits together

| Part | Where | What it does |
| --- | --- | --- |
| Engine | `engine/` | Compiles `src/libslic3r` with Emscripten. Takes the source list from `src/libslic3r/CMakeLists.txt`, so both apps build the same engine. |
| Command layer | `engine/src/engine.cpp` | `call(name, json)` for presets, models, slicing, files, undo. |
| Page data | `scripts/build-data.mjs` | Reads the settings layout from `Tab.cpp` and `spec/`, the words from the desktop's Korean and English catalogues, icons from `resources/images`, printers from `resources/profiles`. `node scripts/build-data.mjs icons words` makes only these parts. |
| Core | `src/core/` | The job without the page: `queue.js` (every change, one after the other, undoable), `bus.js` (events), `actions-registry.js` and `commands.js` (everything a menu or key can start), presets, files, slicing, session. No DOM; only this folder talks to the engine. |
| Page | `index.html`, `src/main.js` | The desktop program's window. `main.js` has the order of the start and says who fills which part. |
| Its parts | `src/frame/` `sidebar/` `settings/` `objects/` `canvas/` `gizmos/` `preview/` `dialogs/` `pages/` `assistant/` | Title bar, menus and tabs; printer, filaments, process; settings pages; object list and context menus; 3D view; tools; G-code preview; dialogs; Home, Device, Calibration, Preferences; the assistant. |
| Widgets | `src/ui/` | Buttons, lists, menus, dialogs, tree, with the program's measures. `node test/widgets.mjs serve` shows all of them. |
| Look | `src/styles/`, `src/ui/tokens.css` | One stylesheet per folder; colours, sizes and fonts only in `tokens.css`. |
| Shared logic | `src/` | `toolpaths.js` layers of the G-code, `settings.js` names and search of the settings, `understand.js` built-in Korean/English requests, `ai.js` optional connection with the visitor's own API key. |

The page copies the desktop program: its places, wording and behaviour are written down in `spec/` (`PLAN.md`, `BUILD-NOTES.md`, `REVIEW.md`). What a browser cannot do stands at its place and explains itself (`src/pages/limits.js`); what is still to come is greyed.

Engine and page data are generated and not committed.

## Build

You need Node 22, CMake, Ninja and [Emscripten](https://emscripten.org) 4.0.15.

```bash
source <emsdk>/emsdk_env.sh
web/engine/build.sh          # third-party libraries, then the engine; the first run takes a while
cd web && npm ci
npm run data
npm run dev                  # or: npm run build, output in web/dist
```

## Test

```bash
npm test                     # everything without a browser: rules, lists, core with a small stand-in engine, names and texts
npm run test:engine          # engine alone: profiles, Benchy, cut, paint, presets, files, prime tower, past defects
npm run test:vendors         # every printer and nozzle: slices, stays on the plate, heats first
npm run test:widgets         # buttons, lists, dialogs of src/ui in Chromium
npm run build && npm run e2e # the visitor's path in Chromium, on the built site; "npm run e2e phone" runs one scenario
npm run test:parts           # each part of the page in Chromium, straight from src/ (test/parts/)
npm run look -- out.png      # a picture of the page as it is in src/ now (test/look.mjs)
```

## Publish

`.github/workflows/web.yml` builds, tests and deploys on every push to `main`. Turn Pages on once: repository **Settings → Pages → Source: GitHub Actions**.

## Differences from the Mac app

| | Mac app | Web |
| --- | --- | --- |
| Printers | Bambu Lab | all bundled brands |
| Slicing, supports, painting, plates with settings of their own, height ranges, variable layer height, presets, bundles, 3MF, G-code files | yes | yes |
| Assistant | ChatGPT account | built-in rules; optional own Anthropic API key |
| Bambu Connect | hands the file over | you save the file and drop it on Bambu Connect: a page cannot pass a file path to another app |
| Camera, printer control, MakerWorld search | yes | no: these services do not accept requests from other sites |
| Cut connectors, mesh boolean, subdivision, replacing a mesh, text and SVG tools, measure, assemble, grouping of filaments for two nozzles, calibration tests, Smart Print | yes | not yet: greyed at their places |
| USD and Alembic files, reloading from disk, folders | yes | no: macOS and the disk do that; exports of several files come as one ZIP or go into a folder you choose |

Slicing uses one processor core, because GitHub Pages cannot send the headers that shared memory needs. `engine/build.sh mt` builds a multi-threaded engine for hosts that can.

## Links

`https://…/VerSlicer/?model=https://example.com/part.stl` opens a model from any site that allows it (CORS), after a question that names the site. `?lang=ko` and `?lang=en` choose the language. Links with settings (`#job=…`), which earlier versions made, keep working: only known print settings are read from them, never G-code.
