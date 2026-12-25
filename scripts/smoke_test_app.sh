#!/usr/bin/env bash
# Quick check of a built Verslicer.app without a GUI session: the binary starts,
# prints its help, and slices one small bundled model from the command line.
#
# Usage:
#   ./scripts/smoke_test_app.sh [path/to/Verslicer.app]

set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
APP="${1:-${ROOT_DIR}/build/$(uname -m)/OrcaSlicer/Verslicer.app}"
BIN="${APP}/Contents/MacOS/verslicer"
MODEL="${ROOT_DIR}/resources/models/first_print/starter_cube.stl"

[ -x "${BIN}" ] || { echo "error: ${BIN} not found" >&2; exit 1; }
[ -f "${APP}/Contents/Resources/profiles/BBL.json" ] || { echo "error: no resources in ${APP}" >&2; exit 1; }

WORK="$(mktemp -d)"
trap 'rm -rf "${WORK}"' EXIT
mkdir -p "${WORK}/data" "${WORK}/out"

echo "== verslicer --help"
"${BIN}" --help --datadir "${WORK}/data" > "${WORK}/help.txt"
grep -q '^Usage:' "${WORK}/help.txt" || { echo "error: --help printed no usage" >&2; cat "${WORK}/help.txt" >&2; exit 1; }
head -1 "${WORK}/help.txt"

# The command line takes complete presets only, so resolve "inherits" first.
python3 - "${APP}/Contents/Resources/profiles/BBL" "${WORK}" <<'PY'
import json, pathlib, sys

root, out = pathlib.Path(sys.argv[1]), pathlib.Path(sys.argv[2])

def flatten(kind, name):
    preset = presets[kind][name]
    merged = flatten(kind, preset["inherits"]) if preset.get("inherits") else {}
    merged.update(preset)
    return merged

presets = {}
for kind in ("machine", "process", "filament"):
    loaded = [json.loads(p.read_text(encoding="utf-8")) for p in (root / kind).rglob("*.json")]
    presets[kind] = {p["name"]: p for p in loaded if "name" in p}

machine = flatten("machine", "Bambu Lab X1 Carbon 0.4 nozzle")
full = {
    "machine": machine,
    "process": flatten("process", machine["default_print_profile"]),
    "filament": flatten("filament", machine["default_filament_profile"][0]),
}
for kind, preset in full.items():
    preset.pop("inherits", None)
    preset["from"] = "system"
    (out / f"{kind}.json").write_text(json.dumps(preset), encoding="utf-8")
    print(f"  {kind}: {preset['name']}")
PY

echo "== slice $(basename "${MODEL}")"
SLICE=(--datadir "${WORK}/data" --slice 1 --arrange 1
    --load-settings "${WORK}/machine.json;${WORK}/process.json"
    --load-filaments "${WORK}/filament.json"
    --outputdir "${WORK}/out")
STATUS=0
"${BIN}" "${SLICE[@]}" "${MODEL}" || STATUS=$?
if [ "${STATUS}" -ne 0 ]; then
    echo "error: slicing ended with ${STATUS}; once more with its log and a debugger" >&2
    "${BIN}" --debug 3 "${SLICE[@]}" "${MODEL}" 2>&1 | tail -20 >&2 || true
    if command -v lldb >/dev/null; then
        lldb --batch -o run -k "bt 25" -k quit -- "${BIN}" "${SLICE[@]}" "${MODEL}" 2>&1 | tail -40 >&2 || true
    fi
    exit 1
fi

GCODE="${WORK}/out/plate_1.gcode"
[ -s "${GCODE}" ] || { echo "error: no G-code written" >&2; ls -la "${WORK}/out" >&2; exit 1; }
LAYERS="$(grep -cE '^; ?(CHANGE_LAYER|LAYER_CHANGE)' "${GCODE}" || true)"
EXTRUSIONS="$(grep -cE '^G[123] .*E[0-9.]+' "${GCODE}" || true)"
echo "  $(wc -c < "${GCODE}" | tr -d ' ') bytes, ${LAYERS} layers, ${EXTRUSIONS} extrusion moves"
if [ "${LAYERS}" -lt 20 ] || [ "${EXTRUSIONS}" -lt 200 ] || ! grep -q 'CONFIG_BLOCK_END' "${GCODE}"; then
    echo "error: the G-code looks incomplete" >&2
    exit 1
fi
echo "smoke test passed"
