#include "MeshGeometryAnalyzer.hpp"
#include "ConfigOptionRead.hpp"
#include "MaterialAdvisor.hpp"

#include "libslic3r/AABBTreeIndirect.hpp"
#include "libslic3r/BoundingBox.hpp"
#include "libslic3r/Geometry.hpp"
#include "libslic3r/Geometry/ConvexHull.hpp"
#include "libslic3r/TriangleMesh.hpp"

#include <algorithm>
#include <array>
#include <cmath>
#include <limits>

namespace Slic3r {
namespace BambuSmartPrint {

namespace {

// Facets whose highest point is this close to the bed belong to the first layer.
constexpr double BED_EPS_MM = 0.2;
// Default support threshold; also what 0 ("automatic") means for tree supports.
constexpr int DEFAULT_THRESHOLD_DEG = 30;
// A flat ceiling held on both sides prints as a bridge up to this span.
constexpr double MAX_BRIDGE_MM = 15.0;

// One model part in bed coordinates (the XY position on the plate is left out: it changes nothing here).
struct WorldPart {
    indexed_triangle_set    its;
    AABBTreeIndirect::Tree3f tree; // only built when the object has several parts
};

WorldPart world_part(const ModelVolume& vol, const Transform3d& instance_matrix)
{
    WorldPart         out;
    const Transform3d m = instance_matrix * vol.get_matrix();
    out.its             = vol.mesh().its;
    its_transform(out.its, m);
    // Mirrored parts (or meshes that are inside out) would show their inner side.
    if ((m.linear().determinant() < 0.) != (vol.mesh().stats().volume < 0.f))
        its_flip_triangles(out.its);
    return out;
}

// Is the point inside another part of the same object, i.e. held up by it?
bool inside_other_part(const Vec3d& pt, const std::vector<WorldPart>& parts, size_t self)
{
    const Vec3d down(0., 0., -1.);
    for (size_t i = 0; i < parts.size(); ++i) {
        if (i == self || parts[i].tree.empty())
            continue;
        const indexed_triangle_set& its = parts[i].its;
        igl::Hit<float>             hit;
        if (AABBTreeIndirect::intersect_ray_first_hit(its.vertices, its.indices, parts[i].tree, pt, down, hit)
            && hit.id >= 0 && its_face_normal(its, int(hit.id)).z() < 0.f)
            return true; // the first surface below is left from the inside
    }
    return false;
}

// The facets of flat ceilings that print as short bridges: a pocket, a window, the roof of a cabin.
// A ceiling that ends in the air on one side (an arm, a balcony) is not one.
std::vector<bool> bridge_facets(const indexed_triangle_set& its, double bed_z)
{
    std::vector<bool> flat(its.indices.size(), false);
    std::vector<int>  ceilings;
    const int         vertex_count = int(its.vertices.size());
    for (size_t i = 0; i < its.indices.size(); ++i) {
        const stl_triangle_vertex_indices& tri = its.indices[i];
        if (tri.minCoeff() < 0 || tri.maxCoeff() >= vertex_count)
            return {};
        flat[i] = its_face_normal(its, int(i)).z() < -0.9998f; // within 1 degree
        if (flat[i] && its.vertices[tri[0]].z() > bed_z + BED_EPS_MM)
            ceilings.push_back(int(i));
    }
    if (ceilings.empty())
        return {};

    struct Edge { Vec2d a, b; double z; bool held; };
    std::vector<Edge>          edges; // the outline of the ceilings
    const std::vector<Vec3i32> neighbors = its_face_neighbors(its);
    for (int i : ceilings)
        for (int k = 0; k < 3; ++k) {
            const int other = neighbors[i][k];
            if (other >= 0 && flat[other])
                continue;
            const Vec3d a = its.vertices[its.indices[i][k]].cast<double>(), b = its.vertices[its.indices[i][(k + 1) % 3]].cast<double>();
            bool        held = false; // a wall goes down from here
            for (int v = 0; other >= 0 && v < 3; ++v)
                held = held || its.vertices[its.indices[other][v]].z() < std::min(a.z(), b.z()) - 0.05;
            edges.push_back({ a.head<2>(), b.head<2>(), a.z(), held });
        }

    std::vector<bool> out(its.indices.size(), false);
    if (double(ceilings.size()) * double(edges.size()) > 5e7)
        return out; // too detailed to look at: counts as overhang

    static const std::array<Vec2d, 8> directions = [] {
        std::array<Vec2d, 8> d;
        for (size_t i = 0; i < d.size(); ++i)
            d[i] = Vec2d(std::cos(M_PI * double(i) / 8.), std::sin(M_PI * double(i) / 8.));
        return d;
    }();
    const auto cross2d = [](const Vec2d& p, const Vec2d& q) { return p.x() * q.y() - p.y() * q.x(); };
    std::vector<const Edge*> near;
    const auto               is_held = [&](const Vec2d& pt) {
        for (const Vec2d& dir : directions) {
            // Nearest outline on either side.
            double ahead = MAX_BRIDGE_MM, behind = MAX_BRIDGE_MM;
            bool   held_ahead = false, held_behind = false;
            for (const Edge* edge : near) {
                const Edge&  e  = *edge;
                const double sa = cross2d(dir, e.a - pt), sb = cross2d(dir, e.b - pt);
                if ((sa > 0.) == (sb > 0.))
                    continue;
                const double t = dir.dot(e.a + (e.b - e.a) * (sa / (sa - sb)) - pt);
                if (t >= 0. && t < ahead) {
                    ahead      = t;
                    held_ahead = e.held;
                } else if (t < 0. && -t < behind) {
                    behind      = -t;
                    held_behind = e.held;
                }
            }
            if (held_ahead && held_behind && ahead + behind <= MAX_BRIDGE_MM)
                return true;
        }
        return false;
    };
    for (int i : ceilings) {
        const Vec3d a = its.vertices[its.indices[i][0]].cast<double>(), b = its.vertices[its.indices[i][1]].cast<double>(),
                    c = its.vertices[its.indices[i][2]].cast<double>();
        const Vec2d lo = a.cwiseMin(b).cwiseMin(c).head<2>().array() - MAX_BRIDGE_MM, hi = a.cwiseMax(b).cwiseMax(c).head<2>().array() + MAX_BRIDGE_MM;
        near.clear();
        for (const Edge& e : edges)
            if (std::abs(e.z - a.z()) <= 0.05 && std::max(e.a.x(), e.b.x()) >= lo.x() && std::min(e.a.x(), e.b.x()) <= hi.x()
                && std::max(e.a.y(), e.b.y()) >= lo.y() && std::min(e.a.y(), e.b.y()) <= hi.y())
                near.push_back(&e);
        const Vec3d center = (a + b + c) / 3.;
        out[i] = is_held(center.head<2>());
        for (const Vec3d& corner : { a, b, c })
            out[i] = out[i] && is_held(((center + corner) / 2.).head<2>());
    }
    return out;
}

// Vector area of the part of a triangle above the plane z = 0 (length = area, direction = normal).
Vec3d area_above_bed(const std::array<Vec3d, 3>& v)
{
    std::array<Vec3d, 4> poly;
    size_t               n = 0;
    for (size_t i = 0; i < 3; ++i) {
        const Vec3d& a = v[i];
        const Vec3d& b = v[(i + 1) % 3];
        if (a.z() >= 0.)
            poly[n++] = a;
        if ((a.z() >= 0.) != (b.z() >= 0.))
            poly[n++] = a + (b - a) * (a.z() / (a.z() - b.z()));
    }
    Vec3d sum = Vec3d::Zero();
    for (size_t i = 2; i < n; ++i)
        sum += 0.5 * (poly[i - 1] - poly[0]).cross(poly[i] - poly[0]);
    return sum;
}

// Area of the object's outline seen from above.
double outline_area(const ModelObject& obj, const Transform3d& instance_matrix)
{
    Points pts;
    for (const ModelVolume* vol : obj.volumes) {
        if (!vol || !vol->is_model_part())
            continue;
        const auto&         hull = vol->get_convex_hull_shared_ptr();
        const TriangleMesh& mesh = hull && !hull->empty() ? *hull : vol->mesh();
        const Transform3d   m    = instance_matrix * vol->get_matrix();
        for (const stl_vertex& v : mesh.its.vertices) {
            const Vec3d p = m * v.cast<double>();
            pts.emplace_back(Point::new_scale(p.x(), p.y()));
        }
    }
    return unscale<double>(unscale<double>(std::abs(Geometry::convex_hull(std::move(pts)).area())));
}

// One placed copy of one object. volume_mm3 stays 0 when there is nothing to print.
ModelAnalysis analyze_instance(const ModelObject& obj, const Transform3d& instance_matrix, double cos_threshold)
{
    ModelAnalysis a;

    std::vector<WorldPart> parts;
    BoundingBoxf3          bb;
    for (const ModelVolume* vol : obj.volumes) {
        if (!vol || !vol->is_model_part() || vol->mesh().empty())
            continue;
        parts.emplace_back(world_part(*vol, instance_matrix));
        for (const stl_vertex& v : parts.back().its.vertices)
            bb.merge(Vec3d(v.cast<double>()));
        a.volume_mm3 += std::abs(double(vol->mesh().stats().volume)
                                 * (instance_matrix * vol->get_matrix()).linear().determinant());
    }
    if (!bb.defined)
        return ModelAnalysis();
    if (parts.size() > 1)
        for (WorldPart& p : parts)
            p.tree = AABBTreeIndirect::build_aabb_tree_over_indexed_triangle_set(p.its.vertices, p.its.indices);

    // An object that reaches below the bed is cut off there.
    const bool   sunk  = bb.min.z() < -BED_EPS_MM && bb.max.z() > BED_EPS_MM;
    const double bed_z = sunk ? 0. : bb.min.z();
    const double cos_up = std::cos(Geometry::deg2rad(12.0)); // ~flat upward face

    double surface = 0., overhang = 0., upward = 0., contact = 0., cut = 0., steepest = 0.;
    for (size_t pi = 0; pi < parts.size(); ++pi) {
        const indexed_triangle_set& its = parts[pi].its;
        const int                   vertex_count = int(its.vertices.size());
        const std::vector<bool>     bridges = bridge_facets(its, bed_z);
        for (size_t fi = 0; fi < its.indices.size(); ++fi) {
            const stl_triangle_vertex_indices& tri = its.indices[fi];
            if (tri.minCoeff() < 0 || tri.maxCoeff() >= vertex_count)
                continue;
            const std::array<Vec3d, 3> v = { its.vertices[tri[0]].cast<double>(), its.vertices[tri[1]].cast<double>(),
                                             its.vertices[tri[2]].cast<double>() };
            const Vec3d  area_vec = sunk ? area_above_bed(v) : Vec3d(0.5 * (v[1] - v[0]).cross(v[2] - v[0]));
            const double area     = area_vec.norm();
            if (!(area > 0.))
                continue;
            const double nz    = area_vec.z() / area;
            const double max_z = std::max({ v[0].z(), v[1].z(), v[2].z() });

            surface += area;
            cut     += area_vec.z();
            if (nz > cos_up)
                upward += area;
            if (nz >= 0.)
                continue;
            if (max_z <= bed_z + BED_EPS_MM) {
                // Rests on the bed.
                if (!sunk && nz < -0.55)
                    contact -= area_vec.z();
                continue;
            }
            if (!bridges.empty() && bridges[fi])
                continue;
            const bool needs_support = -nz > cos_threshold + 1e-4;
            const double lean = Geometry::rad2deg(std::asin(std::min(1., -nz)));
            if (!needs_support && lean <= steepest)
                continue;
            if (parts.size() > 1
                && inside_other_part((v[0] + v[1] + v[2]) / 3. + Vec3d(area_vec / area * 0.05), parts, pi))
                continue;
            steepest = std::max(steepest, lean);
            if (needs_support)
                overhang += area;
        }
    }
    if (sunk)
        contact = std::max(0., cut); // what is above the bed is closed by its cross-section at the bed

    const Vec3d size = bb.size();
    a.height_mm            = bb.max.z() - bed_z;
    a.max_xy_mm            = std::max(size.x(), size.y());
    a.min_xy_footprint_mm2 = std::max(1.0, outline_area(obj, instance_matrix));
    a.max_part_volume_mm3  = a.volume_mm3;
    a.overhang_face_ratio  = surface > 0. ? overhang / surface : 0.;
    a.overhang_ratio       = a.overhang_face_ratio;
    a.max_overhang_angle_deg = steepest;
    // 0 means "not analyzed" to the readers of this field, so a model standing on a tip reports a trace.
    a.first_layer_contact_ratio = std::clamp(contact / a.min_xy_footprint_mm2, 0.001, 1.0);

    const double slenderness = a.max_xy_mm > 1.0 ? a.height_mm / a.max_xy_mm : 0.0;
    a.aspect_ratio = slenderness;
    a.tall_narrow  = a.height_mm > 70.0 && a.max_xy_mm < 45.0 && slenderness > 2.2;
    a.needs_brim   = a.tall_narrow || a.max_xy_mm > 110.0 || a.first_layer_contact_ratio < 0.38 || slenderness > 3.5;
    a.is_small_part     = a.volume_mm3 > 0.0 && a.volume_mm3 < 12000.0;
    a.thin_feature_risk = a.max_xy_mm < 22.0 && a.height_mm > 30.0 && a.volume_mm3 < 35000.0;
    a.large_flat_top    = surface > 0. && upward / surface > 0.12 && a.height_mm < 35.0 && a.max_xy_mm > 80.0;

    int complexity = int(std::min(38.0, a.overhang_face_ratio * 130.0));
    if (a.tall_narrow)
        complexity += 16;
    if (a.thin_feature_risk)
        complexity += 14;
    if (a.first_layer_contact_ratio < 0.32)
        complexity += 18;
    if (slenderness > 4.0)
        complexity += 12;
    if (a.height_mm > 140.0)
        complexity += 10;
    if (a.max_xy_mm > 170.0)
        complexity += 8;
    if (a.large_flat_top)
        complexity += 6;
    a.complexity_score = std::min(100, complexity);
    return a;
}

// Settings apply to the whole plate, so every figure keeps its worst case.
void merge_worst(ModelAnalysis& out, const ModelAnalysis& a)
{
    out.volume_mm3 += a.volume_mm3;
    out.max_part_volume_mm3       = std::max(out.max_part_volume_mm3, a.max_part_volume_mm3);
    out.height_mm                 = std::max(out.height_mm, a.height_mm);
    out.max_xy_mm                 = std::max(out.max_xy_mm, a.max_xy_mm);
    out.overhang_face_ratio       = std::max(out.overhang_face_ratio, a.overhang_face_ratio);
    out.overhang_ratio            = out.overhang_face_ratio;
    out.max_overhang_angle_deg    = std::max(out.max_overhang_angle_deg, a.max_overhang_angle_deg);
    out.min_xy_footprint_mm2      = std::min(out.min_xy_footprint_mm2, a.min_xy_footprint_mm2);
    out.first_layer_contact_ratio = std::min(out.first_layer_contact_ratio, a.first_layer_contact_ratio);
    out.aspect_ratio              = std::max(out.aspect_ratio, a.aspect_ratio);
    out.complexity_score          = std::max(out.complexity_score, a.complexity_score);
    out.needs_brim        = out.needs_brim || a.needs_brim;
    out.tall_narrow       = out.tall_narrow || a.tall_narrow;
    out.thin_feature_risk = out.thin_feature_risk || a.thin_feature_risk;
    out.large_flat_top    = out.large_flat_top || a.large_flat_top;
    out.is_small_part     = out.is_small_part && a.is_small_part;
}

// XY size of the usable part of the bed, or false when the config has no bed.
bool usable_bed_size(const DynamicPrintConfig& config, Vec2d& out)
{
    const ConfigOptionPoints* bed_opt = config.has("printable_area") ? config.opt<ConfigOptionPoints>("printable_area") : nullptr;
    if (!bed_opt || bed_opt->values.empty())
        return false;
    BoundingBoxf bed_bb;
    for (const Vec2d& p : bed_opt->values)
        bed_bb.merge(p);
    const double margin = 5.0;
    out = (bed_bb.size() - Vec2d(2. * margin, 2. * margin)).cwiseMax(Vec2d(1., 1.));
    return true;
}

} // namespace

ModelAnalysis MeshGeometryAnalyzer::analyze(const Model& model, const DynamicPrintConfig& config)
{
    return analyze_objects(model.objects, config);
}

ModelAnalysis MeshGeometryAnalyzer::analyze_objects(const std::vector<ModelObject*>& objects,
                                                    const DynamicPrintConfig& config)
{
    int threshold_angle = config_get_int(config, "support_threshold_angle", DEFAULT_THRESHOLD_DEG);
    if (threshold_angle <= 0)
        threshold_angle = DEFAULT_THRESHOLD_DEG;
    const double cos_threshold = std::cos(Geometry::deg2rad(double(threshold_angle)));

    Vec2d      bed_size = Vec2d::Zero();
    const bool has_bed  = usable_bed_size(config, bed_size);
    double     bed_scale = 1.0;

    ModelAnalysis a;
    bool          any = false;
    for (const ModelObject* obj : objects) {
        if (!obj)
            continue;

        std::vector<Transform3d> placements;
        for (const ModelInstance* inst : obj->instances)
            if (inst && inst->printable)
                placements.emplace_back(inst->get_matrix());
        if (placements.empty())
            placements.emplace_back(obj->instances.empty() || !obj->instances.front() ? Transform3d(Transform3d::Identity())
                                                                                       : obj->instances.front()->get_matrix());

        std::vector<std::pair<Transform3d, ModelAnalysis>> done; // copies usually only differ in their XY position
        for (Transform3d m : placements) {
            m.translation().x() = 0.;
            m.translation().y() = 0.;
            auto it = std::find_if(done.begin(), done.end(), [&m](const auto& d) { return d.first.isApprox(m, 1e-6); });
            if (it == done.end())
                it = done.emplace(done.end(), m, analyze_instance(*obj, m, cos_threshold));
            const ModelAnalysis& one = it->second;
            if (one.height_mm <= 0.)
                continue;
            if (any)
                merge_worst(a, one);
            else
                a = one;
            any = true;
            if (has_bed) {
                BoundingBoxf3 bb;
                for (const ModelVolume* vol : obj->volumes)
                    if (vol && vol->is_model_part())
                        bb.merge(vol->mesh().transformed_bounding_box(m * vol->get_matrix()));
                bed_scale = std::min({ bed_scale, bed_size.x() / std::max(0.1, bb.size().x()),
                                       bed_size.y() / std::max(0.1, bb.size().y()) });
            }
        }
    }
    if (!any)
        return a;

    // The loaded filament when it is known, otherwise a guess from the shape.
    a.suggested_material = MaterialAdvisor::detect_filament_family(config);
    if (a.suggested_material.empty()) {
        if (a.height_mm > 160.0 || (a.max_xy_mm > 150.0 && a.height_mm > 60.0))
            a.suggested_material = "ABS";
        else if (a.overhang_face_ratio > 0.28 || a.large_flat_top)
            a.suggested_material = "PETG";
        else
            a.suggested_material = "PLA";
    }

    if (has_bed) {
        a.bed_scale_factor = bed_scale;
        a.fits_bed         = bed_scale >= 0.995;
        if (!a.fits_bed)
            a.suggested_orientation_hint = "Model exceeds the printable area — use Scale to fit";
    }
    if (a.suggested_orientation_hint.empty() && a.tall_narrow)
        a.suggested_orientation_hint = "Lay the model flat for better bed adhesion";

    return a;
}

} // namespace BambuSmartPrint
} // namespace Slic3r
