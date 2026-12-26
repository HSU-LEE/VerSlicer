// VerSlicer web engine: a small command interface over libslic3r, called from a Web Worker.
//
// Commands go through call(name, json) -> json. Meshes, tool paths and files are passed as
// typed arrays or through Emscripten's in-memory file system, never as JSON.
#include <emscripten.h>
#include <emscripten/bind.h>
#include <emscripten/val.h>

#include <algorithm>
#include <cmath>
#include <fstream>
#include <functional>
#include <map>
#include <memory>
#include <optional>
#include <regex>
#include <set>
#include <sstream>
#include <string>
#include <vector>

#include <boost/algorithm/string.hpp>
#include <boost/filesystem.hpp>
#include <boost/log/core.hpp>
#include <boost/log/expressions.hpp>
#include <boost/log/trivial.hpp>
#include <nlohmann/json.hpp>
#include <openssl/md5.h>

#include "libslic3r/libslic3r.h"
#include "libslic3r/AppConfig.hpp"
#include "libslic3r/BambuSmartPrint/MeshGeometryAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/ChangeEffects.hpp"
#include "libslic3r/BuildVolume.hpp"
#include "libslic3r/CSGMesh/ModelToCSGMesh.hpp"
#include "libslic3r/CSGMesh/PerformCSGMeshBooleans.hpp"
#include "libslic3r/ClipperUtils.hpp"
#include "libslic3r/CutUtils.hpp"
#include "libslic3r/FlushVolCalc.hpp"
#include "libslic3r/Format/3mf.hpp"
#include "libslic3r/Format/DRC.hpp"
#include "libslic3r/Format/STL.hpp"
#include "libslic3r/Format/bbs_3mf.hpp"
#include "libslic3r/GCode/GCodeProcessor.hpp"
#include "libslic3r/GCode/ThumbnailData.hpp"
#include "libslic3r/GCode/WipeTower.hpp"
#include "libslic3r/GCode/WipeTower2.hpp"
#include "libslic3r/MeshAssist/MeshAssistEngine.hpp"
#include "libslic3r/Model.hpp"
#include "libslic3r/ModelArrange.hpp"
#include "libslic3r/Orient.hpp"
#include "libslic3r/ParameterUtils.hpp"
#include "libslic3r/PresetBundle.hpp"
#include "libslic3r/Print.hpp"
#include "libslic3r/PrintConfig.hpp"
#include "libslic3r/QuadricEdgeCollapse.hpp"
#include "libslic3r/TriangleMesh.hpp"
#include "libslic3r/TriangleSelector.hpp"
#include "libslic3r/Utils.hpp"
#include "libslic3r/miniz_extension.hpp"
#include "libslic3r_version.h"

#include "slic3r/GUI/Assistant/AssistantPurposeProfiles.hpp"
#include "slic3r/GUI/Assistant/AssistantSettingSearch.hpp"
#include "slic3r/GUI/Assistant/AssistantWeakSpots.hpp"

#ifdef __EMSCRIPTEN_PTHREADS__
#include <tbb/global_control.h>
#endif

extern "C" void mi_register_deferred_free(void (*)(bool, unsigned long long, void*), void*); // of the allocator, -sMALLOC=mimalloc

using namespace Slic3r;
using json = nlohmann::json;
namespace em = emscripten;

namespace {

EM_JS(void, vs_progress, (int percent, const char* text), {
    if (Module["onProgress"]) Module["onProgress"](percent, UTF8ToString(text));
});

// While it slices the engine reads no messages. The page is asked instead whether to stop, at most ten times a second;
// mimalloc calls this again and again while anything is computed.
EM_JS(int, vs_should_stop, (), { return Module["shouldStop"] && Module["shouldStop"]() ? 1 : 0; });
Print* slicing_now = nullptr;
void look_for_stop(bool, unsigned long long, void*)
{
    static double next = 0;
    if (!slicing_now || slicing_now->canceled() || emscripten_get_now() < next) return;
    next = emscripten_get_now() + 100;
    if (vs_should_stop()) slicing_now->cancel();
}
struct Stoppable // for as long as a slice runs
{
    explicit Stoppable(Print* print) { slicing_now = print; mi_register_deferred_free(look_for_stop, nullptr); }
    ~Stoppable() { slicing_now = nullptr; }
};

constexpr const char* DATA_DIR = "/data";
constexpr const char* RES_DIR  = "/resources";
constexpr const char* WEB_USER = "default";
constexpr double      PLATE_GAP = 1. / 5.; // LOGICAL_PART_PLATE_GAP in PartPlate.cpp: 3MF files depend on it

// What a file with several sliced plates says about each. The G-code itself stays with the page.
struct SlicedPlate
{
    PlateData     data;
    PlateBBoxData box;
    ThumbnailData picture;
    Vec2d         tower;
};

// What a project sets for one plate only: bed type, print order, vase mode, pauses and other G-code by height.
struct PlateOwn
{
    DynamicPrintConfig config;
    CustomGCode::Info  gcode{CustomGCode::Mode::MultiExtruder, {}};
    std::set<std::string> chosen;             // settings made for this plate here, not by a project: they stay with it
    bool                  own_gcode = false;  // the same for gcode
    bool                  locked    = false;
    std::optional<Vec2d>  tower;              // where the prime tower stands, or starts looking for a place
    bool                  tower_fixed = false; // put there by hand: it does not look for another one
    std::shared_ptr<const SlicedPlate> sliced; // of the last time; the page knows whether it is still true
};

// Settings a plate can have of its own. The bed type only where the printer has a choice.
const std::set<std::string> PLATE_KEYS = {"curr_bed_type", "skirt_start_angle", "print_sequence", "spiral_mode",
                                          "first_layer_print_sequence", "other_layers_print_sequence", "other_layers_print_sequence_nums"};

struct Snapshot
{
    std::string              name;               // of the step that comes after it
    json                     selection;          // whatever the page wants back
    bool                     models_only = false; // the presets stay as they are
    Model                    model;
    std::map<size_t, int>    plate_of;
    std::vector<std::string> plate_names;
    std::vector<PlateOwn>    plate_own;
    int                      plate = 0;
    std::string              printer, print, filament;
    std::vector<std::string> filament_presets, filament_parents;
    DynamicPrintConfig       printer_cfg, print_cfg, filament_cfg, project_cfg;
};

[[noreturn]] void fail(const std::string& msg) { throw Slic3r::RuntimeError(msg); }

// Reading and writing 3MF gives a Model a temporary folder that its destructor hands to a background
// thread for deletion. There is no such thread here: delete the folder right away.
struct NoBackup
{
    Model& model;
    ~NoBackup() { model.remove_backup_path_if_exist(); }
};

json vec3(const Vec3d& v) { return json::array({v.x(), v.y(), v.z()}); }
Vec3d to_vec3(const json& j) { return Vec3d(j.at(0).get<double>(), j.at(1).get<double>(), j.at(2).get<double>()); }

json option_json(const ConfigOption* opt)
{
    if (!opt) return nullptr;
    if (opt->is_vector()) return static_cast<const ConfigOptionVectorBase*>(opt)->vserialize();
    if (opt->type() == coString) return static_cast<const ConfigOptionString*>(opt)->value; // as set_option() takes it: serialize() writes \\n for line breaks
    return opt->serialize();
}

const char* type_name(ConfigOptionType t)
{
    switch (t) {
    case coFloat: return "float";             case coFloats: return "floats";
    case coInt: return "int";                 case coInts: return "ints";
    case coString: return "string";           case coStrings: return "strings";
    case coPercent: return "percent";         case coPercents: return "percents";
    case coFloatOrPercent: return "float_or_percent"; case coFloatsOrPercents: return "floats_or_percents";
    case coPoint: return "point";             case coPoints: return "points";
    case coPoint3: return "point3";           case coPointsGroups: return "points_groups";
    case coBool: return "bool";               case coBools: return "bools";
    case coEnum: return "enum";               case coEnums: return "enums";
    default: return "other";
    }
}

class Engine
{
public:
    Engine()
    {
        boost::log::core::get()->set_filter(boost::log::trivial::severity >= boost::log::trivial::error);
        for (const char* d : {"/data", "/data/system", "/data/user", "/resources", "/resources/profiles", "/tmp", "/work"})
            boost::filesystem::create_directories(d);
        set_data_dir(DATA_DIR);
        set_resources_dir(RES_DIR);
        set_temporary_dir("/tmp");
        reset_plates();
        register_commands();
    }

    std::string call(const std::string& name, const std::string& args)
    {
        json out;
        try {
            auto it = m_commands.find(name);
            if (it == m_commands.end()) fail("Unknown command: " + name);
            json result = it->second(args.empty() ? json::object() : json::parse(args));
            out = {{"ok", true}, {"result", std::move(result)}};
        } catch (const CanceledException&) {
            out = {{"ok", false}, {"error", "canceled"}, {"canceled", true}};
        } catch (const std::bad_alloc&) {
            out = {{"ok", false}, {"error", "out_of_memory"}, {"out_of_memory", true}};
        } catch (const std::exception& e) {
            out = {{"ok", false}, {"error", e.what()}};
        } catch (...) {
            out = {{"ok", false}, {"error", "Unknown engine error"}};
        }
        return out.dump(-1, ' ', false, json::error_handler_t::replace);
    }

    // Indexed mesh of one volume, in volume coordinates.
    em::val mesh(double object_id, double volume_id)
    {
        const ModelVolume* v = find_volume(find_object(size_t(object_id)), size_t(volume_id));
        return its_to_val(v->mesh().its);
    }

    // Meshes from JavaScript (STEP converted by the page). The solids of one file become the parts of one object,
    // placed as in the file: pass the id returned for the first one as `into`, and `last` with the final one.
    double add_mesh(const std::string& name, const em::val& positions, const em::val& indices, double into, bool last)
    {
        ModelObject* obj = into > 0 ? find_object(size_t(into)) : nullptr;
        if (auto its = mesh_from(positions, indices); !its.indices.empty()) {
            if (obj) obj->add_volume(TriangleMesh(std::move(its)))->name = name;
            else obj = m_model.add_object(name.c_str(), "", TriangleMesh(std::move(its)));
        }
        if (!obj) return 0;
        if (last) finish_new_objects({obj}, true);
        return double(obj->id().id);
    }

    static indexed_triangle_set mesh_from(const em::val& positions, const em::val& indices)
    {
        const std::vector<float>    p = em::convertJSArrayToNumberVector<float>(positions);
        const std::vector<uint32_t> i = em::convertJSArrayToNumberVector<uint32_t>(indices);
        indexed_triangle_set        its;
        its.vertices.reserve(p.size() / 3);
        for (size_t k = 0; k + 2 < p.size(); k += 3) its.vertices.emplace_back(p[k], p[k + 1], p[k + 2]);
        its.indices.reserve(i.size() / 3);
        for (size_t k = 0; k + 2 < i.size(); k += 3) {
            if (i[k] >= its.vertices.size() || i[k + 1] >= its.vertices.size() || i[k + 2] >= its.vertices.size()) return {};
            its.indices.emplace_back(int(i[k]), int(i[k + 1]), int(i[k + 2]));
        }
        its_merge_vertices(its);
        return its;
    }

    // Everything the layer preview needs, one entry per move.
    em::val toolpaths() const
    {
        const auto&           moves = m_result.moves;
        const size_t          n     = moves.size();
        std::vector<float>    pos(n * 3), width(n), height(n), feed(n), fan(n), temp(n), flow(n), time(n);
        std::vector<uint8_t>  type(n), role(n), extruder(n);
        std::vector<uint32_t> line(n), layer(n);
        for (size_t i = 0; i < n; ++i) {
            const auto& m = moves[i];
            pos[3 * i] = m.position.x(); pos[3 * i + 1] = m.position.y(); pos[3 * i + 2] = m.position.z();
            width[i] = m.width; height[i] = m.height;
            feed[i] = m.actual_feedrate > 0.f ? m.actual_feedrate : m.feedrate;
            fan[i] = m.fan_speed; temp[i] = m.temperature; flow[i] = feed[i] * m.mm3_per_mm;
            time[i] = m.time[0];
            type[i] = uint8_t(m.type); role[i] = uint8_t(m.extrusion_role); extruder[i] = m.extruder_id;
            line[i] = m.gcode_id; layer[i] = m.layer_id;
        }
        em::val out = em::val::object();
        auto put = [&out](const char* key, const char* ctor, const auto& v) {
            out.set(key, em::val::global(ctor).new_(em::typed_memory_view(v.size(), v.data())));
        };
        put("pos", "Float32Array", pos);       put("width", "Float32Array", width);
        put("height", "Float32Array", height); put("feed", "Float32Array", feed);
        put("fan", "Float32Array", fan);       put("temp", "Float32Array", temp);
        put("flow", "Float32Array", flow);     put("time", "Float32Array", time);
        put("type", "Uint8Array", type);       put("role", "Uint8Array", role);
        put("extruder", "Uint8Array", extruder); put("line", "Uint32Array", line);
        put("layer", "Uint32Array", layer);
        return out;
    }

    // More values for the preview, one entry per move, only the ones asked for: they take memory. names: "acceleration,jerk"
    em::val toolpath_values(const std::string& names) const
    {
        using Move = GCodeProcessorResult::MoveVertex;
        static const std::map<std::string, float (*)(const Move&)> values = {
            {"feedrate", [](const Move& m) { return m.feedrate; }}, {"actual_feedrate", [](const Move& m) { return m.actual_feedrate; }},
            {"flow", [](const Move& m) { return m.volumetric_rate(); }}, {"actual_flow", [](const Move& m) { return m.actual_volumetric_rate(); }},
            {"acceleration", [](const Move& m) { return m.acceleration; }}, {"jerk", [](const Move& m) { return m.jerk; }},
            {"pressure_advance", [](const Move& m) { return m.pressure_advance; }}, {"layer_duration", [](const Move& m) { return m.layer_duration; }},
            {"color", [](const Move& m) { return float(m.cp_color_id); }}, {"object", [](const Move& m) { return float(m.object_label_id); }}};
        std::vector<std::string> wanted;
        boost::split(wanted, names, boost::is_any_of(","));
        em::val            out = em::val::object();
        std::vector<float> v(m_result.moves.size());
        for (const std::string& name : wanted) {
            const auto it = values.find(name);
            if (it == values.end()) continue;
            std::transform(m_result.moves.begin(), m_result.moves.end(), v.begin(), it->second);
            out.set(name, em::val::global("Float32Array").new_(em::typed_memory_view(v.size(), v.data())));
        }
        return out;
    }

    // Plate picture drawn by the page (RGBA, bottom row first, like OpenGL).
    void set_thumbnail(int w, int h, const em::val& rgba)
    {
        m_thumb.set(unsigned(w), unsigned(h));
        std::vector<uint8_t> px = em::convertJSArrayToNumberVector<uint8_t>(rgba);
        if (px.size() == size_t(w) * size_t(h) * 4) m_thumb.pixels = std::move(px);
        else m_thumb.reset();
    }

    // Painted facets (supports, seam, colour) of one volume for one state, in volume coordinates.
    em::val painted(double object_id, double volume_id, const std::string& kind, int state)
    {
        ModelVolume* v = find_volume(find_object(size_t(object_id)), size_t(volume_id));
        return its_to_val(annotation(v, kind).get_facets(*v, EnforcerBlockerType(state)));
    }

private:
    using Command = std::function<json(const json&)>;
    std::map<std::string, Command> m_commands;

    PresetBundle             m_bundle;
    Model                    m_model;
    std::map<size_t, int>    m_plate_of; // instance id -> plate
    std::vector<std::string> m_plate_names;
    std::vector<PlateOwn>    m_plate_own;    // one for each name
    int                      m_plate = 0;
    std::vector<Snapshot>    m_undo, m_redo;
    struct ToolSteps { Snapshot start; std::vector<Snapshot> undo, redo; };
    std::unique_ptr<ToolSteps> m_tool; // the steps of the job, while a tool counts its own
    Model                    m_clip;           // what was copied
    bool                     m_clip_parts = false;
    std::vector<int>         m_clip_plates;    // of the first copy of each object
    std::unique_ptr<Print>   m_print;
    GCodeProcessorResult     m_result;
    bool                     m_sliced = false;
    int                      m_sliced_plate = 0;
    std::string              m_gcode_path = "/work/plate.gcode";
    Model                    m_sliced_model;
    ThumbnailData            m_thumb;
    json                     m_warnings = json::array();
    bool                     m_no_room_for_tower = false;
    struct { Vec2d size; double height, brim; } m_tower_box{};
    json                     m_left_out = json::array(); // models that stood beside the plate
    std::string              m_auto_flush = "all";       // purge volumes follow: "all", only the "color", or nothing ("disabled")

    // ---- helpers ------------------------------------------------------------------------------

    static em::val its_to_val(const indexed_triangle_set& its)
    {
        static_assert(sizeof(stl_vertex) == 3 * sizeof(float) && sizeof(stl_triangle_vertex_indices) == 3 * sizeof(int));
        em::val out = em::val::object();
        out.set("positions", em::val::global("Float32Array").new_(em::typed_memory_view(
            its.vertices.size() * 3, reinterpret_cast<const float*>(its.vertices.data()))));
        out.set("indices", em::val::global("Uint32Array").new_(em::typed_memory_view(
            its.indices.size() * 3, reinterpret_cast<const uint32_t*>(its.indices.data()))));
        return out;
    }

    ModelObject* find_object(size_t id)
    {
        for (ModelObject* o : m_model.objects)
            if (o->id().id == id) return o;
        fail("No such object");
    }
    static ModelVolume* find_volume(ModelObject* o, size_t id)
    {
        for (ModelVolume* v : o->volumes)
            if (v->id().id == id) return v;
        fail("No such part");
    }
    static ModelInstance* find_instance(ModelObject* o, size_t id)
    {
        for (ModelInstance* i : o->instances)
            if (i->id().id == id) return i;
        fail("No such copy");
    }
    int  plate_of(const ModelInstance* i) const
    {
        auto it = m_plate_of.find(i->id().id);
        return it == m_plate_of.end() ? 0 : it->second;
    }
    void touch() { m_sliced = false; }
    void touch(int plate) { if (m_sliced_plate == plate) touch(); }
    int  plate_arg(const json& a) const
    {
        const int p = a.value("plate", m_plate);
        if (p < 0 || p >= int(m_plate_names.size())) fail("No such plate");
        return p;
    }
    void reset_plates(size_t count = 1) { m_plate_names.assign(count, ""); m_plate_own.assign(count, {}); m_plate = 0; }

    // As many as the program takes. Printers with a tool for each filament cannot take more filaments than tools.
    int max_filaments() const
    {
        const auto* nozzles = m_bundle.printers.get_edited_preset().config.option<ConfigOptionFloats>("nozzle_diameter");
        return !is_bbl() && nozzles && nozzles->values.size() > 1 ? int(nozzles->values.size()) : int(MAXIMUM_EXTRUDER_NUMBER);
    }
    void set_filament_count(int n)
    {
        n = std::clamp(n, 1, max_filaments());
        const size_t before = m_bundle.filament_presets.size();
        const auto   multi = m_bundle.project_config.option<ConfigOptionStrings>("filament_multi_colour", true)->values, types = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour_type", true)->values;
        m_bundle.set_num_filaments(unsigned(n), std::string()); // forgets the colours of filaments that have several
        for (size_t i = 0; i < std::min({before, size_t(n), multi.size(), types.size()}); ++i) {
            m_bundle.project_config.option<ConfigOptionStrings>("filament_multi_colour")->values[i] = multi[i];
            m_bundle.project_config.option<ConfigOptionStrings>("filament_colour_type")->values[i]  = types[i];
        }
        auto& colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true)->values;
        for (size_t i = before; i < colors.size(); ++i) colors[i].clear(); // a new spool gets a colour of its own
        fill_colors();
        for (int i = std::min(int(before), n - 1); i < n; ++i) auto_flush_volumes(i);
        limit_filaments();
        touch();
    }
    // Nothing may name a filament that is not there. The order of filaments on a plate lists all of them.
    void limit_filaments()
    {
        const int n = int(m_bundle.filament_presets.size());
        for (ModelObject* o : m_model.objects) {
            if (o->config.has("extruder") && o->config.extruder() > n) o->config.set("extruder", 1);
            for (ModelVolume* v : o->volumes) {
                if (v->config.has("extruder") && v->config.extruder() > n) v->config.set("extruder", 1);
                v->update_extruder_count(n);
            }
        }
        for (PlateOwn& own : m_plate_own)
            change_orders(own, [n](std::vector<int>& order) {
                order.erase(std::remove_if(order.begin(), order.end(), [n](int f) { return f > n; }), order.end());
                for (int f = 1; f <= n; ++f) if (std::find(order.begin(), order.end(), f) == order.end()) order.push_back(f);
            });
    }
    static void change_orders(PlateOwn& own, const std::function<void(std::vector<int>&)>& f)
    {
        if (auto* first = own.config.option<ConfigOptionInts>("first_layer_print_sequence"); first && !first->values.empty() && first->values.front() != 0) f(first->values);
        auto others = other_orders(own.config);
        if (others.empty()) return;
        for (LayerPrintSequence& one : others) f(one.second);
        int              number = 0;
        std::vector<int> flat;
        get_other_layers_print_sequence(others, number, flat);
        own.config.set_key_value("other_layers_print_sequence", new ConfigOptionInts(flat));
        own.config.set_key_value("other_layers_print_sequence_nums", new ConfigOptionInt(number));
    }

    // Takes one filament out; the ones after it move up everywhere. What used it gets `into`, or the first one.
    // Plater::on_filaments_delete, ObjectList::update_filament_values_for_items_when_delete_filament.
    json remove_filament(const json& a)
    {
        const int slot = a.at("slot"), count = int(m_bundle.filament_presets.size());
        int       into = a.contains("into") && !a["into"].is_null() ? a["into"].get<int>() : -1;
        if (slot < 0 || slot >= count || into >= count || into == slot) fail("No such filament slot");
        // The presets hold at least one spool for each nozzle: PresetBundle::update_multi_material_filament_presets.
        const auto* nozzles = m_bundle.printers.get_edited_preset().config.option<ConfigOptionFloats>("nozzle_diameter");
        if (count <= std::max(1, int(nozzles ? nozzles->size() : 1))) fail("last_filament");
        if (into > slot) --into;
        m_bundle.update_num_filaments(unsigned(slot));
        fill_colors();
        const int  n = count - 1;
        const auto next = [&](int e, int instead) { return e == slot + 1 ? (into >= 0 ? into + 1 : instead) : e > slot + 1 ? e - 1 : e; }; // numbers from 1
        // A support or wall filament set to the one that goes is not set any more.
        const auto change = [&](DynamicPrintConfig& config, bool job) {
            for (const char* key : {"support_filament", "support_interface_filament", "wall_filament", "sparse_infill_filament", "solid_infill_filament", "wipe_tower_filament"}) {
                auto* o = dynamic_cast<ConfigOptionInt*>(config.option(key));
                if (!o || o->value == 0) continue;
                if (o->value != slot + 1) o->value = next(o->value, 0);
                else if (job) o->value = boost::contains(key, "support") || boost::contains(key, "tower") ? 0 : next(o->value, 1);
                else config.erase(key);
            }
        };
        for (ModelObject* o : m_model.objects) {
            const auto edit = [&](ModelConfigObject& c, int instead) {
                DynamicPrintConfig own = c.get();
                change(own, false);
                if (own.has("extruder")) own.set_key_value("extruder", new ConfigOptionInt(next(own.option("extruder")->getInt(), instead)));
                c.assign_config(own);
            };
            for (ModelVolume* v : o->volumes) {
                v->update_extruder_count_when_delete_filament(n, slot + 1, into + 1); // paint; 0 is the filament of the part
                edit(v->config, 1);
            }
            edit(o->config, 1);
            for (auto& [range, config] : o->layer_config_ranges)
                if (config.has("extruder")) config.set("extruder", next(config.option("extruder")->getInt(), 0));
        }
        change(m_bundle.prints.get_edited_preset().config, true);
        m_bundle.prints.update_dirty();
        for (PlateOwn& own : m_plate_own) {
            auto& items = own.gcode.gcodes;
            if (into < 0) items.erase(std::remove_if(items.begin(), items.end(), [&](const CustomGCode::Item& i) { return i.type == CustomGCode::ToolChange && i.extruder == slot + 1; }), items.end());
            for (CustomGCode::Item& i : items) if (i.type == CustomGCode::ToolChange || i.type == CustomGCode::ColorChange) i.extruder = next(i.extruder, 1);
            change_orders(own, [slot](std::vector<int>& order) {
                order.erase(std::remove(order.begin(), order.end(), slot + 1), order.end());
                for (int& f : order) if (f > slot + 1) --f;
            });
        }
        m_bundle.update_compatible(PresetSelectCompatibleType::Never);
        touch();
        return state();
    }

    static FacetsAnnotation& annotation(ModelVolume* v, const std::string& kind)
    {
        if (kind == "support") return v->supported_facets;
        if (kind == "seam") return v->seam_facets;
        if (kind == "color") return v->mmu_segmentation_facets;
        if (kind == "fuzzy") return v->fuzzy_skin_facets;
        fail("Unknown paint kind");
    }

    BoundingBoxf bed_box() const
    {
        const auto* area = m_bundle.printers.get_edited_preset().config.option<ConfigOptionPoints>("printable_area");
        BoundingBoxf bb;
        if (area) for (const Vec2d& p : area->values) bb.merge(p);
        if (!bb.defined) bb = BoundingBoxf(Vec2d(0, 0), Vec2d(256, 256));
        return bb;
    }

    // A new object: dropped on the bed; moved to the plate centre when it brings no position of its own.
    void finish_new_objects(const ModelObjectPtrs& objs, bool center, bool sunk = false) // sunk: a model may stay sunk into the plate
    {
        const BoundingBoxf bed = bed_box();
        for (ModelObject* o : objs) {
            if (o->instances.empty()) o->add_instance();
            for (ModelVolume* v : o->volumes)
                if (v->name.empty()) v->name = o->name;
            if (center) {
                o->center_around_origin();
                for (ModelInstance* i : o->instances) i->set_offset(Vec3d(bed.center().x(), bed.center().y(), i->get_offset(Z)));
            }
            o->ensure_on_bed(sunk);
            for (ModelInstance* i : o->instances) m_plate_of[i->id().id] = m_plate;
            if (const PlateOwn& own = m_plate_own[m_plate]; own.chosen.count("spiral_mode") && own.config.opt_bool("spiral_mode")) fit_vase(o);
        }
        touch();
    }

    // Puts one copy on the plate by itself, as the program does after moving and turning it (GLCanvas3D::do_rotate).
    // before: its lowest point until now; what was sunk into the plate stays sunk.
    static void put_down(ModelObject* o, size_t copy, double before = 0.)
    {
        const double z = o->get_instance_min_z(copy);
        if (o->instances[copy]->auto_drop && z != 0. && (before >= SINKING_Z_THRESHOLD || z > SINKING_Z_THRESHOLD)) o->translate_instance(copy, Vec3d(0, 0, -z));
    }
    static void put_down_all(ModelObject* o) { for (size_t k = 0; k < o->instances.size(); ++k) put_down(o, k); }

    PresetCollection& collection(const std::string& scope)
    {
        if (scope == "print") return m_bundle.prints;
        if (scope == "filament") return m_bundle.filaments;
        if (scope == "printer") return m_bundle.printers;
        fail("Unknown preset kind: " + scope);
    }

    // The options read a number as far as they understand it: "1e3" became 1 where whole numbers are asked for.
    static bool only_numbers(ConfigOptionType type, const std::string& text)
    {
        static const std::regex whole(R"(\s*([+-]?\d+(\.\d*)?\s*%?|nil)?\s*)"), any(R"(\s*([+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?\s*%?|nil)?\s*)");
        const auto t = ConfigOptionType(type & ~coVectorType);
        if (t != coInt && t != coFloat && t != coPercent && t != coFloatOrPercent) return true;
        std::vector<std::string> items;
        boost::split(items, text, boost::is_any_of(","));
        return std::all_of(items.begin(), items.end(), [t](const std::string& s) { return std::regex_match(s, t == coInt ? whole : any); });
    }

    static void set_option(ConfigBase& cfg, const std::string& key, const json& value, int index)
    {
        ConfigSubstitutionContext subst(ForwardCompatibilitySubstitutionRule::Disable);
        std::string               text;
        const ConfigOptionDef*    def = print_config_def.get(key);
        if (!def) fail("Unknown setting: " + key);
        if (value.is_string()) text = value.get<std::string>();
        else if (value.is_boolean()) text = value.get<bool>() ? "1" : "0";
        else if (value.is_number_integer()) text = std::to_string(value.get<long long>());
        else if (value.is_number()) { std::ostringstream ss; ss << value.get<double>(); text = ss.str(); }
        else if (value.is_array()) {
            for (const json& v : value) {
                if (!text.empty()) text += def->type == coPointsGroups ? "#" : ",";
                text += v.is_string() ? v.get<std::string>() : v.is_boolean() ? (v.get<bool>() ? "1" : "0") : v.dump();
            }
        } else fail("Unsupported value for " + key);

        if (!only_numbers(def->type, text)) fail("Invalid value for " + key + ": " + text);

        ConfigOption* opt = cfg.optptr(key, true);
        if (index >= 0 && opt && opt->is_vector()) {
            std::unique_ptr<ConfigOption> one(opt->clone());
            auto* vec = static_cast<ConfigOptionVectorBase*>(opt);
            // A string element may hold commas, semicolons or line breaks: set it without parsing.
            if (def->type == coStrings) {
                static_cast<ConfigOptionStrings*>(one.get())->values = {text};
            } else if (!one->deserialize(text) || static_cast<ConfigOptionVectorBase*>(one.get())->size() == 0)
                fail("Invalid value for " + key + ": " + text);
            if (vec->size() <= size_t(index)) {
                if (vec->empty()) vec->resize(index + 1, one.get());
                else vec->resize(index + 1, opt->clone());
            }
            vec->set_at(one.get(), size_t(index), 0);
            return;
        }
        if (def->type == coString) { static_cast<ConfigOptionString*>(opt)->value = text; return; }
        if (def->type == coStrings && value.is_array()) { // texts as they are: G-code is full of semicolons
            auto& texts = static_cast<ConfigOptionStrings*>(opt)->values;
            texts.clear();
            for (const json& v : value) texts.push_back(v.is_string() ? v.get<std::string>() : v.dump());
            return;
        }
        if (!cfg.set_deserialize_nothrow(key, text, subst, false)) fail("Invalid value for " + key + ": " + text);
    }

    json config_json(const ConfigBase& cfg) const
    {
        json out = json::object();
        for (const std::string& k : cfg.keys()) out[k] = option_json(cfg.option(k));
        return out;
    }

    // ---- presets ------------------------------------------------------------------------------

    json load_profiles()
    {
        const std::string printer = m_bundle.printers.get_selected_preset_name();
        // What came inside a project exists nowhere else. Copies of the values: the presets point at vendors that go away.
        struct Guest { std::string file, name, filament_id; DynamicPrintConfig config; Semver version; bool external, embedded; };
        std::vector<std::pair<PresetCollection*, std::vector<Guest>>> guests;
        for (PresetCollection* c : {(PresetCollection*) &m_bundle.prints, (PresetCollection*) &m_bundle.filaments, (PresetCollection*) &m_bundle.printers}) {
            guests.emplace_back(c, std::vector<Guest>());
            for (const Preset& p : *c)
                if (p.is_external || p.is_project_embedded) guests.back().second.push_back({p.file, p.name, p.filament_id, p.config, p.version, p.is_external, p.is_project_embedded});
        }
        m_bundle.reset(false);
        AppConfig app_config; // only carries defaults: the page remembers its own choices
        m_bundle.load_presets(app_config, ForwardCompatibilitySubstitutionRule::EnableSystemSilent);
        for (PresetCollection* c : {(PresetCollection*) &m_bundle.prints, (PresetCollection*) &m_bundle.filaments, (PresetCollection*) &m_bundle.printers})
            for (auto it = c->lbegin(); it != c->end(); ++it) it->is_visible = !it->is_default || c->size() == 1;
        for (auto& [c, list] : guests)
            for (const Guest& g : list) {
                Preset& p = c->load_preset(g.file, g.name, g.config, false, g.version);
                p.is_external = g.external; p.is_project_embedded = g.embedded; p.filament_id = g.filament_id;
            }
        return {{"printers", m_bundle.printers.size()}, {"previous", printer}};
    }

    json select_printer(const std::string& name, bool keep)
    {
        if (!m_bundle.printers.find_preset(name)) fail("Printer profile not loaded: " + name);
        if (!m_bundle.printers.select_preset_by_name(name, true) && m_bundle.printers.get_selected_preset_name() != name)
            fail("Cannot select printer: " + name);
        const Preset&  p   = m_bundle.printers.get_edited_preset();
        const auto     sel = PresetSelectCompatibleType::Always;
        m_bundle.update_multi_material_filament_presets();
        m_bundle.update_compatible(sel, sel);
        if (!keep) {
            const auto* def_print = p.config.option<ConfigOptionString>("default_print_profile");
            if (def_print && !def_print->value.empty()) {
                std::vector<std::string> names; // some profiles list several
                boost::split(names, def_print->value, boost::is_any_of(";"));
                for (std::string& n : names) {
                    boost::trim(n);
                    const Preset* q = m_bundle.prints.find_preset(n);
                    if (q && q->is_compatible) { m_bundle.prints.select_preset_by_name(n, true); break; }
                }
            }
            const auto* def_fil = p.config.option<ConfigOptionStrings>("default_filament_profile");
            if (def_fil && !def_fil->values.empty()) {
                const Preset* q = m_bundle.filaments.find_preset(def_fil->values.front());
                if (!q || !q->is_compatible) q = m_bundle.filaments.find_preset(def_fil->values.front().substr(0, def_fil->values.front().find(" @")) + " @" + name); // a printer of the visitor has filaments made for it
                if (q && q->is_compatible)
                    for (std::string& f : m_bundle.filament_presets) f = q->name;
            }
        }
        // Many profiles name a default that does not exist or does not fit. Never slice with the built-in values then.
        if (const Preset& now = m_bundle.prints.get_selected_preset(); now.is_default || !now.is_compatible || now.config.opt_float("layer_height") > 0.8 * p.config.option<ConfigOptionFloats>("nozzle_diameter")->get_at(0)) {
            const double  middle = p.config.option<ConfigOptionFloats>("nozzle_diameter")->get_at(0) / 2.;
            const Preset* best   = nullptr;
            double        score  = 0;
            for (const Preset& q : m_bundle.prints) {
                if (q.is_default || !q.is_visible || !q.is_compatible || q.config.opt_float("layer_height") > 1.6 * middle) continue;
                const double v = std::abs(q.config.opt_float("layer_height") - middle) + (boost::icontains(q.name, "standard") ? 0. : 1.);
                if (!best || v < score) { best = &q; score = v; }
            }
            if (best) m_bundle.prints.select_preset_by_name(std::string(best->name), true);
        }
        if (int(m_bundle.filament_presets.size()) > max_filaments()) set_filament_count(max_filaments());
        // The plate the printer comes with. Left over from another printer, it would heat the bed for a plate that is not there.
        m_bundle.project_config.set_key_value("curr_bed_type", new ConfigOptionEnum<BedType>(m_bundle.printers.get_edited_preset().get_default_bed_type(&m_bundle)));
        for (PlateOwn& own : m_plate_own) { // meant for the printer before
            own.config.erase("curr_bed_type");
            own.chosen.erase("curr_bed_type");
            own.tower.reset();
            own.tower_fixed = false;
        }
        // Every slot must hold a compatible filament.
        std::string fallback;
        for (const Preset& f : m_bundle.filaments)
            if (f.is_compatible && f.is_visible && !f.is_default) {
                if (fallback.empty()) fallback = f.name;
                if (f.config.opt_string("filament_type", 0u) == "PLA") { fallback = f.name; break; }
            }
        for (std::string& f : m_bundle.filament_presets) {
            const Preset* q = m_bundle.filaments.find_preset(f);
            if ((!q || !q->is_compatible || q->is_default) && !fallback.empty()) f = fallback;
        }
        m_bundle.filaments.select_preset_by_name(m_bundle.filament_presets.front(), true);
        fill_colors();
        m_bundle.update_compatible(sel, sel);
        const size_t spools = m_bundle.filament_presets.size();
        if (m_auto_flush == "all" || m_bundle.project_config.option<ConfigOptionFloats>("flush_volumes_matrix", true)->values.size() != spools * spools * std::max(1, m_bundle.get_printer_extruder_count()))
            for (int i = 0; i < int(spools); ++i) auto_flush_volumes(i);
        touch();
        return state();
    }

    void fill_colors()
    {
        static const char* palette[] = {"#F2754E", "#2E7D6B", "#F4C95D", "#4A6FA5", "#E9E4D8", "#3A3A3C", "#9B5DE5", "#7FB069"};
        auto* colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true);
        colors->values.resize(m_bundle.filament_presets.size());
        for (size_t i = 0; i < colors->values.size(); ++i)
            for (size_t k = i; colors->values[i].empty(); ++k) // the first palette colour nobody uses yet
                if (k >= i + 8 || std::find(colors->values.begin(), colors->values.end(), palette[k % 8]) == colors->values.end())
                    colors->values[i] = palette[k % 8];
        // Several colours belong to the first one: with another one they are gone. Type "0" is a gradient, "1" anything else.
        auto& multi = m_bundle.project_config.option<ConfigOptionStrings>("filament_multi_colour", true)->values;
        auto& types = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour_type", true)->values;
        multi.resize(colors->values.size());
        types.resize(colors->values.size(), "1");
        for (size_t i = 0; i < multi.size(); ++i)
            if (multi[i].find(' ') == std::string::npos || !boost::iequals(multi[i].substr(0, multi[i].find(' ')), colors->values[i])) { multi[i] = colors->values[i]; types[i] = "1"; }
    }

    // How much to purge when changing from or to this slot, from the colours, the nozzle and support materials.
    // Same rules as Sidebar::auto_calc_flushing_volumes_internal and get_min_flush_volumes on the desktop.
    void auto_flush_volumes(int changed) { calc_flush_volumes(m_bundle.project_config.option<ConfigOptionFloats>("flush_volumes_matrix", true)->values, changed); }
    // Also into a table of its own. least: what has to be purged after each filament in any case, for each nozzle.
    void calc_flush_volumes(std::vector<double>& values, int changed, std::vector<std::vector<int>>* least = nullptr)
    {
        const DynamicPrintConfig full = m_bundle.full_config();
        const size_t n = m_bundle.filament_presets.size(), nozzles = std::max(1, m_bundle.get_printer_extruder_count());
        const auto&  colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true)->values;
        if (values.size() != n * n * nozzles) { // another number of nozzles or spools: the whole table anew
            values.assign(n * n * nozzles, 0.);
            changed = -1;
        }
        auto& factors = m_bundle.project_config.option<ConfigOptionFloats>("flush_multiplier", true)->values;
        if (factors.size() != nozzles) factors.resize(nozzles, factors.empty() ? 0.3 : factors.front());
        if ((n < 2 && !least) || colors.size() < n) return;
        const auto*  support = full.option<ConfigOptionBools>("filament_is_support");
        const auto   at      = [](const auto* opt, size_t i, auto otherwise) { return opt && !opt->values.empty() ? decltype(otherwise)(opt->get_at(i)) : otherwise; };
        for (size_t z = 0; z < nozzles; ++z) {
            const int  dataset = at(full.option<ConfigOptionIntsNullable>("nozzle_flush_dataset"), z, 0);
            const int  nozzle  = at(full.option<ConfigOptionFloatsNullable>("nozzle_volume"), z, 0);
            const auto* level_opt = full.option<ConfigOptionInt>("enable_long_retraction_when_cut");
            const int  level   = level_opt ? level_opt->value : 0;
            const double printer_pull = at(full.option<ConfigOptionFloats>("retraction_distances_when_cut"), z, 18.);
            auto matrix = get_flush_volumes_matrix(values, int(z), nozzles);
            for (size_t from = 0; from < n; ++from) {
                const int own  = at(full.option<ConfigOptionBools>("filament_long_retractions_when_cut"), from, 0);
                double    pull = level && at(full.option<ConfigOptionBools>("long_retractions_when_cut"), z, 0) == 1 ? printer_pull : 0.;
                if (own == 0) pull = 0;
                else if (own == 1 && level == LongRectrationLevel::EnableFilament) {
                    pull = at(full.option<ConfigOptionFloats>("filament_retraction_distances_when_cut"), from, printer_pull);
                    if (std::isnan(pull)) pull = printer_pull;
                }
                const int smallest = int(nozzle - PI * 1.75 * 1.75 / 4 * int(pull));
                if (least) { if (from == 0) least->emplace_back(); least->back().push_back(std::max(0, smallest)); }
                FlushVolCalculator calculator(smallest, g_max_flush_volume, dataset);
                for (size_t to = 0; to < n; ++to) {
                    if (from == to || (changed >= 0 && int(from) != changed && int(to) != changed)) continue;
                    ColorRGBA a, b;
                    decode_color(colors[from], a);
                    decode_color(colors[to], b);
                    int v = calculator.calc_flush_vol(a.a_uchar(), a.r_uchar(), a.g_uchar(), a.b_uchar(), b.a_uchar(), b.r_uchar(), b.g_uchar(), b.b_uchar());
                    if (at(support, from, 0)) v = std::max(v, g_min_flush_volume_from_support);
                    if (at(support, to, 0)) v = g_flush_volume_to_support;
                    matrix[n * from + to] = v;
                }
            }
            set_flush_volumes_matrix(values, matrix, int(z), nozzles);
        }
    }

    json preset_list(const PresetCollection& c) const
    {
        json out = json::array();
        for (const Preset& p : c) {
            if (p.is_default || !p.is_visible) continue;
            json e = {{"name", p.name}, {"alias", p.alias.empty() ? p.name : p.alias}, {"compatible", p.is_compatible}, {"user", !p.is_system},
                      {"inherits", p.inherits()}, {"project", p.is_project_embedded}, {"description", p.description}};
            if (!p.bundle_id.empty()) e["bundle"] = p.bundle_id;
            const auto* printers = p.is_system ? nullptr : p.config.option<ConfigOptionStrings>("compatible_printers");
            if (printers) e["compatible_printers"] = printers->values;
            if (p.type == Preset::TYPE_FILAMENT) {
                e["type"]   = p.config.opt_string("filament_type", 0u);
                e["vendor"] = p.config.opt_string("filament_vendor", 0u);
                e["filament_id"] = p.filament_id;
                const auto* color = p.config.option<ConfigOptionStrings>("default_filament_colour");
                e["default_filament_colour"] = color && !color->values.empty() ? color->values.front() : "";
            }
            if (p.type == Preset::TYPE_PRINTER) { e["model"] = p.config.opt_string("printer_model"); e["variant"] = p.config.opt_string("printer_variant"); }
            out.push_back(std::move(e));
        }
        return out;
    }

    json state() const
    {
        const Preset&  printer = m_bundle.printers.get_edited_preset();
        const auto&    pc      = printer.config;
        json           area    = json::array();
        if (const auto* a = pc.option<ConfigOptionPoints>("printable_area"))
            for (const Vec2d& p : a->values) area.push_back({p.x(), p.y()});
        json excluded = json::array();
        if (const auto* a = pc.option<ConfigOptionPoints>("bed_exclude_area"))
            for (const Vec2d& p : a->values) excluded.push_back({p.x(), p.y()});
        json multi = json::array(), gradients = json::array();
        for (size_t i = 0; i < m_bundle.filament_presets.size(); ++i) {
            std::vector<std::string> one;
            const auto *list = m_bundle.project_config.option<ConfigOptionStrings>("filament_multi_colour"), *type = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour_type");
            if (i < list->values.size() && !list->values[i].empty()) boost::split(one, list->values[i], boost::is_any_of(" "), boost::token_compress_on);
            multi.push_back(one);
            gradients.push_back(one.size() > 1 && i < type->values.size() && type->values[i] == "0");
        }
        auto dirty = [](const PresetCollection& c) {
            return json{{"changed", c.current_dirty_options()}, {"differs", c.current_different_from_parent_options()}};
        };
        return {
            {"printer", {{"name", m_bundle.printers.get_selected_preset_name()},
                         {"model", pc.opt_string("printer_model")},
                         {"area", area}, {"excluded", excluded},
                         {"height", pc.opt_float("printable_height")},
                         {"nozzles", pc.option<ConfigOptionFloats>("nozzle_diameter")->values},
                         {"flavor", option_json(pc.option("gcode_flavor"))},
                         {"multi_beds", is_bbl() || pc.opt_bool("support_multi_bed_types")},
                         {"max_filaments", max_filaments()},
                         {"bbl", is_bbl()}}},
            {"print", m_bundle.prints.get_selected_preset_name()},
            {"filament", m_bundle.filaments.get_selected_preset_name()},
            {"filaments", m_bundle.filament_presets},
            {"colors", m_bundle.project_config.option<ConfigOptionStrings>("filament_colour")->values},
            {"multi_colors", multi}, {"gradients", gradients},
            {"bed_type", option_json(m_plate_own[m_plate].config.has("curr_bed_type") ? m_plate_own[m_plate].config.option("curr_bed_type") : m_bundle.project_config.option("curr_bed_type"))},
            {"dirty", {{"print", dirty(m_bundle.prints)}, {"filament", dirty(m_bundle.filaments)}, {"printer", dirty(m_bundle.printers)}}},
            {"undo", m_undo.size()}, {"redo", m_redo.size()}, {"sliced", m_sliced}};
    }

    bool is_bbl() const
    {
        return boost::starts_with(m_bundle.printers.get_edited_preset().config.opt_string("printer_model"), "Bambu Lab");
    }

    json definitions() const
    {
        json out = json::object();
        auto add = [&out](const std::vector<std::string>& keys, const char* scope) {
            for (const std::string& k : keys) {
                const ConfigOptionDef* d = print_config_def.get(k);
                if (!d || out.contains(k)) continue;
                json e = {{"scope", scope}, {"type", type_name(d->type)}, {"label", d->label}, {"full_label", d->full_label},
                          {"category", d->category}, {"tooltip", d->tooltip}, {"unit", d->sidetext},
                          {"mode", d->mode == comSimple ? "simple" : d->mode == comAdvanced ? "advanced" : d->mode == comDevelop ? "develop" : "expert"}};
                if (d->nullable) e["nullable"] = true;
                if (d->multiline || d->full_width) e["multiline"] = true;
                if (d->readonly || k == "extruder_printable_area") e["readonly"] = true; // the desktop locks it too
                if (d->is_code) e["code"] = true;
                if (d->min > -FLT_MAX) e["min"] = d->min;
                if (d->max < FLT_MAX) e["max"] = d->max;
                if (!d->ratio_over.empty()) e["ratio_over"] = d->ratio_over;
                if (!d->enum_values.empty()) { e["values"] = d->enum_values; e["labels"] = d->enum_labels; }
                if (d->gui_type == ConfigOptionDef::GUIType::color) e["color"] = true;
                if (d->gui_type == ConfigOptionDef::GUIType::one_string) e["one_string"] = true;
                // Not default_value itself: its enum lists do not know their names.
                if (d->default_value) e["default"] = option_json(std::unique_ptr<ConfigOption>(d->create_default_option()).get());
                out[k] = std::move(e);
            }
        };
        add(Preset::print_options(), "print");
        add(Preset::filament_options(), "filament");
        add(Preset::printer_options(), "printer");
        add({"curr_bed_type", "filament_colour", "flush_volumes_matrix", "flush_multiplier"}, "project");
        return out;
    }

    // ---- presets of the visitor ----------------------------------------------------------------

    // Copying presets chooses them again and so loses what is changed in them: put that back afterwards.
    struct KeepEdits
    {
        struct One { PresetCollection* list; std::string name; DynamicPrintConfig config; bool dirty; };
        std::vector<One> kept;
        explicit KeepEdits(PresetBundle& b)
        {
            for (PresetCollection* c : {(PresetCollection*) &b.printers, (PresetCollection*) &b.prints, (PresetCollection*) &b.filaments})
                kept.push_back({c, c->get_selected_preset_name(), c->get_edited_preset().config, c->current_is_dirty()});
        }
        ~KeepEdits()
        {
            for (One& one : kept) {
                one.list->select_preset_by_name(one.name, true);
                if (one.dirty && one.list->get_selected_preset_name() == one.name) one.list->get_edited_preset().config = std::move(one.config);
                one.list->update_dirty();
            }
        }
    };

    static std::string user_dir() { return std::string(DATA_DIR) + "/user/" + WEB_USER; }
    void use_user_dir()
    {
        boost::filesystem::create_directories(user_dir());
        m_bundle.update_user_presets_directory(WEB_USER);
    }

    // Presets that came inside a project go with it; what used them gets their parent.
    void drop_project_presets()
    {
        std::map<std::string, std::string> parents;
        for (const Preset& p : m_bundle.filaments) if (p.is_project_embedded) parents[p.name] = p.inherits();
        m_bundle.reset_project_embedded_presets();
        for (std::string& f : m_bundle.filament_presets)
            if (auto it = parents.find(f); it != parents.end()) f = m_bundle.filaments.find_preset(it->second) ? it->second : m_bundle.filaments.get_selected_preset_name();
    }

    // Values of any preset. The chosen one with what is changed in it, as the program compares it; saved: as it was saved.
    json preset_values(const json& a)
    {
        PresetCollection& col = collection(a.at("scope"));
        const std::string name = a.at("name");
        const Preset*     p    = col.find_preset(name, false, a.value("saved", false));
        if (!p) fail("No such preset: " + name);
        const Preset* parent = p->inherits().empty() ? nullptr : col.find_preset2(p->inherits(), true);
        return {{"name", p->name}, {"user", !p->is_system}, {"project", p->is_project_embedded}, {"inherits", p->inherits()}, {"parent", parent ? parent->name : ""},
                {"description", p->description}, {"values", config_json(p->config)}};
    }

    // Preset files and archives of them, as PresetBundle::import_presets reads them.
    struct PresetFile { std::string file, name, scope, inherits, version; };
    static PresetFile look_at_preset(const std::string& file, const std::string& text)
    {
        PresetFile out{file, "", "", "", ""};
        const json j = json::parse(text, nullptr, false);
        if (!j.is_object()) return out;
        const auto word = [&j](const char* key) { return j.contains(key) && j[key].is_string() ? j[key].get<std::string>() : std::string(); };
        out.name     = word(BBL_JSON_KEY_NAME);
        out.inherits = word(BBL_JSON_KEY_INHERITS);
        out.version  = word(BBL_JSON_KEY_VERSION);
        out.scope    = j.contains("printer_settings_id") ? "printer" : j.contains("print_settings_id") ? "print" : j.contains("filament_settings_id") ? "filament" : "";
        return out;
    }
    static bool is_archive(const std::string& path)
    {
        for (const char* end : {".orca_printer", ".orca_bundle", ".orca_filament", ".zip"}) if (boost::iends_with(path, end)) return true;
        return false;
    }

    // check: only says what is in the files. overwrite: true, or the names of those that may replace a preset that is there.
    json import_presets(const json& a)
    {
        std::vector<std::string> paths = a.at("paths").get<std::vector<std::string>>();
        std::vector<std::pair<PresetFile, std::string>> found; // and the bundle they are in
        for (const std::string& path : paths) {
            if (is_archive(path)) {
                mz_zip_archive zip;
                mz_zip_zero_struct(&zip);
                if (!open_zip_reader(&zip, path)) fail("bad_file");
                std::string bundle;
                std::vector<PresetFile> inside;
                for (mz_uint k = 0; k < mz_zip_reader_get_num_files(&zip); ++k) {
                    mz_zip_archive_file_stat stat;
                    if (!mz_zip_reader_file_stat(&zip, k, &stat) || stat.m_is_directory || stat.m_uncomp_size > (64 << 20)) continue;
                    std::string text(size_t(stat.m_uncomp_size), '\0');
                    if (!text.empty() && !mz_zip_reader_extract_to_mem(&zip, k, text.data(), text.size(), 0)) continue;
                    const std::string file = boost::filesystem::path(stat.m_filename).filename().string();
                    if (file == BUNDLE_STRUCTURE_JSON_NAME) {
                        const json j = json::parse(text, nullptr, false);
                        bundle = j.is_object() ? j.value("name", j.value("bundle_id", std::string("?"))) : "";
                    } else inside.push_back(look_at_preset(file, text));
                }
                close_zip_reader(&zip);
                for (PresetFile& f : inside) found.emplace_back(std::move(f), bundle);
            } else {
                std::ifstream in(path, std::ios::binary);
                if (!in) fail("bad_file");
                std::stringstream text;
                text << in.rdbuf();
                found.emplace_back(look_at_preset(boost::filesystem::path(path).filename().string(), text.str()), "");
            }
        }
        json list = json::array();
        const auto describe = [&] {
            list = json::array();
            for (const auto& [f, bundle] : found) {
                json one = {{"file", f.file}, {"name", f.name}, {"scope", f.scope}, {"bundle", bundle}, {"exists", false}, {"problem", ""}};
                if (f.scope.empty() || f.name.empty() || !Semver::parse(f.version)) one["problem"] = "not_a_preset";
                else {
                    PresetCollection& col = collection(f.scope);
                    const Preset*     old = bundle.empty() ? col.find_preset(f.name, false, true) : nullptr; // those of a bundle have names of their own
                    if (old && (old->is_system || old->is_default)) one["problem"] = "system_name";
                    else if (!f.inherits.empty() && !col.find_preset2(f.inherits, true)) one["problem"] = "no_parent"; // its printer or filament is not loaded
                    one["exists"] = old != nullptr;
                }
                list.push_back(std::move(one));
            }
        };
        describe();
        if (a.value("check", false)) return {{"presets", list}};

        use_user_dir();
        std::set<std::string> names;
        const bool            all = a.contains("overwrite") && a["overwrite"].is_boolean() && a["overwrite"].get<bool>();
        if (a.contains("overwrite") && a["overwrite"].is_array()) for (const json& n : a["overwrite"]) names.insert(n.get<std::string>());
        json       kept = json::array();
        AppConfig  app_config;
        PresetsConfigSubstitutions subst;
        {
            KeepEdits edits(m_bundle);
            subst = m_bundle.import_presets(paths, [&](const std::string& name) {
                if (all || names.count(name)) return 1;
                kept.push_back(name);
                return 0;
            }, ForwardCompatibilitySubstitutionRule::Enable, app_config);
            for (PresetCollection* c : {(PresetCollection*) &m_bundle.prints, (PresetCollection*) &m_bundle.filaments, (PresetCollection*) &m_bundle.printers})
                for (auto it = c->lbegin(); it != c->end(); ++it) if (it->is_external && boost::starts_with(it->file, user_dir())) it->is_external = false; // they are the visitor's from now on, as after a new start
        }
        reload_bundles();
        m_bundle.update_compatible(PresetSelectCompatibleType::Never);
        std::multiset<std::string> done;
        for (const std::string& path : paths) done.insert(boost::filesystem::path(path).filename().string()); // now those that came in
        json replaced = json::array();
        for (const PresetConfigSubstitutions& one : subst)
            for (const ConfigSubstitution& v : one.substitutions) replaced.push_back({{"preset", one.preset_name}, {"key", v.opt_def ? v.opt_def->opt_key : ""}, {"from", v.old_value}, {"to", v.new_value ? v.new_value->serialize() : ""}});
        for (json& one : list) {
            auto it = done.find(one["file"].get<std::string>());
            one["imported"] = it != done.end();
            if (it != done.end()) done.erase(it);
        }
        touch();
        return {{"count", paths.size()}, {"presets", list}, {"kept", kept}, {"replaced", replaced}};
    }

    // The library fills the lists of a bundle only when it reads all presets.
    void reload_bundles()
    {
        for (auto& [id, bundle] : m_bundle.bundles.m_bundles) {
            const auto names = [id = id](const PresetCollection& c) { std::vector<std::string> out; for (const Preset& p : c) if (p.bundle_id == id) out.push_back(p.name); return out; };
            bundle.print_presets    = names(m_bundle.prints);
            bundle.filament_presets = names(m_bundle.filaments);
            bundle.printer_presets  = names(m_bundle.printers);
        }
    }
    json bundles()
    {
        reload_bundles();
        json out = json::array();
        const auto bare = [](const std::vector<std::string>& names) { json list = json::array(); for (const std::string& n : names) list.push_back(n.substr(n.rfind('/') + 1)); return list; };
        std::map<std::string, const BundleMetadata*> sorted;
        for (const auto& [id, b] : m_bundle.bundles.m_bundles) sorted[id] = &b;
        for (const auto& [id, b] : sorted)
            out.push_back({{"id", id}, {"name", b->name}, {"type", b->bundle_type == Subscribed ? "Subscribed" : b->bundle_type == Local ? "Local" : "Default"}, {"author", b->author}, {"version", b->version},
                           {"description", b->description}, {"imported", b->imported_time}, {"printers", bare(b->printer_presets)}, {"filaments", bare(b->filament_presets)}, {"presets", bare(b->print_presets)}});
        return out;
    }
    // PresetBundleDialog::DeleteBundleById. Presets in use: their parent takes over.
    json remove_bundle(const std::string& id)
    {
        auto it = m_bundle.bundles.m_bundles.find(id);
        if (it == m_bundle.bundles.m_bundles.end()) fail("No such bundle");
        const boost::filesystem::path dir = boost::filesystem::path(it->second.path).parent_path();
        m_bundle.bundles.m_bundles.erase(it);
        bool changed = false;
        for (PresetCollection* c : {(PresetCollection*) &m_bundle.printers, (PresetCollection*) &m_bundle.prints, (PresetCollection*) &m_bundle.filaments}) {
            std::map<std::string, std::string> gone;
            for (const Preset& p : *c) if (p.bundle_id == id) gone[p.name] = p.inherits();
            if (gone.empty()) continue;
            const auto instead = [&](const std::string& name) { const auto g = gone.find(name); return g == gone.end() ? name : c->find_preset(g->second) && !gone.count(g->second) ? g->second : std::string(); };
            const std::string        selected = c->get_selected_preset_name();
            const DynamicPrintConfig edited   = c->get_edited_preset().config;
            for (const auto& one : gone) c->delete_preset(one.first, true);
            const std::string next = instead(selected);
            c->select_preset_by_name(next.empty() ? c->first_compatible().name : next, true);
            if (next == selected) { c->get_edited_preset().config = edited; c->update_dirty(); }
            else changed = true;
            if (c == (PresetCollection*) &m_bundle.filaments)
                for (std::string& f : m_bundle.filament_presets) if (gone.count(f)) { const std::string other = instead(f); f = other.empty() ? c->get_selected_preset_name() : other; changed = true; }
        }
        boost::system::error_code ec;
        if (dir.string().size() > user_dir().size() && boost::starts_with(dir.string(), user_dir())) boost::filesystem::remove_all(dir, ec);
        m_bundle.update_compatible(PresetSelectCompatibleType::Always);
        if (changed) touch();
        json now = state();
        now["changed"] = changed;
        return now;
    }

    // What there is to export: ExportConfigsDialog::data_init. printers: those the visitor has; without it all that are loaded.
    struct Exportable
    {
        std::map<std::string, std::vector<const Preset*>> filaments, processes; // of a printer
        std::map<std::string, std::vector<std::pair<std::string, const Preset*>>> spools; // name of a filament -> maker of the printer, preset
    };
    Exportable exportable(const PresetBundle& b, const json& a, PresetBundle& work)
    {
        Exportable out;
        work = b;
        std::set<std::string> wanted;
        if (a.contains("printers")) for (const json& n : a["printers"]) wanted.insert(n.get<std::string>());
        std::vector<std::string> printers;
        for (const Preset& p : b.printers) if (p.is_visible && !p.is_default && !p.is_project_embedded && (!p.is_system || wanted.empty() || wanted.count(p.name))) printers.push_back(p.name);
        const bool own = std::any_of(b.filaments.begin(), b.filaments.end(), [](const Preset& p) { return p.is_user(); }) || std::any_of(b.prints.begin(), b.prints.end(), [](const Preset& p) { return p.is_user(); });
        for (const std::string& name : printers) {
            if (!own) break;
            work.printers.select_preset_by_name(name, true);
            work.update_compatible(PresetSelectCompatibleType::Always);
            for (const Preset& p : work.filaments) if (p.is_user() && p.is_compatible) out.filaments[name].push_back(b.filaments.find_preset(p.name));
            for (const Preset& p : work.prints) if (p.is_user() && p.is_compatible) out.processes[name].push_back(b.prints.find_preset(p.name));
        }
        for (const Preset& p : b.filaments) {
            if (!p.can_overwrite()) continue;
            const Preset* base = b.filaments.get_preset_base(p);
            if (!base) continue;
            const size_t      at      = base->name.rfind('@');
            const std::string machine = at == std::string::npos ? "" : boost::trim_left_copy(base->name.substr(at + 1));
            out.spools[at == std::string::npos ? base->name : boost::trim_right_copy(base->name.substr(0, at))].emplace_back(machine.substr(0, machine.find(' ')), &p);
        }
        return out;
    }
    json export_list(const json& a)
    {
        PresetBundle     work;
        const Exportable e     = exportable(m_bundle, a, work);
        const auto       names = [](const std::vector<const Preset*>& list) { json out = json::array(); for (const Preset* p : list) out.push_back(p->name); return out; };
        json             printers = json::array(), filaments = json::array();
        for (const Preset& p : m_bundle.printers) {
            if (p.is_default || p.is_project_embedded || !p.is_visible) continue;
            const auto f = e.filaments.find(p.name), q = e.processes.find(p.name);
            if (p.is_system && f == e.filaments.end() && q == e.processes.end()) continue;
            printers.push_back({{"name", p.name}, {"user", !p.is_system}, {"filaments", f == e.filaments.end() ? json::array() : names(f->second)}, {"processes", q == e.processes.end() ? json::array() : names(q->second)}});
        }
        for (const auto& [name, list] : e.spools) {
            json presets = json::array();
            for (const auto& one : list) presets.push_back(one.second->name);
            filaments.push_back({{"name", name}, {"presets", presets}});
        }
        return {{"printers", printers}, {"filaments", filaments}};
    }
    // One archive as ExportConfigsDialog writes it. kind: printer_bundle and filament_bundle for one name, printers, filaments and processes for a list.
    json export_presets(const json& a)
    {
        const std::string        kind = a.at("kind"), path = a.at("path");
        std::vector<std::string> names;
        if (a.contains("name")) names.push_back(a["name"]);
        else names = a.at("names").get<std::vector<std::string>>();
        if (names.empty()) fail("nothing_chosen");
        PresetBundle     work;
        const Exportable e = exportable(m_bundle, a, work);
        std::vector<std::pair<std::string, std::string>> files; // name in the archive, content
        const auto content = [](const Preset& p) {
            // Whole for a printer, without the address and the password of its print server; as saved for the others.
            const std::string temp = "/work/preset.json";
            Preset            copy = p;
            if (p.type == Preset::TYPE_PRINTER) for (const char* key : {"print_host", "print_host_webui", "printhost_apikey", "printhost_cafile", "printhost_user", "printhost_password", "printhost_port"}) copy.config.erase(key);
            if (p.type == Preset::TYPE_PRINTER || p.file.empty() || p.is_project_embedded || !boost::filesystem::exists(p.file)) { copy.file = temp; copy.is_project_embedded = false; copy.save(nullptr); }
            else copy.file = p.file;
            std::ifstream     in(copy.file, std::ios::binary);
            std::stringstream text;
            text << in.rdbuf();
            in.close();
            boost::system::error_code ec;
            boost::filesystem::remove(temp, ec);
            return text.str();
        };
        const auto file_name = [](const Preset& p) { return p.name.substr(p.name.rfind('/') + 1) + ".json"; };
        std::time_t       now = std::time(nullptr);
        char              clock[32];
        std::strftime(clock, sizeof(clock), "%Y%m%d%H%M%S", std::localtime(&now));
        json structure = {{"version", ""}, {"bundle_id", "offline_" + names.front() + "_" + clock}};
        if (kind == "printer_bundle") {
            const Preset* printer = m_bundle.printers.find_preset(names.front(), false);
            if (!printer) fail("No such preset: " + names.front());
            structure["bundle_type"]         = "printer config bundle";
            structure["printer_preset_name"] = printer->name;
            const auto put = [&](const char* folder, const std::vector<const Preset*>& list) {
                json out = json::array();
                for (const Preset* p : list) { files.emplace_back(std::string(folder) + "/" + file_name(*p), content(*p)); out.push_back(files.back().first); }
                return out;
            };
            const auto of = [&](const auto& map) { const auto it = map.find(printer->name); return it == map.end() ? std::vector<const Preset*>() : it->second; };
            structure["printer_config"]  = put("printer", {m_bundle.printers.find_preset(names.front(), false)});
            structure["filament_config"] = put("filament", of(e.filaments));
            structure["process_config"]  = put("process", of(e.processes));
        } else if (kind == "filament_bundle") {
            const auto it = e.spools.find(names.front());
            if (it == e.spools.end()) fail("No such filament: " + names.front());
            structure["bundle_type"]   = "filament config bundle";
            structure["filament_name"] = names.front();
            std::map<std::string, json> makers;
            std::set<std::pair<std::string, std::string>> seen;
            for (const auto& [maker, p] : it->second) {
                if (maker.empty() || !seen.emplace(maker, p->name).second) continue;
                files.emplace_back(maker + "/" + file_name(*p), content(*p));
                makers[maker].push_back(files.back().first);
            }
            for (const auto& [maker, list] : makers) structure["printer_vendor"].push_back({{"vendor", maker}, {"filament_path", list}});
        } else {
            std::set<std::string> seen;
            const auto put = [&](const Preset* p) { if (p && seen.insert(p->name).second) files.emplace_back(file_name(*p), content(*p)); };
            for (const std::string& name : names) {
                if (kind == "printers") put(m_bundle.printers.find_preset(name, false));
                else if (kind == "filaments") { if (const auto it = e.spools.find(name); it != e.spools.end()) for (const auto& one : it->second) put(one.second); }
                else if (kind == "processes") { if (const auto it = e.processes.find(name); it != e.processes.end()) for (const Preset* p : it->second) put(p); }
                else fail("Unknown kind: " + kind);
            }
            structure = nullptr;
        }
        if (files.empty()) fail("nothing_chosen");
        mz_zip_archive zip;
        mz_zip_zero_struct(&zip);
        if (!open_zip_writer(&zip, path)) fail("export_failed");
        if (!structure.is_null()) files.emplace_back(BUNDLE_STRUCTURE_JSON_NAME, structure.dump());
        bool ok = true;
        for (const auto& [name, text] : files) ok = ok && mz_zip_writer_add_mem(&zip, name.c_str(), text.data(), text.size(), MZ_DEFAULT_COMPRESSION);
        ok = mz_zip_writer_finalize_archive(&zip) && ok;
        close_zip_writer(&zip);
        if (!ok) fail("export_failed");
        json list = json::array();
        for (const auto& f : files) list.push_back(f.first);
        return {{"path", path}, {"files", list}};
    }

    // Signs that names of presets cannot have.
    static std::string clean_name(std::string s)
    {
        s.erase(std::remove_if(s.begin(), s.end(), [](char c) { return std::strchr("\n\t\r\v@;", c) && c; }), s.end());
        return boost::trim_copy(s);
    }
    // What stands before " @" in the names of a filament's presets has one id everywhere: get_filament_id in CreatePresetsDialog.cpp.
    std::string filament_id_of(const std::string& name) const
    {
        std::set<std::string> used;
        for (const Preset& p : m_bundle.filaments) {
            const size_t at = p.name.find('@');
            if (at != std::string::npos && at > 0 && p.name.substr(0, at - 1) == name && !p.filament_id.empty() && p.filament_id != "null") return p.filament_id;
            used.insert(p.filament_id);
        }
        const auto id = [](const std::string& text) {
            unsigned char digest[MD5_DIGEST_LENGTH];
            MD5_CTX       md5;
            MD5_Init(&md5);
            MD5_Update(&md5, text.data(), text.size());
            MD5_Final(digest, &md5);
            char hex[9];
            for (int k = 0; k < 4; ++k) std::snprintf(hex + 2 * k, 3, "%02x", digest[k]);
            return "P" + std::string(hex, 7);
        };
        std::string out = id(name);
        for (int k = 1; used.count(out); ++k) out = id(name + std::to_string(k));
        return out;
    }

    // The presets a new printer can be made from: those of one nozzle of a printer, or the templates.
    // CreatePrinterPresetDialog::load_system_and_user_presets_with_curr_model. The files of the maker have to be in /data/system.
    Preset printer_base(const json& a, PresetBundle& from)
    {
        const std::string vendor = a.at("vendor"), model = a.at("model"), variant = a.at("variant");
        const bool        own = vendor == PRESET_CUSTOM_VENDOR, templates = a.value("template", false);
        const std::string system = std::string(DATA_DIR) + "/" + PRESET_SYSTEM_DIR;
        if (own) from = m_bundle;
        else {
            if (vendor.find('/') != std::string::npos || !boost::filesystem::exists(system + "/" + vendor + ".json")) fail("no_vendor");
            from.load_vendor_configs_from_json(system, vendor, PresetBundle::LoadSystem, ForwardCompatibilitySubstitutionRule::EnableSilent, &m_bundle);
            if (!templates) from.load_user_presets(WEB_USER, ForwardCompatibilitySubstitutionRule::EnableSilent);
        }
        const Preset* found = own ? from.printers.find_custom_preset_by_model_and_variant(model, variant) : from.printers.find_system_preset_by_model_and_variant(model, variant);
        if (!found) fail("no_printer");
        Preset base = *found;
        base.vendor = nullptr;
        if (templates) from.load_vendor_configs_from_json(std::string(RES_DIR) + "/profiles_template", PRESET_TEMPLATE_DIR, PresetBundle::LoadSystem, ForwardCompatibilitySubstitutionRule::EnableSilent);
        else {
            from.printers.select_preset_by_name(base.name, true);
            from.update_compatible(PresetSelectCompatibleType::Always);
        }
        return base;
    }
    json printer_base(const json& a)
    {
        PresetBundle from;
        const Preset base = printer_base(a, from);
        json area = json::array(), filaments = json::array(), processes = json::array();
        for (const Vec2d& p : base.config.option<ConfigOptionPoints>("printable_area")->values) area.push_back({p.x(), p.y()});
        for (const Preset& p : from.filaments) if (p.is_compatible && !p.is_default) filaments.push_back({{"name", p.name}, {"type", p.config.opt_string("filament_type", 0u)}, {"user", !p.is_system}});
        for (const Preset& p : from.prints) if (p.is_compatible && !p.is_default) processes.push_back({{"name", p.name}, {"user", !p.is_system}});
        return {{"printer", base.name}, {"nozzles", base.config.option<ConfigOptionFloats>("nozzle_diameter")->values}, {"area", area}, {"height", base.config.opt_float("printable_height")},
                {"filaments", filaments}, {"processes", processes}};
    }

    // A printer of the visitor, or one of the program's with another nozzle, with filaments and processes of its own: page 2 of CreatePrinterPresetDialog.
    // Makes nothing and says what is there when something of the same name exists and `overwrite` is not set.
    json create_printer(const json& a)
    {
        std::string nozzle = boost::trim_copy(a.at("nozzle").get<std::string>());
        std::replace(nozzle.begin(), nozzle.end(), ',', '.');
        double diameter = 0;
        try { diameter = std::stod(nozzle); } catch (...) {}
        if (!(diameter > 0 && diameter <= 10) || nozzle.find_first_not_of("0123456789.") != std::string::npos) fail("bad_nozzle");
        std::string   name;
        const Preset* like = nullptr; // the printer that gets another nozzle
        if (a.contains("printer")) {
            name = a["printer"];
            for (const Preset& p : m_bundle.printers) if (!p.is_default && p.is_visible && p.config.opt_string("printer_model") == name && m_bundle.printers.get_preset_base(p) == &p) { like = &p; break; }
            if (!like) fail("no_printer");
        } else {
            const std::string vendor = clean_name(a.at("new_vendor")), model = clean_name(a.at("new_model"));
            if (vendor.empty() || model.empty()) fail("empty_name");
            name = vendor + " " + model;
        }
        const std::string preset = name + " " + nozzle + " nozzle";
        if (preset.find_first_of("<>[]:/\\|?*\"") != std::string::npos) fail("bad_name"); // it becomes a file name
        const Preset* old = m_bundle.printers.find_preset(preset, false);
        if (old && (old->is_system || old->is_default)) fail("system_name");

        PresetBundle from;
        Preset       base = printer_base(a, from);
        if (like) base.config.apply_only(like->config, {"printable_area", "printable_height", "bed_custom_model", "bed_custom_texture"}, true);
        else {
            const double x = a.at("size").at(0), y = a.at("size").at(1), dx = a.contains("origin") ? a["origin"].at(0).get<double>() : 0., dy = a.contains("origin") ? a["origin"].at(1).get<double>() : 0., height = a.value("height", base.config.opt_float("printable_height"));
            if (!(x > 0 && y > 0 && dx < x && dy < y && height > 0)) fail("bad_area");
            base.config.set_key_value("printable_area", new ConfigOptionPoints({Vec2d(0. - dx, 0. - dy), Vec2d(x - dx, 0. - dy), Vec2d(x - dx, y - dy), Vec2d(0. - dx, y - dy)}));
            base.config.set_key_value("printable_height", new ConfigOptionFloat(height));
            base.config.set_key_value("bed_custom_model", new ConfigOptionString(a.value("bed_model", "")));
            base.config.set_key_value("bed_custom_texture", new ConfigOptionString(a.value("bed_texture", "")));
        }
        base.config.set_key_value("printer_model", new ConfigOptionString(name));
        base.config.set_key_value("printer_variant", new ConfigOptionString(nozzle));
        auto& nozzles = base.config.option<ConfigOptionFloats>("nozzle_diameter")->values;
        std::fill(nozzles.begin(), nozzles.end(), diameter);

        std::vector<const Preset*> filaments, processes;
        std::vector<std::string>   made_filaments, made_processes, there;
        const auto pick = [&](const char* key, PresetCollection& all, PresetCollection& ours, std::vector<const Preset*>& list, std::vector<std::string>& made) {
            for (const json& n : a.at(key)) {
                const Preset* p = all.find_preset(n.get<std::string>(), false, true);
                if (!p) fail("No such preset: " + n.get<std::string>());
                std::string prefix = p->name.substr(0, p->name.find(" @"));
                std::replace(prefix.begin(), prefix.end(), '/', '-');
                list.push_back(p);
                made.push_back(prefix + " @" + preset);
                if (ours.find_preset(made.back(), false)) there.push_back(made.back());
            }
        };
        pick("filaments", from.filaments, m_bundle.filaments, filaments, made_filaments);
        pick("processes", from.prints, m_bundle.prints, processes, made_processes);
        if (filaments.empty() && std::none_of(m_bundle.filaments.begin(), m_bundle.filaments.end(), [&](const Preset& p) { return boost::ends_with(p.name, " @" + preset); })) fail("no_filament");
        if (processes.empty() && std::none_of(m_bundle.prints.begin(), m_bundle.prints.end(), [&](const Preset& p) { return boost::ends_with(p.name, " @" + preset); })) fail("no_process");
        const json answer = {{"printer", preset}, {"model", name}, {"filaments", made_filaments}, {"processes", made_processes}, {"exists", {{"printer", old != nullptr}, {"presets", there}}}};
        const auto with = [&answer](bool created) { json out = answer; out["created"] = created; return out; };
        if (a.value("check", false) || (!a.value("overwrite", false) && (old || !there.empty()))) return with(false);

        if (a.value("template", false)) // CreatePrinterPresetDialog::generate_process_presets_data
            for (const Preset* p : processes) {
                DynamicPrintConfig& c = const_cast<Preset*>(p)->config;
                for (const char* key : {"layer_height", "initial_layer_print_height"}) c.set_key_value(key, new ConfigOptionFloat(diameter / 2));
                for (const char* key : {"line_width", "initial_layer_line_width", "outer_wall_line_width", "inner_wall_line_width", "top_surface_line_width", "sparse_infill_line_width", "internal_solid_infill_line_width", "support_line_width"})
                    c.set_key_value(key, new ConfigOptionFloatOrPercent(diameter, false));
                c.set_key_value("wall_loops", new ConfigOptionInt(std::max(2, int(std::ceil(2 * 0.4 / diameter)))));
                c.set_key_value("top_shell_layers", new ConfigOptionInt(std::max(5, int(std::ceil(5 * 0.4 / diameter)))));
                c.set_key_value("bottom_shell_layers", new ConfigOptionInt(std::max(3, int(std::ceil(3 * 0.4 / diameter)))));
            }
        use_user_dir();
        {
            KeepEdits                edits(m_bundle);
            std::vector<std::string> failures;
            const auto               id = [this](const std::string& n) { return filament_id_of(n); };
            if (!filaments.empty()) m_bundle.filaments.clone_presets_for_printer(filaments, failures, preset, id, true);
            if (!processes.empty()) m_bundle.prints.clone_presets_for_printer(processes, failures, preset, id, true);
            m_bundle.printers.save_current_preset(preset, true, false, &base);
        }
        m_bundle.update_compatible(PresetSelectCompatibleType::Never);
        return with(true);
    }

    static double nozzle_in_name(const std::string& printer) // "… 0.4 nozzle"
    {
        const std::string low = boost::to_lower_copy(printer);
        const size_t      at  = low.find(" nozzle");
        if (at == std::string::npos) return 0;
        const size_t from = low.find_last_of(" (", at - 1);
        try { return std::stod(low.substr(from == std::string::npos ? 0 : from + 1)); } catch (...) { return 0; }
    }
    // What a new filament can be made from. printers: the presets of the visitor's printers. CreateFilamentPresetDialog, both kinds, and "Add Preset".
    json filament_bases(const json& a)
    {
        const std::string  type = a.value("type", "");
        std::set<std::string> printers;
        for (const Preset& p : m_bundle.printers) if (!p.is_default && p.is_visible && nozzle_in_name(p.name) > 0 && (!a.contains("printers") || !p.is_system)) printers.insert(p.name);
        if (a.contains("printers")) for (const json& n : a["printers"]) if (nozzle_in_name(n.get<std::string>()) > 0) printers.insert(n.get<std::string>());
        std::set<std::string>                                                       types;
        std::map<std::string, std::vector<std::pair<std::string, std::string>>>     by_name; // name of a filament -> printer, preset
        std::map<std::string, std::vector<std::string>>                             by_printer;
        std::map<std::string, std::string>                                          ids;
        for (const Preset& p : m_bundle.filaments) {
            if (p.is_default || p.filament_id.empty() || p.filament_id == "null") continue;
            const Preset*     parent = p.inherits().empty() ? nullptr : m_bundle.filaments.find_preset(p.inherits(), false);
            const std::string own    = p.config.opt_string("filament_type", 0u), of = parent ? parent->config.opt_string("filament_type", 0u) : own;
            types.insert(own);
            if (!p.is_visible || of != type) continue;
            const auto*              fits = p.config.option<ConfigOptionStrings>("compatible_printers");
            std::vector<std::string> list;
            if (!fits || fits->values.empty()) list.assign(printers.begin(), printers.end());
            else for (const std::string& n : fits->values) if (printers.count(n)) list.push_back(n);
            const std::string name = p.name.substr(0, p.name.find(" @"));
            const bool        base = p.is_system || p.inherits().empty();
            if (base) ids[name] = p.filament_id;
            for (const std::string& n : list) {
                by_printer[n].push_back(p.name);
                if (!base) continue;
                auto&      from = by_name[name]; // once for a printer: the preset made for it goes before the one for all
                const auto same = std::find_if(from.begin(), from.end(), [&n](const auto& one) { return one.first == n; });
                if (same == from.end()) from.emplace_back(n, p.name);
                else if (fits && !fits->values.empty()) same->second = p.name;
            }
        }
        const auto order = [](const std::string& x, const std::string& y) { // 0.4 mm first, then the ones next to it
            const double a = nozzle_in_name(x), b = nozzle_in_name(y), da = std::abs(a - 0.4), db = std::abs(b - 0.4);
            return a == b ? x < y : std::abs(da - db) < 1e-6 ? a < b : da < db;
        };
        json filaments = json::array(), machines = json::array();
        for (auto& [name, list] : by_name) {
            std::stable_sort(list.begin(), list.end(), [&](const auto& x, const auto& y) { return order(x.first, y.first); });
            json from = json::array();
            for (const auto& [printer, preset] : list) from.push_back({{"printer", printer}, {"preset", preset}});
            filaments.push_back({{"name", name}, {"filament_id", ids[name]}, {"from", from}});
        }
        std::vector<std::string> sorted;
        for (const auto& one : by_printer) sorted.push_back(one.first);
        std::sort(sorted.begin(), sorted.end(), order);
        for (const std::string& n : sorted) machines.push_back({{"printer", n}, {"presets", by_printer[n]}});
        return {{"types", types}, {"filaments", filaments}, {"printers", machines}};
    }

    // from: [{ printer, preset }]. The name is put together from maker, type and series; for one more preset of a filament it is given with its id.
    json create_filament(const json& a)
    {
        const std::string type = a.at("type"), vendor = clean_name(a.at("vendor"));
        std::string       name = a.value("name", "");
        if (name.empty()) {
            const std::string series = clean_name(a.at("serial"));
            if (vendor.empty() || series.empty()) fail("empty_name");
            if (vendor == "Bambu" || vendor == "Generic") fail("reserved_vendor");
            if (vendor.find_first_not_of("0123456789") == std::string::npos) fail("vendor_is_number");
            name = vendor + " " + (type == "PLA-AERO" ? "PLA Aero" : type) + " " + series;
        }
        if (type.empty()) fail("no_type");
        if (name.find_first_of("<>[]:/\\|?*\"@") != std::string::npos) fail("bad_name");
        const json from = a.at("from");
        if (!from.is_array() || from.empty()) fail("nothing_chosen");
        std::vector<Preset>      bases; // copies: making one moves the others
        std::vector<std::string> made, there;
        for (const json& one : from) {
            const Preset* p = m_bundle.filaments.find_preset(one.at("preset").get<std::string>(), false, true);
            if (!p) fail("No such preset: " + one["preset"].get<std::string>());
            bases.push_back(*p);
            made.push_back(name + " @" + one.at("printer").get<std::string>());
            const Preset* old = m_bundle.filaments.find_preset(made.back(), false);
            if (old && (old->is_system || old->is_default)) fail("system_name");
            if (old) there.push_back(made.back());
        }
        json out = {{"name", name}, {"filament_id", a.contains("filament_id") ? a["filament_id"].get<std::string>() : filament_id_of(name)}, {"presets", made}, {"exists", there}, {"alias_exists", m_bundle.filaments.is_alias_exist(name)}, {"created", false}};
        if (a.value("check", false) || (!there.empty() && !a.value("overwrite", false))) return out;
        use_user_dir();
        {
            KeepEdits edits(m_bundle);
            for (size_t k = 0; k < bases.size(); ++k) {
                const std::string printer = from[k]["printer"];
                DynamicConfig     values;
                values.set_key_value("filament_vendor", new ConfigOptionStrings({vendor}));
                values.set_key_value("compatible_printers", new ConfigOptionStrings({printer}));
                values.set_key_value("filament_type", new ConfigOptionStrings({type}));
                std::vector<std::string> failures;
                m_bundle.filaments.clone_presets_for_filament(&bases[k], failures, name, out["filament_id"], values, printer, true);
            }
        }
        m_bundle.update_compatible(PresetSelectCompatibleType::Never);
        out["created"] = true;
        return out;
    }

    // As many spools as the printer needs at least and takes at most.
    void fit_filaments()
    {
        const size_t before = m_bundle.filament_presets.size();
        m_bundle.update_multi_material_filament_presets();
        if (int(m_bundle.filament_presets.size()) > max_filaments()) set_filament_count(max_filaments());
        else if (m_bundle.filament_presets.size() != before) set_filament_count(int(m_bundle.filament_presets.size()));
    }
    // TabPrinter::extruders_count_changed. A printer with a tool for each filament gets as many filaments.
    json set_extruders(int count)
    {
        Preset& printer = m_bundle.printers.get_edited_preset();
        if (count < 1 || count > int(MAXIMUM_EXTRUDER_NUMBER)) fail("bad_count");
        if (count > 1 && printer.config.opt_bool("single_extruder_multi_material")) fail("single_extruder");
        const int before = int(printer.config.option<ConfigOptionFloats>("nozzle_diameter")->size());
        if (count != before) {
            m_bundle.on_extruders_count_changed(count);
            if (!printer.config.opt_bool("single_extruder_multi_material")) {
                if (int(m_bundle.filament_presets.size()) != count) set_filament_count(count);
                fill_colors();
                auto_flush_volumes(-1);
            }
            m_bundle.printers.update_dirty();
            m_bundle.update_compatible(PresetSelectCompatibleType::Never);
            touch();
        }
        return state();
    }

    // Keeps the model (.stl) or picture (.png, .svg) of a bed beside the visitor's presets. The answer is the value for bed_custom_model or bed_custom_texture.
    json bed_file(const json& a)
    {
        const std::string from = a.at("path"), name = boost::filesystem::path(a.at("name").get<std::string>()).filename().string();
        const bool        model = boost::iends_with(name, ".stl");
        if (!model && !boost::iends_with(name, ".png") && !boost::iends_with(name, ".svg")) fail("bad_format");
        if (model) {
            TriangleMesh mesh;
            if (!mesh.ReadSTLFile(from.c_str(), true) || mesh.empty()) fail("bad_file");
        }
        const std::string dir = user_dir() + "/beds";
        boost::filesystem::create_directories(dir);
        boost::system::error_code ec;
        boost::filesystem::copy_file(from, dir + "/" + name, boost::filesystem::copy_options::overwrite_existing, ec);
        if (ec) fail("bad_file");
        return {{"path", dir + "/" + name}, {"kind", model ? "model" : "texture"}};
    }

    // ---- model --------------------------------------------------------------------------------

    json object_json(ModelObject* o)
    {
        json vols = json::array(), insts = json::array();
        for (ModelVolume* v : o->volumes) {
            static const char* types[] = {"part", "negative", "modifier", "support_blocker", "support_enforcer"};
            const int t = int(v->type());
            vols.push_back({{"open_edges", v->mesh().stats().open_edges}, {"repaired", o->get_repaired_errors_count(int(vols.size()))}, {"splittable", v->is_splittable()},
                            {"is_text", v->is_text()}, {"is_svg", v->is_svg()}, {"is_connector", v->is_cut_connector()},
                            {"id", v->id().id}, {"name", v->name}, {"type", t >= 0 && t < 5 ? types[t] : "part"},
                            {"matrix", matrix_json(v->get_matrix())}, {"triangles", v->mesh().facets_count()},
                            {"extruder", v->config.has("extruder") ? v->config.extruder() : 0},
                            {"painted", {{"support", !v->supported_facets.empty()}, {"seam", !v->seam_facets.empty()},
                                         {"color", !v->mmu_segmentation_facets.empty()}, {"fuzzy", !v->fuzzy_skin_facets.empty()}}},
                            {"config", config_json(v->config.get())}});
        }
        for (size_t k = 0; k < o->instances.size(); ++k) {
            const ModelInstance* i  = o->instances[k];
            const BoundingBoxf3  bb = o->instance_bounding_box(k);
            const auto&          t  = i->get_transformation();
            insts.push_back({{"id", i->id().id}, {"plate", plate_of(i)}, {"matrix", matrix_json(i->get_matrix())},
                             {"offset", vec3(i->get_offset())}, {"rotation", vec3(t.get_rotation())},
                             {"scale", vec3(t.get_scaling_factor())}, {"mirror", vec3(t.get_mirror())},
                             {"min", vec3(bb.min)}, {"max", vec3(bb.max)}, {"printable", i->printable},
                             {"auto_drop", i->auto_drop}, {"sinking", bb.min.z() < SINKING_Z_THRESHOLD}});
        }
        const TriangleMeshStats st = o->get_object_stl_stats();
        return {{"id", o->id().id}, {"name", o->name}, {"volumes", vols}, {"instances", insts},
                {"extruder", o->config.has("extruder") ? o->config.extruder() : 1},
                {"config", config_json(o->config.get())},
                {"open_edges", st.open_edges}, {"volume_mm3", st.volume}, {"triangles", o->facets_count()},
                {"repaired", o->get_repaired_errors_count()}, {"is_cut", o->is_cut()}, {"has_connectors", o->is_cut() && o->has_connectors()},
                {"variable_height", o->layer_height_profile.get().size() > 4}, {"height_ranges", o->layer_config_ranges.size()}};
    }

    static json matrix_json(const Transform3d& m)
    {
        json j = json::array(); // column-major, as three.js wants it
        for (int c = 0; c < 4; ++c) for (int r = 0; r < 4; ++r) j.push_back(m.matrix()(r, c));
        return j;
    }

    json objects()
    {
        json out = json::array();
        for (ModelObject* o : m_model.objects) out.push_back(object_json(o));
        json info = json::array();
        for (int p = 0; p < int(m_plate_own.size()); ++p) info.push_back({{"name", m_plate_names[p]}, {"locked", m_plate_own[p].locked}, {"values", config_json(m_plate_own[p].config)}, {"gcodes", m_plate_own[p].gcode.gcodes.size()}, {"tower", m_plate_own[p].tower && m_plate_own[p].tower_fixed ? json::array({m_plate_own[p].tower->x(), m_plate_own[p].tower->y()}) : json()}});
        return {{"objects", out}, {"plate", m_plate}, {"plates", m_plate_names}, {"plate_info", info}, {"undo", m_undo.size()}, {"redo", m_redo.size()}, {"sliced", m_sliced && m_sliced_plate == m_plate}};
    }

    static int   plate_cols(int count) { return std::max(1, int(std::ceil(std::sqrt(double(count)) - 1e-9))); }
    static Vec2d plate_cell(int index, int cols, const Vec2d& size) { return Vec2d((index % cols) * size.x() * (1. + PLATE_GAP), -(index / cols) * size.y() * (1. + PLATE_GAP)); }
    Vec2d plate_origin(int index, int count) const { return plate_origin(index, count, bed_box().size()); }
    static Vec2d plate_origin(int index, int count, const Vec2d& size) { return plate_cell(index, plate_cols(count), size); }
    // Where models go that belong to no plate: PartPlateList::compute_origin_for_unprintable.
    Vec2d spare_origin(int count) const
    {
        const int cols = plate_cols(count);
        return count == cols * cols ? plate_cell(count + cols - 1, cols + 1, bed_box().size()) : plate_cell(count, cols, bed_box().size());
    }

    // Who wrote a 3MF, and what the program tells about it: Plater::priv::load_files.
    void file_details(const std::string& path, const DynamicPrintConfig& config, const ConfigSubstitutionContext& subst, const Semver& version, const std::string& name, json& info)
    {
        std::string    head;
        mz_zip_archive zip;
        mz_zip_zero_struct(&zip);
        if (open_zip_reader(&zip, path)) {
            const int at = mz_zip_reader_locate_file(&zip, "3D/3dmodel.model", nullptr, 0);
            if (auto* it = at < 0 ? nullptr : mz_zip_reader_extract_iter_new(&zip, mz_uint(at), 0)) { // the metadata come first; the meshes can be large
                head.resize(1 << 16);
                head.resize(mz_zip_reader_extract_iter_read(it, head.data(), head.size()));
                mz_zip_reader_extract_iter_free(it);
            }
            close_zip_reader(&zip);
        }
        const auto metadata = [&head](const std::string& key) {
            const size_t at = head.find("<metadata name=\"" + key + "\"");
            const size_t from = at == std::string::npos ? at : head.find('>', at), to = from == std::string::npos ? from : head.find('<', from);
            return to == std::string::npos ? std::string() : head.substr(from + 1, to - from - 1);
        };
        info["application"]  = metadata("Application");
        info["app_version"]  = metadata("Verslicer"); // empty when another program wrote it
        info["file_version"] = version.to_string();
        json                     unknown = json::array();
        const DynamicPrintConfig known   = m_bundle.full_config(); // some old settings are still written, but not read any more
        for (const std::string& key : subst.unrecogized_keys) if (!known.has(key)) unknown.push_back(key);
        info["unknown_keys"] = unknown;
        json replaced = json::array(), bad = json::array();
        for (const ConfigSubstitution& one : subst.substitutions)
            replaced.push_back({{"key", one.opt_def ? one.opt_def->opt_key : ""}, {"from", one.old_value}, {"to", one.new_value ? one.new_value->serialize() : ""}});
        info["replaced"] = replaced;
        DynamicPrintConfig copy = config;
        json gcodes = json::array(), own = json::array();
        if (!config.empty() && config.has("filament_diameter")) {
            Preset::normalize(copy);
            for (const auto& [key, why] : copy.validate()) if (key != "other_layers_print_sequence") bad.push_back({{"key", key}, {"text", why}});
            std::set<std::string> found;
            const int state = m_bundle.validate_presets(name, copy, found);
            if (state == VALIDATE_PRESETS_PRINTER_NOT_FOUND || state == VALIDATE_PRESETS_FILAMENTS_NOT_FOUND) own = found;
            // G-code that differs from the program's own presets, of the filaments and the printer.
            if (const auto* differs = config.option<ConfigOptionStrings>("different_settings_to_system"))
                for (size_t k = 1; k < differs->size(); ++k) {
                    std::vector<std::string> keys;
                    unescape_strings_cstyle(differs->values[k], keys);
                    for (const std::string& key : keys) if (boost::ends_with(key, "_gcode") && std::find(gcodes.begin(), gcodes.end(), key) == gcodes.end()) gcodes.push_back(key);
                }
        }
        info["invalid"]       = bad;
        info["own_presets"]   = own;
        info["changed_gcode"] = gcodes;
    }

    json load_file(const json& a)
    {
        const std::string path = a.at("path"), name = a.value("name", boost::filesystem::path(path).filename().string());
        const std::string low  = boost::to_lower_copy(name);
        ConfigSubstitutionContext subst(ForwardCompatibilitySubstitutionRule::Enable); // the same values as silently, and it says what it replaced
        DynamicPrintConfig        config;
        PlateDataPtrs             plates;
        std::vector<Preset*>      project_presets;
        bool                      own_3mf = false;
        Semver                    version;
        json                      info    = {{"project", false}};

        LoadStrategy strategy = LoadStrategy::LoadModel | LoadStrategy::LoadConfig | LoadStrategy::AddDefaultInstances;
        Model        loaded;
        NoBackup     cleanup{loaded};
        const bool   is_3mf = boost::ends_with(low, ".3mf");
        if (is_3mf) { // as Model::read_from_file(), which leaves the temporary folder to that thread when a file is broken
            if (!load_bbs_3mf(path.c_str(), &config, &subst, &loaded, &plates, &project_presets, &own_3mf, nullptr, &version, nullptr, strategy)) fail("Loading of a model file failed.");
            for (ModelObject* o : loaded.objects) o->input_file = path;
            loaded.add_default_instances();
            for (auto& [_, gcode] : loaded.plates_custom_gcodes) CustomGCode::check_mode_for_custom_gcode_per_print_z(gcode);
        } else loaded = Model::read_from_file(path, &config, &subst, strategy, &plates, &project_presets, &own_3mf, &version);
        info["zero_volume"] = is_3mf ? 0 : loaded.removed_objects_with_zero_volume();
        if (loaded.objects.empty() && !(is_3mf && a.value("without_models", false))) fail("no_model_in_file"); // a sliced file has only settings and plates
        info["multipart"] = !is_3mf && loaded.looks_like_multipart_object(); // the page asks and loads it again with single_object
        if (a.value("single_object", false) && loaded.objects.size() > 1) {
            loaded.convert_multipart_object(unsigned(m_bundle.filament_presets.size()));
            loaded.add_default_instances();
        }
        info["kind"] = is_3mf ? (config.empty() ? "geometry" : "project") : "model";
        if (is_3mf) file_details(path, config, subst, version, name, info);

        const auto* plate_type = config.option<ConfigOptionEnum<BedType>>("curr_bed_type");
        const std::optional<BedType> file_plate = plate_type ? std::optional<BedType>(plate_type->value) : std::nullopt;
        // The bed the file was made for: its plates are spread over one big plane.
        BoundingBoxf file_bed;
        if (const auto* area = config.option<ConfigOptionPoints>("printable_area")) file_bed = BoundingBoxf(area->values);

        const bool fresh = a.value("replace", false) || m_model.objects.empty();
        // The job kept by the page: presets named after the file they came from keep that name.
        std::string source = name;
        if (a.value("restore", false)) {
            const auto original = [&source](std::string& id) {
                const size_t at = id.rfind('(');
                if (at == std::string::npos || at == 0 || !boost::iends_with(id, ".3mf)")) return;
                source = id.substr(at + 1, id.size() - at - 2);
                id.resize(at);
            };
            for (const char* key : {"print_settings_id", "printer_settings_id"}) if (auto* id = config.option<ConfigOptionString>(key)) original(id->value);
            if (auto* ids = config.option<ConfigOptionStrings>("filament_settings_id")) for (std::string& id : ids->values) original(id);
        }
        const bool is_project = boost::ends_with(low, ".3mf") && a.value("as_project", false) && !config.empty();
        if (a.value("replace", false)) { m_model.clear_objects(); m_plate_of.clear(); reset_plates(); }
        if (is_project) {
            info["project"]  = true;
            info["printer"]  = config.opt_string("printer_settings_id");
            info["printer_model"] = config.has("printer_model") ? config.opt_string("printer_model") : "";
            try {
                if (a.value("replace", false)) drop_project_presets();
                m_bundle.load_project_embedded_presets(project_presets, ForwardCompatibilitySubstitutionRule::EnableSilent);
                Preset::normalize(config);
                m_bundle.load_config_model(source, std::move(config), version);
                fill_colors();
                if (int(m_bundle.filament_presets.size()) > max_filaments()) set_filament_count(max_filaments());
                Preset&    printer = m_bundle.printers.get_edited_preset();
                const bool choice  = is_bbl() || printer.config.opt_bool("support_multi_bed_types");
                if (const size_t n = m_bundle.filament_presets.size(), z = std::max(1, m_bundle.get_printer_extruder_count()); m_bundle.project_config.option<ConfigOptionFloats>("flush_volumes_matrix", true)->values.size() != n * n * z) auto_flush_volumes(0);
                m_bundle.project_config.set_key_value("curr_bed_type", new ConfigOptionEnum<BedType>(choice && file_plate ? *file_plate : printer.get_default_bed_type(&m_bundle)));
            } catch (const std::exception& e) { info["config_error"] = e.what(); }
        }
        // Its plates replace ours, or come after them.
        const int count = own_3mf ? std::max<int>(1, int(plates.size())) : 1;
        int       first = is_project || a.value("keep_plates", false) ? 0 : m_plate, pauses = 0, plate_settings = 0;
        if (count > 1) {
            if (fresh) reset_plates(count);
            first = fresh ? 0 : int(m_plate_names.size());
            m_plate_names.resize(first + count);
            m_plate_own.resize(first + count);
            for (int p = 0; p < count; ++p) m_plate_names[first + p] = plates[p]->plate_name;
        } else if (is_project && fresh && !plates.empty()) m_plate_names[0] = plates[0]->plate_name;
        if (is_project)
            for (int p = 0; p < count && p < int(plates.size()); ++p) {
                PlateOwn& own = m_plate_own[first + p];
                own = {};
                own.locked = plates[p]->locked;
                if (const auto *xs = m_bundle.project_config.option<ConfigOptionFloats>("wipe_tower_x"), *ys = m_bundle.project_config.option<ConfigOptionFloats>("wipe_tower_y"); xs && ys && p < int(xs->size()) && p < int(ys->size()))
                    own.tower = Vec2d(xs->values[p], ys->values[p]);
                for (const char* key : {"curr_bed_type", "print_sequence", "spiral_mode", "first_layer_print_sequence", "other_layers_print_sequence", "other_layers_print_sequence_nums"})
                    if (const ConfigOption* o = plates[p]->config.option(key)) own.config.set_key_value(key, o->clone()); // only what the file says
                if (!is_bbl() && !m_bundle.printers.get_edited_preset().config.opt_bool("support_multi_bed_types")) own.config.erase("curr_bed_type"); // no choice of plates there
                plate_settings += int(own.config.keys().size());
                if (auto it = loaded.plates_custom_gcodes.find(p); it != loaded.plates_custom_gcodes.end()) own.gcode = it->second;
                pauses += int(own.gcode.gcodes.size());
            }
        info["pauses"] = pauses;
        info["plate_settings"] = plate_settings;
        info["plates"] = count;
        if (!file_bed.defined) file_bed = bed_box();
        const bool   has_positions = boost::ends_with(low, ".3mf") || boost::ends_with(low, ".amf");
        const double unit          = a.value("scale", 1.0);
        ModelObjectPtrs added;
        json            ids = json::array();
        for (size_t oi = 0; oi < loaded.objects.size(); ++oi) {
            ModelObject* src = loaded.objects[oi];
            ModelObject* o   = m_model.add_object(*src);
            if (o->name.empty() || !has_positions) o->name = boost::filesystem::path(name).stem().string();
            if (unit != 1.0) o->scale(unit);
            finish_new_objects({o}, !has_positions, is_project);
            for (size_t ii = 0; ii < o->instances.size(); ++ii) {
                int p = 0;
                const json known = a.value("plates_of", json::array()); // the page knows it for the job it kept, also beside a plate
                if (own_3mf && count > 1 && oi < known.size() && ii < known[oi].size() && known[oi][ii].get<int>() < count) {
                    p = known[oi][ii].get<int>();
                    const Vec2d org = plate_origin(p, count, file_bed.size());
                    o->instances[ii]->set_offset(o->instances[ii]->get_offset() - Vec3d(org.x(), org.y(), 0));
                } else if (own_3mf && count > 1) { // the nearest plate, as on the desktop
                    const Vec3d at   = o->instance_bounding_box(ii).center();
                    double      best = std::numeric_limits<double>::max();
                    for (int k = 0; k < count; ++k)
                        if (const double d = (plate_origin(k, count, file_bed.size()) + file_bed.center() - Vec2d(at.x(), at.y())).norm(); d < best) { best = d; p = k; }
                    const Vec2d org = plate_origin(p, count, file_bed.size());
                    o->instances[ii]->set_offset(o->instances[ii]->get_offset() - Vec3d(org.x(), org.y(), 0));
                }
                if (own_3mf && !is_project) { // made for another bed: same place seen from the middle
                    const Vec2d by = bed_box().center() - file_bed.center();
                    o->instances[ii]->set_offset(o->instances[ii]->get_offset() + Vec3d(by.x(), by.y(), 0));
                }
                m_plate_of[o->instances[ii]->id().id] = first + p;
            }
            o->invalidate_bounding_box();
            added.push_back(o);
            ids.push_back(o->id().id);
        }
        for (PlateData* p : plates) delete p;
        for (Preset* p : project_presets) delete p;
        // Foreign 3MF files can carry positions for another bed: bring them back.
        if (has_positions && !own_3mf) recenter_group(added);
        info["ids"] = ids;
        touch();
        return info;
    }

    void recenter_group(const ModelObjectPtrs& objs)
    {
        BoundingBoxf3 bb;
        for (ModelObject* o : objs) bb.merge(o->bounding_box_exact());
        const BoundingBoxf bed = bed_box();
        if (bb.min.x() >= bed.min.x() && bb.min.y() >= bed.min.y() && bb.max.x() <= bed.max.x() && bb.max.y() <= bed.max.y()) return;
        const Vec3d shift(bed.center().x() - bb.center().x(), bed.center().y() - bb.center().y(), 0);
        for (ModelObject* o : objs) o->translate_instances(shift);
    }

    static ModelVolumeType part_type(const std::string& t)
    {
        return t == "negative" ? ModelVolumeType::NEGATIVE_VOLUME : t == "support_blocker" ? ModelVolumeType::SUPPORT_BLOCKER
            : t == "support_enforcer" ? ModelVolumeType::SUPPORT_ENFORCER : t == "part" ? ModelVolumeType::MODEL_PART : ModelVolumeType::PARAMETER_MODIFIER;
    }

    json add_shape(const json& a)
    {
        const std::string    kind = a.at("kind");
        const double         s    = a.value("size", 20.0);
        indexed_triangle_set its;
        if (kind == "cube") its = its_make_cube(s, s, s);
        else if (kind == "cylinder") its = its_make_cylinder(s / 2, s, PI / 60);
        else if (kind == "sphere") its = its_make_sphere(s / 2, PI / 45);
        else if (kind == "cone") its = its_make_cone(s / 2, s, PI / 60);
        else if (kind == "torus") its = its_make_torus(s / 2, s / 8, PI / 30);
        else if (kind == "disc") its = its_make_cylinder(s / 2, 0.2, PI / 60);
        else fail("Unknown shape: " + kind);
        TriangleMesh mesh(std::move(its));
        if (a.contains("object")) { // as a modifier, blocker, … of an object
            ModelObject* o = find_object(a["object"]);
            ModelVolume* v = o->add_volume(std::move(mesh), part_type(a.value("type", "modifier")));
            v->name = a.value("name", kind);
            const BoundingBoxf3 bb = o->raw_mesh_bounding_box();
            v->set_offset(Vec3d(bb.center().x(), bb.center().y(), bb.center().z()));
            o->invalidate_bounding_box();
            touch();
            return {{"object", o->id().id}, {"volume", v->id().id}};
        }
        ModelObject* o = m_model.add_object(a.value("name", kind).c_str(), "", std::move(mesh));
        finish_new_objects({o}, true);
        return {{"object", o->id().id}};
    }

    json transform(const json& a)
    {
        ModelObject*        o = find_object(a.at("object"));
        std::vector<double> before;
        for (size_t k = 0; k < o->instances.size(); ++k) before.push_back(o->get_instance_min_z(k));
        std::vector<size_t> changed; // copies
        // What is only moved sinks into the plate when it is pushed down and falls only out of the air (GLCanvas3D::do_move).
        const auto linear = [](const Transform3d& t) { return Matrix3d(t.matrix().block<3, 3>(0, 0)); };
        const auto only_moved = [&](const Transform3d& old) { return a.contains("matrix") && linear(old).isApprox(linear(matrix_from(a["matrix"])), 1e-6); };
        bool       moved = false;
        if (a.contains("volume")) {
            ModelVolume* v = find_volume(o, a["volume"]);
            moved = only_moved(v->get_matrix());
            v->set_transformation(matrix_from(a.at("matrix")));
            for (size_t k = 0; k < before.size(); ++k) changed.push_back(k);
        } else {
            ModelInstance* i = find_instance(o, a.at("instance"));
            changed.push_back(std::find(o->instances.begin(), o->instances.end(), i) - o->instances.begin());
            if (!a.contains("matrix") && !a.contains("offset") && !a.contains("rotation") && !a.contains("scale") && !a.contains("mirror")) before[changed[0]] = 0; // nothing but "drop"
            moved = !a.contains("rotation") && !a.contains("scale") && !a.contains("mirror") && (a.contains("matrix") ? only_moved(i->get_matrix()) : a.contains("offset"));
            if (a.contains("matrix")) i->set_transformation(Geometry::Transformation(matrix_from(a["matrix"])));
            if (a.contains("offset")) i->set_offset(to_vec3(a["offset"]));
            if (a.contains("rotation")) i->set_rotation(to_vec3(a["rotation"]));
            if (a.contains("scale")) i->set_scaling_factor(to_vec3(a["scale"]));
            if (a.contains("mirror")) i->set_mirror(to_vec3(a["mirror"]));
            if (a.contains("printable")) i->printable = a["printable"];
            if (a.contains("auto_drop")) i->auto_drop = a["auto_drop"];
            if (a.contains("plate")) { const int from = plate_of(i); m_plate_of[i->id().id] = a["plate"]; forget_empty_plate(from); }
        }
        o->invalidate_bounding_box();
        if (a.value("drop", true)) for (size_t k : changed) put_down(o, k, moved ? 2 * SINKING_Z_THRESHOLD : before[k]);
        touch();
        return object_json(o);
    }

    static Transform3d matrix_from(const json& j)
    {
        if (!j.is_array() || j.size() != 16) fail("Bad matrix");
        Transform3d t = Transform3d::Identity();
        for (int c = 0; c < 4; ++c) for (int r = 0; r < 4; ++r) t.matrix()(r, c) = j[c * 4 + r].get<double>();
        return t;
    }

    json split(const json& a)
    {
        ModelObject* o = find_object(a.at("object"));
        if (a.value("into", "objects") == "parts") {
            if (o->volumes.size() != 1) fail("already_has_parts");
            const size_t n = o->volumes.front()->split(1, true);
            o->invalidate_bounding_box();
            touch();
            return {{"count", n}};
        }
        const int       plate = plate_of(o->instances.front());
        ModelObjectPtrs parts;
        o->split(&parts, true);
        if (parts.size() < 2) {
            for (ModelObject* p : parts) if (p != o) m_model.delete_object(p);
            return {{"count", 1}};
        }
        for (ModelObject* p : parts) {
            for (ModelInstance* i : p->instances) m_plate_of[i->id().id] = plate;
            put_down_all(p);
        }
        m_model.delete_object(o);
        touch();
        return {{"count", parts.size()}};
    }

    json cut(const json& a)
    {
        ModelObject* o   = find_object(a.at("object"));
        size_t       idx = 0;
        for (size_t k = 0; k < o->instances.size(); ++k) if (o->instances[k]->id().id == a.value("instance", size_t(0))) idx = k;
        const int plate = plate_of(o->instances[idx]);
        // The plane is given in plate coordinates; Cut wants it relative to the instance's position.
        Transform3d m = matrix_from(a.at("matrix"));
        m.pretranslate(-o->instances[idx]->get_offset());
        ModelObjectCutAttributes attr = only_if(a.value("upper", true), ModelObjectCutAttribute::KeepUpper) |
                                        only_if(a.value("lower", true), ModelObjectCutAttribute::KeepLower) |
                                        only_if(a.value("place_on_cut", true), ModelObjectCutAttribute::PlaceOnCutUpper);
        Cut                    tool(o, int(idx), m, attr);
        const ModelObjectPtrs& made = tool.perform_with_plane();
        if (made.empty()) fail("cut_missed");
        json   ids   = json::array();
        double shift = 0;
        for (ModelObject* src : made) {
            ModelObject* n = m_model.add_object(*src);
            put_down_all(n);
            for (ModelInstance* i : n->instances) {
                m_plate_of[i->id().id] = plate;
                if (shift > 0) i->set_offset(X, i->get_offset(X) + shift); // side by side, not stacked
            }
            n->invalidate_bounding_box();
            shift = n->bounding_box_exact().size().x() + 5.;
            ids.push_back(n->id().id);
        }
        m_model.delete_object(o);
        touch();
        return {{"ids", ids}};
    }

    json orient(const json& a)
    {
        ModelObject* o = find_object(a.at("object"));
        for (ModelInstance* i : o->instances) orientation::orient(i);
        o->invalidate_bounding_box();
        put_down_all(o);
        touch();
        return object_json(o);
    }

    // Lay the model on the face the user picked (normal in plate coordinates). The other copies follow, each with its own
    // turn on the plate (Selection::synchronize_unselected_instances).
    json lay_flat(const json& a)
    {
        ModelObject*   o = find_object(a.at("object"));
        ModelInstance* i = find_instance(o, a.at("instance"));
        const Vec3d    n = to_vec3(a.at("normal")).normalized();
        const Eigen::Quaterniond q  = Eigen::Quaterniond::FromTwoVectors(n, -Vec3d::UnitZ());
        const Matrix3d           old = i->get_matrix().linear(), turn = old.inverse() * q.toRotationMatrix() * old;
        for (ModelInstance* c : o->instances) {
            Transform3d t = c->get_matrix();
            t.linear() = c->get_matrix().linear() * turn;
            c->set_transformation(Geometry::Transformation(t));
        }
        o->invalidate_bounding_box();
        put_down_all(o);
        touch();
        return object_json(o);
    }

    // The plate without what the printer keeps for itself: parts of it, or a frame all around.
    struct FreeBed { Points outline; BoundingBoxf box; Polygons kept; };
    FreeBed free_bed(const DynamicPrintConfig& full) const
    {
        FreeBed     out{get_bed_shape(full), bed_box(), {}};
        PrintConfig config;
        config.apply(full, true);
        const BoundingBox whole = get_extents(Polygon(out.outline));
        for (const Polygon& p : get_bed_excluded_area(config)) {
            BoundingBox b = get_extents(p);
            b.offset(SCALED_EPSILON);
            if (!b.contains(whole)) { out.kept.push_back(p); continue; }
            if (const Polygons rest = diff(Polygons{Polygon(out.outline)}, Polygons{p}); !rest.empty()) {
                out.outline = std::max_element(rest.begin(), rest.end(), [](const Polygon& x, const Polygon& y) { return x.area() < y.area(); })->points;
                const BoundingBox r = get_extents(Polygon(out.outline));
                out.box = BoundingBoxf(unscale(r.min), unscale(r.max));
            }
        }
        return out;
    }

    // Settings a project made for a plate go with its last model: they would surprise the next one.
    void forget_empty_plate(int p)
    {
        for (const ModelObject* o : m_model.objects)
            for (const ModelInstance* i : o->instances)
                if (plate_of(i) == p) return;
        if (p < 0 || p >= int(m_plate_own.size())) return;
        PlateOwn& own = m_plate_own[p];
        for (const std::string& key : own.config.keys()) if (!own.chosen.count(key)) own.config.erase(key);
        if (!own.own_gcode) own.gcode = PlateOwn().gcode;
    }

    json arrange(const json& a)
    {
        for (const char* key : {"all_plates", "multi_material", "align_y", "avoid_region"}) if (a.contains(key)) return arrange_plates(a);
        if (m_plate_own[m_plate].locked) return {{"left_out", 0}, {"locked", true}};
        const DynamicPrintConfig full = m_bundle.full_config();
        ModelInstancePtrs        instances;
        arrangement::ArrangePolygons items;
        std::vector<ModelObject*> touched;
        arrangement::ArrangePolygons taken; // what does not move: the other models and what the printer needs for itself
        std::set<size_t> only; // ids of objects or copies that were just added: the others stay where the visitor put them
        for (const json& id : a.value("only", json::array())) only.insert(id.get<size_t>());
        for (ModelObject* o : m_model.objects)
            for (ModelInstance* i : o->instances)
                if (plate_of(i) == m_plate && i->printable) {
                    arrangement::ArrangePolygon ap = get_instance_arrange_poly(i, full);
                    ap.bed_idx = 0;
                    if (!only.empty() && !only.count(o->id().id) && !only.count(i->id().id)) { taken.push_back(ap); continue; }
                    items.push_back(ap);
                    instances.push_back(i);
                    touched.push_back(o);
                }
        if (items.empty()) return {{"left_out", 0}};
        arrangement::ArrangeParams params;
        const bool by_object = full.opt_enum<PrintSequence>("print_sequence") == PrintSequence::ByObject;
        params.is_seq_print    = by_object;
        params.allow_rotations = a.value("rotate", false);
        params.progressind     = {};
        params.printable_height = float(full.opt_float("printable_height"));
        params.clearance_height_to_rod = float(full.opt_float("extruder_clearance_height_to_rod"));
        params.clearance_height_to_lid = float(full.opt_float("extruder_clearance_height_to_lid"));
        params.clearance_radius        = float(full.opt_float("extruder_clearance_radius"));
        params.nozzle_height           = float(full.opt_float("nozzle_height"));
        double gap = a.value("gap", 0.0);
        if (gap <= 0) gap = by_object ? double(params.clearance_radius) : 5.0 + 2.0 * (full.has("brim_width") ? std::min(5.0, full.opt_float("brim_width")) : 0.0);
        params.min_obj_distance = scaled(gap);
        const FreeBed      room = free_bed(full);
        const Points&      bed  = room.outline;
        arrangement::update_arrange_params(params, &full, items);
        arrangement::update_selected_items_inflation(items, &full, params);
        for (const Polygon& p : room.kept) {
            arrangement::ArrangePolygon ap;
            ap.poly.contour   = p;
            ap.is_virt_object = true;
            ap.bed_idx        = 0;
            ap.height         = 1;
            taken.push_back(std::move(ap));
        }
        if (m_plate_own[m_plate].tower_fixed && !by_object) // somebody chose this place for the prime tower
            if (auto tower = tower_outline(m_plate, plate_filaments(m_plate).size(), full)) taken.push_back(*tower);
        arrangement::arrange(items, taken, bed, params);
        int left_out = 0;
        // Without room for a model, the arranger can answer with the place it had. Believe only what is free.
        Polygons used;
        for (const auto& ap : taken) if (!ap.is_virt_object) used.push_back(ap.transformed_poly().contour);
        for (auto& ap : items) {
            if (ap.bed_idx != 0) continue;
            const Polygon mine = ap.transformed_poly().contour;
            if (intersection(Polygons{mine}, used).empty()) used.push_back(mine);
            else ap.bed_idx = arrangement::UNARRANGED;
        }
        const BoundingBoxf plate = bed_box();
        double aside = plate.max.x() + 10.;
        for (const ModelObject* o : m_model.objects)
            for (size_t k = 0; k < o->instances.size(); ++k)
                if (plate_of(o->instances[k]) == m_plate && std::find(instances.begin(), instances.end(), o->instances[k]) == instances.end()) aside = std::max(aside, o->instance_bounding_box(k).max.x() + 5.);
        // Where another plate is the neighbour, what has no room goes beside the last one, where the program keeps such models.
        const int   count = int(m_plate_names.size()), cols = plate_cols(count);
        const bool  next  = m_plate + 1 < count && (m_plate + 1) % cols != 0;
        const Vec2d spare = spare_origin(count) - plate_origin(count - 1, count);
        if (next) {
            aside = plate.min.x();
            for (const ModelObject* o : m_model.objects)
                for (size_t k = 0; k < o->instances.size(); ++k)
                    if (const BoundingBoxf3 bb = o->instance_bounding_box(k); plate_of(o->instances[k]) == count - 1 && bb.max.x() > spare.x() && bb.max.y() > spare.y() && bb.min.y() < spare.y() + plate.max.y()) aside = std::max(aside, bb.max.x() - spare.x() + 5.);
        }
        for (size_t k = 0; k < items.size(); ++k) {
            if (items[k].bed_idx != 0) {
                ++left_out;
                if (!only.empty()) { // beside the plate, where it can be seen; in one spot, new models would hide each other
                    const BoundingBoxf3 bb = touched[k]->instance_bounding_box(*instances[k]);
                    if (next) {
                        const Vec3d at = instances[k]->get_offset();
                        put_beside(touched[k], instances[k], Vec2d(aside + at.x() - bb.min.x(), plate.center().y() + at.y() - bb.center().y()));
                        aside += bb.size().x() + 5.;
                        continue;
                    }
                    instances[k]->set_offset(instances[k]->get_offset() + Vec3d(aside - bb.min.x(), plate.center().y() - bb.center().y(), 0));
                    aside += bb.size().x() + 5.;
                }
                continue;
            }
            instances[k]->apply_arrange_result(items[k].translation.cast<double>(), items[k].rotation);
        }
        for (ModelObject* o : touched) o->invalidate_bounding_box();
        touch();
        return {{"left_out", left_out}};
    }

    // The space the prime tower of a plate will need: where it was put, or where it looks first.
    std::optional<arrangement::ArrangePolygon> tower_outline(int p, size_t filaments, DynamicPrintConfig full)
    {
        const bool smooth = full.opt_enum<TimelapseType>("timelapse_type") == TimelapseType::tlSmooth;
        if (!full.opt_bool("enable_prime_tower") || (filaments < 2 && !smooth)) return {};
        double height = 0;
        for (const ModelObject* o : m_model.objects) height = std::max(height, o->bounding_box_exact().size().z());
        const PlateOwn& own = m_plate_own[p];
        apply_plate(own, full);
        const BuildVolume               bed(full.option<ConfigOptionPoints>("printable_area")->values, full.opt_float("printable_height"), {}, {});
        const std::vector<unsigned int> used(std::max<size_t>(1, filaments), 0);
        const bool                      room = m_no_room_for_tower;
        place_prime_tower(full, Model(), bed, used, Print(), own.tower_fixed, Vec2d::Zero(), height);
        m_no_room_for_tower = room;
        const Vec2d lo = Vec2d(full.option<ConfigOptionFloats>("wipe_tower_x")->get_at(0), full.option<ConfigOptionFloats>("wipe_tower_y")->get_at(0)) - Vec2d(m_tower_box.brim, m_tower_box.brim);
        const Vec2d hi = lo + m_tower_box.size + 2 * Vec2d(m_tower_box.brim, m_tower_box.brim);
        arrangement::ArrangePolygon ap;
        ap.poly.contour   = BoundingBox(scaled(lo), scaled(hi)).polygon();
        ap.is_virt_object = true;
        ap.is_wipe_tower  = true;
        ap.bed_idx        = 0;
        ap.height         = 1;
        ap.name           = "WipeTower";
        return ap;
    }

    // What both arranging and filling start from: init_arrange_params, preprocess_exclude_areas, preprocess_nonprefered_areas.
    struct ArrangeRoom { arrangement::ArrangeParams params; DynamicPrintConfig config; arrangement::ArrangePolygons kept; };
    ArrangeRoom arrange_room(const json& a, const DynamicPrintConfig& full, bool by_object, bool same_order) const
    {
        ArrangeRoom out;
        auto&       params = out.params;
        PrintConfig config;
        config.apply(full, true);
        Model::setExtruderParams(full, int(m_bundle.filament_presets.size()));
        Model::setPrintSpeedTable(full, config);
        params.progressind             = {};
        params.clearance_height_to_rod = float(config.extruder_clearance_height_to_rod.value);
        params.clearance_height_to_lid = float(config.extruder_clearance_height_to_lid.value);
        params.clearance_radius        = float(config.extruder_clearance_radius.value);
        params.printable_height        = float(config.printable_height.value);
        params.nozzle_height           = float(config.nozzle_height.value);
        params.align_center            = config.best_object_pos.value;
        if (config.skirt_loops > 0 && config.skirt_type == stPerObject) { // each model has a skirt around it
            Print print;
            print.apply(m_model, m_bundle.full_config(false));
            params.object_skirt_offset = std::get<0>(print.object_skirt_offset());
            params.clearance_radius   += params.object_skirt_offset * 2;
        }
        params.allow_rotations                     = a.value("rotate", false);
        params.allow_multi_materials_on_same_plate = a.value("multi_material", true);
        params.avoid_extrusion_cali_region         = a.value("avoid_region", false);
        params.align_to_y_axis                     = a.value("align_y", false) && !params.allow_rotations;
        params.is_seq_print                        = by_object;
        params.min_obj_distance                    = same_order ? scaled(a.value("gap", 0.)) : 0; // 0: from the brims and supports
        if (by_object) params.bed_shrink_x = params.bed_shrink_y = BED_SHRINK_SEQ_PRINT;
        // The bed without a frame the printer keeps for itself.
        const FreeBed room = free_bed(full);
        out.config = full;
        Pointfs outline;
        for (const Point& p : room.outline) outline.push_back(unscale(p));
        out.config.set_key_value("printable_area", new ConfigOptionPoints(outline));
        const auto keep = [&](const Polygon& p, bool region) {
            arrangement::ArrangePolygon ap;
            ap.poly.contour             = p;
            ap.is_virt_object           = true;
            ap.is_extrusion_cali_object = region;
            ap.height                   = 1;
            out.kept.push_back(ap);
            if (region) return;
            ap.inflation = scaled(1.);
            params.excluded_regions.push_back(ap);
        };
        for (const Polygon& p : room.kept) keep(p, false);
        if (is_bbl() && params.avoid_extrusion_cali_region && full.opt_bool("scan_first_layer"))
            keep(BoundingBox(Point::new_scale(18, 0), Point::new_scale(240, 15)).polygon(), true);
        return out;
    }

    PrintSequence sequence_of(int p) const
    {
        const auto* own = m_plate_own[p].config.option<ConfigOptionEnum<PrintSequence>>("print_sequence");
        return own ? own->value : m_bundle.prints.get_edited_preset().config.opt_enum<PrintSequence>("print_sequence");
    }

    bool touches_bed(const arrangement::ArrangePolygon& ap) const { return get_extents(ap.transformed_poly()).overlap(scaled(bed_box())); }

    // Puts a copy beside the last plate, where the program keeps what belongs to none. at: its place there.
    void put_beside(ModelObject* o, ModelInstance* i, const Vec2d& at)
    {
        const int   count = int(m_plate_names.size());
        const Vec2d by    = spare_origin(count) - plate_origin(count - 1, count) + at;
        i->set_offset(Vec3d(by.x(), by.y(), i->get_offset(Z)));
        m_plate_of[i->id().id] = count - 1;
        o->invalidate_bounding_box();
    }

    // Arranging as the desktop's panel does it (ArrangeJob): the current plate, or all that are not locked,
    // with new plates when they are needed and without the empty ones at the end.
    json arrange_plates(const json& a)
    {
        const DynamicPrintConfig full = m_bundle.full_config();
        const bool               all  = a.value("all_plates", false);
        const PrintSequence      job  = full.opt_enum<PrintSequence>("print_sequence");
        std::set<size_t>         only;
        for (const json& id : a.value("only", json::array())) only.insert(id.get<size_t>());
        std::vector<int> plates; // the ones to fill; a plate with another order than the job is left alone
        for (int p = 0; p < int(m_plate_own.size()); ++p)
            if (!m_plate_own[p].locked && (all ? sequence_of(p) == job : p == m_plate)) plates.push_back(p);
        const auto answer = [&](json names, bool locked) { return json{{"left_out", names.size()}, {"names", names}, {"plates", m_plate_names.size()}, {"plate", m_plate}, {"locked", locked}}; };
        if (plates.empty()) return answer(json::array(), true);

        const bool  by_object = (all ? job : sequence_of(m_plate)) == PrintSequence::ByObject;
        ArrangeRoom room      = arrange_room(a, full, by_object, all || sequence_of(m_plate) == job);
        auto&       params    = room.params;
        struct Placed { ModelObject* object; ModelInstance* instance; };
        std::vector<Placed>          movable, rest;
        arrangement::ArrangePolygons items, taken;
        for (ModelObject* o : m_model.objects)
            for (ModelInstance* i : o->instances) {
                const auto it = std::find(plates.begin(), plates.end(), plate_of(i));
                if (it == plates.end()) continue;
                arrangement::ArrangePolygon ap = get_instance_arrange_poly(i, full);
                // On one plate only what stands on it. What waits beside it comes in with all plates, or when it is named.
                const bool wanted = only.empty() ? all || touches_bed(ap) : only.count(o->id().id) || only.count(i->id().id);
                if (!i->printable || (wanted && (ap.poly.area() < 0.001 || ap.height > params.printable_height))) {
                    if (wanted) rest.push_back({o, i});
                    continue;
                }
                if (wanted) {
                    ap.itemid = int(items.size());
                    items.push_back(ap);
                    movable.push_back({o, i});
                } else if (touches_bed(ap)) {
                    ap.bed_idx = int(it - plates.begin());
                    ap.itemid  = int(taken.size());
                    taken.push_back(ap);
                }
            }
        if (items.empty()) return answer(json::array(), false);

        // The prime tower has its place on every plate: ArrangeJob::prepare_wipe_tower.
        const size_t models = taken.size();
        if (!by_object) {
            bool                         need = false;
            std::map<int, std::set<int>> by_heat;
            std::set<int>                used;
            for (const auto& ap : items) {
                need = need || std::set<int>(ap.extrude_ids.begin(), ap.extrude_ids.end()).size() > 1;
                by_heat[ap.bed_temp].insert(ap.extrude_ids.begin(), ap.extrude_ids.end());
            }
            if (params.allow_multi_materials_on_same_plate) for (const auto& [heat, ids] : by_heat) need = need || ids.size() > 1;
            for (int p : plates) for (int e : plate_filaments(p)) used.insert(e);
            need = need || full.opt_enum<TimelapseType>("timelapse_type") == TimelapseType::tlSmooth;
            std::optional<arrangement::ArrangePolygon> usual;
            for (int b = 0; b < (all ? MAX_PLATES : 1); ++b) {
                const bool fixed = b < int(plates.size()) && m_plate_own[plates[b]].tower_fixed;
                if (!need && !fixed) continue;
                if (!fixed && !usual) usual = tower_outline(plates.back(), used.size(), full);
                if (auto ap = fixed ? tower_outline(plates[b], used.size(), full) : usual) { ap->bed_idx = b; taken.push_back(*ap); }
            }
        }
        for (int b = 0; b < (all ? MAX_PLATES : 1); ++b) for (arrangement::ArrangePolygon ap : room.kept) { ap.bed_idx = b; taken.push_back(ap); }

        arrangement::update_arrange_params(params, &room.config, items);
        arrangement::update_selected_items_inflation(items, &room.config, params);
        arrangement::update_unselected_items_inflation(taken, &room.config, params);
        arrangement::update_selected_items_axis_align(items, &room.config, params);
        arrangement::arrange(items, taken, arrangement::get_shrink_bedpts(&room.config, params), params);

        // Without room for a model, the arranger can answer with the place it had. Believe only what is free.
        std::map<int, Polygons> used;
        for (size_t k = 0; k < models; ++k) used[taken[k].bed_idx].push_back(taken[k].transformed_poly().contour);
        for (auto& ap : items) {
            if (ap.bed_idx < 0) continue;
            const Polygon mine = ap.transformed_poly().contour;
            if (!intersection(Polygons{mine}, used[ap.bed_idx]).empty() || (!all && ap.bed_idx > 0)) ap.bed_idx = arrangement::UNARRANGED;
            else used[ap.bed_idx].push_back(mine);
        }
        json left = json::array();
        std::vector<size_t> beside;
        for (size_t k = 0; k < items.size(); ++k) {
            while (items[k].bed_idx >= int(plates.size()) && m_plate_names.size() < MAX_PLATES) {
                plates.push_back(int(m_plate_names.size()));
                m_plate_names.emplace_back();
                m_plate_own.emplace_back();
            }
            if (items[k].bed_idx < 0 || items[k].bed_idx >= int(plates.size())) { beside.push_back(k); left.push_back(movable[k].object->name); continue; }
            ModelInstance* i = movable[k].instance;
            i->apply_arrange_result(items[k].translation.cast<double>(), items[k].rotation);
            i->arrange_order = items[k].itemid;
            m_plate_of[i->id().id] = plates[items[k].bed_idx];
        }
        // The object list and the order of printing follow the arrangement: PartPlateList::rebuild_plates_after_arrangement.
        std::set<const ModelObject*> moved;
        for (const Placed& m : movable) moved.insert(m.object);
        ModelObjectPtrs order;
        for (ModelObject* o : m_model.objects) if (moved.count(o)) order.push_back(o);
        std::stable_sort(order.begin(), order.end(), [](const ModelObject* x, const ModelObject* y) { return x->instances.front()->arrange_order < y->instances.front()->arrange_order; });
        auto next = order.begin();
        for (ModelObject*& o : m_model.objects) if (moved.count(o)) o = *next++;

        for (const Placed& r : rest) if (r.instance->printable) left.push_back(r.object->name);
        // What has no plate waits beside the last one; counted as gone already when the empty ones are taken away.
        std::set<const ModelInstance*> homeless;
        for (size_t k : beside) homeless.insert(movable[k].instance);
        for (const Placed& r : rest) homeless.insert(r.instance);
        if (all)
            for (int p = int(m_plate_names.size()) - 1; p > 0; --p) {
                bool used_plate = false;
                on_plate(p, [&](ModelObject*, ModelInstance* i) { used_plate = used_plate || !homeless.count(i); });
                if (m_plate_own[p].locked) continue;
                if (used_plate) break;
                for (auto& [id, plate] : m_plate_of) if (plate == p) plate = p - 1; else if (plate > p) --plate;
                m_plate_names.erase(m_plate_names.begin() + p);
                m_plate_own.erase(m_plate_own.begin() + p);
                if (m_plate > p) --m_plate;
            }
        m_plate = std::min(m_plate, int(m_plate_names.size()) - 1);
        const BoundingBoxf bed = bed_box();
        double             x   = bed.min.x();
        for (size_t k : beside) { // side by side from the back left corner
            put_beside(movable[k].object, movable[k].instance, Vec2d::Zero());
            const size_t        n  = std::find(movable[k].object->instances.begin(), movable[k].object->instances.end(), movable[k].instance) - movable[k].object->instances.begin();
            const BoundingBoxf3 bb = movable[k].object->instance_bounding_box(n);
            const Vec3d         at = movable[k].instance->get_offset();
            put_beside(movable[k].object, movable[k].instance, Vec2d(x + at.x() - bb.min.x(), bed.max.y() + at.y() - bb.max.y()));
            x += bb.size().x() + 5.;
        }
        for (const Placed& r : rest) if (all || r.instance->printable) put_beside(r.object, r.instance, Vec2d(r.instance->get_offset(X), r.instance->get_offset(Y)));
        for (const Placed& m : movable) m.object->invalidate_bounding_box();
        touch();
        return answer(left, false);
    }

    // ---- layers ---------------------------------------------------------------------------------

    // Settings of an object between two heights. With `ranges` the whole list is replaced; the answer is the list as it is now.
    json height_ranges(const json& a)
    {
        ModelObject* o = find_object(a.at("object"));
        const DynamicPrintConfig& printer = m_bundle.printers.get_edited_preset().config;
        const auto lowest  = [&](int filament) { return printer.option<ConfigOptionFloats>("min_layer_height")->get_at(std::max(0, filament - 1)); };
        const auto highest = [&](int filament) { const double h = printer.option<ConfigOptionFloats>("max_layer_height")->get_at(std::max(0, filament - 1)); return h < EPSILON ? 0.75 * printer.option<ConfigOptionFloats>("nozzle_diameter")->get_at(std::max(0, filament - 1)) : h; };
        const double usual = o->config.has("layer_height") ? o->config.opt_float("layer_height") : m_bundle.prints.get_edited_preset().config.opt_float("layer_height");
        if (a.contains("ranges")) {
            t_layer_config_ranges    next;
            const DynamicPrintConfig full = m_bundle.full_config();
            for (const json& r : a["ranges"]) {
                const double from = r.at("from"), to = r.at("to");
                if (from < 0 || to <= from + EPSILON) fail("bad_range");
                DynamicPrintConfig config; // ObjectList::get_default_layer_config
                config.set_key_value("layer_height", new ConfigOptionFloat(usual));
                config.set_key_value("extruder", new ConfigOptionInt(0));
                const json own = r.value("config", json::object());
                for (const auto& [k, v] : own.items()) {
                    if (v.is_null()) { if (k != "layer_height" && k != "extruder") config.erase(k); }
                    else set_option(config, k, v, -1);
                }
                const int filament = config.opt_int("extruder");
                if (filament < 0 || filament > int(m_bundle.filament_presets.size())) fail("No such filament slot");
                if (config.opt_float("layer_height") < EPSILON) fail("bad_layer_height"); // the limits of the nozzle are only advice, as in the program
                if (auto bad = invalid_values(full, {&o->config.get(), &config}); !bad.empty() && invalid_values(full).empty()) fail(bad.begin()->second);
                next[{from, to}].assign_config(config);
            }
            o->layer_config_ranges = next; // where two lie on one another the lower one counts (layer_height_profile_from_ranges)
            touch();
        }
        json list = json::array();
        for (const auto& [range, config] : o->layer_config_ranges) list.push_back({{"from", range.first}, {"to", range.second}, {"config", config_json(config.get())}});
        return {{"object", o->id().id}, {"ranges", list}, {"min", lowest(0)}, {"max", highest(0)}, {"layer_height", usual}, {"height", o->raw_bounding_box().size().z()}};
    }

    // Layers of different height: GLCanvas3D::LayersEditing. The profile is a list z, height, z, height, … from the bottom to the top.
    json layer_profile(const json& a)
    {
        ModelObject*             o    = find_object(a.at("object"));
        const DynamicPrintConfig full = m_bundle.full_config();
        Vec3d                    grow = Vec3d::Ones(); // Print::shrinkage_compensation
        if (const auto* z = full.option<ConfigOptionPercents>("filament_shrinkage_compensation_z")) {
            std::set<double> all;
            for (const ModelVolume* v : o->volumes) for (int e : v->get_extruders()) if (e > 0) all.insert(z->get_at(e - 1));
            if (all.size() == 1 && *all.begin() > 0) grow.z() = 100. / *all.begin();
        }
        const SlicingParameters slicing = PrintObject::slicing_parameters(full, *o, 0.f, grow);
        std::vector<double>     profile = o->layer_height_profile.get();
        const bool change = a.contains("reset") || a.contains("adaptive") || a.contains("values") || a.contains("smooth") || a.contains("edit");
        PrintObject::update_layer_height_profile(*o, slicing, profile);
        if (a.value("reset", false)) {
            o->layer_height_profile.clear();
            profile.clear();
            PrintObject::update_layer_height_profile(*o, slicing, profile);
        } else if (change) {
            if (a.contains("values")) {
                profile = a["values"].get<std::vector<double>>();
                const double top = slicing.object_print_z_uncompensated_height();
                bool good = profile.size() >= 4 && profile.size() % 2 == 0 && std::abs(profile[0]) < EPSILON && std::abs(profile[profile.size() - 2] - top) < 1e-3;
                for (size_t k = 0; good && k < profile.size(); k += 2) good = (k == 0 || profile[k] >= profile[k - 2]) && profile[k + 1] >= slicing.min_layer_height - EPSILON && profile[k + 1] <= slicing.max_layer_height + EPSILON;
                if (!good) fail("bad_profile");
                if (slicing.first_object_layer_height_fixed()) profile[1] = slicing.first_object_layer_height;
            }
            if (a.contains("adaptive")) profile = layer_height_profile_adaptive(slicing, *o, std::clamp(a["adaptive"].get<float>(), 0.f, 1.f));
            if (a.contains("smooth")) {
                const json& s = a["smooth"];
                profile = smooth_height_profile(profile, slicing, HeightProfileSmoothingParams(unsigned(std::clamp(s.value("radius", 5), 1, 10)), s.value("keep_min", false)));
            }
            if (a.contains("edit")) {
                const json&       e    = a["edit"];
                const std::string what = e.at("action");
                const auto        act  = what == "increase" ? LAYER_HEIGHT_EDIT_ACTION_INCREASE : what == "decrease" ? LAYER_HEIGHT_EDIT_ACTION_DECREASE : what == "reduce" ? LAYER_HEIGHT_EDIT_ACTION_REDUCE : LAYER_HEIGHT_EDIT_ACTION_SMOOTH;
                adjust_layer_height_profile(*o, slicing, profile, e.at("z").get<double>(), e.value("strength", 0.005), e.value("band", 2.), act);
            }
            o->layer_height_profile.set(profile);
        }
        if (change) touch();
        const std::vector<double> layers = generate_object_layers(slicing, profile, full.opt_bool("precise_z_height"));
        json tops = json::array();
        for (size_t k = 1; k < layers.size(); k += 2) tops.push_back(layers[k]);
        return {{"object", o->id().id}, {"profile", profile}, {"variable", o->layer_height_profile.get().size() > 4}, {"layers", tops},
                {"min", slicing.min_layer_height}, {"max", slicing.max_layer_height}, {"layer_height", slicing.layer_height}, {"first", slicing.first_object_layer_height},
                {"height", slicing.object_print_z_uncompensated_height()}};
    }

    // ---- copies and parts -----------------------------------------------------------------------

    // Remembers models, copies of them or parts, with everything they have: Selection::copy_to_clipboard.
    json copy(const json& a)
    {
        const json& items = a.at("items");
        if (!items.is_array() || items.empty()) fail("nothing_selected");
        const bool parts = items[0].contains("volume");
        std::vector<std::pair<size_t, std::set<size_t>>> wanted; // object, its copies or parts; empty: all
        for (const json& item : items) {
            if (item.contains("volume") != parts) fail("mixed_selection");
            const size_t id = item.at("object");
            auto it = std::find_if(wanted.begin(), wanted.end(), [id](const auto& w) { return w.first == id; });
            if (it == wanted.end()) it = wanted.insert(it, {id, {}});
            if (item.contains(parts ? "volume" : "instance")) it->second.insert(item[parts ? "volume" : "instance"].get<size_t>());
        }
        if (parts && wanted.size() > 1) fail("mixed_selection");
        Model            clip;
        std::vector<int> plates;
        for (const auto& [id, ids] : wanted) {
            const ModelObject* from = find_object(id);
            for (size_t one : ids) parts ? (void) find_volume(find_object(id), one) : (void) find_instance(find_object(id), one);
            ModelObject* o = clip.add_object(*from);
            o->cut_id.invalidate(); // not a piece of that cut any more
            if (parts) {
                size_t first = 0;
                for (size_t k = 0; k < from->instances.size(); ++k) if (from->instances[k]->id().id == items[0].value("instance", size_t(0))) first = k;
                for (int k = int(from->instances.size()) - 1; k >= 0; --k) if (size_t(k) != first) o->delete_instance(size_t(k));
                for (int k = int(from->volumes.size()) - 1; k >= 0; --k) if (!ids.count(from->volumes[k]->id().id)) { delete o->volumes[k]; o->volumes.erase(o->volumes.begin() + k); }
            } else {
                for (int k = int(from->instances.size()) - 1; k >= 0; --k)
                    if (!ids.empty() && !ids.count(from->instances[k]->id().id)) o->delete_instance(size_t(k));
                const auto kept = std::find_if(from->instances.begin(), from->instances.end(), [&ids = ids](const ModelInstance* i) { return ids.empty() || ids.count(i->id().id); });
                plates.push_back(plate_of(*kept));
                // Copies on other plates than the first one stand as they do on theirs.
            }
        }
        m_clip        = clip;
        m_clip_parts  = parts;
        m_clip_plates = plates;
        return {{"kind", parts ? "parts" : "objects"}, {"count", parts ? m_clip.objects.front()->volumes.size() : m_clip.objects.size()}};
    }

    // The free place nearest to `start` for something of this size, on a grid that begins there: GLCanvas3D::get_nearest_empty_cell.
    Vec2d empty_cell(const Vec2d& start, const Vec2d& size)
    {
        const BoundingBoxf        bed  = bed_box();
        const Vec2d               step = size + Vec2d(1, 1);
        std::vector<BoundingBoxf> taken;
        for (const ModelObject* o : m_model.objects)
            for (size_t k = 0; k < o->instances.size(); ++k)
                if (plate_of(o->instances[k]) == m_plate) {
                    const BoundingBoxf3 bb = o->instance_bounding_box(k);
                    taken.emplace_back(Vec2d(bb.min.x(), bb.min.y()), Vec2d(bb.max.x(), bb.max.y()));
                }
        for (const Polygon& p : free_bed(m_bundle.full_config()).kept) { const BoundingBox b = get_extents(p); taken.emplace_back(unscale(b.min), unscale(b.max)); }
        double best = std::numeric_limits<double>::max();
        Vec2d  found = start + Vec2d(1, 1) * 0.05 * std::max(bed.size().x(), bed.size().y()); // no room: a little beside it
        for (double x = start.x() - step.x() * std::floor((start.x() - bed.min.x()) / step.x()); x < bed.max.x(); x += step.x())
            for (double y = start.y() - step.y() * std::floor((start.y() - bed.min.y()) / step.y()); y < bed.max.y(); y += step.y()) {
                const Vec2d c(x, y), lo = c - size / 2, hi = c + size / 2;
                if (lo.x() < bed.min.x() || lo.y() < bed.min.y() || hi.x() > bed.max.x() || hi.y() > bed.max.y()) continue;
                const double d = (c - start).norm();
                if (d >= best - EPSILON) continue;
                if (std::any_of(taken.begin(), taken.end(), [&](const BoundingBoxf& t) { return lo.x() < t.max.x() && hi.x() > t.min.x() && lo.y() < t.max.y() && hi.y() > t.min.y(); })) continue;
                best  = d;
                found = c;
            }
        return found;
    }

    // Puts in what was copied: parts into the given object, models as new objects on the current plate, together as they stood.
    json paste(const json& a)
    {
        if (m_clip.objects.empty()) fail("clipboard_empty");
        json made = json::array();
        if (m_clip_parts) {
            ModelObject*   to   = find_object(a.at("object"));
            ModelInstance* at   = a.contains("instance") ? find_instance(to, a["instance"]) : to->instances.front();
            Model          fresh;
            ModelObject*   from = fresh.add_object(*m_clip.objects.front()); // new ids for every paste
            const Transform3d here = at->get_transformation().get_matrix_no_offset();
            const bool        same = from->input_file == to->input_file && from->instances.front()->get_transformation().get_matrix_no_offset().isApprox(here);
            size_t            n    = 0;
            while (to->instances[n] != at) ++n;
            const BoundingBoxf3 bb = to->instance_bounding_box(n);
            BoundingBoxf3       all;
            for (const ModelVolume* v : from->volumes) all.merge(v->mesh().bounding_box().transformed(v->get_matrix()));
            for (ModelVolume* v : from->volumes) {
                ModelVolume* part = to->add_volume(*v);
                if (!same) part->set_offset(part->get_offset() - all.center() + here.inverse() * (Vec3d(bb.max.x(), bb.min.y(), bb.min.z()) + 0.5 * all.size() - at->get_offset()));
                made.push_back({{"object", to->id().id}, {"volume", part->id().id}});
            }
            to->sort_volumes(true);
            to->invalidate_bounding_box();
            to->ensure_on_bed();
        } else {
            BoundingBoxf3 all; // as seen from the plate of the first one
            const int     count = int(m_plate_names.size());
            const auto    shift = [&](size_t k) { const auto on = [&](size_t n) { return plate_origin(std::min(m_clip_plates[n], count - 1), count); }; const Vec2d d = on(k) - on(0); return Vec3d(d.x(), d.y(), 0); };
            for (size_t k = 0; k < m_clip.objects.size(); ++k) {
                BoundingBoxf3 bb = m_clip.objects[k]->bounding_box_exact();
                bb.translate(shift(k));
                all.merge(bb);
            }
            const BoundingBoxf bed     = bed_box();
            const bool         on_here = m_clip_plates.front() == m_plate && all.min.x() < bed.max.x() && all.max.x() > bed.min.x() && all.min.y() < bed.max.y() && all.max.y() > bed.min.y();
            const Vec2d        middle(all.center().x(), all.center().y()), cell = empty_cell(on_here ? middle : bed.center(), Vec2d(all.size().x(), all.size().y()));
            for (size_t k = 0; k < m_clip.objects.size(); ++k) {
                ModelObject* o = m_model.add_object(*m_clip.objects[k]);
                json         instances = json::array();
                for (ModelInstance* i : o->instances) {
                    i->set_offset(i->get_offset() + shift(k) + Vec3d(cell.x() - middle.x(), cell.y() - middle.y(), 0));
                    i->set_assemble_transformation(i->get_transformation());
                    m_plate_of[i->id().id] = m_plate;
                    instances.push_back(i->id().id);
                }
                o->invalidate_bounding_box();
                o->ensure_on_bed();
                made.push_back({{"object", o->id().id}, {"instances", instances}});
            }
        }
        touch();
        return {{"made", made}};
    }

    // As many more of a model as the plate takes: FillBedJob. instances: copies of the same object, else objects of their own.
    json fill_bed(const json& a)
    {
        ModelObject*   o = find_object(a.at("object"));
        ModelInstance* t = a.contains("instance") ? find_instance(o, a["instance"]) : o->instances.front();
        const int      p = plate_of(t);
        if (m_plate_own[p].locked) return {{"added", 0}, {"made", json::array()}, {"locked", true}};
        m_plate = p;
        const DynamicPrintConfig full      = m_bundle.full_config();
        const bool               as_copies = a.value("instances", false), by_object = sequence_of(p) == PrintSequence::ByObject;
        ArrangeRoom              room      = arrange_room(a, full, by_object, sequence_of(p) == m_bundle.prints.get_edited_preset().config.opt_enum<PrintSequence>("print_sequence"));
        auto&                    params    = room.params;
        arrangement::ArrangePolygons   items, taken;
        std::vector<ModelInstance*>    own;
        on_plate(p, [&](ModelObject* x, ModelInstance* i) {
            arrangement::ArrangePolygon ap = get_instance_arrange_poly(i, full);
            const bool mine = x == o && i->printable;
            if (!mine && !touches_bed(ap)) return; // beside the plate: in nobody's way
            if (mine) { ap.priority++; own.push_back(i); }
            ap.itemid = int((mine ? items : taken).size());
            (mine ? items : taken).push_back(ap);
        });
        if (items.empty()) fail("not_printable");
        if (!by_object)
            if (auto tower = tower_outline(p, plate_filaments(p).size(), full)) taken.push_back(*tower);
        for (const auto& ap : room.kept) taken.push_back(ap);
        // More than fit; the arranger stops at the first one that goes to a second plate.
        double area = 0;
        for (const Polygon& poly : offset(items.front().poly, float(std::max<double>(params.min_obj_distance, scaled(1.)) / 2))) area += poly.area();
        double used = area * items.size();
        for (const auto& ap : taken) used += ap.poly.area();
        const Points bed  = get_bed_shape(room.config);
        const int    more = std::clamp(int((Polygon(bed).area() - used) / std::max(area, 1.)), 0, 1000);
        const arrangement::ArrangePolygon again = get_instance_arrange_poly(t, full);
        for (int k = 0; k < more; ++k) {
            arrangement::ArrangePolygon ap = again;
            ap.bed_idx = MAX_PLATES;
            ap.itemid  = -1;
            items.push_back(ap);
        }
        arrangement::update_arrange_params(params, &room.config, items);
        arrangement::update_selected_items_inflation(items, &room.config, params);
        arrangement::update_unselected_items_inflation(taken, &room.config, params);
        bool full_now = false;
        params.stopcondition = [&full_now] { return full_now; };
        params.on_packed     = [&full_now](const arrangement::ArrangePolygon& ap) { full_now = ap.bed_idx > 0 && ap.priority == 0; };
        params.do_final_align = !m_bundle.is_bbl_vendor();
        if (items.size() > 100) { // too many to try: a plain grid
            const BoundingBox  size = get_extents(items.front().transformed_poly());
            const Vec2d        step = Vec2d(unscale<double>(size.size().x()), unscale<double>(size.size().y())) + Vec2d(1, 1) * std::max(items.front().brim_width, unscale<double>(params.min_obj_distance));
            const Vec2d        middle(unscale<double>(size.center().x()), unscale<double>(size.center().y())), offset_of(t->get_offset(X) - middle.x(), t->get_offset(Y) - middle.y());
            const BoundingBoxf area_of = free_bed(full).box;
            for (auto& ap : items) ap.bed_idx = arrangement::UNARRANGED;
            size_t k = 0;
            for (double x = area_of.min.x() + step.x() / 2; x <= area_of.max.x() - step.x() / 2 + EPSILON; x += step.x())
                for (double y = area_of.min.y() + step.y() / 2; y <= area_of.max.y() - step.y() / 2 + EPSILON && k < items.size(); y += step.y()) {
                    const Polygon cell = scaled(BoundingBoxf(Vec2d(x, y) - step / 2, Vec2d(x, y) + step / 2)).polygon();
                    if (std::any_of(taken.begin(), taken.end(), [&](const auto& ap) { return !intersection(Polygons{cell}, Polygons{ap.transformed_poly().contour}).empty(); })) continue;
                    items[k].translation = scaled(Vec2d(x + offset_of.x(), y + offset_of.y()));
                    items[k].rotation    = t->get_rotation(Z);
                    items[k++].bed_idx   = 0;
                }
        } else
            arrangement::arrange(items, taken, arrangement::get_shrink_bedpts(&room.config, params), params);

        const bool any  = std::any_of(items.begin() + own.size(), items.end(), [](const auto& ap) { return ap.bed_idx == 0; });
        json       made = json::array();
        Polygons   busy;
        for (const auto& ap : taken) if (!ap.is_virt_object) busy.push_back(ap.transformed_poly().contour);
        for (size_t k = 0; any && k < items.size(); ++k) {
            if (items[k].bed_idx != 0) continue;
            const Polygon mine = items[k].transformed_poly().contour;
            if (k >= own.size() && !intersection(Polygons{mine}, busy).empty()) continue; // it only kept the place it had
            busy.push_back(mine);
            if (k < own.size()) { own[k]->apply_arrange_result(items[k].translation.cast<double>(), items[k].rotation); continue; }
            ModelObject*   to = o;
            ModelInstance* i;
            if (as_copies) i = o->add_instance(*t);
            else {
                to = m_model.add_object(*o);
                for (int n = int(to->instances.size()) - 1; n >= 0; --n) if (o->instances[n] != t) to->delete_instance(size_t(n));
                to->name = o->name + " " + std::to_string(made.size() + 1);
                i        = to->instances.front();
            }
            i->apply_arrange_result(items[k].translation.cast<double>(), items[k].rotation);
            i->arrange_order = items[k].itemid;
            m_plate_of[i->id().id] = p;
            to->invalidate_bounding_box();
            made.push_back({{"object", to->id().id}, {"instance", i->id().id}});
        }
        o->invalidate_bounding_box();
        touch();
        return {{"added", made.size()}, {"made", made}};
    }

    // Copies become objects of their own: ObjectList::instances_to_separated_objects. Without a list all but the first.
    json instances_to_objects(const json& a)
    {
        ModelObject*          o = find_object(a.at("object"));
        std::vector<size_t>   ids;
        for (const json& id : a.value("instances", json::array())) { find_instance(o, id); ids.push_back(id); }
        if (ids.empty() || ids.size() >= o->instances.size()) {
            ids.clear();
            for (size_t k = 1; k < o->instances.size(); ++k) ids.push_back(o->instances[k]->id().id);
        }
        json made = json::array();
        for (size_t id : ids) {
            const size_t at    = std::find_if(o->instances.begin(), o->instances.end(), [id](const ModelInstance* i) { return i->id().id == id; }) - o->instances.begin();
            const int    plate = plate_of(o->instances[at]);
            ModelObject* n     = m_model.add_object(*o);
            for (int k = int(n->instances.size()) - 1; k >= 0; --k) if (size_t(k) != at) n->delete_instance(size_t(k));
            m_plate_of[n->instances.front()->id().id] = plate;
            o->delete_instance(at);
            n->invalidate_bounding_box();
            made.push_back({{"object", n->id().id}, {"instance", n->instances.front()->id().id}});
        }
        o->invalidate_bounding_box();
        touch();
        return {{"made", made}};
    }

    // Several models become the parts of one, where they stand: ObjectList::merge.
    json assemble(const json& a)
    {
        const json& items = a.at("items");
        std::vector<std::pair<ModelObject*, ModelInstance*>> from;
        for (const json& item : items) {
            ModelObject* o = find_object(item.at("object"));
            from.emplace_back(o, item.contains("instance") ? find_instance(o, item["instance"]) : o->instances.front());
        }
        if (from.size() < 2) fail("one_model");
        const int    count = int(m_plate_names.size()), plate = plate_of(from.front().second);
        ModelObject* made  = m_model.add_object();
        made->name = a.value("name", "Assembly");
        ModelInstance* whole = made->add_instance();
        std::set<const ModelObject*> seen;
        for (const auto& [o, i] : from) {
            const Vec2d by = plate_origin(plate_of(i), count) - plate_origin(plate, count);
            Transform3d m  = i->get_matrix();
            m.pretranslate(Vec3d(by.x(), by.y(), 0));
            Model        copies; // the second copy of a model needs ids of its own
            ModelObject* source = seen.insert(o).second ? o : copies.add_object(*o);
            for (const ModelVolume* v : source->volumes) {
                ModelVolume* part = made->add_volume(*v);
                part->set_transformation(m * v->get_matrix());
                const bool own = source->volumes.size() > 1 && v->config.has("extruder") && v->config.extruder() > 0;
                if (!own && o->config.has("extruder")) part->config.set("extruder", o->config.extruder());
            }
            made->sort_volumes(true);
            for (const std::string& key : o->config.keys())
                if (!made->config.has(key)) made->config.set_key_value(key, o->config.option(key)->clone());
            if (!i->printable) made->printable = whole->printable = false;
            if (!i->auto_drop) whole->auto_drop = false;
            for (const auto& range : o->layer_config_ranges) made->layer_config_ranges.emplace(range);
            for (BrimPoint p : o->brim_points) { p.set_transform(m); made->brim_points.push_back(p); }
        }
        made->invalidate_bounding_box();
        made->ensure_on_bed();
        made->center_around_origin();
        made->translate_instances(-made->origin_translation);
        made->origin_translation = Vec3d::Zero();
        whole->set_assemble_transformation(whole->get_transformation());
        for (BrimPoint& p : made->brim_points) p.set_transform(whole->get_matrix().inverse());
        m_plate_of[whole->id().id] = plate;
        // The models go, or only the copies that were named.
        for (const json& item : items) {
            const size_t id = item["object"];
            const auto   it = std::find_if(m_model.objects.begin(), m_model.objects.end(), [id](const ModelObject* o) { return o->id().id == id; });
            if (it == m_model.objects.end()) continue;
            ModelObject* o = *it;
            if (item.contains("instance") && o->instances.size() > 1) {
                for (size_t k = 0; k < o->instances.size(); ++k) if (o->instances[k]->id().id == item["instance"].get<size_t>()) { o->delete_instance(k); break; }
            } else m_model.delete_object(o);
        }
        touch();
        return {{"object", made->id().id}, {"instance", whole->id().id}};
    }

    // Another file as a part, modifier, … of an object: ObjectList::load_modifier. It lies as in its file, seen from the first part.
    json add_part_file(const json& a)
    {
        ModelObject*      o    = find_object(a.at("object"));
        const std::string path = a.at("path");
        Model    file = Model::read_from_file(path, nullptr, nullptr, LoadStrategy::LoadModel);
        NoBackup cleanup{file};
        if (file.objects.empty()) fail("no_model_in_file");
        if (o->origin_translation != Vec3d::Zero())
            for (ModelObject* f : file.objects) {
                f->center_around_origin();
                for (ModelVolume* v : f->volumes) v->translate(o->origin_translation - f->origin_translation);
            }
        file.add_default_instances();
        TriangleMesh mesh = file.mesh();
        if (mesh.empty()) fail("no_model_in_file");
        ModelVolume* v = o->add_volume(std::move(mesh), part_type(a.value("type", "part")));
        v->name = a.value("name", boost::filesystem::path(path).filename().string());
        v->config.set_key_value("extruder", new ConfigOptionInt(v->is_model_part() && o->config.has("extruder") ? o->config.extruder() : 0));
        v->source.input_file = v->name;
        if (file.objects.size() == 1 && file.objects.front()->volumes.size() == 1) v->source.mesh_offset = file.objects.front()->volumes.front()->source.mesh_offset;
        v->set_offset(v->source.mesh_offset - o->volumes.front()->source.mesh_offset);
        const size_t id = v->id().id;
        o->sort_volumes(true);
        o->invalidate_bounding_box();
        o->ensure_on_bed();
        touch();
        return {{"object", o->id().id}, {"volume", id}};
    }

    // Moves an object in the list, or a part among those of its kind: ObjectList::OnDrop. The list is the order of printing.
    json reorder(const json& a)
    {
        ModelObject* o  = find_object(a.at("object"));
        const int    to = a.at("to");
        const auto   move = [to](auto& list, int from) {
            if (to < 0 || to >= int(list.size())) fail("bad_place");
            for (int k = from; k != to; k += to > from ? 1 : -1) std::swap(list[k], list[k + (to > from ? 1 : -1)]);
        };
        if (a.contains("volume")) {
            const int from = int(std::find(o->volumes.begin(), o->volumes.end(), find_volume(o, a["volume"])) - o->volumes.begin());
            if (to >= 0 && to < int(o->volumes.size()) && o->volumes[to]->type() != o->volumes[from]->type()) fail("bad_place");
            move(o->volumes, from);
        } else
            move(m_model.objects, int(std::find(m_model.objects.begin(), m_model.objects.end(), o) - m_model.objects.begin()));
        touch();
        return nullptr;
    }

    json paint(const json& a)
    {
        ModelObject*      o    = find_object(a.at("object"));
        ModelVolume*      v    = find_volume(o, a.at("volume"));
        ModelInstance*    i    = find_instance(o, a.at("instance"));
        FacetsAnnotation& ann  = annotation(v, a.at("kind"));
        if (a.value("clear", false)) { ann.reset(); touch(); return nullptr; }
        TriangleSelector  sel(v->mesh());
        sel.deserialize(ann.get_data(), false);
        const Transform3d world = i->get_matrix() * v->get_matrix();
        Transform3d       turn  = world;
        turn.translation() = Vec3d::Zero();
        const auto state  = EnforcerBlockerType(a.at("state").get<int>());
        const auto shape  = a.value("shape", "circle");
        const TriangleSelector::ClippingPlane clip;
        for (const json& s : a.at("strokes")) {
            const int facet = s.at("face");
            if (facet < 0 || facet >= int(v->mesh().facets_count())) continue;
            const Vec3f hit = to_vec3(s.at("point")).cast<float>(), eye = to_vec3(s.at("eye")).cast<float>();
            if (shape == "fill") {
                sel.seed_fill_select_triangles(hit, facet, turn, clip, a.value("angle", 30.f), a.value("overhang", 0.f));
                sel.seed_fill_apply_on_triangles(state);
            } else {
                auto cursor = TriangleSelector::SinglePointCursor::cursor_factory(hit, eye, a.value("radius", 2.f),
                    shape == "sphere" ? TriangleSelector::SPHERE : TriangleSelector::CIRCLE, world, clip);
                sel.select_patch(facet, std::move(cursor), state, turn, true, a.value("overhang", 0.f));
            }
        }
        ann.set(sel);
        touch();
        return nullptr;
    }

    // ---- plates -------------------------------------------------------------------------------

    static constexpr int MAX_PLATES = 36; // MAX_PLATE_COUNT of the desktop

    // Calls f(object, instance) for all copies on a plate.
    template<class F> void on_plate(int p, F&& f)
    {
        for (ModelObject* o : m_model.objects)
            for (ModelInstance* i : o->instances)
                if (plate_of(i) == p) f(o, i);
    }

    // A vase has one wall and nothing inside, whatever the job says: PartPlate::set_vase_mode_related_object_config.
    void fit_vase(ModelObject* o)
    {
        DynamicPrintConfig vase;
        vase.set_key_value("wall_loops", new ConfigOptionInt(1));
        vase.set_key_value("top_shell_layers", new ConfigOptionInt(0));
        vase.set_key_value("sparse_infill_density", new ConfigOptionPercent(0));
        vase.set_key_value("enable_support", new ConfigOptionBool(false));
        vase.set_key_value("enforce_support_layers", new ConfigOptionInt(0));
        vase.set_key_value("detect_thin_wall", new ConfigOptionBool(false));
        vase.set_key_value("timelapse_type", new ConfigOptionEnum<TimelapseType>(tlTraditional));
        vase.set_key_value("overhang_reverse", new ConfigOptionBool(false));
        for (const DynamicPrintConfig* from : {(const DynamicPrintConfig*) &m_bundle.prints.get_edited_preset().config, &o->config.get()})
            for (const std::string& key : from->diff(vase)) o->config.set_key_value(key, vase.option(key)->clone());
    }

    // The filaments a plate needs, from 1: PartPlate::get_extruders.
    std::vector<int> plate_filaments(int p)
    {
        const DynamicPrintConfig& job = m_bundle.prints.get_edited_preset().config;
        const int                 count = int(m_bundle.filament_presets.size());
        std::set<int>             used;
        std::set<size_t>          seen;
        on_plate(p, [&](ModelObject* o, ModelInstance* i) {
            if (!i->printable || !seen.insert(o->id().id).second) return;
            for (const ModelVolume* v : o->volumes) for (int e : v->get_extruders()) used.insert(e);
            for (const auto& [range, config] : o->layer_config_ranges) if (config.has("extruder")) used.insert(config.option("extruder")->getInt());
            const auto value = [&](const char* key) { const ConfigOption* own = o->config.option(key); return (own ? own : job.option(key))->getInt(); };
            if ((o->config.has("enable_support") ? o->config.get().opt_bool("enable_support") : job.opt_bool("enable_support")) || value("raft_layers") > 0)
                for (const char* key : {"support_interface_filament", "support_filament"}) used.insert(value(key));
            for (const char* key : {"wall_filament", "sparse_infill_filament", "solid_infill_filament"}) if (const int e = value(key); e != 1) used.insert(e);
        });
        for (const CustomGCode::Item& item : m_plate_own[p].gcode.gcodes) if (item.type == CustomGCode::ToolChange) used.insert(item.extruder);
        std::vector<int> out;
        for (int e : used) if (e > 0 && e <= count) out.push_back(e);
        return out;
    }

    bool has_plate_types() const { return is_bbl() || m_bundle.printers.get_edited_preset().config.opt_bool("support_multi_bed_types"); }

    // What a plate has of its own, what holds for it, and changes to it. A null value gives a setting back to the job.
    json plate_config(const json& a)
    {
        const int p   = plate_arg(a);
        PlateOwn& own = m_plate_own[p];
        const int count = int(m_bundle.filament_presets.size());
        if (a.contains("values")) {
            DynamicPrintConfig next   = own.config;
            auto               chosen = own.chosen;
            for (const auto& [k, v] : a["values"].items()) {
                if (!PLATE_KEYS.count(k) || (k == "curr_bed_type" && !has_plate_types())) fail("Setting does not belong here: " + k);
                chosen.erase(k);
                if (v.is_null()) next.erase(k);
                else { set_option(next, k, v, -1); chosen.insert(k); }
            }
            if (const auto* bed = next.option<ConfigOptionEnum<BedType>>("curr_bed_type"); bed && bed->value == btDefault) next.erase("curr_bed_type");
            // Every filament once. {0} means no order, as on the desktop.
            const auto complete = [count](std::vector<int> order) {
                std::sort(order.begin(), order.end());
                for (int f = 0; f < count; ++f) if (f >= int(order.size()) || order[f] != f + 1) return false;
                return int(order.size()) == count;
            };
            if (auto* order = next.option<ConfigOptionInts>("first_layer_print_sequence")) {
                if (order->values.empty() || order->values.front() == 0) next.erase("first_layer_print_sequence");
                else if (!complete(order->values)) fail("bad_order");
            }
            const auto* others = next.option<ConfigOptionInts>("other_layers_print_sequence");
            const auto* number = next.option<ConfigOptionInt>("other_layers_print_sequence_nums");
            if (!others || others->values.empty() || !number || number->value == 0) { next.erase("other_layers_print_sequence"); next.erase("other_layers_print_sequence_nums"); }
            else {
                if (others->size() != size_t(number->value * (count + 2))) fail("bad_order"); // from, to, all filaments
                for (auto at = others->values.begin(); at != others->values.end(); at += count + 2)
                    if (at[0] < 2 || at[1] < at[0] || !complete({at + 2, at + 2 + count})) fail("bad_order");
            }
            const DynamicPrintConfig full = m_bundle.full_config();
            if (auto bad = invalid_values(full, {&next}); !bad.empty() && invalid_values(full).empty()) fail(bad.begin()->second);
            const bool vase = next.has("spiral_mode") && next.opt_bool("spiral_mode"), was = own.config.has("spiral_mode") && own.config.opt_bool("spiral_mode");
            for (auto it = chosen.begin(); it != chosen.end();) it = next.has(*it) ? std::next(it) : chosen.erase(it);
            own.config = next;
            own.chosen = chosen;
            if (vase && !was) on_plate(p, [this](ModelObject* o, ModelInstance*) { fit_vase(o); });
            touch(p);
        }
        json now = json::object();
        for (const std::string& key : PLATE_KEYS) {
            const ConfigOption* o = own.config.option(key);
            if (!o) o = key == "curr_bed_type" ? m_bundle.project_config.option(key) : m_bundle.prints.get_edited_preset().config.option(key);
            if (o) now[key] = option_json(o);
        }
        return {{"plate", p}, {"name", m_plate_names[p]}, {"locked", own.locked}, {"values", config_json(own.config)}, {"effective", now},
                {"filaments", plate_filaments(p)}, {"plate_types", has_plate_types()}};
    }

    // Pauses, filament changes and other G-code at a height of one plate: what the desktop's layer slider makes.
    json plate_gcode(const json& a)
    {
        static const std::vector<std::pair<const char*, CustomGCode::Type>> names = {
            {"color_change", CustomGCode::ColorChange}, {"pause", CustomGCode::PausePrint}, {"tool_change", CustomGCode::ToolChange},
            {"template", CustomGCode::Template}, {"custom", CustomGCode::Custom}};
        const int p   = plate_arg(a);
        PlateOwn& own = m_plate_own[p];
        if (a.contains("items")) {
            const auto& colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true)->values;
            std::map<double, CustomGCode::Item> at; // one for a height
            for (const json& j : a["items"]) {
                const std::string type = j.at("type");
                const auto        it   = std::find_if(names.begin(), names.end(), [&](const auto& n) { return type == n.first; });
                const double      z    = j.at("z");
                const int         e    = j.value("extruder", 1);
                if (it == names.end()) fail("Unknown kind: " + type);
                if (!(z > 0)) fail("bad_height");
                if (e < 1 || (it->second == CustomGCode::ToolChange && e > int(colors.size()))) fail("No such filament slot");
                std::string color = j.value("color", "");
                if (color.empty() && it->second == CustomGCode::ToolChange) color = colors[e - 1];
                at[z] = {z, it->second, e, color, j.value("extra", "")};
            }
            own.gcode.gcodes.clear();
            for (auto& [z, item] : at) own.gcode.gcodes.push_back(std::move(item));
            own.gcode.mode = m_bundle.filament_presets.size() > 1 ? CustomGCode::Mode::MultiAsSingle : CustomGCode::Mode::SingleExtruder; // Preview::update_layers_slider_mode
            own.own_gcode  = !own.gcode.gcodes.empty();
            touch(p);
        }
        json items = json::array();
        for (const CustomGCode::Item& i : own.gcode.gcodes) {
            const auto it = std::find_if(names.begin(), names.end(), [&](const auto& n) { return i.type == n.second; });
            items.push_back({{"z", i.print_z}, {"type", it == names.end() ? "unknown" : it->first}, {"extruder", i.extruder}, {"color", i.color}, {"extra", i.extra}});
        }
        return {{"plate", p}, {"items", items}};
    }

    // Models standing where the last plate has just come belong to it, as on the desktop. spare: where that was before it came.
    json adopt(const Vec2d& spare)
    {
        json               adopted = json::array();
        const int          count   = int(m_plate_names.size()) - 1;
        const BoundingBoxf bed     = bed_box();
        for (ModelObject* o : m_model.objects)
            for (size_t k = 0; k < o->instances.size(); ++k) {
                ModelInstance*      i  = o->instances[k];
                const BoundingBoxf3 bb = o->instance_bounding_box(k);
                const Vec2d         by = plate_origin(plate_of(i), count) - spare; // seen from the new plate
                const auto touches = [&](const Vec2d& d) { return bb.min.x() + d.x() < bed.max.x() && bb.max.x() + d.x() > bed.min.x() && bb.min.y() + d.y() < bed.max.y() && bb.max.y() + d.y() > bed.min.y(); };
                if (touches(Vec2d::Zero()) || !touches(by)) continue;
                i->set_offset(i->get_offset() + Vec3d(by.x(), by.y(), 0));
                m_plate_of[i->id().id] = count;
                o->invalidate_bounding_box();
                adopted.push_back({{"object", o->id().id}, {"instance", i->id().id}});
            }
        return adopted;
    }

    // A new empty plate, the current one from now on. adopt: takes up what stands there.
    json add_plate(const json& a)
    {
        const int   count = int(m_plate_names.size());
        const Vec2d spare = spare_origin(count);
        m_plate_names.emplace_back();
        m_plate_own.emplace_back();
        m_plate = count;
        const json adopted = a.value("adopt", false) ? adopt(spare) : json::array();
        touch();
        return {{"plate", m_plate}, {"adopted", adopted}};
    }

    // Deletes a plate. Its models go too, or with keep_objects stay beside the last plate: PartPlateList::delete_plate.
    json remove_plate(const json& a)
    {
        const int p = a.at("plate"), count = int(m_plate_names.size());
        if (count < 2 || p < 0 || p >= count) fail("last_plate");
        const bool keep = a.value("keep_objects", false);
        json       kept = json::array();
        if (keep) {
            const Vec2d by = spare_origin(count - 1) - plate_origin(count - 2, count - 1);
            on_plate(p, [&](ModelObject* o, ModelInstance* i) {
                i->set_offset(i->get_offset() + Vec3d(by.x(), by.y(), 0));
                o->invalidate_bounding_box();
                m_plate_of[i->id().id] = count - 1; // moves up with the others below
                kept.push_back({{"object", o->id().id}, {"instance", i->id().id}});
            });
        } else
            for (int k = int(m_model.objects.size()) - 1; k >= 0; --k) {
                ModelObject* o = m_model.objects[k];
                for (int i = int(o->instances.size()) - 1; i >= 0; --i)
                    if (plate_of(o->instances[i]) == p) o->delete_instance(size_t(i));
                if (o->instances.empty()) m_model.delete_object(size_t(k));
            }
        for (auto& [id, plate] : m_plate_of) if (plate > p || (keep && plate == count - 1)) --plate;
        m_plate_names.erase(m_plate_names.begin() + p);
        m_plate_own.erase(m_plate_own.begin() + p);
        if (m_plate >= p && m_plate > 0) --m_plate;
        touch();
        return {{"plate", m_plate}, {"kept", kept}};
    }

    // The models of a plate once more on a new one at the end, at the same places. Its settings are not copied: the desktop does not either.
    json duplicate_plate(const json& a)
    {
        const int p = plate_arg(a), to = int(m_plate_names.size());
        if (to >= MAX_PLATES) fail("too_many_plates");
        const Vec2d spare = spare_origin(to);
        m_plate_names.emplace_back();
        m_plate_own.emplace_back();
        adopt(spare);
        json                  made = json::array();
        const ModelObjectPtrs all  = m_model.objects;
        for (ModelObject* from : all) {
            if (std::none_of(from->instances.begin(), from->instances.end(), [&](ModelInstance* i) { return plate_of(i) == p; })) continue;
            ModelObject* o = m_model.add_object(*from);
            for (int k = int(from->instances.size()) - 1; k >= 0; --k)
                if (plate_of(from->instances[k]) != p) o->delete_instance(size_t(k));
            for (ModelInstance* i : o->instances) m_plate_of[i->id().id] = to;
            o->invalidate_bounding_box();
            made.push_back({{"object", o->id().id}, {"from", from->id().id}});
        }
        return {{"plate", to}, {"made", made}};
    }

    // Changes the order of the plates; everything a plate has goes with it. The moved one becomes the current one.
    json move_plate(const json& a)
    {
        const int p = plate_arg(a), to = a.at("to"), count = int(m_plate_names.size());
        if (to < 0 || to >= count) fail("No such plate");
        const auto next = [p, to](int n) { return n == p ? to : p < n && n <= to ? n - 1 : to <= n && n < p ? n + 1 : n; };
        for (auto& [id, plate] : m_plate_of) plate = next(plate);
        auto names = m_plate_names;
        auto own   = m_plate_own;
        json order = json::array();
        for (int n = 0; n < count; ++n) {
            m_plate_names[next(n)] = names[n];
            m_plate_own[next(n)]   = own[n];
            order.push_back(next(n));
        }
        m_sliced_plate = next(m_sliced_plate);
        m_plate        = to;
        return {{"plate", to}, {"order", order}};
    }

    // The prime tower of a plate as it will be printed; x and y put it somewhere, null lets it look for a place again.
    json prime_tower(const json& a)
    {
        const int p   = plate_arg(a);
        PlateOwn& own = m_plate_own[p];
        if (a.contains("x") || a.contains("y")) {
            if (a.value("x", json()).is_null() || a.value("y", json()).is_null()) own.tower.reset();
            else own.tower = Vec2d(a["x"].get<double>(), a["y"].get<double>());
            own.tower_fixed = own.tower.has_value();
            touch(p);
        }
        json out = {{"plate", p}, {"shown", false}, {"auto", !own.tower_fixed}};
        DynamicPrintConfig full = m_bundle.full_config(), raw = m_bundle.full_config(false);
        const bool smooth = full.opt_enum<TimelapseType>("timelapse_type") == TimelapseType::tlSmooth;
        if (!full.opt_bool("enable_prime_tower") || (plate_filaments(p).size() < 2 && !smooth)) return out;
        apply_plate(own, full);
        apply_plate(own, raw);
        BuildVolume bed(full.option<ConfigOptionPoints>("printable_area")->values, full.opt_float("printable_height"), {}, {});
        Model       model = plate_model(p);
        model.update_print_volume_state(bed);
        drop_beside(model);
        int copies = 0;
        for (const ModelObject* o : model.objects) for (const ModelInstance* i : o->instances) copies += i->printable;
        if (!copies || (full.opt_enum<PrintSequence>("print_sequence") == PrintSequence::ByObject && copies != 1)) return out;
        model.curr_plate_index     = 0;
        model.plates_custom_gcodes = {{0, own.gcode}};
        Print fresh;
        const bool   known = m_sliced && m_sliced_plate == p;
        const Print& print = known ? *m_print : fresh;
        if (!known) {
            fresh.is_BBL_printer() = is_bbl();
            fresh.set_plate_origin(Vec3d(0, 0, 0));
            for (ModelObject* o : model.objects) fresh.auto_assign_extruders(o);
            fresh.apply(model, raw);
        }
        Vec2d real = Vec2d::Zero();
        if (known) {
            if (!print.has_wipe_tower()) return out;
            full.apply_only(print.full_print_config(), {"wipe_tower_x", "wipe_tower_y"}, true);
            const auto& tower = print.wipe_tower_data();
            const bool  rib   = full.opt_enum<WipeTowerWallType>("wipe_tower_wall_type") == WipeTowerWallType::wtwRib;
            real = rib && tower.bbx.defined ? Vec2d(tower.bbx.size()) : Vec2d(full.opt_float("prime_tower_width"), tower.depth);
        }
        const auto used = print.extruders(true);
        if (used.size() < 2 && !smooth) return out;
        const bool room = m_no_room_for_tower;
        place_prime_tower(full, model, bed, used, print, own.tower_fixed || known, real);
        out.update({{"shown", true}, {"x", full.option<ConfigOptionFloats>("wipe_tower_x")->get_at(0)}, {"y", full.option<ConfigOptionFloats>("wipe_tower_y")->get_at(0)},
                    {"width", m_tower_box.size.x()}, {"depth", m_tower_box.size.y()}, {"height", m_tower_box.height}, {"brim", m_tower_box.brim},
                    {"no_room", m_no_room_for_tower}, {"sliced", known}});
        m_no_room_for_tower = room;
        if (const auto& real = print.wipe_tower_data().wipe_tower_mesh_data; known && real && !real->real_wipe_tower_mesh.empty()) { // its shape, seen from x, y
            TriangleMesh mesh = real->real_wipe_tower_mesh;
            mesh.merge(real->real_brim_mesh);
            json points = json::array(), faces = json::array();
            for (const auto& v : mesh.its.vertices) for (int k = 0; k < 3; ++k) points.push_back(std::round(v[k] * 1000.) / 1000.);
            for (const auto& f : mesh.its.indices) for (int k = 0; k < 3; ++k) faces.push_back(f[k]);
            out["mesh"] = {{"points", points}, {"faces", faces}};
        }
        if (own.tower_fixed && !known) own.tower = Vec2d(out["x"].get<double>(), out["y"].get<double>()); // as it is on the plate
        return out;
    }

    // ---- analysis -----------------------------------------------------------------------------

    json weak_spots()
    {
        const DynamicPrintConfig full = m_bundle.full_config();
        json                     out  = json::array();
        for (ModelObject* o : m_model.objects) {
            const bool here = std::any_of(o->instances.begin(), o->instances.end(), [this](ModelInstance* i) { return plate_of(i) == m_plate; });
            if (!here) continue;
            const auto a = BambuSmartPrint::MeshGeometryAnalyzer::analyze_objects({o}, full);
            json spots = GUI::AssistantWeakSpots::describe(a);
            const TriangleMeshStats st = o->get_object_stl_stats();
            if (st.open_edges > 0)
                spots.push_back({{"id", "open_mesh"}, {"severity", "medium"}, {"count", st.open_edges}});
            out.push_back({{"object", o->id().id}, {"name", o->name}, {"spots", spots}, {"height_mm", a.height_mm},
                           {"overhang", std::max(a.overhang_face_ratio, a.overhang_ratio)}, {"contact", a.first_layer_contact_ratio},
                           {"fits", a.fits_bed}, {"scale_to_fit", a.bed_scale_factor}});
        }
        return out;
    }

    // ---- slicing ------------------------------------------------------------------------------

    // One plate on its own: the desktop slices a plate the same way.
    Model plate_model() const { return plate_model(m_plate); }
    Model plate_model(int plate) const
    {
        Model m(m_model);
        for (int k = int(m.objects.size()) - 1; k >= 0; --k) {
            ModelObject* o = m.objects[k];
            for (int i = int(o->instances.size()) - 1; i >= 0; --i)
                if (plate_of(m_model.objects[k]->instances[i]) != plate) o->delete_instance(size_t(i));
            if (o->instances.empty()) m.delete_object(size_t(k));
        }
        return m;
    }

    ThumbnailsList thumbnails(const ThumbnailsParams& p) const
    {
        ThumbnailsList out;
        if (!m_thumb.is_valid()) return out;
        for (const Vec2d& s : p.sizes) {
            ThumbnailData t;
            const unsigned w = unsigned(std::max(1., s.x())), h = unsigned(std::max(1., s.y()));
            t.set(w, h);
            // Box filter, keeping the picture square in the middle.
            const double scale = double(m_thumb.width) / std::min(w, h);
            const double ox = (w - std::min(w, h)) / 2., oy = (h - std::min(w, h)) / 2.;
            for (unsigned y = 0; y < h; ++y) for (unsigned x = 0; x < w; ++x) {
                const int x0 = int((x - ox) * scale), x1 = std::max(x0 + 1, int((x + 1 - ox) * scale));
                const int y0 = int((y - oy) * scale), y1 = std::max(y0 + 1, int((y + 1 - oy) * scale));
                double sum[4] = {0, 0, 0, 0}; int n = 0;
                for (int v = std::max(0, y0); v < std::min(int(m_thumb.height), y1); ++v)
                    for (int u = std::max(0, x0); u < std::min(int(m_thumb.width), x1); ++u, ++n) {
                        const uint8_t* px = &m_thumb.pixels[4 * (size_t(v) * m_thumb.width + u)];
                        for (int c = 0; c < 3; ++c) sum[c] += double(px[c]) * px[3];
                        sum[3] += px[3];
                    }
                uint8_t* dst = &t.pixels[4 * (size_t(y) * w + x)];
                for (int c = 0; c < 3; ++c) dst[c] = sum[3] > 0 ? uint8_t(sum[c] / sum[3]) : 0;
                dst[3] = n ? uint8_t(sum[3] / n) : 0;
            }
            out.push_back(std::move(t));
        }
        return out;
    }

    // Where the prime tower goes. The desktop computes this in PartPlate.cpp (estimate_wipe_tower_size,
    // set_default_wipe_tower_pos_for_plate) and lets the user drag it; here it also looks for a spot free of models.
    // The size is an estimate until the tower exists; then pass the real one. Returns whether the position changed.
    // fixed: it was put there by hand and only has to stay on the plate.
    bool place_prime_tower(DynamicPrintConfig& full, const Model& model, const BuildVolume& bed, const std::vector<unsigned int>& used, const Print& print, bool fixed, const Vec2d& real = Vec2d::Zero(), double height = 0)
    {
        m_no_room_for_tower = false;
        const bool smooth = full.opt_enum<TimelapseType>("timelapse_type") == TimelapseType::tlSmooth;
        if (!full.opt_bool("enable_prime_tower") || (used.size() < 2 && !smooth)) return false;

        for (const ModelObject* o : model.objects) height = std::max(height, o->bounding_box_exact().size().z());
        const double layer = full.opt_float("layer_height"), gap = full.option("prime_tower_infill_gap")->getFloat() / 100.;
        const double volume = full.opt_float("prime_volume") * std::max<size_t>(1, used.size() - 1);
        const double least  = WipeTower::get_limit_depth_by_height(float(height));
        Vec2d size;
        if (full.opt_enum<WipeTowerWallType>("wipe_tower_wall_type") == WipeTowerWallType::wtwRib) {
            const double by_volume = std::sqrt(volume / layer * gap), depth = std::max(least, by_volume);
            const double rib = std::min(full.opt_float("wipe_tower_rib_width"), depth / 2);
            const double side = rib / std::sqrt(2.) + std::max(depth + full.opt_float("wipe_tower_extra_rib_length"), by_volume);
            size = Vec2d(side, side);
        } else {
            // Every change takes whole lines across the tower.
            const double width = full.opt_float("prime_tower_width"), line = 1.25 * full.option<ConfigOptionFloats>("nozzle_diameter")->get_at(0);
            const double rows  = std::ceil(full.opt_float("prime_volume") / (layer * line) / std::max(1., width - 2. * line));
            size = Vec2d(width, std::max(least, std::max<size_t>(1, used.size() - 1) * rows * line * gap + line));
        }
        if (real.x() > 0 && real.y() > 0) size = real;
        else { // Print::validate has an estimate of its own
            const double depth = print.wipe_tower_data(used.size()).depth;
            size.y() = std::max(size.y(), depth);
            if (full.opt_enum<WipeTowerWallType>("wipe_tower_wall_type") == WipeTowerWallType::wtwRib) size.x() = std::max(size.x(), depth);
        }
        double brim = full.opt_float("prime_tower_brim_width");
        if (brim < 0) brim = WipeTower::get_auto_brim_by_height(float(height));
        m_tower_box = {size, height, brim};
        double margin = 2. + brim;
        if (const int loops = full.opt_int("skirt_loops"); loops > 0) // the skirt goes around the tower too
            margin += full.opt_float("skirt_distance") + loops * 1.2 * full.option<ConfigOptionFloats>("nozzle_diameter")->get_at(0);

        // The foot of the cone that keeps tall towers standing. The skirt goes around it even when the walls are straight.
        const bool cone = full.opt_enum<WipeTowerWallType>("wipe_tower_wall_type") == WipeTowerWallType::wtwCone;
        Vec2d      foot = Vec2d::Zero();
        if (!is_bbl() && (cone || full.opt_int("skirt_loops") > 0)) {
            const auto [r, stretch] = WipeTower2::get_wipe_tower_cone_base(size.x(), height, size.y(), full.opt_float("wipe_tower_cone_angle"));
            foot = Vec2d(std::max(0., r / stretch - size.x() / 2.), std::max(0., r - size.y() / 2.));
        }
        const Vec2d edge = foot + Vec2d(margin, margin), wall = cone ? foot : Vec2d(0, 0);

        const BoundingBoxf plate = bed_box();
        const FreeBed      room  = free_bed(full);
        BoundingBoxf       area  = room.box;
        if (const auto* reach = full.option<ConfigOptionPointsGroups>("extruder_printable_area")) // every nozzle has to get there
            for (const Vec2ds& points : reach->values)
                if (points.size() > 2) {
                    const BoundingBoxf b(points);
                    area.min = area.min.cwiseMax(b.min);
                    area.max = area.max.cwiseMin(b.max);
                }
        std::vector<BoundingBoxf> taken;
        for (const ModelObject* o : model.objects)
            for (size_t i = 0; i < o->instances.size(); ++i) {
                const BoundingBoxf3 bb = o->instance_bounding_box(i);
                taken.emplace_back(Vec2d(bb.min.x(), bb.min.y()), Vec2d(bb.max.x(), bb.max.y()));
            }
        const Polygons& kept = room.kept;
        const double free = brim + 3.; // to the nearest model, which may have a brim too
        auto fits = [&](const Vec2d& p) {
            const BoundingBoxf me(p - wall, Vec2d(p + size + wall));
            const Vec2d        lo = p - edge, hi = p + size + edge;
            if (lo.x() < area.min.x() || lo.y() < area.min.y() || hi.x() > area.max.x() || hi.y() > area.max.y()) return false;
            if (bed.type() == BuildVolume_Type::Circle)
                for (const Vec2d& c : {lo, hi, Vec2d(lo.x(), hi.y()), Vec2d(hi.x(), lo.y())})
                    if ((c - plate.center()).norm() > 0.5 * plate.size().x()) return false;
            if (!kept.empty()) {
                const BoundingBox around(Point::new_scale(me.min.x() - free, me.min.y() - free), Point::new_scale(me.max.x() + free, me.max.y() + free));
                if (!intersection(Polygons{around.polygon()}, kept).empty()) return false;
            }
            return std::none_of(taken.begin(), taken.end(), [&](const BoundingBoxf& t) {
                return me.min.x() - free < t.max.x() && me.max.x() + free > t.min.x() && me.min.y() - free < t.max.y() && me.max.y() + free > t.min.y();
            });
        };
        auto* xs = full.option<ConfigOptionFloats>("wipe_tower_x", true);
        auto* ys = full.option<ConfigOptionFloats>("wipe_tower_y", true);
        Vec2d best(xs->get_at(0), ys->get_at(0));
        if (fixed) {
            const Vec2d lo = area.min + edge, hi = area.max - edge - size;
            best = best.cwiseMin(hi).cwiseMax(lo);
        } else if (!fits(best)) {
            const Vec2d lo = area.min + edge, hi = area.max - edge - size;
            const Vec2d want(std::clamp(0.64 * area.size().x() + area.min.x(), lo.x(), std::max(lo.x(), hi.x())), hi.y()); // back edge, like the desktop
            double      score = std::numeric_limits<double>::max();
            Vec2d       found = Vec2d(std::max(lo.x(), std::min(want.x(), hi.x())), std::max(lo.y(), hi.y()));
            for (double y = lo.y(); y <= hi.y() + EPSILON; y += 5.)
                for (double x = lo.x(); x <= hi.x() + EPSILON; x += 5.)
                    if (const Vec2d p(x, y); fits(p) && (p - want).norm() < score) { score = (p - want).norm(); found = p; }
            m_no_room_for_tower = score == std::numeric_limits<double>::max();
            best = found;
        }
        const bool moved = xs->values != std::vector<double>{best.x()} || ys->values != std::vector<double>{best.y()};
        xs->values.assign(1, best.x());
        ys->values.assign(1, best.y());
        return moved;
    }

    // The desktop checks this in its G-code viewer. Start-up lines may leave the plate, the print may not.
    static bool paths_leave_plate(const GCodeProcessorResult& result, const BuildVolume& bed)
    {
        BoundingBoxf3 box;
        for (const auto& m : result.moves)
            if (m.type == EMoveType::Extrude && m.extrusion_role != erCustom && m.width > 0.f) box.merge(m.position.cast<double>());
        return box.defined && !bed.all_paths_inside(result, box);
    }

    // Values out of range, but not those a bundled profile comes with: they are switched off there, and the desktop takes them.
    std::map<std::string, std::string> invalid_values(DynamicPrintConfig full, const std::vector<const DynamicPrintConfig*>& own = {}) const
    {
        for (const DynamicPrintConfig* c : own) full.apply(*c, true);
        auto bad = full.validate(true);
        bad.erase("other_layers_print_sequence"); // its limit is for filaments, but it holds layer numbers too
        for (const PresetCollection* c : {(const PresetCollection*) &m_bundle.printers, (const PresetCollection*) &m_bundle.prints, (const PresetCollection*) &m_bundle.filaments}) {
            const Preset* base = &c->get_selected_preset();
            if (const Preset* parent = c->get_selected_preset_parent()) base = parent;
            if (!base->is_system) continue;
            for (auto it = bad.begin(); it != bad.end();) {
                const ConfigOption *now = full.option(it->first), *was = base->config.option(it->first);
                it = now && was && now->serialize() == was->serialize() ? bad.erase(it) : std::next(it);
            }
        }
        return bad;
    }

    // Takes the models out that stand completely beside the plate; their state has to be known.
    static void drop_beside(Model& m)
    {
        for (int k = int(m.objects.size()) - 1; k >= 0; --k) {
            ModelObject* o = m.objects[k];
            for (int i = int(o->instances.size()) - 1; i >= 0; --i)
                if (o->instances[i]->print_volume_state == ModelInstancePVS_Fully_Outside) o->delete_instance(size_t(i));
            if (o->instances.empty()) m.delete_object(size_t(k));
        }
    }

    static std::vector<LayerPrintSequence> other_orders(const DynamicPrintConfig& config)
    {
        const auto* flat   = config.option<ConfigOptionInts>("other_layers_print_sequence");
        const auto* number = config.option<ConfigOptionInt>("other_layers_print_sequence_nums");
        return flat && number && number->value > 0 ? get_other_layers_print_sequence(number->value, flat->values) : std::vector<LayerPrintSequence>();
    }

    // Puts what a plate has of its own over the settings of the job.
    void apply_plate(const PlateOwn& own, DynamicPrintConfig& config) const
    {
        for (const std::string& key : own.config.keys()) {
            const auto unknown = [this](const std::vector<int>& order) { return std::any_of(order.begin(), order.end(), [this](int f) { return f > int(m_bundle.filament_presets.size()); }); };
            if (key == "first_layer_print_sequence" && unknown(own.config.option<ConfigOptionInts>(key)->values)) continue;
            if (boost::starts_with(key, "other_layers_print_sequence")) {
                const auto orders = other_orders(own.config);
                if (orders.empty() || std::any_of(orders.begin(), orders.end(), [&](const LayerPrintSequence& one) { return unknown(one.second); })) continue;
            }
            config.apply_only(own.config, {key});
        }
        if (own.tower) {
            config.set_key_value("wipe_tower_x", new ConfigOptionFloats({own.tower->x()}));
            config.set_key_value("wipe_tower_y", new ConfigOptionFloats({own.tower->y()}));
        }
    }

    // What Print::validate has to say: { text, key, objects }.
    json complaint(const StringObjectException& e, int plate) const
    {
        json out = {{"text", e.string}, {"key", e.opt_key}, {"objects", json::array()}};
        if (e.type == STRING_EXCEPT_FILAMENT_NOT_MATCH_BED_TYPE && e.params.size() > 2) { // Plater::post_process_string_object_exception
            const size_t slot = size_t(std::max(1, std::atoi(e.params[2].c_str())) - 1);
            if (slot < m_bundle.filament_presets.size()) {
                const Preset* f = m_bundle.filaments.find_preset(m_bundle.filament_presets[slot]);
                out["text"] = (boost::format("Plate %d: %s is not suggested to be used to print filament %s (%s). If you still want to do this print job, please set this filament's bed temperature to non-zero.")
                               % (plate + 1) % e.params[1] % e.params[2] % (f && !f->alias.empty() ? f->alias : m_bundle.filament_presets[slot])).str();
            }
        }
        const auto* po = dynamic_cast<const PrintObjectBase*>(e.object);
        const auto* mi = dynamic_cast<const ModelInstance*>(e.object);
        if (const ModelObject* o = po ? po->model_object() : mi ? mi->get_object() : dynamic_cast<const ModelObject*>(e.object)) {
            out["objects"].push_back({{"object", o->id().id}, {"name", o->name}});
            if (mi) out["objects"].back()["instance"] = mi->id().id;
        }
        return out;
    }

    // Whether a plate could be sliced as it is now, and what the program warns of while nothing is sliced yet
    // (Plater::priv::update_background_process): { error, warning }, each null or a complaint.
    json validate(const json& a)
    {
        const int p   = plate_arg(a);
        json      out = {{"plate", p}, {"error", nullptr}, {"warning", nullptr}};
        for (const std::string& f : m_bundle.filament_presets) if (!m_bundle.filaments.find_preset(f)) return out;
        const PlateOwn     own  = m_plate_own[p];
        DynamicPrintConfig full = m_bundle.full_config(), raw = m_bundle.full_config(false);
        apply_plate(own, full);
        apply_plate(own, raw);
        BuildVolume bed(full.option<ConfigOptionPoints>("printable_area")->values, full.opt_float("printable_height"), {}, {});
        Model       model = plate_model(p);
        model.update_print_volume_state(bed);
        drop_beside(model);
        if (model.objects.empty()) return out;
        model.curr_plate_index     = 0;
        model.plates_custom_gcodes = {{0, own.gcode}};
        Print print;
        print.is_BBL_printer() = is_bbl();
        print.set_plate_origin(Vec3d(0, 0, 0));
        print.set_check_multi_filaments_compatibility(!a.value("mixed_temperatures", false));
        for (ModelObject* o : model.objects) print.auto_assign_extruders(o);
        print.apply(model, raw);
        if (print.empty()) return out;
        const bool room = m_no_room_for_tower;
        if (place_prime_tower(full, model, bed, print.extruders(true), print, own.tower_fixed)) {
            raw.apply_only(full, {"wipe_tower_x", "wipe_tower_y"});
            print.apply(model, raw);
        }
        m_no_room_for_tower = room;
        StringObjectException warning;
        if (const auto error = print.validate(&warning); !error.string.empty()) out["error"] = complaint(error, p);
        if (!warning.string.empty()) out["warning"] = complaint(warning, p);
        return out;
    }

    json slice(const json& a)
    {
        m_sliced   = false;
        m_warnings = json::array();
        m_left_out = json::array();
        m_result.reset();
        // full has one value per filament, for looking things up. Print::apply picks the nozzle variant of each filament
        // itself, so it needs the lists as the presets hold them (raw).
        DynamicPrintConfig full = m_bundle.full_config(), raw = m_bundle.full_config(false);
        for (const std::string& f : m_bundle.filament_presets)
            if (!m_bundle.filaments.find_preset(f)) return {{"done", false}, {"error", "filament_missing"}};
        const PlateOwn own_plate = m_plate_own[m_plate];
        apply_plate(own_plate, full);
        apply_plate(own_plate, raw);
        if (auto invalid = invalid_values(full); !invalid.empty())
            return {{"done", false}, {"error", invalid.begin()->second}, {"key", invalid.begin()->first}};
        m_print        = std::make_unique<Print>();
        const Stoppable stoppable(m_print.get());
        m_print->set_check_multi_filaments_compatibility(!a.value("mixed_temperatures", false)); // "Remove mixed temperature restriction"
        m_sliced_model = plate_model();
        if (m_sliced_model.objects.empty()) return {{"done", false}, {"error", "empty_plate"}};
        m_sliced_model.curr_plate_index     = 0;
        m_sliced_model.plates_custom_gcodes = {{0, own_plate.gcode}};

        for (const ModelObject* o : m_sliced_model.objects) {
            std::vector<const DynamicPrintConfig*> own;
            for (const ModelVolume* v : o->volumes) own.push_back(&v->config.get());
            for (const auto& [range, config] : o->layer_config_ranges) own.push_back(&config.get());
            auto bad = invalid_values(full, {&o->config.get()});
            for (size_t k = 0; k < own.size() && bad.empty(); ++k) bad = invalid_values(full, {&o->config.get(), own[k]});
            if (!bad.empty()) return {{"done", false}, {"error", o->name + ": " + bad.begin()->second}, {"key", bad.begin()->first}};
        }

        const Vec3d origin(0, 0, 0);
        BuildVolume bed(full.option<ConfigOptionPoints>("printable_area")->values, full.opt_float("printable_height"), {}, {});
        m_sliced_model.update_print_volume_state(bed);
        // The program prints the others when a model stands completely beside the plate. One across the edge stops it.
        json crossing = json::array(), beside = json::array();
        bool any = false;
        for (ModelObject* o : m_sliced_model.objects)
            for (ModelInstance* i : o->instances) {
                if (!i->printable) continue;
                if (i->print_volume_state == ModelInstancePVS_Inside) { any = true; continue; }
                (i->print_volume_state == ModelInstancePVS_Fully_Outside ? beside : crossing).push_back(o->name);
                if (i->print_volume_state == ModelInstancePVS_Fully_Outside) m_left_out.push_back({{"object", o->id().id}, {"instance", i->id().id}, {"name", o->name}});
            }
        if (!crossing.empty()) return {{"done", false}, {"error", "outside_bed"}, {"objects", crossing}};
        if (!any && !beside.empty()) return {{"done", false}, {"error", "outside_bed"}, {"objects", beside}};
        drop_beside(m_sliced_model);

        m_print->is_BBL_printer() = is_bbl();
        m_print->set_plate_origin(origin);
        m_print->set_plate_index(0);
        m_print->set_status_callback([this](const PrintBase::SlicingStatus& s) {
            if (s.warning_step != -1) {
                if (!s.text.empty()) {
                    m_warnings.push_back({{"text", s.text}, {"critical", s.warning_level == PrintStateBase::WarningLevel::CRITICAL}});
                    for (const PrintObject* o : m_print->objects()) if (o->id() == s.warning_object_id) m_warnings.back()["objects"] = json::array({{{"object", o->model_object()->id().id}, {"name", o->model_object()->name}}});
                }
            } else if (s.percent >= 0) vs_progress(s.percent, s.text.c_str());
        });
        for (ModelObject* o : m_sliced_model.objects) m_print->auto_assign_extruders(o);
        m_print->apply(m_sliced_model, raw);
        const auto place_tower = [&](const Vec2d& real) {
            if (!place_prime_tower(full, m_sliced_model, bed, m_print->extruders(true), *m_print, own_plate.tower_fixed, real)) return false;
            raw.apply_only(full, {"wipe_tower_x", "wipe_tower_y"});
            m_print->apply(m_sliced_model, raw);
            return true;
        };
        place_tower(Vec2d::Zero());
        if (m_print->empty()) return {{"done", false}, {"error", "empty_plate"}};
        StringObjectException warning;
        const auto err = m_print->validate(&warning);
        if (!err.string.empty()) { const json e = complaint(err, m_plate); return {{"done", false}, {"error", e["text"]}, {"key", e["key"]}, {"objects", e["objects"]}}; }
        if (!warning.string.empty()) { m_warnings.push_back(complaint(warning, m_plate)); m_warnings.back()["critical"] = false; }

        Model::setExtruderParams(full, int(m_bundle.filament_presets.size()));
        Model::setPrintSpeedTable(full, m_print->config());
        try {
            m_print->process();
            if (m_print->has_wipe_tower()) {
                const auto& tower = m_print->wipe_tower_data();
                const bool  rib   = full.opt_enum<WipeTowerWallType>("wipe_tower_wall_type") == WipeTowerWallType::wtwRib;
                if (place_tower(rib && tower.bbx.defined ? Vec2d(tower.bbx.size()) : Vec2d(full.opt_float("prime_tower_width"), tower.depth))) m_print->process();
            }
            if (m_no_room_for_tower) m_warnings.push_back({{"text", "no_room_for_tower"}, {"critical", true}});
            m_print->export_gcode(m_gcode_path, &m_result, [this](const ThumbnailsParams& p) { return thumbnails(p); });
        } catch (const SlicingErrors& e) { // its own text is just "Errors"
            json                  names = json::array();
            std::set<std::string> texts;
            bool                  floats = true;
            for (const SlicingError& one : e.errors_) {
                texts.insert(one.what());
                floats = floats && boost::contains(one.what(), "empty first layer");
                for (const PrintObject* o : m_print->objects()) if (o->id().id == one.objectId()) names.push_back(o->model_object()->name);
            }
            return {{"done", false}, {"error", floats ? std::string("empty_first_layer") : boost::join(texts, " ")}, {"objects", names}};
        }
        const std::string conflict = m_print->get_conflict_string();
        if (!conflict.empty()) {
            const ConflictResult hit = *m_print->get_conflict_result();
            json                 who = json::array();
            for (const auto& [name, of] : {std::make_pair(hit._objName1, hit._obj1), std::make_pair(hit._objName2, hit._obj2)}) {
                json one = {{"name", name}, {"tower", of == nullptr}};
                if (const auto* i = static_cast<const PrintInstance*>(of)) one.update({{"object", i->print_object->model_object()->id().id}, {"instance", i->model_instance->id().id}});
                who.push_back(one);
            }
            m_warnings.push_back({{"text", conflict}, {"critical", true}, {"kind", "conflict"}, {"objects", who}, {"height", hit._height}, {"layer", hit.layer}});
        }
        const auto& check = m_result.gcode_check_result;
        const bool  reach = check.error_code & 3; // more than the nozzle in use can get to, on printers with two
        m_result.toolpath_outside = check.error_code != 0 || paths_leave_plate(m_result, bed);
        if (m_result.toolpath_outside) {
            m_warnings.push_back({{"text", reach ? "nozzle_cannot_reach" : "toolpath_outside"}, {"critical", true}});
            // Which filaments and models each nozzle cannot get to: GLCanvas3D::_set_warning_notification.
            json nozzles = json::array();
            for (const auto& [infos, high] : {std::make_pair(&check.print_area_error_infos, false), std::make_pair(&check.print_height_error_infos, true)})
                for (const auto& [nozzle, pairs] : *infos) {
                    std::set<int> spools, labels;
                    for (const auto& [filament, label] : pairs) { spools.insert(filament); labels.insert(label); }
                    json who = json::array();
                    for (const ModelObject* o : m_sliced_model.objects) for (const ModelInstance* i : o->instances) if (labels.count(int(i->get_labeled_id()))) who.push_back({{"object", o->id().id}, {"instance", i->id().id}, {"name", o->name}});
                    nozzles.push_back({{"nozzle", nozzle}, {"filaments", spools}, {"objects", who}, {"too_high", high}});
                }
            if (!nozzles.empty()) m_warnings.back()["nozzles"] = nozzles;
        }
        if ((is_bbl() || full.opt_bool("support_multi_bed_types")) && m_result.filament_printable_reuslt.has_value()) { // for printers with several plates, where the filament does not take to this one
            m_warnings.push_back({{"text", "filament_not_for_plate"}, {"critical", true}, {"filaments", m_result.filament_printable_reuslt.conflict_filament}, {"plate_type", m_result.filament_printable_reuslt.plate_name}});
            m_result.toolpath_outside = true;
        }
        for (const auto& w : m_result.warnings) m_warnings.push_back({{"text", w.msg}, {"critical", w.level >= 2}, {"params", w.params}});
        m_sliced       = true;
        m_sliced_plate = m_plate;
        if (is_bbl()) m_plate_own[m_plate].sliced = std::make_shared<const SlicedPlate>(sliced_plate()); // sliced files are for their printers
        return slice_summary();
    }

    // What the G-code itself tells.
    json result_summary() const
    {
        const auto&         st = m_result.print_statistics;
        std::map<int, double> role_time, type_time;
        for (const auto& m : m_result.moves) {
            if (m.type == EMoveType::Extrude) role_time[int(m.extrusion_role)] += m.time[0];
            else type_time[int(m.type)] += m.time[0];
        }
        json roles = json::array(), filaments = json::array(), types = json::object();
        for (const auto& [role, t] : role_time) {
            const auto it = st.used_filaments_per_role.find(ExtrusionRole(role));
            roles.push_back({{"role", role}, {"name", ExtrusionEntity::role_to_string(ExtrusionRole(role))}, {"time", t},
                             {"m", it == st.used_filaments_per_role.end() ? 0. : it->second.first},
                             {"g", it == st.used_filaments_per_role.end() ? 0. : it->second.second}});
        }
        for (const auto& [t, s] : type_time) types[std::to_string(t)] = s;
        double grams = 0, meters = 0, cost = 0;
        for (const auto& [e, vol] : st.total_volumes_per_extruder) {
            const double d = e < m_result.filament_diameters.size() ? m_result.filament_diameters[e] : 1.75;
            const double rho = e < m_result.filament_densities.size() ? m_result.filament_densities[e] : 1.24;
            const double price = e < m_result.filament_costs.size() ? m_result.filament_costs[e] : 0.;
            const double m = 0.001 * vol / (PI * sqr(0.5 * d)), g = vol * rho * 0.001;
            const auto   part = [&](const auto& volumes) { const auto it = volumes.find(e); const double v = it == volumes.end() ? 0. : it->second; return json::array({0.001 * v / (PI * sqr(0.5 * d)), v * rho * 0.001}); };
            filaments.push_back({{"extruder", e}, {"m", m}, {"g", g}, {"cost", g * price * 0.001},
                                 {"model", part(st.model_volumes_per_extruder)}, {"support", part(st.support_volumes_per_extruder)},
                                 {"flush", part(st.flush_per_filament)}, {"tower", part(st.wipe_tower_volumes_per_extruder)}});
            grams += g; meters += m; cost += g * price * 0.001;
        }
        return {{"done", true}, {"time", st.modes[0].time}, {"prepare_time", st.modes[0].prepare_time}, {"grams", grams}, {"meters", meters},
                {"cost", cost}, {"filaments", filaments}, {"roles", roles}, {"types", types},
                {"filament_changes", st.total_filament_changes}, {"extruder_changes", st.total_extruder_changes}, {"moves", m_result.moves.size()}};
    }

    json slice_summary() const
    {
        json   out    = result_summary();
        out["cost"] = out["cost"].get<double>() + m_print->config().time_cost.getFloat() * out["time"].get<double>() / 3600.; // the printer costs, too (GCode.cpp update_print_estimated_stats)
        size_t layers = 0;
        for (const PrintObject* o : m_print->objects()) layers = std::max(layers, o->total_layer_count());
        boost::system::error_code ec;
        out.update({{"layers", layers}, {"supports", m_print->is_support_used()},
                    {"wipe_tower", m_print->has_wipe_tower()}, {"warnings", m_warnings}, {"left_out", m_left_out}, {"gcode", m_gcode_path},
                    {"gcode_size", double(boost::filesystem::file_size(m_gcode_path, ec))},
                    {"outside", m_result.toolpath_outside}, {"file_name", boost::filesystem::path(m_print->output_filename("")).filename().string()}, {"total_weight", m_print->print_statistics().total_weight}});
        return out;
    }

    // ---- files --------------------------------------------------------------------------------

    // What a sliced 3MF tells about the plate that was sliced last: PartPlateList::store_to_3mf_structure.
    SlicedPlate sliced_plate()
    {
        SlicedPlate        out;
        DynamicPrintConfig full = m_bundle.full_config_secure();
        full.apply_only(m_print->full_print_config(), {"wipe_tower_x", "wipe_tower_y"}, true); // as sliced
        PlateData& d = out.data;
        d.is_sliced_valid          = true;
        d.gcode_prediction         = std::to_string(int(m_result.print_statistics.modes[0].time));
        d.toolpath_outside         = m_result.toolpath_outside;
        d.timelapse_warning_code   = m_result.timelapse_warning_code;
        d.is_label_object_enabled  = m_result.label_object_enabled;
        d.limit_filament_maps      = m_result.limit_filament_maps;
        d.layer_filaments          = m_result.layer_filaments;
        d.filament_change_sequence = m_result.filament_change_sequence;
        d.nozzle_change_sequence   = m_result.nozzle_change_sequence;
        d.optimal_assignment       = m_result.optimal_assignment;
        d.filament_maps            = m_print->get_filament_maps();
        d.first_layer_time         = std::to_string(m_result.initial_layer_time);
        char w[32];
        snprintf(w, sizeof w, "%.2f", m_print->print_statistics().total_weight);
        d.gcode_weight    = w;
        d.is_support_used = m_print->is_support_used();
        d.parse_filament_info(const_cast<GCodeProcessorResult*>(&m_result));
        d.printer_model_id = m_bundle.printers.get_edited_preset().get_printer_type(&m_bundle);
        const auto* ids    = full.option<ConfigOptionStrings>("filament_ids");
        const auto* colors = full.option<ConfigOptionStrings>("filament_colour");
        for (FilamentInfo& f : d.slice_filaments_info) {
            std::string shown;
            f.type = full.get_filament_type(shown, f.id);
            if (ids && size_t(f.id) < ids->size()) f.filament_id = ids->get_at(f.id);
            if (colors && size_t(f.id) < colors->size()) f.color = colors->get_at(f.id);
        }
        out.box = first_layer_box(full);
        if (out.box.is_valid()) d.pattern_bbox_file = "valid_pattern_bbox";
        out.picture = m_thumb;
        out.tower   = Vec2d(full.option<ConfigOptionFloats>("wipe_tower_x")->get_at(0), full.option<ConfigOptionFloats>("wipe_tower_y")->get_at(0));
        return out;
    }

    // One file with the G-code of several plates: "Export all plate sliced file". plates: numbers, or { plate, gcode: path }.
    json export_plates(const json& a)
    {
        const int                  count = int(m_plate_names.size());
        std::map<int, std::string> files;
        for (const json& one : a["plates"]) {
            const int p = one.is_object() ? one.at("plate").get<int>() : one.get<int>();
            if (p < 0 || p >= count) fail("No such plate");
            const std::string file = one.is_object() && one.contains("gcode") ? one["gcode"].get<std::string>() : m_sliced && m_sliced_plate == p ? m_gcode_path : "";
            if (!m_plate_own[p].sliced || file.empty() || !boost::filesystem::exists(file)) fail("not_sliced");
            files[p] = file;
        }
        if (files.empty()) fail("not_sliced");
        DynamicPrintConfig full  = m_bundle.full_config_secure();
        Model              model = m_model;
        NoBackup           cleanup{model};
        model.plates_custom_gcodes.clear();
        std::vector<PlateData>     data(count);
        std::vector<PlateBBoxData> boxes(count);
        std::vector<ThumbnailData> pictures(count);
        std::vector<double>        xs, ys;
        StoreParams                sp;
        for (int p = 0; p < count; ++p) {
            const PlateOwn& own = m_plate_own[p];
            if (files.count(p)) {
                data[p]            = own.sliced->data;
                data[p].gcode_file = files[p];
                boxes[p]           = own.sliced->box;
                pictures[p]        = own.sliced->picture;
            }
            data[p].plate_index = p;
            data[p].plate_name  = m_plate_names[p];
            data[p].locked      = own.locked;
            data[p].config      = own.config;
            if (!own.gcode.gcodes.empty()) model.plates_custom_gcodes[p] = own.gcode;
            const Vec2d org = plate_origin(p, count);
            for (size_t oi = 0; oi < model.objects.size(); ++oi)
                for (size_t ii = 0; ii < model.objects[oi]->instances.size(); ++ii)
                    if (plate_of(m_model.objects[oi]->instances[ii]) == p) {
                        data[p].objects_and_instances.emplace_back(int(oi), int(ii));
                        ModelInstance* i = model.objects[oi]->instances[ii];
                        i->set_offset(i->get_offset() + Vec3d(org.x(), org.y(), 0));
                    }
            const Vec2d tower = files.count(p) ? own.sliced->tower : own.tower ? *own.tower : Vec2d(full.option<ConfigOptionFloats>("wipe_tower_x", true)->get_at(0), full.option<ConfigOptionFloats>("wipe_tower_y", true)->get_at(0));
            xs.push_back(tower.x());
            ys.push_back(tower.y());
            sp.plate_data_list.push_back(&data[p]);
            sp.id_bboxes.push_back(&boxes[p]);
            sp.thumbnail_data.push_back(&pictures[p]);
        }
        full.set_key_value("wipe_tower_x", new ConfigOptionFloats(xs));
        full.set_key_value("wipe_tower_y", new ConfigOptionFloats(ys));
        const std::string path = a.at("path");
        sp.path     = path.c_str();
        sp.model    = &model;
        sp.config   = &full;
        sp.strategy = SaveStrategy::Silence | SaveStrategy::SplitModel | SaveStrategy::WithGcode | SaveStrategy::SkipModel | SaveStrategy::Zip64;
        if (!store_bbs_3mf(sp)) fail("export_failed");
        return {{"path", path}, {"plates", files.size()}};
    }

    // The G-code files in a sliced 3MF, by the number of their plate from 0.
    static std::map<int, std::string> gcode_in_3mf(mz_zip_archive& zip)
    {
        std::map<int, std::string> out;
        for (mz_uint k = 0; k < mz_zip_reader_get_num_files(&zip); ++k) {
            mz_zip_archive_file_stat stat;
            int                      n = 0, end = 0;
            if (mz_zip_reader_file_stat(&zip, k, &stat) && sscanf(stat.m_filename, "Metadata/plate_%d.gcode%n", &n, &end) == 1 && end == int(strlen(stat.m_filename)) && n > 0) out[n - 1] = stat.m_filename;
        }
        return out;
    }

    // A G-code file, or one of a sliced 3MF, for the preview only: Plater::load_gcode. The job stays as it is, but not its result.
    json load_gcode(const json& a)
    {
        std::string path = a.at("path");
        const std::string name = a.value("name", path);
        json        plates = json::array();
        int         plate  = a.value("plate", -1);
        if (boost::iends_with(name, ".3mf")) {
            mz_zip_archive zip;
            mz_zip_zero_struct(&zip);
            if (!open_zip_reader(&zip, path)) fail("bad_file");
            const auto files = gcode_in_3mf(zip);
            for (const auto& [p, file] : files) plates.push_back(p);
            if (plate < 0 && !files.empty()) plate = files.begin()->first;
            path = a.value("to", "/work/loaded.gcode");
            const bool done = files.count(plate) && mz_zip_reader_extract_file_to_file(&zip, files.at(plate).c_str(), path.c_str(), 0);
            close_zip_reader(&zip);
            if (!done) fail("no_gcode");
        }
        if (!boost::filesystem::exists(path)) fail("bad_file");
        const bool bbl = GCodeProcessor::s_IsBBLPrinter;
        GCodeProcessor::s_IsBBLPrinter = is_bbl();
        m_sliced       = false;
        m_sliced_plate = -1;
        m_print.reset();
        m_sliced_model.clear_objects();
        m_warnings = json::array();
        m_left_out = json::array();
        try {
            GCodeProcessor processor;
            processor.init_filament_maps_and_nozzle_type_when_import_only_gcode();
            processor.process_file(path);
            m_result = std::move(processor.extract_result());
        } catch (...) {
            GCodeProcessor::s_IsBBLPrinter = bbl;
            m_result.reset();
            throw;
        }
        GCodeProcessor::s_IsBBLPrinter = bbl;
        if (m_result.moves.size() < 2) { m_result.reset(); fail("no_gcode"); }
        json out = result_summary();
        std::set<unsigned int> layers;
        double grams = 0;
        bool   supports = false, tower = false;
        for (const auto& m : m_result.moves)
            if (m.type == EMoveType::Extrude) {
                if (m.extrusion_role != erCustom && m.extrusion_role != erWipeTower) layers.insert(m.layer_id);
                supports = supports || m.extrusion_role == erSupportMaterial || m.extrusion_role == erSupportMaterialInterface || m.extrusion_role == erSupportTransition;
                tower    = tower || m.extrusion_role == erWipeTower;
            }
        for (const json& f : out["filaments"]) grams += f["g"].get<double>();
        std::vector<std::string> colors = m_result.extruder_colors;
        try { // the ones of the spools, where the file has its settings with it
            DynamicPrintConfig config;
            config.load_from_gcode_file(path, ForwardCompatibilitySubstitutionRule::EnableSilent);
            if (const auto* own = config.option<ConfigOptionStrings>("filament_colour"); own && !own->values.empty()) colors = own->values;
        } catch (const std::exception&) {}
        json area = json::array();
        for (const Vec2d& p : m_result.printable_area) area.push_back({p.x(), p.y()});
        boost::system::error_code ec;
        out.update({{"layers", layers.size()}, {"supports", supports}, {"wipe_tower", tower}, {"warnings", m_warnings}, {"left_out", m_left_out}, {"outside", false},
                    {"gcode", path}, {"gcode_size", double(boost::filesystem::file_size(path, ec))}, {"file_name", boost::filesystem::path(name).filename().string()}, {"total_weight", grams},
                    {"plate", plate}, {"plates", plates}, {"printer", m_result.settings_ids.printer}, {"print", m_result.settings_ids.print}, {"filament_names", m_result.settings_ids.filament},
                    {"colors", colors}, {"area", area}, {"height", m_result.printable_height}});
        if (m_result.bed_type != BedType::btCount) out["bed_type"] = ConfigOptionEnum<BedType>(m_result.bed_type).serialize();
        return out;
    }

    // Models as one STL or Draco file, negative parts taken away: Plater::export_stl. Without items everything.
    json export_mesh(const json& a)
    {
        const std::string format = a.value("format", "stl"), path = a.at("path");
        if (format != "stl" && format != "drc") fail("Unknown format: " + format);
        const int    count = int(m_plate_names.size());
        bool         whole = true; // false: a negative part could not be taken away
        const auto shape = [&](const ModelObject& o) {
            std::vector<csg::CSGPart> parts;
            csg::model_to_csgmesh(o, Transform3d::Identity(), std::back_inserter(parts), csg::mpartsPositive | csg::mpartsNegative | csg::mpartsDoSplits);
            const auto   all = range(parts);
            TriangleMesh mesh;
            if (csg::is_all_positive(all)) mesh = TriangleMesh{csg::csgmesh_merge_positive_parts(all)};
            else if (std::get<2>(csg::check_csgmesh_booleans(all)) == all.end())
                try { mesh = MeshBoolean::cgal::cgal_to_triangle_mesh(*csg::perform_csgmesh_booleans(all)); } catch (const std::exception&) {}
            if (!mesh.empty()) return mesh;
            whole = csg::is_all_positive(all) && whole;
            return o.raw_mesh();
        };
        const auto placed = [&](const TriangleMesh& mesh, const ModelInstance* i, bool several) {
            TriangleMesh m = mesh;
            Transform3d  t = i->get_matrix();
            if (several) { const Vec2d org = plate_origin(plate_of(i), count); t.pretranslate(Vec3d(org.x(), org.y(), 0)); }
            m.transform(t, true);
            return m;
        };
        json items = a.value("items", json::array());
        if (items.empty()) for (const ModelObject* o : m_model.objects) items.push_back({{"object", o->id().id}});
        if (items.empty()) fail("nothing_selected");
        TriangleMesh out;
        std::map<size_t, TriangleMesh> shapes;
        for (const json& item : items) {
            ModelObject* o = find_object(item.at("object"));
            if (item.contains("volume")) {
                const ModelVolume* v = find_volume(o, item["volume"]);
                TriangleMesh       m = v->mesh();
                m.transform(v->get_matrix(), true);
                out.merge(m);
                continue;
            }
            auto it = shapes.find(o->id().id);
            if (it == shapes.end()) it = shapes.emplace(o->id().id, shape(*o)).first;
            for (const ModelInstance* i : o->instances)
                if (!item.contains("instance") || i->id().id == item["instance"].get<size_t>()) out.merge(placed(it->second, i, true));
        }
        if (out.empty()) fail("nothing_selected");
        const int bits = a.value("bits", DRC_BITS_DEFAULT);
        if (bits != 0 && (bits < DRC_BITS_MIN || bits > DRC_BITS_MAX)) fail("bad_bits");
        if (!(format == "stl" ? Slic3r::store_stl(path.c_str(), &out, true) : store_drc(path.c_str(), &out, bits))) fail("export_failed");
        return {{"path", path}, {"triangles", out.facets_count()}, {"subtracted", whole}};
    }

    json export_3mf(const json& a)
    {
        if (a.contains("plates")) return export_plates(a);
        const std::string path       = a.at("path");
        const bool        with_gcode = a.value("gcode", false), generic = a.value("generic", false) && !with_gcode;
        if (with_gcode && !(m_sliced && m_sliced_plate == m_plate)) fail("not_sliced");
        DynamicPrintConfig full  = m_bundle.full_config_secure();
        if (with_gcode) full.apply_only(m_print->full_print_config(), {"wipe_tower_x", "wipe_tower_y"}, true); // as sliced
        if (!with_gcode && std::any_of(m_plate_own.begin(), m_plate_own.end(), [](const PlateOwn& own) { return own.tower.has_value(); })) { // a place for each plate
            std::vector<double> xs, ys;
            for (const PlateOwn& own : m_plate_own) {
                xs.push_back(own.tower ? own.tower->x() : full.option<ConfigOptionFloats>("wipe_tower_x", true)->get_at(0));
                ys.push_back(own.tower ? own.tower->y() : full.option<ConfigOptionFloats>("wipe_tower_y", true)->get_at(0));
            }
            full.set_key_value("wipe_tower_x", new ConfigOptionFloats(xs));
            full.set_key_value("wipe_tower_y", new ConfigOptionFloats(ys));
        }
        Model              model = with_gcode ? Model(m_sliced_model) : Model(m_model);
        model.plates_custom_gcodes.clear();
        NoBackup           cleanup{model};
        const int          count = with_gcode ? 1 : int(m_plate_names.size());

        PlateDataPtrs                plates;
        std::vector<ThumbnailData*>  thumbs;
        std::vector<PlateBBoxData*>  boxes;
        std::vector<std::unique_ptr<PlateData>>     own_plates;
        std::vector<std::unique_ptr<PlateBBoxData>> own_boxes;
        ThumbnailData blank, thumb = m_thumb;
        for (int p = 0; p < count; ++p) {
            auto d = std::make_unique<PlateData>();
            d->plate_index = p;
            const PlateOwn& own = m_plate_own[with_gcode ? m_plate : p];
            if (!with_gcode) d->plate_name = m_plate_names[p];
            d->locked = own.locked;
            d->config = own.config;
            if (!own.gcode.gcodes.empty()) model.plates_custom_gcodes[p] = own.gcode;
            for (size_t oi = 0; oi < model.objects.size(); ++oi)
                for (size_t ii = 0; ii < model.objects[oi]->instances.size(); ++ii) {
                    const int on = with_gcode ? 0 : plate_of(m_model.objects[oi]->instances[ii]);
                    if (on != p) continue;
                    d->objects_and_instances.emplace_back(int(oi), int(ii));
                    if (count > 1) {
                        const Vec2d org = plate_origin(p, count);
                        ModelInstance* i = model.objects[oi]->instances[ii];
                        i->set_offset(i->get_offset() + Vec3d(org.x(), org.y(), 0));
                    }
                }
            auto box = std::make_unique<PlateBBoxData>();
            if (with_gcode) {
                SlicedPlate now = sliced_plate();
                now.data.gcode_file            = m_gcode_path;
                now.data.plate_index           = d->plate_index;
                now.data.locked                = d->locked;
                now.data.config                = d->config;
                now.data.objects_and_instances = d->objects_and_instances;
                *d   = std::move(now.data);
                *box = std::move(now.box);
            }
            const bool has_picture = p == (with_gcode ? 0 : m_plate) && thumb.is_valid();
            if (has_picture) d->plate_thumbnail.load_from(thumb);
            thumbs.push_back(has_picture ? &thumb : &blank);
            boxes.push_back(box.get());
            plates.push_back(d.get());
            own_plates.push_back(std::move(d));
            own_boxes.push_back(std::move(box));
        }
        StoreParams sp;
        sp.path             = path.c_str();
        sp.model            = &model;
        sp.plate_data_list  = plates;
        sp.export_plate_idx = with_gcode ? 0 : -1;
        sp.config           = &full;
        sp.thumbnail_data   = thumbs;
        sp.id_bboxes        = boxes;
        sp.strategy         = with_gcode
            ? SaveStrategy::Silence | SaveStrategy::SplitModel | SaveStrategy::WithGcode | SaveStrategy::SkipModel | SaveStrategy::Zip64
            : generic ? SaveStrategy::Silence | SaveStrategy::Zip64 // all meshes in the one model file that every program reads
            : SaveStrategy::Silence | SaveStrategy::SplitModel | SaveStrategy::ShareMesh | SaveStrategy::Zip64;
        std::vector<Preset*> inside = m_bundle.get_current_project_embedded_presets();
        sp.project_presets = inside;
        const bool stored = store_bbs_3mf(sp);
        for (Preset* p : inside) delete p;
        if (!stored) fail("export_failed");
        return {{"path", path}};
    }

    // First-layer outline of every object, as Plater::priv::generate_first_layer_bbox() writes it.
    PlateBBoxData first_layer_box(const DynamicPrintConfig& full) const
    {
        PlateBBoxData out;
        BoundingBoxf  all;
        auto add = [&](const BoundingBox& scaled_box, BBoxData data) {
            const BoundingBoxf bb(unscaled(scaled_box.min), unscaled(scaled_box.max));
            all.merge(bb);
            data.bbox = {bb.min.x(), bb.min.y(), bb.max.x(), bb.max.y()};
            out.bbox_objs.push_back(std::move(data));
        };
        out.is_seq_print     = full.opt_enum<PrintSequence>("print_sequence") == PrintSequence::ByObject;
        out.first_extruder   = m_print->get_tool_ordering().first_extruder();
        out.bed_type         = bed_type_to_gcode_string(m_print->config().curr_bed_type.value);
        out.first_layer_time = m_result.initial_layer_time;
        out.nozzle_diameter  = float(m_print->config().nozzle_diameter.get_at(out.first_extruder));
        for (unsigned int e : m_print->extruders()) {
            out.filament_ids.push_back(int(e));
            out.filament_colors.push_back(full.option<ConfigOptionStrings>("filament_colour")->get_at(e));
        }
        for (PrintObject* o : m_print->objects_mutable()) {
            BBoxData          data;
            const BoundingBox bb = o->get_first_layer_bbox(data.area, data.layer_height, data.name);
            data.area *= SCALING_FACTOR * SCALING_FACTOR;
            data.id = int(o->id().id);
            add(bb, std::move(data));
        }
        if (m_print->has_wipe_tower()) {
            const Points corners = m_print->first_layer_wipe_tower_corners();
            if (corners.size() > 2) {
                BBoxData data;
                data.name = "wipe_tower";
                data.id   = 1000;
                data.area = 0;
                data.layer_height = 0;
                add(BoundingBox(corners[0], corners[2]), std::move(data));
            }
        }
        out.bbox_all = {all.min.x(), all.min.y(), all.max.x(), all.max.y()};
        return out;
    }

    // ---- undo ---------------------------------------------------------------------------------

    Snapshot take(bool models_only = false) const
    {
        Snapshot s;
        s.models_only = models_only;
        s.model = m_model; s.plate_of = m_plate_of; s.plate_names = m_plate_names; s.plate_own = m_plate_own; s.plate = m_plate;
        if (models_only) return s;
        s.printer  = m_bundle.printers.get_selected_preset_name();
        s.print    = m_bundle.prints.get_selected_preset_name();
        s.filament = m_bundle.filaments.get_selected_preset_name();
        s.filament_presets = m_bundle.filament_presets;
        for (const std::string& f : s.filament_presets) { const Preset* p = m_bundle.filaments.find_preset(f); s.filament_parents.push_back(p ? p->inherits() : ""); }
        s.printer_cfg  = m_bundle.printers.get_edited_preset().config;
        s.print_cfg    = m_bundle.prints.get_edited_preset().config;
        s.filament_cfg = m_bundle.filaments.get_edited_preset().config;
        s.project_cfg  = m_bundle.project_config;
        return s;
    }
    void restore(const Snapshot& s)
    {
        m_model = s.model; m_plate_of = s.plate_of; m_plate_names = s.plate_names; m_plate_own = s.plate_own; m_plate = s.plate;
        if (s.models_only) { limit_filaments(); touch(); return; }
        // A preset that was deleted since: its parent, or the one that is chosen now, with the values of that time.
        const auto known  = [](PresetCollection& c, const std::string& name, const std::string& parent) { return c.find_preset(name) ? name : c.find_preset(parent) ? parent : c.get_selected_preset_name(); };
        const auto select = [&known](PresetCollection& c, const std::string& name, DynamicPrintConfig config, const char* id) {
            const std::string now = known(c, name, Preset::inherits(config));
            c.select_preset_by_name(now, true);
            if (now != name)
                for (const char* key : {"inherits", id})
                    if (const ConfigOption* own = c.get_selected_preset().config.option(key)) config.set_key_value(key, own->clone()); else config.erase(key);
            c.get_edited_preset().config = std::move(config);
        };
        select(m_bundle.printers, s.printer, s.printer_cfg, "printer_settings_id");
        select(m_bundle.prints, s.print, s.print_cfg, "print_settings_id");
        select(m_bundle.filaments, s.filament, s.filament_cfg, "filament_settings_id");
        m_bundle.filament_presets = s.filament_presets;
        for (size_t i = 0; i < s.filament_presets.size(); ++i) m_bundle.filament_presets[i] = known(m_bundle.filaments, s.filament_presets[i], s.filament_parents[i]);
        m_bundle.project_config   = s.project_cfg;
        m_bundle.update_compatible(PresetSelectCompatibleType::Never);
        for (PresetCollection* c : {(PresetCollection*) &m_bundle.printers, (PresetCollection*) &m_bundle.prints, (PresetCollection*) &m_bundle.filaments})
            c->update_dirty();
        touch();
    }

    // Undo or redo, one step or several. With `details` the answer names the last step and brings its selection back.
    json step(std::vector<Snapshot>& from, std::vector<Snapshot>& to, const json& a)
    {
        if (from.empty()) return a.value("details", false) ? json{{"done", false}} : json(false);
        std::string name;
        json        selection;
        bool        settings = false;
        for (int n = std::min(std::max(1, a.value("steps", 1)), int(from.size())); n > 0; --n) {
            Snapshot s   = std::move(from.back());
            from.pop_back();
            Snapshot now = take(s.models_only);
            now.name      = s.name;
            now.selection = selection.is_null() ? a.value("selection", json()) : selection;
            to.push_back(std::move(now));
            restore(s);
            name      = s.name;
            selection = s.selection;
            settings  = settings || !s.models_only;
        }
        return a.value("details", false) ? json{{"done", true}, {"name", name}, {"selection", selection}, {"scope", settings ? "all" : "model"}} : json(true);
    }

    // ---- command table ------------------------------------------------------------------------

    void register_commands()
    {
        auto& c = m_commands;
        c["version"]       = [](const json&) { return json{{"app", SoftFever_VERSION}, {"compat", SLIC3R_VERSION}, {"stoppable", true}}; };
        c["definitions"]   = [this](const json&) { return definitions(); };
        c["load_profiles"] = [this](const json&) { return load_profiles(); };
        c["state"]         = [this](const json&) { return state(); };
        c["presets"]       = [this](const json&) {
            return json{{"print", preset_list(m_bundle.prints)}, {"filament", preset_list(m_bundle.filaments)}, {"printer", preset_list(m_bundle.printers)}};
        };
        c["select_printer"] = [this](const json& a) { return select_printer(a.at("name"), a.value("keep", false)); };
        c["select_print"]   = [this](const json& a) {
            const std::string n = a.at("name");
            if (!m_bundle.prints.find_preset(n)) fail("No such preset: " + n);
            m_bundle.prints.select_preset_by_name(n, true);
            m_bundle.update_compatible(PresetSelectCompatibleType::Never);
            touch();
            return state();
        };
        c["select_filament"] = [this](const json& a) {
            const size_t slot = a.value("slot", size_t(0));
            if (slot >= m_bundle.filament_presets.size()) fail("No such filament slot");
            if (a.contains("name")) {
                const std::string n = a["name"];
                if (!m_bundle.filaments.find_preset(n)) fail("No such preset: " + n);
                m_bundle.set_filament_preset(slot, n);
                if (m_auto_flush == "all") auto_flush_volumes(int(slot));
            } else if (m_bundle.filaments.get_selected_preset_name() == m_bundle.filament_presets[slot])
                return state(); // the same spool type: its unsaved changes hold for this slot too
            const bool discards = a.contains("name") || m_bundle.filaments.get_edited_preset().is_dirty;
            m_bundle.filaments.select_preset_by_name(m_bundle.filament_presets[slot], true);
            m_bundle.update_compatible(PresetSelectCompatibleType::Never);
            if (discards) touch();
            return state();
        };
        c["set_filament_count"] = [this](const json& a) {
            const int n = a.at("count");
            if (n < 1 || n > int(MAXIMUM_EXTRUDER_NUMBER)) fail("filament_count");
            set_filament_count(n);
            return state();
        };
        c["remove_filament"] = [this](const json& a) { return remove_filament(a); };
        c["set_color"] = [this](const json& a) {
            const size_t slot = a.at("slot");
            auto* colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true);
            if (slot >= colors->values.size()) fail("No such filament slot");
            const auto several = a.contains("colors") ? a["colors"].get<std::vector<std::string>>() : std::vector<std::string>();
            if (a.contains("colors") && several.empty()) fail("no_color");
            colors->values[slot] = several.empty() ? a.at("color").get<std::string>() : several.front();
            fill_colors();
            m_bundle.project_config.option<ConfigOptionStrings>("filament_multi_colour")->values[slot] = several.empty() ? colors->values[slot] : boost::join(several, " ");
            m_bundle.project_config.option<ConfigOptionStrings>("filament_colour_type")->values[slot] = several.size() > 1 && a.value("gradient", false) ? "0" : "1";
            if (m_auto_flush != "disabled") auto_flush_volumes(int(slot));
            touch();
            return state();
        };
        c["config"] = [this](const json& a) {
            const std::string s = a.at("scope");
            return s == "project" ? config_json(m_bundle.project_config) : config_json(collection(s).get_edited_preset().config);
        };
        c["base_config"] = [this](const json& a) {
            PresetCollection& col    = collection(a.at("scope"));
            const Preset*     parent = a.value("system", false) ? col.get_selected_preset_parent() : nullptr;
            return config_json(parent ? parent->config : col.get_selected_preset().config);
        };
        // Applies all values or none.
        c["set_options"] = [this](const json& a) {
            const std::string scope = a.at("scope");
            const int         index = a.value("index", -1);
            if (!a.value("keep_plates", false)) for (const auto& [k, v] : a.at("values").items()) // what the visitor sets now counts more than what a project set for a plate
                for (PlateOwn& own : m_plate_own) {
                    if (!own.chosen.count(k)) own.config.erase(k);
                    if (!own.tower_fixed && boost::starts_with(k, "wipe_tower_")) own.tower.reset();
                }
            auto apply = [&](DynamicPrintConfig& target) {
                DynamicPrintConfig next = target;
                for (const auto& [k, v] : a.at("values").items()) {
                    if (!next.has(k)) fail("Setting does not belong here: " + k);
                    set_option(next, k, v, index);
                }
                target = next;
            };
            if (scope == "project") apply(m_bundle.project_config);
            else {
                PresetCollection& col = collection(scope);
                DynamicPrintConfig before = col.get_edited_preset().config;
                apply(col.get_edited_preset().config);
                if (auto bad = invalid_values(m_bundle.full_config()); !bad.empty()) {
                    col.get_edited_preset().config = before;
                    if (auto still = invalid_values(m_bundle.full_config()); still.empty() || !a.value("force", false))
                        fail(bad.begin()->second);
                }
                col.update_dirty();
                if (scope == "printer") m_bundle.update_compatible(PresetSelectCompatibleType::Never);
            }
            touch();
            return state();
        };
        c["reset_options"] = [this](const json& a) {
            PresetCollection& col    = collection(a.at("scope"));
            const Preset*     parent = a.value("system", false) ? col.get_selected_preset_parent() : nullptr;
            const DynamicPrintConfig& from = parent ? parent->config : col.get_selected_preset().config;
            if (a.contains("keys")) col.get_edited_preset().config.apply_only(from, a["keys"].get<std::vector<std::string>>());
            else col.discard_current_changes();
            col.update_dirty();
            if (&col == (PresetCollection*) &m_bundle.printers) fit_filaments();
            touch();
            return state();
        };
        c["save_preset"] = [this](const json& a) {
            PresetCollection& col = collection(a.at("scope"));
            const std::string n   = boost::trim_copy(a.at("name").get<std::string>());
            if (n.empty()) fail("empty_name");
            if (n.find_first_of("<>[]:/\\|?*\"") != std::string::npos) fail("bad_name"); // it becomes a file name
            const Preset* old = col.find_preset(n);
            if (old && (old->is_system || old->is_default)) fail("system_name");
            boost::filesystem::create_directories(std::string(DATA_DIR) + "/user/" + WEB_USER);
            m_bundle.update_user_presets_directory(WEB_USER);
            const std::vector<std::string> spools = m_bundle.filament_presets;
            const bool detach = a.value("detach", false), in_project = old ? old->is_project_embedded : a.value("in_project", false);
            // A filament of the program that fits every printer becomes one for this printer: Tab::save_preset.
            if (Preset& edited = col.get_edited_preset(); !old && col.type() == Preset::TYPE_FILAMENT && edited.is_system)
                if (auto* fits = edited.config.option<ConfigOptionStrings>("compatible_printers"); fits && fits->values.empty()) fits->values.push_back(m_bundle.printers.get_selected_preset_base().name);
            if (detach && old && !old->inherits().empty()) col.delete_preset(n); // its file moves to those without a parent
            col.save_current_preset(n, detach, in_project);
            m_bundle.update_compatible(PresetSelectCompatibleType::Never);
            if (col.type() == Preset::TYPE_FILAMENT) {
                m_bundle.set_filament_preset(std::min(a.value("slot", size_t(0)), spools.size() - 1), n);
            }
            return state();
        };
        c["preset_values"]  = [this](const json& a) { return preset_values(a); };
        c["import_presets"] = [this](const json& a) { return import_presets(a); };
        c["bundles"]        = [this](const json&) { return bundles(); };
        c["remove_bundle"]  = [this](const json& a) { return remove_bundle(a.at("id")); };
        c["export_list"]    = [this](const json& a) { return export_list(a); };
        c["export_presets"] = [this](const json& a) { return export_presets(a); };
        c["printer_base"]   = [this](const json& a) { return printer_base(a); };
        c["create_printer"] = [this](const json& a) { return create_printer(a); };
        c["filament_bases"] = [this](const json& a) { return filament_bases(a); };
        c["create_filament"] = [this](const json& a) { return create_filament(a); };
        c["set_extruders"]  = [this](const json& a) { return set_extruders(a.at("count")); };
        c["bed_file"]       = [this](const json& a) { return bed_file(a); };
        // The purge volumes the program would set now, without setting them.
        c["flush_defaults"] = [this](const json&) {
            const size_t nozzles = std::max(1, m_bundle.get_printer_extruder_count());
            std::vector<double>           table;
            std::vector<std::vector<int>> least;
            calc_flush_volumes(table, -1, &least);
            json list = json::array();
            for (size_t z = 0; z < nozzles; ++z) list.push_back({{"matrix", get_flush_volumes_matrix(table, int(z), nozzles)}, {"least", least.at(z)}});
            return json{{"nozzles", list}, {"max", g_max_flush_volume}};
        };
        // The preference "Auto flush after changing...". `now` works the whole table out again.
        c["auto_flush"] = [this](const json& a) {
            const std::string mode = a.value("mode", m_auto_flush);
            if (mode != "all" && mode != "color" && mode != "disabled") fail("Unknown mode: " + mode);
            m_auto_flush = mode;
            if (a.value("now", false)) { auto_flush_volumes(-1); touch(); }
            return json{{"mode", m_auto_flush}};
        };
        c["delete_preset"] = [this](const json& a) {
            PresetCollection& col = collection(a.at("scope"));
            const Preset*     p   = col.find_preset(a.at("name"));
            if (!p || p->is_system || p->is_default) fail("system_name");
            const std::string parent = p->inherits();
            const std::string name = p->name, selected = col.get_selected_preset_name();
            const DynamicPrintConfig edited = col.get_edited_preset().config;
            bool changed = selected == name;
            if (!col.delete_preset(name)) fail("delete_failed");
            // The collection remembers the selected preset by its place in the list, and the list just moved.
            if (!changed) {
                col.select_preset_by_name(selected, true);
                col.get_edited_preset().config = edited;
                col.update_dirty();
            } else if (col.find_preset(parent)) col.select_preset_by_name(parent, true);
            if (&col == (PresetCollection*) &m_bundle.filaments)
                for (std::string& f : m_bundle.filament_presets)
                    if (f == name) { f = col.find_preset(parent) ? parent : col.get_selected_preset_name(); changed = true; }
            m_bundle.update_compatible(PresetSelectCompatibleType::Never);
            if (changed) touch();
            json now = state();
            now["changed"] = changed;
            return now;
        };

        c["objects"]   = [this](const json&) { return objects(); };
        c["load_file"] = [this](const json& a) { return load_file(a); };
        c["add_shape"] = [this](const json& a) { return add_shape(a); };
        c["transform"] = [this](const json& a) { return transform(a); };
        c["rename"]    = [this](const json& a) {
            ModelObject* o = find_object(a.at("object"));
            if (a.contains("volume")) find_volume(o, a["volume"])->name = a.at("name").get<std::string>();
            else o->name = a.at("name").get<std::string>();
            return nullptr;
        };
        c["duplicate"] = [this](const json& a) {
            ModelObject*   o     = find_object(a.at("object"));
            const int      n     = std::clamp(a.value("count", 1), 1, 1000);
            ModelInstance* first = a.contains("instance") ? find_instance(o, a["instance"]) : o->instances.front();
            const int      plate = plate_of(first);
            const double   step  = o->instance_bounding_box(0).size().x() + 5.;
            const auto     base  = first->get_transformation();
            json           added = json::array();
            for (int k = 0; k < n; ++k) {
                ModelInstance* i = o->add_instance(*first);
                i->set_offset(base.get_offset() + Vec3d(step * (k + 1), 0, 0));
                m_plate_of[i->id().id] = plate;
                added.push_back(i->id().id);
            }
            o->invalidate_bounding_box();
            touch();
            return json{{"object", object_json(o)}, {"added", added}};
        };
        c["remove"] = [this](const json& a) {
            ModelObject* o = find_object(a.at("object"));
            if (a.contains("volume")) {
                size_t k = 0;
                while (k < o->volumes.size() && o->volumes[k]->id().id != a["volume"].get<size_t>()) ++k;
                int parts = 0;
                for (ModelVolume* v : o->volumes) parts += v->is_model_part();
                if (k == o->volumes.size() || (o->volumes[k]->is_model_part() && parts < 2)) fail("last_part");
                o->delete_volume(k);
            } else if (a.contains("instance") && o->instances.size() > 1) {
                for (size_t k = 0; k < o->instances.size(); ++k)
                    if (o->instances[k]->id().id == a["instance"].get<size_t>()) { o->delete_instance(k); break; }
            } else m_model.delete_object(o);
            for (int p = 0; p < int(m_plate_own.size()); ++p) forget_empty_plate(p);
            touch();
            return nullptr;
        };
        c["clear"] = [this](const json& a) { // project: a new one, without the presets the old one brought
            m_model.clear_objects(); m_plate_of.clear(); reset_plates(); touch();
            if (a.value("project", false)) drop_project_presets();
            return nullptr;
        };
        c["copy"]     = [this](const json& a) { return copy(a); };
        c["paste"]    = [this](const json& a) { return paste(a); };
        c["clone"]    = [this](const json& a) {
            const int n = a.value("count", 1);
            if (n < 1 || n > 1000) fail("bad_count");
            copy(a);
            json made = json::array(), target = a.at("items").at(0);
            for (int k = 0; k < n; ++k) { const json one = paste(target); made.insert(made.end(), one["made"].begin(), one["made"].end()); }
            return json{{"made", made}};
        };
        c["fill_bed"] = [this](const json& a) { return fill_bed(a); };
        c["instances_to_objects"] = [this](const json& a) { return instances_to_objects(a); };
        c["assemble"] = [this](const json& a) { return assemble(a); };
        c["add_part_file"] = [this](const json& a) { return add_part_file(a); };
        c["reorder"]  = [this](const json& a) { return reorder(a); };
        c["set_part_type"] = [this](const json& a) {
            ModelVolume*      v = find_volume(find_object(a.at("object")), a.at("volume"));
            const std::string t = a.at("type");
            v->set_type(t == "negative" ? ModelVolumeType::NEGATIVE_VOLUME : t == "modifier" ? ModelVolumeType::PARAMETER_MODIFIER :
                        t == "support_blocker" ? ModelVolumeType::SUPPORT_BLOCKER : t == "support_enforcer" ? ModelVolumeType::SUPPORT_ENFORCER : ModelVolumeType::MODEL_PART);
            touch();
            return nullptr;
        };
        // Settings for one object or part only. A null value removes the override.
        c["set_object_options"] = [this](const json& a) {
            ModelObject*       o    = find_object(a.at("object"));
            ModelConfigObject& cfg  = a.contains("volume") ? find_volume(o, a["volume"])->config : o->config;
            DynamicPrintConfig next = cfg.get();
            for (const auto& [k, v] : a.at("values").items()) {
                if (v.is_null()) next.erase(k);
                else set_option(next, k, v, -1);
            }
            const DynamicPrintConfig full = m_bundle.full_config();
            if (auto bad = invalid_values(full, {&o->config.get(), &next}); !bad.empty() && invalid_values(full).empty()) fail(bad.begin()->second);
            cfg.assign_config(next);
            touch();
            return object_json(o);
        };
        c["split"]    = [this](const json& a) { return split(a); };
        c["cut"]      = [this](const json& a) { return cut(a); };
        c["orient"]   = [this](const json& a) { return orient(a); };
        c["lay_flat"] = [this](const json& a) { return lay_flat(a); };
        c["arrange"]  = [this](const json& a) { return arrange(a); };
        c["paint"]    = [this](const json& a) { return paint(a); };
        c["repair"]   = [this](const json& a) {
            ModelObject* o = find_object(a.at("object"));
            int fixed = 0;
            for (ModelVolume* v : o->volumes) {
                if (!v->is_model_part() || v->mesh().stats().open_edges == 0) continue;
                TriangleMesh m = v->mesh();
                std::string  err;
                if (!MeshAssist::repair(m, &err)) fail(err.empty() ? "repair_failed" : err);
                v->set_mesh(std::move(m));
                v->supported_facets.reset(); v->seam_facets.reset(); v->mmu_segmentation_facets.reset(); v->fuzzy_skin_facets.reset();
                v->calculate_convex_hull();
                ++fixed;
            }
            o->invalidate_bounding_box();
            touch();
            return json{{"fixed", fixed}, {"open_edges", o->get_object_stl_stats().open_edges}};
        };
        c["simplify"] = [this](const json& a) {
            ModelObject* o     = find_object(a.at("object"));
            const double ratio = std::clamp(a.at("ratio").get<double>(), 0.01, 1.0);
            size_t       before = 0, after = 0;
            for (ModelVolume* v : o->volumes) {
                indexed_triangle_set its = v->mesh().its;
                before += its.indices.size();
                its_quadric_edge_collapse(its, uint32_t(std::max<size_t>(4, size_t(its.indices.size() * ratio))));
                after += its.indices.size();
                v->set_mesh(std::move(its));
                v->supported_facets.reset(); v->seam_facets.reset(); v->mmu_segmentation_facets.reset(); v->fuzzy_skin_facets.reset();
                v->calculate_convex_hull();
            }
            o->invalidate_bounding_box();
            touch();
            return json{{"before", before}, {"after", after}};
        };
        c["export_stl"] = [this](const json& a) {
            ModelObject* o = find_object(a.at("object"));
            TriangleMesh m = o->mesh();
            const std::string path = a.at("path");
            if (!Slic3r::store_stl(path.c_str(), &m, true)) fail("export_failed");
            return json{{"path", path}};
        };

        c["set_plate"] = [this](const json& a) {
            const int p = a.at("plate");
            if (p < 0 || p >= int(m_plate_names.size())) fail("No such plate");
            m_plate = p;
            return nullptr;
        };
        c["add_plate"]    = [this](const json& a) { return add_plate(a); };
        c["rename_plate"] = [this](const json& a) { m_plate_names.at(a.at("plate").get<size_t>()) = a.at("name").get<std::string>(); return nullptr; };
        c["remove_plate"]    = [this](const json& a) { return remove_plate(a); };
        c["duplicate_plate"] = [this](const json& a) { return duplicate_plate(a); };
        c["move_plate"]      = [this](const json& a) { return move_plate(a); };
        c["lock_plate"]      = [this](const json& a) {
            const int p = plate_arg(a);
            m_plate_own[p].locked = a.value("locked", !m_plate_own[p].locked);
            return json{{"plate", p}, {"locked", m_plate_own[p].locked}};
        };
        c["plate_config"] = [this](const json& a) { return plate_config(a); };
        c["plate_gcode"]  = [this](const json& a) { return plate_gcode(a); };
        c["prime_tower"]  = [this](const json& a) { return prime_tower(a); };

        c["snapshot"] = [this](const json& a) {
            const std::string scope = a.value("scope", "all");
            if (scope != "all" && scope != "model") fail("Unknown scope: " + scope);
            Snapshot now  = take(scope == "model");
            now.name      = a.value("name", "");
            now.selection = a.value("selection", json());
            m_undo.push_back(std::move(now));
            if (m_undo.size() > 40) m_undo.erase(m_undo.begin());
            m_redo.clear();
            return nullptr;
        };
        c["drop_redo"]     = [this](const json&) { m_redo.clear(); return nullptr; };
        c["drop_snapshot"] = [this](const json&) { if (!m_undo.empty()) m_undo.pop_back(); return nullptr; };
        c["undo"] = [this](const json& a) { return step(m_undo, m_redo, a); };
        c["redo"] = [this](const json& a) { return step(m_redo, m_undo, a); };
        c["history"] = [this](const json&) {
            const auto names = [](const std::vector<Snapshot>& list) { json out = json::array(); for (auto it = list.rbegin(); it != list.rend(); ++it) out.push_back(it->name); return out; };
            return json{{"undo", names(m_undo)}, {"redo", names(m_redo)}, {"tool", bool(m_tool)}};
        };
        // A tool has steps of its own. In the end they are one step of the job, or none when nothing is left of them.
        c["begin_tool"] = [this](const json& a) {
            if (m_tool) fail("tool_open");
            m_tool = std::make_unique<ToolSteps>();
            m_tool->start = take(true);
            m_tool->start.selection = a.value("selection", json());
            m_tool->undo.swap(m_undo);
            m_tool->redo.swap(m_redo);
            return nullptr;
        };
        c["end_tool"] = [this](const json& a) {
            if (!m_tool) fail("no_tool");
            const bool changed = !m_undo.empty(), cancel = a.value("cancel", false);
            if (cancel && changed) restore(m_tool->start);
            m_undo.swap(m_tool->undo);
            m_redo.swap(m_tool->redo);
            if (changed && !cancel) {
                m_tool->start.name = a.value("name", "");
                m_undo.push_back(std::move(m_tool->start));
                if (m_undo.size() > 40) m_undo.erase(m_undo.begin());
                m_redo.clear();
            }
            m_tool.reset();
            return json{{"changed", changed && !cancel}};
        };

        c["weak_spots"] = [this](const json&) { return weak_spots(); };
        c["purposes"]   = [](const json&) {
            json out = json::array();
            for (const auto& p : GUI::AssistantPurposeProfiles::all())
                out.push_back({{"id", p.id}, {"title", p.title}, {"why", p.why}, {"options", p.options}});
            return out;
        };
        c["find_setting"] = [](const json& a) {
            json out = json::array();
            for (const auto& hit : GUI::AssistantSettingSearch::search(a.at("query"), 2, a.value("limit", size_t(12))))
                out.push_back({{"key", hit.key}, {"score", hit.score}});
            return out;
        };

        c["validate"]   = [this](const json& a) { return validate(a); };
        c["slice"]      = [this](const json& a) { return slice(a); };
        c["load_gcode"] = [this](const json& a) { return load_gcode(a); };
        c["export_mesh"] = [this](const json& a) { return export_mesh(a); };
        c["height_ranges"] = [this](const json& a) { return height_ranges(a); };
        c["layer_profile"] = [this](const json& a) { return layer_profile(a); };
        c["export_3mf"] = [this](const json& a) { return export_3mf(a); };
    }
};

Engine& engine()
{
    static Engine e;
    return e;
}

std::string call(std::string name, std::string args) { return engine().call(name, args); }
em::val     mesh(double o, double v) { return engine().mesh(o, v); }
double      add_mesh(std::string name, em::val p, em::val i, double into, bool last) { return engine().add_mesh(name, p, i, into, last); }
em::val     toolpaths() { return engine().toolpaths(); }
em::val     toolpath_values(std::string names) { return engine().toolpath_values(names); }
void        set_thumbnail(int w, int h, em::val px) { engine().set_thumbnail(w, h, px); }
em::val     painted(double o, double v, std::string kind, int state) { return engine().painted(o, v, kind, state); }

} // namespace

EMSCRIPTEN_BINDINGS(verslicer)
{
    em::function("call", &call);
    em::function("mesh", &mesh);
    em::function("addMesh", &add_mesh);
    em::function("toolpaths", &toolpaths);
    em::function("toolpathValues", &toolpath_values);
    em::function("setThumbnail", &set_thumbnail);
    em::function("painted", &painted);
}
