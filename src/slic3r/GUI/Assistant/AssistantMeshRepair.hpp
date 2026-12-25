#ifndef slic3r_AssistantMeshRepair_hpp_
#define slic3r_AssistantMeshRepair_hpp_

#include "libslic3r/MeshAssist/MeshAssistEngine.hpp"
#include "libslic3r/Model.hpp"

#include <string>
#include <utility>

namespace Slic3r { namespace GUI {

/** Repair one part. The mesh gets new triangles, so what is painted on it is carried over, as Fix Model does. */
inline bool repair_model_part(ModelVolume& part, std::string& error)
{
    TriangleMesh mesh = part.mesh();
    std::string  why;
    if (!MeshAssist::repair(mesh, &why) || mesh.empty()) {
        error = why.empty() ? "Mesh repair failed" : why;
        return false;
    }
    const auto painting = part.save_painting();
    part.set_mesh(std::move(mesh));
    part.calculate_convex_hull();
    part.invalidate_convex_hull_2d();
    part.set_new_unique_id();
    part.restore_painting(painting);
    return true;
}

struct AssistantRepairReport
{
    int         broken{0};   // parts that needed a repair
    int         repaired{0}; // of those, repaired
    int         open_edges_before{0};
    int         open_edges_after{0};
    std::string error; // of the last part that could not be repaired
};

/** Repair every part of the model that needs it. Modifiers are not printed and stay as they are. */
inline AssistantRepairReport repair_model_parts(ModelObject& object)
{
    AssistantRepairReport out;
    for (ModelVolume* part : object.volumes) {
        if (!part || !part->is_model_part())
            continue;
        const MeshAssist::MeshHealthReport before = MeshAssist::analyze(part->mesh());
        if (!MeshAssist::needs_repair(before))
            continue;
        ++out.broken;
        out.open_edges_before += before.open_edges;
        if (repair_model_part(*part, out.error))
            ++out.repaired;
        out.open_edges_after += MeshAssist::analyze(part->mesh()).open_edges;
    }
    return out;
}

}} // namespace

#endif
