#include "libslic3r/MeshAssist/MeshAssistEngine.hpp"
#include "libslic3r/TriangleMesh.hpp"

#include <cmath>
#include <cstdlib>
#include <iostream>

using namespace Slic3r;
using namespace Slic3r::MeshAssist;

static int g_failures = 0;

static void expect_true(bool cond, const char* label)
{
    if (!cond) {
        std::cerr << "FAIL: " << label << '\n';
        ++g_failures;
    }
}

static TriangleMesh make_open_triangle()
{
    indexed_triangle_set its;
    its.vertices = {stl_vertex(0.f, 0.f, 0.f), stl_vertex(10.f, 0.f, 0.f), stl_vertex(0.f, 10.f, 0.f)};
    its.indices  = {{0, 1, 2}};
    return TriangleMesh(std::move(its));
}

static TriangleMesh make_corner_tetrahedron()
{
    indexed_triangle_set its;
    its.vertices = {stl_vertex(0.f, 0.f, 0.f), stl_vertex(10.f, 0.f, 0.f), stl_vertex(0.f, 20.f, 0.f), stl_vertex(0.f, 0.f, 30.f)};
    its.indices  = {{0, 2, 1}, {0, 1, 3}, {0, 3, 2}, {1, 2, 3}};
    return TriangleMesh(std::move(its));
}

static bool has_vertex(const TriangleMesh& mesh, float x, float y, float z)
{
    for (const stl_vertex& v : mesh.its.vertices)
        if ((v - stl_vertex(x, y, z)).norm() < 0.01f)
            return true;
    return false;
}

int main()
{
    TriangleMesh cube = make_cube(10, 10, 10);
    const MeshHealthReport h = analyze(cube);
    expect_true(h.valid && h.manifold, "cube is manifold");
    expect_true(!needs_repair(h), "manifold cube does not need repair");
    expect_true(std::abs(h.size_mm.x() - 10.0) < 0.01, "cube size x");
    expect_true(std::abs(h.size_mm.y() - 10.0) < 0.01, "cube size y");
    expect_true(std::abs(h.size_mm.z() - 10.0) < 0.01, "cube size z");
    expect_true(h.volume_mm3 > 900.0, "cube volume_mm3");

    const MeshHealthReport open_h = analyze(make_open_triangle());
    expect_true(open_h.valid, "open triangle is valid mesh");
    expect_true(!open_h.manifold || open_h.open_edges > 0, "open triangle is non-manifold");
    expect_true(needs_repair(open_h), "open triangle needs repair");

    // A corner tetrahedron looks different after a mirror, unlike a cube: its right
    // angle sits at the low end of each axis and has to move to the high end of X only.
    TriangleMesh corner = make_corner_tetrahedron();
    const size_t corner_facets = corner.its.indices.size();
    expect_true(mirror(corner, MirrorAxis::X), "mirror x");
    expect_true(corner.its.indices.size() == corner_facets, "mirror keeps facets");
    expect_true(has_vertex(corner, 10, 0, 0) && has_vertex(corner, 0, 0, 0) && has_vertex(corner, 10, 20, 0) && has_vertex(corner, 10, 0, 30),
                "mirror x moves the corner");
    expect_true(std::abs(its_volume(corner.its) - 1000.0) < 1.0, "mirror keeps the volume and outward normals");

    TriangleMesh hole_target = make_cube(20, 20, 20);
    const Vec3d              center(10, 10, 10);
    expect_true(subtract_cylinder(hole_target, center, 3.0, 25.0, nullptr), "subtract cylinder");
    // 8000 - pi * 3^2 * 20 = 7434.5; the cylinder is a polygon, so a little more is left.
    const double left = its_volume(hole_target.its);
    expect_true(left > 7430.0 && left < 7500.0, "cylinder hole volume");

    {
        // Several closed parts (print-in-place joints) are healthy; repairing them would rewrite the mesh.
        TriangleMesh two = make_cube(10, 10, 10);
        TriangleMesh other = make_cube(10, 10, 10);
        other.translate(12.f, 0.f, 0.f);
        two.merge(other);
        const MeshHealthReport t = analyze(two);
        expect_true(t.component_count == 2 && t.disconnected_facets == 0, "two closed parts");
        expect_true(!needs_repair(t), "two closed parts need no repair");
    }
    {
        MeshAnalysisParams walls;
        walls.detect_self_intersection = false;
        const double thin = analyze(make_cube(20, 0.2, 10), walls).thin_wall_min_mm;
        expect_true(std::abs(thin - 0.2) < 0.01, "0.2 mm wall is found");
        expect_true(analyze(make_cube(20, 2, 10), walls).thin_wall_min_mm == 0.0, "2 mm wall is not thin");
        // A solid ridge with a sharp 60 degree edge, split finely near the tip.
        indexed_triangle_set ridge;
        const double half = std::tan(M_PI / 6);
        const std::vector<double> depth = {0.0, 0.1, 0.3, 1.0, 10.0};
        for (double d : depth)
            for (double y : {0.0, 20.0}) {
                ridge.vertices.emplace_back(float(-half * d), float(y), float(10 - d));
                ridge.vertices.emplace_back(float(half * d), float(y), float(10 - d));
            }
        for (int i = 0; i + 1 < int(depth.size()); ++i) {
            const int a = 4 * i, b = a + 4;
            ridge.indices.insert(ridge.indices.end(), {{a, a + 2, b}, {a + 2, b + 2, b}, {a + 1, b + 1, a + 3}, {a + 3, b + 1, b + 3}});
        }
        expect_true(analyze(TriangleMesh(std::move(ridge)), walls).thin_wall_min_mm == 0.0, "a sharp edge is not a thin wall");
    }

    std::string err;
    TriangleMesh broken = make_cube(5, 5, 5);
    expect_true(repair(broken, &err), "repair cube");

    if (g_failures == 0) {
        std::cout << "mesh_assist_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "mesh_assist_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
