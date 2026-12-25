# VerSlicer on the web

The slicing engine of the desktop app (`src/libslic3r`) compiled to WebAssembly, with a page around it. Everything runs in the visitor's browser: there is no server, no account and no upload. The site is static and is served from GitHub Pages.

## How it fits together

| Part | Where | What it does |
| --- | --- | --- |
| Engine | `engine/` | Compiles `src/libslic3r` with Emscripten. Takes the source list from `src/libslic3r/CMakeLists.txt`, so both apps build the same engine. |
| Command layer | `engine/src/engine.cpp` | `call(name, json)` for presets, models, slicing, files, undo. |
| Page data | `scripts/build-data.mjs` | Reads the settings layout from `Tab.cpp`, Korean from the desktop catalogue, printers from `resources/profiles`. |
| Page | `src/` | `app.js` controller, `view.js` what is shown, `stage.js` 3D view, `toolpaths.js` layer preview, `settings.js` all settings, `understand.js` built-in Korean/English requests, `ai.js` optional Claude connection. |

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
npm test                     # request parser, sentence, layer grouping
npm run test:engine          # engine alone: profiles, Benchy, cut, paint, presets, files, prime tower, past defects
npm run test:vendors         # every printer and nozzle: slices, stays on the plate, heats first
npm run build && npm run e2e # the visitor's path in Chromium
```

## Publish

`.github/workflows/web.yml` builds, tests and deploys on every push to `main`. Turn Pages on once: repository **Settings → Pages → Source: GitHub Actions**.

## Differences from the Mac app

| | Mac app | Web |
| --- | --- | --- |
| Printers | Bambu Lab | all bundled brands |
| Slicing, supports, painting, plates, presets, 3MF | yes | yes |
| Assistant | ChatGPT account | built-in rules; optional Claude API key |
| Bambu Connect | hands the file over | you save the file and drop it on Bambu Connect: a page cannot pass a file path to another app |
| Camera, printer control, MakerWorld search | yes | no: these services do not accept requests from other sites |
| Resin printers, text tool, calibration wizards | yes | no |

Slicing uses one processor core, because GitHub Pages cannot send the headers that shared memory needs. `engine/build.sh mt` builds a multi-threaded engine for hosts that can.

## Links

`https://…/VerSlicer/?model=https://example.com/part.stl` opens a model from any site that allows it (CORS). **Copy a settings link** in the menu makes a link that carries the purpose and changed print settings; the other person's own printer is used. Only known print settings are read from a link, never G-code.
