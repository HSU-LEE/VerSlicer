#!/usr/bin/env bash
# Builds the third-party libraries the web engine needs, as WebAssembly.
#
#   source <emsdk>/emsdk_env.sh
#   web/engine/build_deps.sh [st|mt]
#
# st = single-threaded (works on every host), mt = pthreads (needs a cross-origin isolated page).
# Versions follow deps/ (the desktop build) except oneTBB, whose WebAssembly support is newer.
# Output: $VS_WASM_ROOT/<variant>/prefix   (default: web/engine/.deps)
set -euo pipefail

VARIANT="${1:-st}"
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="${VS_WASM_ROOT:-$HERE/.deps}"
DL="$ROOT/dl"
SRC="$ROOT/src"
BLD="$ROOT/$VARIANT/build"
PREFIX="$ROOT/$VARIANT/prefix"
LOGS="$ROOT/$VARIANT/logs"
JOBS="${JOBS:-$(nproc 2>/dev/null || sysctl -n hw.ncpu)}"
mkdir -p "$DL" "$SRC" "$BLD" "$PREFIX" "$LOGS"

command -v emcc >/dev/null || { echo "emcc not found: source emsdk_env.sh first" >&2; exit 1; }

FLAGS="-O3 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm -msimd128 -Wno-unused-command-line-argument"
TBB_ARGS="-DEMSCRIPTEN_WITHOUT_PTHREAD=true"
# Boost turns its thread support off when -pthread is missing; Emscripten's stubs are enough to link it.
BOOST_DEFS="-DBOOST_HAS_THREADS= -DBOOST_HAS_PTHREADS="
case "$VARIANT" in
  st) ;;
  mt) FLAGS="$FLAGS -pthread"; TBB_ARGS="" ;;
  *) echo "unknown variant: $VARIANT" >&2; exit 1 ;;
esac

sha() { if command -v sha256sum >/dev/null; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -c1-64; }

# fetch <name> <archive file> <url> <sha256>: download, verify, unpack to $SRC/<name>
fetch() {
  local name=$1 file=$2 url=$3 want=$4
  [ -e "$SRC/$name/.ok" ] && return
  if [ ! -f "$DL/$file" ] || [ "$(sha "$DL/$file")" != "$want" ]; then
    curl -sSfL --retry 5 -o "$DL/$file" "$url"
    [ "$(sha "$DL/$file")" = "$want" ] || { echo "checksum mismatch: $file" >&2; exit 1; }
  fi
  rm -rf "$SRC/$name" "$SRC/$name.tmp"; mkdir -p "$SRC/$name.tmp"
  case "$file" in
    *.zip) unzip -q "$DL/$file" -d "$SRC/$name.tmp" ;;
    *) tar -xf "$DL/$file" -C "$SRC/$name.tmp" ;;
  esac
  mv "$SRC/$name.tmp"/* "$SRC/$name"; rmdir "$SRC/$name.tmp"
  touch "$SRC/$name/.ok"
}

# step <name> <function>: run once per variant, log to a file, show the log's tail on failure
step() {
  local name=$1; shift
  [ -e "$BLD/$name.done" ] && return
  echo "[$VARIANT] building $name"
  local rc=0
  set +e; ( set -e; "$@" ) >"$LOGS/$name.log" 2>&1; rc=$?; set -e
  if [ $rc -ne 0 ]; then
    echo "[$VARIANT] $name failed:" >&2; tail -40 "$LOGS/$name.log" >&2; exit 1
  fi
  touch "$BLD/$name.done"
}

cmake_dep() { # <name> <extra cmake args…>
  local name=$1; shift
  emcmake cmake -S "$SRC/$name" -B "$BLD/$name" -G Ninja \
    -DCMAKE_BUILD_TYPE=Release -DCMAKE_INSTALL_PREFIX="$PREFIX" \
    -DCMAKE_C_FLAGS="$FLAGS" -DCMAKE_CXX_FLAGS="$FLAGS" \
    -DCMAKE_C_FLAGS_RELEASE="-DNDEBUG" -DCMAKE_CXX_FLAGS_RELEASE="-DNDEBUG" \
    -DCMAKE_POLICY_VERSION_MINIMUM=3.5 -DBUILD_SHARED_LIBS=OFF "$@"
  cmake --build "$BLD/$name" -j "$JOBS" && cmake --install "$BLD/$name"
}

STEPS="ports headers gmp mpfr libnoise nlopt tbb draco boost"
pending=""
for s in $STEPS; do [ -e "$BLD/$s.done" ] || pending="$pending $s"; done
[ -n "$pending" ] || { echo "[$VARIANT] dependencies already built in $PREFIX"; exit 0; }

fetch boost    boost.tar.gz  https://github.com/boostorg/boost/releases/download/boost-1.84.0/boost-1.84.0.tar.gz 4d27e9efed0f6f152dc28db6430b9d3dfb40c0345da7342eaa5a987dde57bd95
fetch tbb      tbb.zip       https://github.com/uxlfoundation/oneTBB/archive/refs/tags/v2022.2.0.zip 5470ccd4d127c6d680e46fee016531e452dc653d8eb1a40bd78ff087600fa582
fetch cgal     cgal.zip      https://github.com/CGAL/cgal/releases/download/v5.6.3/CGAL-5.6.3.zip 5d577acb4a9918ccb960491482da7a3838f8d363aff47e14d703f19fd84733d4
fetch eigen    eigen.zip     https://gitlab.com/libeigen/eigen/-/archive/5.0.1/eigen-5.0.1.zip 0dbb1f9e3aaad66f352c03227d8c983f6f0b49e0b07e71a7300f4abcc01aee12
fetch cereal   cereal.zip    https://github.com/USCiLab/cereal/archive/refs/tags/v1.3.0.zip 71642cb54658e98c8f07a0f0d08bf9766f1c3771496936f6014169d3726d9657
fetch nlopt    nlopt.tar.gz  https://github.com/stevengj/nlopt/archive/v2.5.0.tar.gz c6dd7a5701fff8ad5ebb45a3dc8e757e61d52658de3918e38bab233e7fd3b4ae
fetch libnoise libnoise.zip  https://github.com/SoftFever/Orca-deps-libnoise/archive/refs/tags/1.0.zip 96ffd6cc47898dd8147aab53d7d1b1911b507d9dbaecd5613ca2649468afd8b6
fetch draco    draco.zip     https://github.com/google/draco/archive/refs/tags/1.5.7.zip 27b72ba2d5ff3d0a9814ad40d4cb88f8dc89a35491c0866d952473f8f9416b77
fetch gmp      gmp.tar.xz    https://ftp.gnu.org/gnu/gmp/gmp-6.3.0.tar.xz a3c2b80201b89e68616f4ad30bc66aee4927c3ce50e33929ca819d5c43538898
fetch mpfr     mpfr.tar.xz   https://ftp.gnu.org/gnu/mpfr/mpfr-4.2.1.tar.xz 277807353a6726978996945af13e52829e3abd7a9a5b7fb2793894e18f1fcbb2

build_ports()  { # zlib, png, jpeg, freetype come from Emscripten's own ports
  echo 'int main(){return 0;}' > "$BLD/ports.c"
  # shellcheck disable=SC2086
  emcc $FLAGS -sUSE_ZLIB=1 -sUSE_LIBPNG=1 -sUSE_LIBJPEG=1 "$BLD/ports.c" -o "$BLD/ports.js"
}
build_headers() { # header-only libraries
  mkdir -p "$PREFIX/include"
  cp -R "$SRC/cereal/include/." "$PREFIX/include/"
  cp -R "$SRC/cgal/include/." "$PREFIX/include/"
  mkdir -p "$PREFIX/include/eigen3"
  cp -R "$SRC/eigen/Eigen" "$SRC/eigen/unsupported" "$PREFIX/include/eigen3/"
}
build_boost() {
  # CMake 4.5 rejects this line: see deps/Boost/0002-cmake-source-group.patch.
  sed -i.orig 's#^source_group(TREE "\(.*\)/include/boost/locale" PREFIX#source_group(TREE "\1/include/boost" PREFIX#' "$SRC/boost/libs/locale/CMakeLists.txt"
  # Boost.Context is assembly for real CPUs. Only coroutines need it, and the engine has none: headers only.
  cat > "$SRC/boost/libs/context/CMakeLists.txt" <<'CMAKE'
add_library(boost_context INTERFACE)
add_library(Boost::context ALIAS boost_context)
target_include_directories(boost_context INTERFACE include)
CMAKE
  emcmake cmake -S "$SRC/boost" -B "$BLD/boost" -G Ninja -DCMAKE_BUILD_TYPE=Release \
    -DCMAKE_C_FLAGS="$FLAGS $BOOST_DEFS" -DCMAKE_CXX_FLAGS="$FLAGS $BOOST_DEFS" -DCMAKE_CXX_STANDARD=17 \
    -DCMAKE_C_FLAGS_RELEASE="-DNDEBUG" -DCMAKE_CXX_FLAGS_RELEASE="-DNDEBUG" -DBUILD_SHARED_LIBS=OFF \
    '-DBOOST_INCLUDE_LIBRARIES=filesystem;system;log;thread;locale;regex;chrono;atomic;date_time;iostreams;nowide' \
    -DBOOST_LOCALE_ENABLE_ICU=OFF -DBOOST_LOCALE_ENABLE_ICONV=OFF -DBUILD_TESTING=OFF \
    -DBOOST_IOSTREAMS_ENABLE_BZIP2=OFF -DBOOST_IOSTREAMS_ENABLE_ZSTD=OFF \
    -DBOOST_IOSTREAMS_ENABLE_LZMA=OFF -DBOOST_IOSTREAMS_ENABLE_ZLIB=OFF -DBOOST_LOG_WITHOUT_SYSLOG=ON
  cmake --build "$BLD/boost" -j "$JOBS" --target boost_filesystem boost_log boost_thread boost_locale \
    boost_chrono boost_atomic boost_iostreams boost_nowide boost_container boost_random
  find "$BLD/boost" -name 'libboost_*.a' -exec cp {} "$PREFIX/lib/" \;
  # The engine uses many more header-only libraries than the ones built above.
  local d
  for d in "$SRC"/boost/libs/*/include "$SRC"/boost/libs/numeric/*/include; do
    if [ -d "$d" ]; then cp -R "$d/." "$PREFIX/include/"; fi
  done
}
build_tbb() {
  # shellcheck disable=SC2086
  cmake_dep tbb -DTBBMALLOC_BUILD=OFF -DTBB_TEST=OFF -DTBB_EXAMPLES=OFF -DTBB_STRICT=OFF -DTBB_DISABLE_HWLOC_AUTOMATIC_SEARCH=ON $TBB_ARGS
}
build_nlopt()    { cmake_dep nlopt -DNLOPT_PYTHON=OFF -DNLOPT_OCTAVE=OFF -DNLOPT_MATLAB=OFF -DNLOPT_GUILE=OFF -DNLOPT_SWIG=OFF -DNLOPT_TESTS=OFF; }
build_libnoise() { cmake_dep libnoise; }
build_draco()    { export EMSCRIPTEN="${EMSCRIPTEN:-$(dirname "$(command -v emcc)")}"; cmake_dep draco -DDRACO_TESTS=OFF -DDRACO_WASM=ON
  # Draco only links JS decoders here; collect its objects into a normal library.
  find "$BLD/draco" -name '*.o' ! -path '*glue*' ! -path '*javascript*' ! -path '*webidl*' -print0 | sort -zu | xargs -0 emar crs "$PREFIX/lib/libdraco.a"
  mkdir -p "$PREFIX/include/draco" && cp -R "$SRC/draco/src/draco" "$PREFIX/include/" && cp "$BLD/draco/draco/draco_features.h" "$PREFIX/include/draco/"; }
build_gmp() {
  mkdir -p "$BLD/gmp" && cd "$BLD/gmp"
  CC_FOR_BUILD=cc emconfigure "$SRC/gmp/configure" --prefix="$PREFIX" --host=none --disable-assembly \
    --disable-shared --enable-static CFLAGS="$FLAGS -std=gnu17"
  emmake make -j "$JOBS" && emmake make install
}
build_mpfr() {
  mkdir -p "$BLD/mpfr" && cd "$BLD/mpfr"
  emconfigure "$SRC/mpfr/configure" --prefix="$PREFIX" --host=none --with-gmp="$PREFIX" \
    --disable-shared --enable-static --disable-thread-safe CFLAGS="$FLAGS"
  emmake make -j "$JOBS" && emmake make install
}

for s in $STEPS; do step "$s" "build_$s"; done
echo "[$VARIANT] dependencies ready in $PREFIX"
