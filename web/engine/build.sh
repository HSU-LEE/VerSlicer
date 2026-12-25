#!/usr/bin/env bash
# Builds the slicing engine as WebAssembly and puts it where the page expects it (web/public/engine).
#   source <emsdk>/emsdk_env.sh && web/engine/build.sh [st|mt]
set -euo pipefail
VARIANT="${1:-st}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${VS_WASM_ROOT:-$HERE/.deps}"
JOBS="${JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu)}"

"$HERE/build_deps.sh" "$VARIANT"
emcmake cmake -S "$HERE" -B "$ROOT/$VARIANT/engine" -G Ninja -DCMAKE_BUILD_TYPE=Release \
  -DVS_DEPS_PREFIX="$ROOT/$VARIANT/prefix" -DVS_THREADS="$([ "$VARIANT" = mt ] && echo ON || echo OFF)" \
  ${CMAKE_CXX_COMPILER_LAUNCHER:+-DCMAKE_CXX_COMPILER_LAUNCHER="$CMAKE_CXX_COMPILER_LAUNCHER"}
cmake --build "$ROOT/$VARIANT/engine" --target verslicer -j "$JOBS"

OUT="$HERE/../public/engine"
mkdir -p "$OUT"
cp "$ROOT/$VARIANT/engine/verslicer.js" "$ROOT/$VARIANT/engine/verslicer.wasm" "$OUT/"
printf '{"wasm":%s}\n' "$(wc -c < "$OUT/verslicer.wasm" | tr -d ' ')" > "$OUT/size.json"
ls -l "$OUT"
