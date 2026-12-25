// Web build: replacements for engine parts whose dependencies are not shipped to the browser.
//  - STEP import (OpenCASCADE): the page converts STEP to a mesh before calling the engine.
//  - SLA hollowing (OpenVDB): resin printing is not offered on the web.
//  - SVG import: the desktop extrudes drawings with OpenCASCADE, here the emboss code does it.
//  - tbbmalloc: plain malloc.
#include <cerrno>
#include <cstdlib>
#include <pthread.h>
#include <libslic3r/ClipperUtils.hpp>
#include <libslic3r/Emboss.hpp>
#include <libslic3r/Format/STEP.hpp>
#include <libslic3r/Format/svg.hpp>
#include <libslic3r/NSVGUtils.hpp>
#include <libslic3r/Exception.hpp>
#include <libslic3r/Model.hpp>
#include <libslic3r/SLA/Hollowing.hpp>
#include <slic3r/Utils/ColorSpaceConvert.hpp>

extern "C" {
int    pthread_setname_np(pthread_t, const char*) { return 0; } // only names threads for debuggers
void*  scalable_malloc(size_t n) { return std::malloc(n); }
void   scalable_free(void* p) { std::free(p); }
void*  scalable_calloc(size_t n, size_t s) { return std::calloc(n, s); }
void*  scalable_realloc(void* p, size_t n) { return std::realloc(p, n); }
void*  scalable_aligned_malloc(size_t n, size_t a) { return ::aligned_alloc(a, (n + a - 1) / a * a); }
void   scalable_aligned_free(void* p) { std::free(p); }
}

// From slic3r/Utils/ColorSpaceConvert.cpp, which needs wxWidgets. For the purge volumes.
void RGB2HSV(float r, float g, float b, float* h, float* s, float* v)
{
    const float high = std::max({r, g, b}), delta = high - std::min({r, g, b});
    if (std::abs(delta) < 0.001) *h = 0.f;
    else if (high == r) *h = 60.f * std::fmod((g - b) / delta, 6.f);
    else if (high == g) *h = 60.f * ((b - r) / delta + 2);
    else *h = 60.f * ((r - g) / delta + 4);
    *s = std::abs(high) < 0.001 ? 0.f : delta / high;
    *v = high;
}

namespace Slic3r {

bool load_svg(const char* path, Model* model, std::string& message)
{
    constexpr double height = 10.; // mm, as on the desktop
    NSVGimage_ptr image = nsvgParseFromFile(path);
    if (!image) { message = "The SVG file could not be read."; return false; }
    ExPolygons shapes;
    for (const ExPolygonsWithId& s : create_shape_with_ids(*image, NSVGLineParams(1e-2)))
        append(shapes, s.expoly);
    shapes = union_ex(shapes);
    if (shapes.empty()) { message = "The SVG file has no filled shapes."; return false; }
    TriangleMesh mesh(Emboss::polygons2model(shapes, Emboss::ProjectZ(height / SCALING_FACTOR)));
    mesh.scale(float(SCALING_FACTOR));
    ModelObject* object = model->add_object("", path, std::move(mesh));
    object->add_instance();
    return true;
}

Step::Step(fs::path path, ImportStepProgressFn step_fn, StepIsUtf8Fn utf8_fn)
    : m_path(path.string()), m_stepFn(step_fn), m_utf8Fn(utf8_fn) {}
Step::Step(std::string path, ImportStepProgressFn step_fn, StepIsUtf8Fn utf8_fn)
    : m_path(std::move(path)), m_stepFn(step_fn), m_utf8Fn(utf8_fn) {}
Step::~Step() = default;
Step::Step_Status Step::load() { return Step_Status::LOAD_ERROR; }
void Step::clean_mesh_data() {}
Step::Step_Status Step::mesh(Model*, bool&, bool, double, double) { return Step_Status::MESH_ERROR; }

namespace sla {

struct Interior { indexed_triangle_set mesh; };
void InteriorDeleter::operator()(Interior* p) { delete p; }
indexed_triangle_set&       get_mesh(Interior& i) { return i.mesh; }
const indexed_triangle_set& get_mesh(const Interior& i) { return i.mesh; }

bool DrainHole::operator==(const DrainHole& o) const
{
    return pos == o.pos && normal == o.normal && is_approx(radius, o.radius) && is_approx(height, o.height);
}
bool DrainHole::is_inside(const Vec3f&) const { return false; }
bool DrainHole::get_intersections(const Vec3f&, const Vec3f&, std::array<std::pair<float, Vec3d>, 2>&) const { return false; }
indexed_triangle_set DrainHole::to_mesh() const { return {}; }

static void no_sla() { throw Slic3r::RuntimeError("Resin (SLA) printing is not available in the web version."); }
InteriorPtr generate_interior(const TriangleMesh&, const HollowingConfig&, const JobController&) { no_sla(); return {}; }
void        hollow_mesh(TriangleMesh&, const HollowingConfig&, int) { no_sla(); }
void        hollow_mesh(TriangleMesh&, const Interior&, int) { no_sla(); }
void        remove_inside_triangles(TriangleMesh&, const Interior&, const std::vector<bool>&) { no_sla(); }
double      get_distance(const Vec3f&, const Interior&) { return 0; }
void        cut_drainholes(std::vector<ExPolygons>&, const std::vector<float>&, float, const DrainHoles& holes, std::function<void(void)>)
{
    if (!holes.empty()) no_sla();
}

} // namespace sla
} // namespace Slic3r
