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

#include "libslic3r/libslic3r.h"
#include "libslic3r/AppConfig.hpp"
#include "libslic3r/BambuSmartPrint/MeshGeometryAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/ChangeEffects.hpp"
#include "libslic3r/BuildVolume.hpp"
#include "libslic3r/ClipperUtils.hpp"
#include "libslic3r/CutUtils.hpp"
#include "libslic3r/FlushVolCalc.hpp"
#include "libslic3r/Format/3mf.hpp"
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
#include "libslic3r/PresetBundle.hpp"
#include "libslic3r/Print.hpp"
#include "libslic3r/PrintConfig.hpp"
#include "libslic3r/QuadricEdgeCollapse.hpp"
#include "libslic3r/TriangleMesh.hpp"
#include "libslic3r/TriangleSelector.hpp"
#include "libslic3r/Utils.hpp"
#include "libslic3r_version.h"

#include "slic3r/GUI/Assistant/AssistantPurposeProfiles.hpp"
#include "slic3r/GUI/Assistant/AssistantSettingSearch.hpp"
#include "slic3r/GUI/Assistant/AssistantWeakSpots.hpp"

#ifdef __EMSCRIPTEN_PTHREADS__
#include <tbb/global_control.h>
#endif

using namespace Slic3r;
using json = nlohmann::json;
namespace em = emscripten;

namespace {

EM_JS(void, vs_progress, (int percent, const char* text), {
    if (Module["onProgress"]) Module["onProgress"](percent, UTF8ToString(text));
});

constexpr const char* DATA_DIR = "/data";
constexpr const char* RES_DIR  = "/resources";
constexpr const char* WEB_USER = "default";
constexpr double      PLATE_GAP = 1. / 5.; // LOGICAL_PART_PLATE_GAP in PartPlate.cpp: 3MF files depend on it

// What a project sets for one plate only: bed type, print order, vase mode, pauses and other G-code by height.
struct PlateOwn
{
    DynamicPrintConfig config;
    CustomGCode::Info  gcode{CustomGCode::Mode::MultiExtruder, {}};
};

struct Snapshot
{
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
    std::unique_ptr<Print>   m_print;
    GCodeProcessorResult     m_result;
    bool                     m_sliced = false;
    int                      m_sliced_plate = 0;
    std::string              m_gcode_path = "/work/plate.gcode";
    Model                    m_sliced_model;
    ThumbnailData            m_thumb;
    json                     m_warnings = json::array();
    bool                     m_no_room_for_tower = false;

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
    void reset_plates(size_t count = 1) { m_plate_names.assign(count, ""); m_plate_own.assign(count, {}); m_plate = 0; }

    // Printers with a tool for each filament cannot take more filaments than tools.
    int max_filaments() const
    {
        const auto* nozzles = m_bundle.printers.get_edited_preset().config.option<ConfigOptionFloats>("nozzle_diameter");
        return !is_bbl() && nozzles && nozzles->values.size() > 1 ? int(nozzles->values.size()) : 16;
    }
    void set_filament_count(int n)
    {
        n = std::clamp(n, 1, max_filaments());
        const size_t before = m_bundle.filament_presets.size();
        m_bundle.set_num_filaments(unsigned(n), std::string());
        auto& colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true)->values;
        for (size_t i = before; i < colors.size(); ++i) colors[i].clear(); // a new spool gets a colour of its own
        fill_colors();
        for (int i = std::min(int(before), n - 1); i < n; ++i) auto_flush_volumes(i);
        for (ModelObject* o : m_model.objects) {
            if (o->config.has("extruder") && o->config.extruder() > n) o->config.set("extruder", 1);
            for (ModelVolume* v : o->volumes)
                if (v->config.has("extruder") && v->config.extruder() > n) v->config.set("extruder", 1);
        }
        touch();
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
                if (q && q->is_compatible)
                    for (std::string& f : m_bundle.filament_presets) f = def_fil->values.front();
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
        for (PlateOwn& own : m_plate_own) own.config.erase("curr_bed_type"); // meant for the printer before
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
        for (int i = 0; i < int(m_bundle.filament_presets.size()); ++i) auto_flush_volumes(i);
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
        m_bundle.project_config.option<ConfigOptionStrings>("filament_multi_colour", true)->values = colors->values;
        m_bundle.project_config.option<ConfigOptionStrings>("filament_colour_type", true)->values.assign(colors->values.size(), "1");
    }

    // How much to purge when changing from or to this slot, from the colours, the nozzle and support materials.
    // Same rules as Sidebar::auto_calc_flushing_volumes_internal and get_min_flush_volumes on the desktop.
    void auto_flush_volumes(int changed)
    {
        const DynamicPrintConfig full = m_bundle.full_config();
        const size_t n = m_bundle.filament_presets.size(), nozzles = std::max(1, m_bundle.get_printer_extruder_count());
        const auto&  colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true)->values;
        auto&        values = m_bundle.project_config.option<ConfigOptionFloats>("flush_volumes_matrix", true)->values;
        if (values.size() != n * n * nozzles) { // another number of nozzles or spools: the whole table anew
            values.assign(n * n * nozzles, 0.);
            changed = -1;
        }
        auto& factors = m_bundle.project_config.option<ConfigOptionFloats>("flush_multiplier", true)->values;
        if (factors.size() != nozzles) factors.resize(nozzles, factors.empty() ? 0.3 : factors.front());
        if (n < 2 || colors.size() < n) return;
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
                FlushVolCalculator calculator(int(nozzle - PI * 1.75 * 1.75 / 4 * int(pull)), g_max_flush_volume, dataset);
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
            json e = {{"name", p.name}, {"alias", p.alias.empty() ? p.name : p.alias}, {"compatible", p.is_compatible}, {"user", !p.is_system}};
            if (p.type == Preset::TYPE_FILAMENT) {
                e["type"]   = p.config.opt_string("filament_type", 0u);
                e["vendor"] = p.config.opt_string("filament_vendor", 0u);
            }
            if (p.type == Preset::TYPE_PRINTER) e["model"] = p.config.opt_string("printer_model");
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
                          {"mode", d->mode == comSimple ? "simple" : d->mode == comAdvanced ? "advanced" : "expert"}};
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

    // ---- model --------------------------------------------------------------------------------

    json object_json(ModelObject* o)
    {
        json vols = json::array(), insts = json::array();
        for (ModelVolume* v : o->volumes) {
            static const char* types[] = {"part", "negative", "modifier", "support_blocker", "support_enforcer"};
            const int t = int(v->type());
            vols.push_back({{"id", v->id().id}, {"name", v->name}, {"type", t >= 0 && t < 5 ? types[t] : "part"},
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
                             {"min", vec3(bb.min)}, {"max", vec3(bb.max)}, {"printable", i->printable}});
        }
        const TriangleMeshStats st = o->get_object_stl_stats();
        return {{"id", o->id().id}, {"name", o->name}, {"volumes", vols}, {"instances", insts},
                {"extruder", o->config.has("extruder") ? o->config.extruder() : 1},
                {"config", config_json(o->config.get())},
                {"open_edges", st.open_edges}, {"volume_mm3", st.volume}, {"triangles", o->facets_count()}};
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
        return {{"objects", out}, {"plate", m_plate}, {"plates", m_plate_names}, {"undo", m_undo.size()}, {"redo", m_redo.size()}, {"sliced", m_sliced && m_sliced_plate == m_plate}};
    }

    Vec2d plate_origin(int index, int count) const { return plate_origin(index, count, bed_box().size()); }
    static Vec2d plate_origin(int index, int count, const Vec2d& size)
    {
        const int   cols = std::max(1, int(std::ceil(std::sqrt(double(count)) - 1e-9)));
        return Vec2d((index % cols) * size.x() * (1. + PLATE_GAP), -(index / cols) * size.y() * (1. + PLATE_GAP));
    }

    json load_file(const json& a)
    {
        const std::string path = a.at("path"), name = a.value("name", boost::filesystem::path(path).filename().string());
        const std::string low  = boost::to_lower_copy(name);
        ConfigSubstitutionContext subst(ForwardCompatibilitySubstitutionRule::EnableSilent);
        DynamicPrintConfig        config;
        PlateDataPtrs             plates;
        std::vector<Preset*>      project_presets;
        bool                      own_3mf = false;
        Semver                    version;
        json                      info    = {{"project", false}};

        LoadStrategy strategy = LoadStrategy::LoadModel | LoadStrategy::LoadConfig | LoadStrategy::AddDefaultInstances;
        Model        loaded;
        NoBackup     cleanup{loaded};
        if (boost::iends_with(path, ".3mf")) { // as Model::read_from_file(), which leaves the temporary folder to that thread when a file is broken
            if (!load_bbs_3mf(path.c_str(), &config, &subst, &loaded, &plates, &project_presets, &own_3mf, nullptr, &version, nullptr, strategy)) fail("Loading of a model file failed.");
            for (ModelObject* o : loaded.objects) o->input_file = path;
            loaded.add_default_instances();
            for (auto& [_, gcode] : loaded.plates_custom_gcodes) CustomGCode::check_mode_for_custom_gcode_per_print_z(gcode);
        } else loaded = Model::read_from_file(path, &config, &subst, strategy, &plates, &project_presets, &own_3mf, &version);
        if (loaded.objects.empty()) fail("no_model_in_file");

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
            const std::string t = a.value("type", "modifier");
            const ModelVolumeType vt = t == "negative" ? ModelVolumeType::NEGATIVE_VOLUME : t == "support_blocker" ? ModelVolumeType::SUPPORT_BLOCKER
                : t == "support_enforcer" ? ModelVolumeType::SUPPORT_ENFORCER : t == "part" ? ModelVolumeType::MODEL_PART : ModelVolumeType::PARAMETER_MODIFIER;
            ModelVolume* v = o->add_volume(std::move(mesh), vt);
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
        if (a.contains("volume")) {
            ModelVolume* v = find_volume(o, a["volume"]);
            v->set_transformation(matrix_from(a.at("matrix")));
            for (size_t k = 0; k < before.size(); ++k) changed.push_back(k);
        } else {
            ModelInstance* i = find_instance(o, a.at("instance"));
            changed.push_back(std::find(o->instances.begin(), o->instances.end(), i) - o->instances.begin());
            if (!a.contains("matrix") && !a.contains("offset") && !a.contains("rotation") && !a.contains("scale") && !a.contains("mirror")) before[changed[0]] = 0; // nothing but "drop"
            if (a.contains("matrix")) i->set_transformation(Geometry::Transformation(matrix_from(a["matrix"])));
            if (a.contains("offset")) i->set_offset(to_vec3(a["offset"]));
            if (a.contains("rotation")) i->set_rotation(to_vec3(a["rotation"]));
            if (a.contains("scale")) i->set_scaling_factor(to_vec3(a["scale"]));
            if (a.contains("mirror")) i->set_mirror(to_vec3(a["mirror"]));
            if (a.contains("printable")) i->printable = a["printable"];
            if (a.contains("plate")) { const int from = plate_of(i); m_plate_of[i->id().id] = a["plate"]; forget_empty_plate(from); }
        }
        o->invalidate_bounding_box();
        if (a.value("drop", true)) for (size_t k : changed) put_down(o, k, before[k]);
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
        if (p >= 0 && p < int(m_plate_own.size())) m_plate_own[p] = {};
    }

    json arrange(const json& a)
    {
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
        for (size_t k = 0; k < items.size(); ++k) {
            if (items[k].bed_idx != 0) {
                ++left_out;
                if (!only.empty()) { // beside the plate, where it can be seen; in one spot, new models would hide each other
                    const BoundingBoxf3 bb = touched[k]->instance_bounding_box(*instances[k]);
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

    // The current plate on its own: the desktop slices a plate the same way.
    Model plate_model() const
    {
        Model m(m_model);
        for (int k = int(m.objects.size()) - 1; k >= 0; --k) {
            ModelObject* o = m.objects[k];
            for (int i = int(o->instances.size()) - 1; i >= 0; --i)
                if (plate_of(m_model.objects[k]->instances[i]) != m_plate) o->delete_instance(size_t(i));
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
    bool place_prime_tower(DynamicPrintConfig& full, const Model& model, const BuildVolume& bed, const std::vector<unsigned int>& used, const Vec2d& real = Vec2d::Zero())
    {
        m_no_room_for_tower = false;
        const bool smooth = full.opt_enum<TimelapseType>("timelapse_type") == TimelapseType::tlSmooth;
        if (!full.opt_bool("enable_prime_tower") || (used.size() < 2 && !smooth)) return false;

        double height = 0;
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
            const double depth = m_print->wipe_tower_data(used.size()).depth;
            size.y() = std::max(size.y(), depth);
            if (full.opt_enum<WipeTowerWallType>("wipe_tower_wall_type") == WipeTowerWallType::wtwRib) size.x() = std::max(size.x(), depth);
        }
        double brim = full.opt_float("prime_tower_brim_width");
        if (brim < 0) brim = WipeTower::get_auto_brim_by_height(float(height));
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
        if (!fits(best)) {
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

    json slice()
    {
        m_sliced   = false;
        m_warnings = json::array();
        m_result.reset();
        // full has one value per filament, for looking things up. Print::apply picks the nozzle variant of each filament
        // itself, so it needs the lists as the presets hold them (raw).
        DynamicPrintConfig full = m_bundle.full_config(), raw = m_bundle.full_config(false);
        for (const std::string& f : m_bundle.filament_presets)
            if (!m_bundle.filaments.find_preset(f)) return {{"done", false}, {"error", "filament_missing"}};
        const PlateOwn own_plate = m_plate_own[m_plate];
        for (const std::string& key : own_plate.config.keys()) {
            const auto* order = own_plate.config.option<ConfigOptionInts>(key);
            if (boost::contains(key, "print_sequence") && order && std::any_of(order->values.begin(), order->values.end(), [this](int f) { return f > int(m_bundle.filament_presets.size()); })) continue;
            full.apply_only(own_plate.config, {key});
            raw.apply_only(own_plate.config, {key});
        }
        if (auto invalid = invalid_values(full); !invalid.empty())
            return {{"done", false}, {"error", invalid.begin()->second}, {"key", invalid.begin()->first}};
        m_print        = std::make_unique<Print>();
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
        json outside = json::array();
        for (ModelObject* o : m_sliced_model.objects)
            for (ModelInstance* i : o->instances)
                if (i->printable && i->print_volume_state != ModelInstancePVS_Inside) { outside.push_back(o->name); }
        if (!outside.empty()) return {{"done", false}, {"error", "outside_bed"}, {"objects", outside}};

        m_print->is_BBL_printer() = is_bbl();
        m_print->set_plate_origin(origin);
        m_print->set_plate_index(0);
        m_print->set_status_callback([this](const PrintBase::SlicingStatus& s) {
            if (s.warning_step != -1) {
                if (!s.text.empty()) m_warnings.push_back({{"text", s.text}, {"critical", s.warning_level == PrintStateBase::WarningLevel::CRITICAL}});
            } else if (s.percent >= 0) vs_progress(s.percent, s.text.c_str());
        });
        for (ModelObject* o : m_sliced_model.objects) m_print->auto_assign_extruders(o);
        m_print->apply(m_sliced_model, raw);
        const auto place_tower = [&](const Vec2d& real) {
            if (!place_prime_tower(full, m_sliced_model, bed, m_print->extruders(true), real)) return false;
            raw.apply_only(full, {"wipe_tower_x", "wipe_tower_y"});
            m_print->apply(m_sliced_model, raw);
            return true;
        };
        place_tower(Vec2d::Zero());
        if (m_print->empty()) return {{"done", false}, {"error", "empty_plate"}};
        StringObjectException warning;
        const auto err = m_print->validate(&warning);
        if (!err.string.empty()) return {{"done", false}, {"error", err.string}, {"key", err.opt_key}};
        if (!warning.string.empty()) m_warnings.push_back({{"text", warning.string}, {"critical", false}, {"key", warning.opt_key}});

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
        if (!conflict.empty()) m_warnings.push_back({{"text", conflict}, {"critical", true}});
        const auto& check = m_result.gcode_check_result;
        const bool  reach = check.error_code & 3; // more than the nozzle in use can get to, on printers with two
        m_result.toolpath_outside = check.error_code != 0 || paths_leave_plate(m_result, bed);
        if (m_result.toolpath_outside) m_warnings.push_back({{"text", reach ? "nozzle_cannot_reach" : "toolpath_outside"}, {"critical", true}});
        if ((is_bbl() || full.opt_bool("support_multi_bed_types")) && m_result.filament_printable_reuslt.has_value()) { // for printers with several plates, where the filament does not take to this one
            m_warnings.push_back({{"text", "filament_not_for_plate"}, {"critical", true}});
            m_result.toolpath_outside = true;
        }
        for (const auto& w : m_result.warnings) m_warnings.push_back({{"text", w.msg}, {"critical", w.level >= 2}, {"params", w.params}});
        m_sliced       = true;
        m_sliced_plate = m_plate;
        return slice_summary();
    }

    json slice_summary() const
    {
        const auto&         st = m_result.print_statistics;
        const PrintStatistics& ps = m_print->print_statistics();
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
            const auto   part = [&, e = e, vol = vol](const std::map<size_t, double>& volumes) { const auto it = volumes.find(e); const double share = it == volumes.end() || vol <= 0 ? 0. : it->second / vol; return json::array({m * share, g * share}); };
            filaments.push_back({{"extruder", e}, {"m", m}, {"g", g}, {"cost", g * price * 0.001}, {"model", part(st.model_volumes_per_extruder)}, {"support", part(st.support_volumes_per_extruder)},
                                 {"flush", part(st.flush_per_filament)}, {"tower", part(st.wipe_tower_volumes_per_extruder)}});
            grams += g; meters += m; cost += g * price * 0.001;
        }
        cost += m_print->config().time_cost.getFloat() * st.modes[0].time / 3600.; // the printer costs, too (GCode.cpp update_print_estimated_stats)
        size_t layers = 0;
        for (const PrintObject* o : m_print->objects()) layers = std::max(layers, o->total_layer_count());
        boost::system::error_code ec;
        return {{"done", true}, {"time", st.modes[0].time}, {"prepare_time", st.modes[0].prepare_time}, {"grams", grams}, {"meters", meters},
                {"cost", cost}, {"filaments", filaments}, {"roles", roles}, {"types", types}, {"layers", layers},
                {"filament_changes", st.total_filament_changes}, {"extruder_changes", st.total_extruder_changes}, {"moves", m_result.moves.size()}, {"supports", m_print->is_support_used()},
                {"wipe_tower", m_print->has_wipe_tower()}, {"warnings", m_warnings}, {"gcode", m_gcode_path},
                {"gcode_size", double(boost::filesystem::file_size(m_gcode_path, ec))},
                {"outside", m_result.toolpath_outside}, {"file_name", boost::filesystem::path(m_print->output_filename("")).filename().string()}, {"total_weight", ps.total_weight}};
    }

    // ---- files --------------------------------------------------------------------------------

    json export_3mf(const json& a)
    {
        const std::string path       = a.at("path");
        const bool        with_gcode = a.value("gcode", false);
        if (with_gcode && !(m_sliced && m_sliced_plate == m_plate)) fail("not_sliced");
        DynamicPrintConfig full  = m_bundle.full_config_secure();
        if (with_gcode) full.apply_only(m_print->full_print_config(), {"wipe_tower_x", "wipe_tower_y"}, true); // as sliced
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
                d->gcode_file              = m_gcode_path;
                d->is_sliced_valid         = true;
                d->gcode_prediction        = std::to_string(int(m_result.print_statistics.modes[0].time));
                d->toolpath_outside        = m_result.toolpath_outside;
                d->timelapse_warning_code  = m_result.timelapse_warning_code;
                d->is_label_object_enabled = m_result.label_object_enabled;
                d->limit_filament_maps     = m_result.limit_filament_maps;
                d->layer_filaments         = m_result.layer_filaments;
                d->filament_change_sequence = m_result.filament_change_sequence;
                d->nozzle_change_sequence  = m_result.nozzle_change_sequence;
                d->optimal_assignment      = m_result.optimal_assignment;
                d->filament_maps           = m_print->get_filament_maps();
                d->first_layer_time        = std::to_string(m_result.initial_layer_time);
                char w[32];
                snprintf(w, sizeof w, "%.2f", m_print->print_statistics().total_weight);
                d->gcode_weight    = w;
                d->is_support_used = m_print->is_support_used();
                d->parse_filament_info(&m_result);
                d->printer_model_id = m_bundle.printers.get_edited_preset().get_printer_type(&m_bundle);
                const auto* ids    = full.option<ConfigOptionStrings>("filament_ids");
                const auto* colors = full.option<ConfigOptionStrings>("filament_colour");
                for (FilamentInfo& f : d->slice_filaments_info) {
                    std::string shown;
                    f.type = full.get_filament_type(shown, f.id);
                    if (ids && size_t(f.id) < ids->size()) f.filament_id = ids->get_at(f.id);
                    if (colors && size_t(f.id) < colors->size()) f.color = colors->get_at(f.id);
                }
                *box = first_layer_box(full);
                if (box->is_valid()) d->pattern_bbox_file = "valid_pattern_bbox";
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
            : SaveStrategy::Silence | SaveStrategy::SplitModel | SaveStrategy::ShareMesh | SaveStrategy::Zip64;
        if (!store_bbs_3mf(sp)) fail("export_failed");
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

    Snapshot take() const
    {
        Snapshot s;
        s.model = m_model; s.plate_of = m_plate_of; s.plate_names = m_plate_names; s.plate_own = m_plate_own; s.plate = m_plate;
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

    // ---- command table ------------------------------------------------------------------------

    void register_commands()
    {
        auto& c = m_commands;
        c["version"]       = [](const json&) { return json{{"app", SoftFever_VERSION}, {"compat", SLIC3R_VERSION}}; };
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
                auto_flush_volumes(int(slot));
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
            if (n < 1 || n > 16) fail("filament_count");
            set_filament_count(n);
            return state();
        };
        c["set_color"] = [this](const json& a) {
            const size_t slot = a.at("slot");
            auto* colors = m_bundle.project_config.option<ConfigOptionStrings>("filament_colour", true);
            if (slot >= colors->values.size()) fail("No such filament slot");
            colors->values[slot] = a.at("color").get<std::string>();
            fill_colors();
            auto_flush_volumes(int(slot));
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
                for (PlateOwn& own : m_plate_own) own.config.erase(k);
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
            m_bundle.save_changes_for_preset(n, col.type(), {}, false); // puts a filament into the first slot
            if (col.type() == Preset::TYPE_FILAMENT) {
                m_bundle.filament_presets = spools;
                m_bundle.set_filament_preset(std::min(a.value("slot", size_t(0)), spools.size() - 1), n);
            }
            return state();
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
        c["clear"] = [this](const json&) { m_model.clear_objects(); m_plate_of.clear(); reset_plates(); touch(); return nullptr; };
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
        c["add_plate"]    = [this](const json&) { m_plate_names.emplace_back(); m_plate_own.emplace_back(); m_plate = int(m_plate_names.size()) - 1; touch(); return json{{"plate", m_plate}}; };
        c["rename_plate"] = [this](const json& a) { m_plate_names.at(a.at("plate").get<size_t>()) = a.at("name").get<std::string>(); return nullptr; };
        c["remove_plate"] = [this](const json& a) {
            const int p = a.at("plate");
            if (m_plate_names.size() < 2 || p < 0 || p >= int(m_plate_names.size())) fail("last_plate");
            for (int k = int(m_model.objects.size()) - 1; k >= 0; --k) {
                ModelObject* o = m_model.objects[k];
                for (int i = int(o->instances.size()) - 1; i >= 0; --i)
                    if (plate_of(o->instances[i]) == p) o->delete_instance(size_t(i));
                if (o->instances.empty()) m_model.delete_object(size_t(k));
            }
            for (auto& [id, plate] : m_plate_of) if (plate > p) --plate;
            m_plate_names.erase(m_plate_names.begin() + p);
            m_plate_own.erase(m_plate_own.begin() + p);
            m_plate = std::min(m_plate, int(m_plate_names.size()) - 1);
            touch();
            return nullptr;
        };

        c["snapshot"] = [this](const json&) {
            m_undo.push_back(take());
            if (m_undo.size() > 40) m_undo.erase(m_undo.begin());
            m_redo.clear();
            return nullptr;
        };
        c["drop_redo"]     = [this](const json&) { m_redo.clear(); return nullptr; };
        c["drop_snapshot"] = [this](const json&) { if (!m_undo.empty()) m_undo.pop_back(); return nullptr; };
        c["undo"] = [this](const json&) {
            if (m_undo.empty()) return json(false);
            m_redo.push_back(take());
            Snapshot s = std::move(m_undo.back()); m_undo.pop_back();
            restore(s);
            return json(true);
        };
        c["redo"] = [this](const json&) {
            if (m_redo.empty()) return json(false);
            m_undo.push_back(take());
            Snapshot s = std::move(m_redo.back()); m_redo.pop_back();
            restore(s);
            return json(true);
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

        c["slice"]      = [this](const json&) { return slice(); };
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
void        set_thumbnail(int w, int h, em::val px) { engine().set_thumbnail(w, h, px); }
em::val     painted(double o, double v, std::string kind, int state) { return engine().painted(o, v, kind, state); }

} // namespace

EMSCRIPTEN_BINDINGS(verslicer)
{
    em::function("call", &call);
    em::function("mesh", &mesh);
    em::function("addMesh", &add_mesh);
    em::function("toolpaths", &toolpaths);
    em::function("setThumbnail", &set_thumbnail);
    em::function("painted", &painted);
}
