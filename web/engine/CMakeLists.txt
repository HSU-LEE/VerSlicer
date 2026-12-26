# VerSlicer web engine: src/libslic3r compiled to WebAssembly.
# Not part of the desktop build. See web/README.md.
cmake_minimum_required(VERSION 3.20)
project(verslicer_web_engine LANGUAGES C CXX)

if (NOT EMSCRIPTEN)
    message(FATAL_ERROR "Configure with emcmake (Emscripten).")
endif ()

option(VS_THREADS "Build with pthreads (needs a cross-origin isolated page)" OFF)
set(VS_DEPS_PREFIX "" CACHE PATH "Output prefix of build_deps.sh")
get_filename_component(REPO "${CMAKE_CURRENT_SOURCE_DIR}/../.." ABSOLUTE)
set(ENGINE_SRC "${REPO}/src/libslic3r")

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_CXX_STANDARD_REQUIRED ON)
set(CMAKE_CXX_EXTENSIONS ON)
if (NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif ()

set(VS_FLAGS -O2 -fwasm-exceptions -sSUPPORT_LONGJMP=wasm -msimd128 -fsigned-char)
if (VS_THREADS)
    list(APPEND VS_FLAGS -pthread)
endif ()
add_compile_options(${VS_FLAGS} -w -sUSE_ZLIB=1 -sUSE_LIBPNG=1 -sUSE_LIBJPEG=1)
add_compile_definitions(NDEBUG BOOST_HAS_THREADS= BOOST_HAS_PTHREADS= BBL_RELEASE_TO_PUBLIC=1 USE_TBB TBB_USE_CAPTURED_EXCEPTION=0 UNICODE _UNICODE
    BOOST_ERROR_CODE_HEADER_ONLY CGAL_ALWAYS_ROUND_TO_NEAREST CGAL_HEADER_ONLY=1 CGAL_USE_GMP=1 CGAL_USE_MPFR=1
    CGAL_DISABLE_ROUNDING_MATH_CHECK=1 VERSLICER_WEB=1)

# ---- version header (same values as the desktop build) ----
include("${REPO}/version.inc")
set(SLIC3R_BUILD_ID "web")
set(ORCA_CHECK_GCODE_PLACEHOLDERS "0")
configure_file("${ENGINE_SRC}/libslic3r_version.h.in" "${CMAKE_CURRENT_BINARY_DIR}/libslic3r_version.h" @ONLY)

# ---- third-party, prebuilt by build_deps.sh ----
file(GLOB BOOST_LIBS "${VS_DEPS_PREFIX}/lib/libboost_*.a")
add_library(vs_deps INTERFACE)
target_include_directories(vs_deps SYSTEM INTERFACE "${VS_DEPS_PREFIX}/include" "${VS_DEPS_PREFIX}/include/eigen3")
target_link_libraries(vs_deps INTERFACE ${BOOST_LIBS} ${BOOST_LIBS}
    "${VS_DEPS_PREFIX}/lib/libtbb.a" "${VS_DEPS_PREFIX}/lib/libnlopt.a" "${VS_DEPS_PREFIX}/lib/libdraco.a"
    "${VS_DEPS_PREFIX}/lib/libmpfr.a" "${VS_DEPS_PREFIX}/lib/libgmp.a")
file(GLOB NOISE_LIB "${VS_DEPS_PREFIX}/lib/*noise*.a")
target_link_libraries(vs_deps INTERFACE ${NOISE_LIB})

# ---- third-party, bundled in deps_src ----
add_library(Boost::boost INTERFACE IMPORTED)
target_link_libraries(Boost::boost INTERFACE vs_deps)
add_library(boost_headeronly ALIAS vs_deps)
add_library(boost_libs ALIAS vs_deps)
add_library(Eigen3::Eigen INTERFACE IMPORTED)
target_link_libraries(Eigen3::Eigen INTERFACE vs_deps)
add_library(NLopt::nlopt INTERFACE IMPORTED)
target_link_libraries(NLopt::nlopt INTERFACE vs_deps)
add_library(TBB::tbb INTERFACE IMPORTED)
target_link_libraries(TBB::tbb INTERFACE vs_deps)
add_library(TBB::tbbmalloc INTERFACE IMPORTED) # scalable_* live in src/engine_stubs.cpp
include_directories(SYSTEM "${REPO}/src" "${REPO}/deps_src" "${CMAKE_CURRENT_SOURCE_DIR}/shim")

set(MCUT_BUILD_WITH_COMPUTE_HELPER_THREADPOOL ${VS_THREADS} CACHE BOOL "" FORCE)
foreach (lib admesh agg ankerl clipper clipper2 earcut expat fast_float glu-libtess libigl mcut miniz nanosvg nlohmann qhull qoi semver libnest2d)
    add_subdirectory("${REPO}/deps_src/${lib}" "deps_src/${lib}" EXCLUDE_FROM_ALL)
endforeach ()

# ---- libslic3r: take the desktop source list so both builds stay in step ----
file(READ "${ENGINE_SRC}/CMakeLists.txt" _list)
string(REGEX MATCH "set\\(lisbslic3r_sources\n([^)]*)\\)" _ "${_list}")
string(REGEX REPLACE "#[^\n]*" "" _sources "${CMAKE_MATCH_1}")
string(REGEX MATCHALL "[A-Za-z0-9_/.+-]+\\.cpp" _sources "${_sources}")
string(REGEX MATCH "add_library\\(libslic3r_cgal STATIC\n([^)]*)\\)" _ "${_list}")
string(REGEX MATCHALL "[A-Za-z0-9_/.+-]+\\.cpp" _cgal "${CMAKE_MATCH_1}")
list(APPEND _sources ${_cgal})
# Replaced by src/engine_stubs.cpp or not needed in a browser.
list(REMOVE_ITEM _sources Format/STEP.cpp Format/svg.cpp Shape/TextShape.cpp ObjColorUtils.cpp SLA/Hollowing.cpp
    BlacklistedLibraryCheck.cpp pchheader.cpp)
list(TRANSFORM _sources PREPEND "${ENGINE_SRC}/")

add_library(libslic3r STATIC ${_sources} src/engine_stubs.cpp src/nanosvg.cpp)
set_source_files_properties(src/nanosvg.cpp PROPERTIES SKIP_PRECOMPILE_HEADERS ON)
target_include_directories(libslic3r PUBLIC "${ENGINE_SRC}" "${REPO}/src" "${CMAKE_CURRENT_BINARY_DIR}")
target_link_libraries(libslic3r PUBLIC admesh libigl libnest2d miniz vs_deps
    clipper Clipper2 glu-libtess mcut qhull qoi semver expat)
target_precompile_headers(libslic3r PRIVATE "${ENGINE_SRC}/pchheader.hpp")

# ---- the module the web app loads ----
set(ASSISTANT "${REPO}/src/slic3r/GUI/Assistant")
add_executable(verslicer src/engine.cpp
    "${ASSISTANT}/AssistantPurposeProfiles.cpp" "${ASSISTANT}/AssistantWeakSpots.cpp"
    "${ASSISTANT}/AssistantSettingSearch.cpp" "${ASSISTANT}/AssistantSettingRegistry.cpp"
    "${ASSISTANT}/AssistantSettingCatalogBuilder.cpp" "${ASSISTANT}/AssistantConfig.cpp")
target_include_directories(verslicer PRIVATE "${REPO}/src/slic3r")
target_compile_definitions(verslicer PRIVATE ASSISTANT_HEADLESS_TEST)
target_link_libraries(verslicer PRIVATE libslic3r)
target_link_options(verslicer PRIVATE ${VS_FLAGS} -lembind -sUSE_ZLIB=1 -sUSE_LIBPNG=1 -sUSE_LIBJPEG=1
    -sMODULARIZE=1 -sEXPORT_ES6=1 -sEXPORT_NAME=createVerslicerEngine -sENVIRONMENT=worker,node
    -sALLOW_MEMORY_GROWTH=1 -sINITIAL_MEMORY=128MB -sMAXIMUM_MEMORY=4GB -sSTACK_SIZE=8MB -sMALLOC=mimalloc
    "SHELL:--embed-file ${REPO}/resources/flush@/resources/flush" # measured purge volumes
    "SHELL:--embed-file ${REPO}/resources/profiles_template@/resources/profiles_template" # what "Create Printer" starts from
    -sEXPORTED_RUNTIME_METHODS=FS -sFORCE_FILESYSTEM=1 -sEXIT_RUNTIME=0 -sALLOW_TABLE_GROWTH=0)
if (VS_THREADS)
    target_link_options(verslicer PRIVATE -sPTHREAD_POOL_SIZE=navigator.hardwareConcurrency)
endif ()
