// Regression tests for the parts of Smart Print that need no window: geometry analysis, setting changes,
// safe mode, learning, error codes and stored data.
#include "libslic3r/BambuSmartPrint/AutoSettingsEngine.hpp"
#include "libslic3r/BambuSmartPrint/BambuErrorCatalog.hpp"
#include "libslic3r/BambuSmartPrint/BambuSmartPrintPaths.hpp"
#include "libslic3r/BambuSmartPrint/ConfigOptionRead.hpp"
#include "libslic3r/BambuSmartPrint/ConfigSnapshot.hpp"
#include "libslic3r/BambuSmartPrint/ConfigVersionStack.hpp"
#include "libslic3r/BambuSmartPrint/FailureAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/FailureDatabase.hpp"
#include "libslic3r/BambuSmartPrint/MeshAnalysisCache.hpp"
#include "libslic3r/BambuSmartPrint/MeshGeometryAnalyzer.hpp"
#include "libslic3r/BambuSmartPrint/PlateBatchPlanner.hpp"
#include "libslic3r/BambuSmartPrint/PrinterLearningStore.hpp"
#include "libslic3r/BambuSmartPrint/PrintGoalSession.hpp"
#include "libslic3r/BambuSmartPrint/PrintPlanner.hpp"
#include "libslic3r/BambuSmartPrint/PrintReadinessEngine.hpp"
#include "libslic3r/BambuSmartPrint/SafeModeGuard.hpp"
#include "libslic3r/BambuSmartPrint/SettingsOptimizer.hpp"
#include "libslic3r/BambuSmartPrint/SmartPrintDataManager.hpp"
#include "libslic3r/BambuSmartPrint/StabilityAnalyzer.hpp"
#include "libslic3r/Format/DRC.hpp"
#include "libslic3r/Geometry.hpp"
#include "libslic3r/Model.hpp"
#include "libslic3r/PrintConfig.hpp"
#include "libslic3r/TriangleMesh.hpp"
#include "libslic3r/Utils.hpp"

#include <boost/filesystem.hpp>
#include <boost/nowide/fstream.hpp>

#include <cmath>
#include <cstdlib>
#include <iostream>

#ifndef SMART_PRINT_TEST_RESOURCES
#define SMART_PRINT_TEST_RESOURCES "resources"
#endif

using namespace Slic3r;
using namespace Slic3r::BambuSmartPrint;
namespace fs = boost::filesystem;

static int g_failures = 0;

static void expect(bool cond, const std::string& label)
{
    if (!cond) {
        std::cerr << "FAIL: " << label << '\n';
        ++g_failures;
    }
}

static void expect_near(double value, double wanted, double tolerance, const std::string& label)
{
    if (std::abs(value - wanted) > tolerance) {
        std::cerr << "FAIL: " << label << " (" << value << ", expected " << wanted << ")\n";
        ++g_failures;
    }
}

// ---- geometry -------------------------------------------------------------------------------------

static ModelObject* add_object(Model& model, TriangleMesh mesh)
{
    ModelObject* obj = model.add_object();
    obj->name = "part";
    obj->add_volume(std::move(mesh));
    obj->add_instance();
    return obj;
}

static TriangleMesh box(double x, double y, double z, double at_x = 0, double at_y = 0, double at_z = 0)
{
    TriangleMesh m = make_cube(x, y, z);
    m.translate(float(at_x), float(at_y), float(at_z));
    return m;
}

// Closed solid of revolution: a cone standing on its tip.
static TriangleMesh cone_on_tip(double radius, double height)
{
    TriangleMesh m = make_cone(radius, height);
    m.transform(Eigen::AngleAxisd(M_PI, Vec3d::UnitX()).toRotationMatrix());
    m.translate(0.f, 0.f, float(height));
    return m;
}

// A "T" cast in one piece: 10x10x20 stem below a 30x30x5 plate.
static TriangleMesh make_t()
{
    indexed_triangle_set its;
    auto v = [&its](double x, double y, double z) {
        its.vertices.emplace_back(float(x), float(y), float(z));
        return int(its.vertices.size()) - 1;
    };
    auto quad = [&its](int a, int b, int c, int d) {
        its.indices.emplace_back(a, b, c);
        its.indices.emplace_back(a, c, d);
    };
    auto ring = [&v](double half, double z) {
        return std::array<int, 4>{ v(-half, -half, z), v(half, -half, z), v(half, half, z), v(-half, half, z) };
    };
    const auto b0 = ring(5, 0), b1 = ring(5, 20), p0 = ring(15, 20), p1 = ring(15, 25);
    quad(b0[3], b0[2], b0[1], b0[0]); // bottom
    quad(p1[0], p1[1], p1[2], p1[3]); // top
    for (int i = 0; i < 4; ++i) {
        const int j = (i + 1) % 4;
        quad(b0[i], b0[j], b1[j], b1[i]); // stem
        quad(b1[i], b1[j], p0[j], p0[i]); // underside of the plate, facing down
        quad(p0[i], p0[j], p1[j], p1[i]); // rim
    }
    return TriangleMesh(std::move(its));
}

// A slab 20 mm deep on one or two walls, cast in one piece, with a gap of the given width below it.
static TriangleMesh make_portal(double gap, bool two_walls)
{
    std::vector<Vec2d> outline = { { 0, 0 }, { 5, 0 }, { 5, 20 }, { 5 + gap, 20 } }; // seen from the front, counterclockwise
    if (two_walls)
        outline.insert(outline.end(), { { 5 + gap, 0 }, { 10 + gap, 0 }, { 10 + gap, 20 }, { 10 + gap, 25 } });
    else
        outline.push_back({ 5 + gap, 25 });
    outline.insert(outline.end(), { { 5, 25 }, { 0, 25 }, { 0, 20 } });
    std::vector<std::array<int, 4>> faces; // the front, as quads
    if (two_walls)
        faces = { { 0, 1, 2, 10 }, { 4, 5, 6, 3 }, { 10, 2, 8, 9 }, { 2, 3, 7, 8 }, { 3, 6, 7, 7 } };
    else
        faces = { { 0, 1, 2, 7 }, { 7, 2, 5, 6 }, { 2, 3, 4, 5 } };

    indexed_triangle_set its;
    const int            n = int(outline.size());
    for (double y : { 0., 20. })
        for (const Vec2d& p : outline)
            its.vertices.emplace_back(float(p.x()), float(y), float(p.y()));
    for (const auto& f : faces)
        for (int k = 1; k < 3; ++k) {
            if (f[k] == f[k + 1])
                continue;
            its.indices.emplace_back(f[0], f[k], f[k + 1]);
            its.indices.emplace_back(n + f[0], n + f[k + 1], n + f[k]);
        }
    for (int i = 0; i < n; ++i) {
        const int j = (i + 1) % n;
        its.indices.emplace_back(i, n + i, n + j);
        its.indices.emplace_back(i, n + j, j);
    }
    return TriangleMesh(std::move(its));
}

// A standing figure with its arms stretched out.
static void add_figure(Model& model, double arm)
{
    ModelObject* o = add_object(model, box(6, 8, 20, -7, -4, 0));
    for (TriangleMesh part : { box(6, 8, 20, 1, -4, 0), box(16, 10, 22, -8, -5, 20), box(10, 10, 10, -5, -5, 42),
                               box(arm, 6, 6, 8, -3, 34), box(arm, 6, 6, -8 - arm, -3, 34) })
        o->add_volume(std::move(part), ModelVolumeType::MODEL_PART, false);
}

static ModelAnalysis analyze(Model& model, const DynamicPrintConfig& config = {})
{
    return MeshGeometryAnalyzer::analyze(model, config);
}

static void test_geometry()
{
    {
        Model m;
        add_object(m, make_cube(20, 20, 20));
        const ModelAnalysis a = analyze(m);
        expect(a.overhang_face_ratio == 0.0 && a.overhang_ratio == 0.0, "cube: no overhang");
        expect_near(a.max_overhang_angle_deg, 0, 1e-6, "cube: no overhang angle");
        expect_near(a.first_layer_contact_ratio, 1, 1e-6, "cube: full contact");
        expect(!a.needs_brim, "cube: no brim");
        expect_near(a.height_mm, 20, 1e-6, "cube: height");
        expect_near(a.volume_mm3, 8000, 0.1, "cube: volume");
    }
    for (const Vec3d& s : { Vec3d(60, 60, 5), Vec3d(100, 100, 3) }) {
        Model m;
        add_object(m, make_cube(s.x(), s.y(), s.z()));
        const ModelAnalysis a = analyze(m);
        expect(a.overhang_face_ratio == 0.0 && !a.needs_brim, "plate: no overhang, no brim");
        expect_near(a.first_layer_contact_ratio, 1, 1e-6, "plate: full contact");
    }
    {
        Model m;
        add_object(m, make_t());
        const ModelAnalysis a = analyze(m);
        const double surface = 100 + 4 * 200 + 800 + 4 * 150 + 900;
        expect_near(a.overhang_face_ratio, 800 / surface, 1e-6, "T: the underside of the plate overhangs");
        expect_near(a.max_overhang_angle_deg, 90, 1e-3, "T: flat ceiling");
        expect_near(a.first_layer_contact_ratio, 100. / 900., 1e-6, "T: only the stem touches the bed");
        expect(a.needs_brim, "T: brim");

        // Upside down it stands on the plate.
        m.objects.front()->instances.front()->set_rotation(Vec3d(M_PI, 0, 0));
        const ModelAnalysis r = analyze(m);
        expect(r.overhang_face_ratio == 0.0, "T turned over: no overhang");
        expect_near(r.first_layer_contact_ratio, 1, 1e-6, "T turned over: full contact");

        // On its side the rim is on the bed and the stem hangs in the air.
        m.objects.front()->instances.front()->set_rotation(Vec3d(M_PI / 2, 0, 0));
        m.objects.front()->ensure_on_bed();
        const ModelAnalysis l = analyze(m);
        expect_near(l.height_mm, 30, 1e-3, "T on its side: height follows the rotation");
        expect(l.overhang_face_ratio > 0.04 && l.overhang_face_ratio < 0.08, "T on its side: only the stem overhangs");
    }
    {
        Model m;
        add_object(m, cone_on_tip(20, 5)); // underside 14 degrees from horizontal
        const ModelAnalysis a = analyze(m);
        expect(a.overhang_face_ratio > 0.45, "flat cone on its tip: overhang");
        expect(a.first_layer_contact_ratio > 0.0 && a.first_layer_contact_ratio < 0.01, "cone on its tip: no contact, but not \"unknown\"");
        expect(a.needs_brim, "cone on its tip: brim");

        Model steep;
        add_object(steep, cone_on_tip(10, 20)); // 63 degrees from horizontal
        expect(analyze(steep).overhang_face_ratio == 0.0, "steep cone: prints without support");
        DynamicPrintConfig config;
        config.set_key_value("support_threshold_angle", new ConfigOptionInt(70));
        expect(analyze(steep, config).overhang_face_ratio > 0.4, "steep cone: a larger threshold asks for more support");
        config.set_key_value("support_threshold_angle", new ConfigOptionInt(0));
        expect(analyze(steep, config).overhang_face_ratio == 0.0, "threshold 0 means the default");
    }
    {
        // Scale.
        Model m;
        ModelObject* o = add_object(m, make_t());
        const double before = analyze(m).overhang_face_ratio;
        o->instances.front()->set_scaling_factor(Vec3d(2, 2, 2));
        const ModelAnalysis a = analyze(m);
        expect_near(a.overhang_face_ratio, before, 1e-6, "uniform scale keeps the ratio");
        expect_near(a.volume_mm3, 8 * (2000 + 4500), 1, "scale changes the volume");
        expect_near(a.height_mm, 50, 1e-3, "scale changes the height");
        // Flattened in Z the 45 degree cone gets shallow enough to need support.
        Model c;
        ModelObject* co = add_object(c, cone_on_tip(10, 10));
        expect(analyze(c).overhang_face_ratio == 0.0, "45 degree cone: no support");
        co->instances.front()->set_scaling_factor(Vec3d(1, 1, 0.3));
        expect(analyze(c).overhang_face_ratio > 0.3, "flattened cone: support");
    }
    {
        // Mirrored instance and mirrored volume.
        Model m;
        ModelObject* o = add_object(m, make_t());
        const ModelAnalysis plain = analyze(m);
        o->instances.front()->set_mirror(Vec3d(-1, 1, 1));
        expect_near(analyze(m).overhang_face_ratio, plain.overhang_face_ratio, 1e-6, "mirrored instance: same overhang");
        expect_near(analyze(m).first_layer_contact_ratio, plain.first_layer_contact_ratio, 1e-6, "mirrored instance: same contact");
        Model v;
        add_object(v, make_t())->volumes.front()->set_mirror(Vec3d(1, 1, -1));
        expect(analyze(v).overhang_face_ratio == 0.0, "volume mirrored in Z stands on its plate");
        expect_near(analyze(v).first_layer_contact_ratio, 1, 1e-6, "volume mirrored in Z: full contact");
        Model cube;
        add_object(cube, make_cube(20, 20, 20))->instances.front()->set_mirror(Vec3d(-1, 1, 1));
        const ModelAnalysis a = analyze(cube);
        expect(a.overhang_face_ratio == 0.0 && std::abs(a.first_layer_contact_ratio - 1) < 1e-6 && a.volume_mm3 > 0, "mirrored cube");
    }
    {
        // A flat ceiling between two walls is a short bridge; one that ends in the air is not.
        Model m;
        add_object(m, make_portal(10, true));
        ModelAnalysis a = analyze(m);
        expect(a.overhang_face_ratio == 0.0 && a.max_overhang_angle_deg < 1, "short bridge: no overhang");
        m.objects.front()->instances.front()->set_rotation(Vec3d(0, 0, 0.7));
        expect(analyze(m).overhang_face_ratio == 0.0, "short bridge, turned on the bed: no overhang");
        m.objects.front()->instances.front()->set_scaling_factor(Vec3d(4, 1, 1));
        expect(analyze(m).overhang_face_ratio > 0.1, "a 40 mm bridge counts");
        Model one;
        add_object(one, make_portal(10, false));
        a = analyze(one);
        expect(a.overhang_face_ratio > 0.05 && std::abs(a.max_overhang_angle_deg - 90) < 1e-3, "held on one side only: overhang");
    }
    {
        // Several objects and copies: distance does not matter, the worst one counts.
        Model m;
        add_object(m, make_cube(20, 20, 20));
        add_object(m, make_cube(20, 20, 20))->instances.front()->set_offset(Vec3d(200, 0, 0));
        m.objects.front()->add_instance()->set_offset(Vec3d(0, 150, 0));
        const ModelAnalysis a = analyze(m);
        expect(a.overhang_face_ratio == 0.0 && !a.needs_brim, "cubes far apart: no overhang, no brim");
        expect_near(a.first_layer_contact_ratio, 1, 1e-6, "cubes far apart: full contact");
        expect_near(a.max_xy_mm, 20, 1e-6, "cubes far apart: size of one part");
        expect_near(a.volume_mm3, 3 * 8000, 1, "volume of all copies");
        add_object(m, make_t());
        const ModelAnalysis w = analyze(m);
        expect(w.overhang_face_ratio > 0.2 && w.first_layer_contact_ratio < 0.2, "one bad part decides");
        expect(MeshGeometryAnalyzer::analyze_objects({ m.objects[0] }, {}).overhang_face_ratio == 0.0, "single object on its own");
    }
    {
        // A cube made of two stacked parts: the upper one rests on the lower one.
        Model m;
        ModelObject* o = add_object(m, box(20, 20, 10));
        o->add_volume(box(20, 20, 10, 0, 0, 10), ModelVolumeType::MODEL_PART, false);
        expect(analyze(m).overhang_face_ratio == 0.0, "stacked parts support each other");
        // A modifier is not printed.
        Model n;
        add_object(n, make_cube(20, 20, 20))->add_volume(box(40, 40, 5, -10, -10, 10), ModelVolumeType::PARAMETER_MODIFIER, false);
        expect(analyze(n).overhang_face_ratio == 0.0, "modifiers are ignored");
    }
    {
        // A thin bar turned in place still rests on the bed completely.
        Model m;
        add_object(m, make_cube(100, 5, 5))->instances.front()->set_rotation(Vec3d(0, 0, M_PI / 4));
        const ModelAnalysis a = analyze(m);
        expect_near(a.first_layer_contact_ratio, 1, 1e-3, "turned bar: full contact");
        // Sunk into the bed the cross-section counts.
        Model s;
        add_object(s, make_cube(20, 20, 20))->instances.front()->set_offset(Vec3d(0, 0, -5));
        const ModelAnalysis k = analyze(s);
        expect_near(k.first_layer_contact_ratio, 1, 1e-3, "sunk cube: contact is the cross-section");
        expect(k.overhang_face_ratio == 0.0, "sunk cube: no overhang");
        expect_near(k.height_mm, 15, 1e-3, "sunk cube: only what is above the bed");
    }
    {
        // Bed size.
        DynamicPrintConfig config;
        config.set_key_value("printable_area", new ConfigOptionPoints({ Vec2d(0, 0), Vec2d(256, 0), Vec2d(256, 256), Vec2d(0, 256) }));
        Model m;
        add_object(m, make_cube(20, 20, 20));
        add_object(m, make_cube(20, 20, 20))->instances.front()->set_offset(Vec3d(300, 0, 0));
        expect(analyze(m, config).fits_bed, "small parts fit, wherever they are");
        add_object(m, make_cube(400, 20, 5));
        const ModelAnalysis a = analyze(m, config);
        expect(!a.fits_bed && std::abs(a.bed_scale_factor - 246. / 400.) < 1e-6, "part longer than the bed");
    }
    {
        // Cache key.
        Model m;
        ModelObject* o = add_object(m, make_cube(20, 20, 20));
        auto key = [&m]() { return MeshAnalysisCache::instance().cache_key_for_objects(m.objects, {}, 0); };
        const std::string plain = key();
        o->instances.front()->set_offset(Vec3d(30, 0, 0));
        expect(key() == plain, "moving on the plate keeps the analysis");
        o->instances.front()->set_scaling_factor(Vec3d(2, 1, 1));
        const std::string scaled = key();
        expect(scaled != plain, "scaling in X changes the key");
        o->instances.front()->set_rotation(Vec3d(0, 0, 1));
        expect(key() != scaled, "rotation changes the key");
        Model twins;
        add_object(twins, make_cube(20, 20, 20));
        add_object(twins, make_cube(20, 20, 20));
        Model none;
        expect(MeshAnalysisCache::instance().cache_key_for_objects(twins.objects, {}, 0)
               != MeshAnalysisCache::instance().cache_key_for_objects(none.objects, {}, 0), "identical objects do not cancel out");
    }
    {
        // Stability: the instance transformation is applied once, other copies do not matter.
        Model m;
        ModelObject* tower = add_object(m, make_cube(4, 4, 60));
        const double one = StabilityAnalyzer::analyze_instance(tower->instances[0]).tip_over_risk;
        expect(one > 0.8, "thin tower tips over");
        tower->add_instance()->set_offset(Vec3d(50, 0, 0));
        expect_near(StabilityAnalyzer::analyze_instance(tower->instances[0]).tip_over_risk, one, 1e-6, "a second copy does not hold it");
        tower->instances[0]->set_rotation(Vec3d(M_PI / 2, 0, 0));
        expect(StabilityAnalyzer::analyze_instance(tower->instances[0]).tip_over_risk < 0.1, "lying down it is stable");
    }
}

// ---- settings -------------------------------------------------------------------------------------

static DynamicPrintConfig full_config()
{
    DynamicPrintConfig c;
    c.apply(FullPrintConfig::defaults());
    c.set_key_value("outer_wall_speed", new ConfigOptionFloat(200));
    c.set_key_value("initial_layer_speed", new ConfigOptionFloat(50));
    c.set_key_value("brim_width", new ConfigOptionFloat(5));
    c.set_key_value("filament_type", new ConfigOptionStrings({ "PLA" }));
    c.set_deserialize_strict("brim_type", "auto_brim");
    c.set_deserialize_strict("curr_bed_type", "High Temp Plate");
    c.set_key_value("hot_plate_temp", new ConfigOptionInts({ 55 }));
    c.set_key_value("hot_plate_temp_initial_layer", new ConfigOptionInts({ 55 }));
    c.set_key_value("retraction_length", new ConfigOptionFloats({ 0.8 }));
    c.set_deserialize_strict("filament_retraction_length", "nil");
    return c;
}

static const SettingChange* find_change(const std::vector<SettingChange>& v, const std::string& key)
{
    for (const SettingChange& c : v)
        if (c.key == key)
            return &c;
    return nullptr;
}

static void test_settings()
{
    {
        const DynamicPrintConfig a = full_config();
        DynamicPrintConfig b = a;
        b.set_deserialize_strict("brim_type", "outer_only");
        b.set_deserialize_strict("ironing_type", "top");
        const auto diff = ConfigSnapshot::diff(a, b);
        const SettingChange* brim = find_change(diff, "brim_type");
        expect(diff.size() == 2 && brim && brim->old_value == "auto_brim" && brim->new_value == "outer_only", "diff of enums has both values");
        DynamicPrintConfig c = a;
        for (const SettingChange& d : diff)
            c.set_deserialize_strict(d.key, d.new_value);
        expect(ConfigSnapshot::diff(b, c).empty(), "a diff can be applied");
        expect(ConfigSnapshot::diff(a, a).empty(), "no diff with itself");
        for (const SettingChange& lost : ConfigSnapshot::diff(b, ConfigSnapshot::from_json(ConfigSnapshot::to_json(b))))
            expect(lost.key == "silent_mode" /* ignored when read */, "snapshot round trip: " + lost.key + " '" + lost.old_value + "' '" + lost.new_value + "'");
        expect(ConfigSnapshot::from_json("{\"brim_type\":\"no such brim\",\"brim_width\":\"7\"}").opt_float("brim_width") == 7, "one bad value does not lose the rest");
    }
    {
        // "+5" on lists, percents and unset values.
        DynamicPrintConfig c = full_config();
        c.set_key_value("nozzle_temperature", new ConfigOptionInts({ 220, 250 }));
        FailureDiagnosis d;
        d.category = FailureCategory::Temperature;
        d.recommended_fixes = { { "nozzle_temperature", "", "+5", "" }, { "bed_temperature", "", "+5", "" }, { "retraction_length", "", "+0.5", "" } };
        const AutoSettingsResult r = SettingsOptimizer::optimize_from_diagnosis(c, d);
        expect(r.config_delta.opt_serialize("nozzle_temperature") == "225,255", "+5 is added to every nozzle temperature");
        expect(r.config_delta.opt_serialize("hot_plate_temp") == "60", "bed temperature goes to the plate in use");
        expect(r.config_delta.opt_serialize("cool_plate_temp") == c.opt_serialize("cool_plate_temp"), "other plates stay");
        expect(r.config_delta.opt_serialize("filament_retraction_length") == "1.3", "retraction starts from the printer's value");
        expect(r.config_delta.opt_serialize("retraction_length") == "0.8", "the printer preset stays");

        DynamicPrintConfig p = c;
        p.set_key_value("sparse_infill_density", new ConfigOptionPercent(15));
        expect(config_shift(p, "sparse_infill_density", 5, 0, 100) && p.opt_serialize("sparse_infill_density") == "20%", "percent stays a percent");
        p.set_key_value("hot_plate_temp", new ConfigOptionInts({ 0, 60 }));
        config_shift(p, "hot_plate_temp", 5, 0, 120);
        expect(p.opt_serialize("hot_plate_temp") == "0,65", "0 = plate not supported");
        p.set_key_value("outer_wall_speed", new ConfigOptionFloat(10));
        expect(!config_shift(p, "outer_wall_speed", -5, 20, 300), "a value below the limit is not raised by a slow-down");
    }
    {
        // Fixes never undo a more careful value.
        DynamicPrintConfig c = full_config();
        FailureDiagnosis d;
        d.category = FailureCategory::Adhesion;
        BambuErrorCatalog::apply_category_fixes(d);
        AutoSettingsResult r = SettingsOptimizer::optimize_from_diagnosis(c, d);
        expect(r.config_delta.opt_float("initial_layer_speed") == 30, "loose first layer: 50 -> 30");
        expect(r.config_delta.opt_serialize("brim_type") == "outer_only", "loose first layer: brim");
        c.set_key_value("initial_layer_speed", new ConfigOptionFloat(20));
        c.set_key_value("brim_width", new ConfigOptionFloat(8));
        r = SettingsOptimizer::optimize_from_diagnosis(c, d);
        expect(r.config_delta.opt_float("initial_layer_speed") == 20 && r.config_delta.opt_float("brim_width") == 8, "a slower speed and a wider brim stay");
    }
    {
        // Safe mode.
        SafeModeGuard::set_enabled(true);
        const DynamicPrintConfig a = full_config();
        DynamicPrintConfig b = a;
        b.set_key_value("outer_wall_speed", new ConfigOptionFloat(35));
        b.set_key_value("initial_layer_speed", new ConfigOptionFloat(20));
        expect(!SafeModeGuard::apply(a, b).had_blocks, "safe mode: slowing down is allowed");
        const SafeModeResult up = SafeModeGuard::apply(b, a);
        expect(up.blocked_changes.size() == 2 && up.config.opt_float("outer_wall_speed") == 35, "safe mode: speeding up a lot is not");
        b.set_key_value("outer_wall_speed", new ConfigOptionFloat(0));
        expect(SafeModeGuard::apply(a, b).had_blocks, "safe mode: 0 is not slow");
        b = a;
        b.set_key_value("fan_max_speed", new ConfigOptionFloats({ 0 }));
        DynamicPrintConfig fan = a;
        fan.set_key_value("fan_max_speed", new ConfigOptionFloats({ 100 }));
        expect(SafeModeGuard::apply(fan, b).had_blocks, "safe mode: the fan is not motion");
        b = a;
        b.set_key_value("nozzle_temperature", new ConfigOptionInts({ 200, 300 }));
        DynamicPrintConfig two = a;
        two.set_key_value("nozzle_temperature", new ConfigOptionInts({ 200, 220 }));
        expect(SafeModeGuard::apply(two, b).had_blocks, "safe mode: looks at every filament");
        SafeModeGuard::set_enabled(false);
        expect(!SafeModeGuard::apply(b, a).had_blocks, "safe mode off");
        SafeModeGuard::set_enabled(true);
    }
    {
        // Filament values go back into the right preset.
        DynamicPrintConfig before, after, preset;
        before.set_key_value("hot_plate_temp", new ConfigOptionInts({ 55, 70, 90 }));
        after.set_key_value("hot_plate_temp", new ConfigOptionInts({ 58, 73, 93 }));
        preset.set_key_value("hot_plate_temp", new ConfigOptionInts({ 70 }));
        expect(config_set_filament_option(preset, before, after, "hot_plate_temp", 1, 3) && preset.opt_serialize("hot_plate_temp") == "73", "second of three filaments");
        preset.set_key_value("hot_plate_temp", new ConfigOptionInts({ 70, 75 })); // two nozzle variants, one in use
        expect(config_set_filament_option(preset, before, after, "hot_plate_temp", 1, 3) && preset.opt_serialize("hot_plate_temp") == "73,75", "only the variant in use changes");
        expect(!config_set_filament_option(preset, before, before, "hot_plate_temp", 1, 3), "nothing to change");
    }
}

static void test_suggestions()
{
    Model cube;
    add_object(cube, make_cube(20, 20, 20));
    const DynamicPrintConfig base = full_config();
    expect(AutoSettingsEngine::suggest_settings(cube, base).changes.empty() ||
           !find_change(AutoSettingsEngine::suggest_settings(cube, base).changes, "enable_support"), "cube: no supports suggested");
    const auto cube_result = AutoSettingsEngine::suggest_settings(cube, base);
    expect(cube_result.config_delta.opt_float("outer_wall_speed") == 200 && cube_result.config_delta.opt_serialize("brim_type") == "auto_brim", "cube: speed and brim stay");

    // Supports: not for the Benchy, but for the arms of a figure.
    Model benchy;
    expect(load_drc((resources_dir() + "/handy_models/3DBenchy.drc").c_str(), &benchy), "load the Benchy");
    benchy.objects.front()->add_instance();
    benchy.objects.front()->ensure_on_bed();
    expect(!AutoSettingsEngine::suggest_settings(benchy, base).config_delta.opt_bool("enable_support"), "Benchy: no supports");
    for (double arm : { 15., 25. }) {
        Model figure;
        add_figure(figure, arm);
        expect(AutoSettingsEngine::suggest_settings(figure, base).config_delta.opt_bool("enable_support"),
               "figure with outstretched arms: supports, " + std::to_string(int(arm)) + " mm");
    }

    // The bed is raised for the ABS filaments of a project only.
    Model tall_part;
    add_object(tall_part, make_cube(60, 60, 90));
    DynamicPrintConfig mix = base;
    mix.set_key_value("filament_type", new ConfigOptionStrings({ "ABS", "PLA" }));
    mix.set_key_value("hot_plate_temp", new ConfigOptionInts({ 90, 55 }));
    for (bool safe : { true, false }) {
        SafeModeGuard::set_enabled(safe);
        expect(AutoSettingsEngine::suggest_settings(tall_part, mix).config_delta.opt_serialize("hot_plate_temp") == "100,55",
               std::string("ABS next to PLA: only the ABS bed is raised, safe mode ") + (safe ? "on" : "off"));
    }
    SafeModeGuard::set_enabled(true);

    // What was learned is applied once per lesson, not once per run.
    auto& store = PrinterLearningStore::instance();
    // The user accepts the suggestions and keeps them in the preset.
    const auto accept = [&store](DynamicPrintConfig& config, const AutoSettingsResult& result) {
        std::vector<std::string> keys;
        for (const SettingChange& c : result.changes)
            keys.push_back(c.key);
        store.record_applied_values("p", config, result.config_delta, keys);
        config = result.config_delta;
    };
    store.clear_all_data();
    store.record_failure("p", FailureCategory::Adhesion, base, true, "job1");
    DynamicPrintConfig now = base;
    for (int run = 0; run < 3; ++run) {
        const auto profile = store.get_profile("p");
        const auto r = AutoSettingsEngine::suggest_settings(cube, now, &profile);
        expect(r.config_delta.opt_float("initial_layer_speed") == 45, "one adhesion report: 50 -> 45, run " + std::to_string(run));
        expect(r.config_delta.opt_serialize("hot_plate_temp") == "58", "one adhesion report: bed +3, run " + std::to_string(run));
        expect((run == 0) == !r.changes.empty(), "only the first run changes something, run " + std::to_string(run));
        accept(now, r);
    }
    store.record_failure("p", FailureCategory::Adhesion, base, true, "job2");
    auto profile = store.get_profile("p");
    auto r = AutoSettingsEngine::suggest_settings(cube, now, &profile);
    expect(r.config_delta.opt_float("initial_layer_speed") == 40, "a second report adds one more step");
    expect(r.config_delta.opt_serialize("brim_type") == "outer_only", "two reports: brim");
    const SettingChange* speed = find_change(r.changes, "initial_layer_speed");
    expect(speed && speed->old_value == "45" && speed->new_value == "40", "the review shows what the user has now");

    store.record_diagnosis_feedback("p", FailureCategory::Adhesion, "not_helpful");
    profile = store.get_profile("p");
    expect(AutoSettingsEngine::suggest_settings(cube, base, &profile).changes.empty(), "\"not helpful\" turns the lesson off");
    store.resume_category("p", FailureCategory::Adhesion);
    profile = store.get_profile("p");
    expect(!AutoSettingsEngine::suggest_settings(cube, base, &profile).changes.empty(), "and it can be turned on again");

    // TPU slow-down is not overwritten with a faster learned value.
    store.clear_all_data();
    store.record_failure("p", FailureCategory::Mechanical, base, true, "job3");
    DynamicPrintConfig tpu = base;
    tpu.set_key_value("filament_type", new ConfigOptionStrings({ "TPU" }));
    profile = store.get_profile("p");
    expect(AutoSettingsEngine::suggest_settings(cube, tpu, &profile).config_delta.opt_float("outer_wall_speed") == 30, "TPU 35 minus the learned 5");

    // Geometry rules do not add up over runs, either.
    store.clear_all_data();
    Model table;
    add_object(table, make_t());
    now = base;
    for (int run = 0; run < 3; ++run) {
        profile = store.get_profile("p");
        r = AutoSettingsEngine::suggest_settings(table, now, &profile);
        expect(r.config_delta.opt_float("outer_wall_speed") == 185, "overhang slow-down once, run " + std::to_string(run));
        expect(r.config_delta.opt_bool("enable_support"), "overhang: supports");
        accept(now, r);
    }

    // Nor when the user goes back and forth between two filament presets and two process presets.
    store.clear_all_data();
    store.record_failure("p", FailureCategory::Adhesion, base, true, "job4");
    DynamicPrintConfig pla = base, petg = base;
    pla.set_key_value("fan_max_speed", new ConfigOptionFloats({ 60 }));
    petg.set_key_value("fan_max_speed", new ConfigOptionFloats({ 80 }));
    petg.set_key_value("hot_plate_temp", new ConfigOptionInts({ 70 }));
    petg.set_key_value("outer_wall_speed", new ConfigOptionFloat(120));
    for (int run = 0; run < 4; ++run)
        for (DynamicPrintConfig* c : { &pla, &petg }) {
            profile = store.get_profile("p");
            accept(*c, AutoSettingsEngine::suggest_settings(table, *c, &profile));
            const bool        first = c == &pla;
            const std::string round = std::string(first ? "PLA" : "PETG") + ", round " + std::to_string(run);
            expect(c->opt_serialize("hot_plate_temp") == (first ? "58" : "73"), "two presets: bed +3 once, " + round);
            expect(c->opt_float("outer_wall_speed") == (first ? 185 : 105), "two presets: wall slow-down once, " + round);
            expect(c->opt_serialize("fan_max_speed") == (first ? "75" : "95"), "two presets: fan +15 once, " + round);
        }

    // Each filament of a project counts on its own.
    profile = store.get_profile("p");
    DynamicPrintConfig mixed = base;
    mixed.set_key_value("fan_max_speed", new ConfigOptionFloats({ 75, 50 }));
    mixed.set_key_value("hot_plate_temp", new ConfigOptionInts({ 58, 58 }));
    r = AutoSettingsEngine::suggest_settings(table, mixed, &profile);
    expect(r.config_delta.opt_serialize("hot_plate_temp") == "58,58", "a second filament with the same preset: nothing is added again");
    expect(r.config_delta.opt_serialize("fan_max_speed") == "75,65", "only the filament without the extra fan gets it");
    mixed.set_key_value("hot_plate_temp", new ConfigOptionInts({ 58, 80 }));
    r = AutoSettingsEngine::suggest_settings(table, mixed, &profile);
    expect(r.config_delta.opt_serialize("hot_plate_temp") == "58,83", "only the filament without the lesson gets it");
    // Only the filament that is open for editing is written; the other one still gets its step later.
    DynamicPrintConfig half = mixed;
    half.set_key_value("hot_plate_temp", new ConfigOptionInts({ 61, 80 }));
    store.record_applied_values("p", mixed, half, { "hot_plate_temp" });
    profile = store.get_profile("p");
    expect(AutoSettingsEngine::suggest_settings(table, half, &profile).config_delta.opt_serialize("hot_plate_temp") == "61,83",
           "an entry that was not written is not remembered");

    // The support angle is only ever raised: a larger angle means more support.
    SliceAnalysis slice;
    slice.valid = true;
    slice.overhang_area_ratio = 0.3f;
    for (int angle : { 0, 20, 60 }) {
        DynamicPrintConfig c = base;
        c.set_key_value("support_threshold_angle", new ConfigOptionInt(angle));
        const int got = AutoSettingsEngine::suggest_settings(cube, c, nullptr, &slice).config_delta.opt_int("support_threshold_angle");
        expect(got == (angle == 20 ? 40 : angle), "support angle " + std::to_string(angle));
    }

    // Filament mismatch: only against what the printer has loaded.
    ModelAnalysis tall;
    tall.height_mm = 200;
    tall.suggested_material = "PLA";
    ReadinessReport ready = PrintReadinessEngine::evaluate(tall, base, {}, {}, nullptr, 0);
    expect(!ready.filament_mismatch, "a tall PLA part is no mismatch");
    tall.loaded_material = "PETG";
    ready = PrintReadinessEngine::evaluate(tall, base, {}, {}, nullptr, 0);
    expect(ready.filament_mismatch && ready.suggested_filament_hint == "PETG", "PLA preset with PETG loaded is one");

    // Batch summary names the plate with the most changes.
    const PlateBatchSummary batch = PlateBatchPlanner::analyze_all_plates(2, [&](int i) {
        PlateWorkflowInput in;
        in.objects = i == 0 ? cube.objects : table.objects;
        in.base_config = base;
        in.printer_id = "p";
        in.plate_index = i;
        return in;
    });
    expect(batch.best_plate_index == 1, "most changes: second plate");

    // A plan made for other settings is not reused.
    PlateContext ctx;
    ctx.has_model = true;
    ctx.base_config = ctx.proposed_config = base;
    PrintGoalSession& session = PrintGoalSession::instance();
    PrintPlanner::replan(ctx, session);
    expect(!session.needs_replan(ctx), "same plate, same settings: plan is current");
    ctx.base_config.set_key_value("layer_height", new ConfigOptionFloat(0.28));
    expect(session.needs_replan(ctx), "other settings: plan again");
    PrintPlanner::replan(ctx, session);
    ctx.plate_index = 1;
    expect(session.needs_replan(ctx), "other plate: plan again");
    session.clear();
}

// ---- learning, codes, files -----------------------------------------------------------------------

static void test_learning()
{
    auto& store = PrinterLearningStore::instance();
    store.clear_all_data();
    for (int i = 0; i < 9; ++i)
        store.record_success("p", "ok" + std::to_string(i));
    store.record_failure("p", FailureCategory::Unknown, {}, true, "bad");
    // The printer already counted the failure; the user says what it was, twice.
    expect(store.record_print_feedback("p", "first_layer_lifted", {}) && store.record_print_feedback("p", "first_layer_lifted", {}), "known issue");
    PrinterLearningProfile p = store.get_profile("p");
    expect(p.total_prints == 10 && p.successful_prints == 9 && p.failed_prints == 1, "9 of 10 stay 9 of 10");
    expect(p.failures_by_category["adhesion"] == 1 && !p.failures_by_category.count("unknown"), "the user's word replaces \"unknown\"");
    expect(p.setting_adjustments["initial_layer_speed"] == -5.f, "one print, one lesson");
    expect(!store.record_print_feedback("p", "nonsense", {}), "unknown issue id");

    // A success the user corrects.
    store.record_success("p", "ok10");
    store.record_print_feedback("p", "stringing", {}, "ok10");
    store.record_print_feedback("p", "stringing", {});
    p = store.get_profile("p");
    expect(p.total_prints == 11 && p.successful_prints == 9 && p.failed_prints == 2, "corrected success counts once");
    expect_near(p.setting_adjustments["retraction_length"], 0.5, 1e-6, "one retraction step");
    // An answer about an older print leaves the counters alone.
    store.record_success("p", "ok11");
    store.record_print_feedback("p", "warping", {}, "ok10");
    p = store.get_profile("p");
    expect(p.successful_prints == 10 && p.failed_prints == 2, "late answer does not touch the newest print");

    // Without any report from the printer the user's answer is the record.
    store.record_print_feedback("local", "warping", {});
    store.record_print_feedback("local", "warping", {});
    p = store.get_profile("local");
    expect(p.total_prints == 1 && p.failed_prints == 1 && p.successful_prints == 0 && p.failures_by_category["adhesion"] == 1, "report without a printer");

    // Lessons wait when automatic learning is off.
    store.set_auto_apply(false);
    store.record_success("q", "a");
    store.record_print_feedback("q", "stringing", {});
    p = store.get_profile("q");
    expect(p.pending_learning.size() == 1 && !p.setting_adjustments.count("retraction_length"), "waiting for approval");
    store.approve_pending_learning("q", p.pending_learning.front().item_id);
    p = store.get_profile("q");
    expect(p.pending_learning.empty() && p.setting_adjustments["retraction_length"] == 0.5f, "approved");
    store.set_auto_apply(true);

    // Faults of the printer and the AMS teach nothing.
    store.record_failure("r", FailureCategory::FilamentFeed, {}, true, "x");
    store.record_failure("r", FailureCategory::Hardware, {}, true, "y");
    expect(store.get_profile("r").setting_adjustments.empty(), "no lesson from hardware and feeding faults");

    // Everything survives a restart.
    store.load();
    p = store.get_profile("p");
    expect(p.total_prints == 12 && p.last_job_key == "ok11", "profile is read back");
    store.record_print_feedback("local", "warping", {});
    expect(store.get_profile("local").failed_prints == 1, "the same report after a restart counts once");
}

static void test_catalog()
{
    auto diagnose = [](int print_error, std::vector<std::string> hms = {}, int mc = 0) {
        return BambuErrorCatalog::diagnose(mc, print_error, hms);
    };
    expect(BambuErrorCatalog::is_cancel_code(50348044) && BambuErrorCatalog::is_cancel_code(0x0500400E), "cancel codes");
    expect(!BambuErrorCatalog::is_cancel_code(0) && !BambuErrorCatalog::is_cancel_code(0x03004000), "not cancel codes");
    expect(diagnose(0x0300400C).category == FailureCategory::UserCancelled && diagnose(0x0500400E).category == FailureCategory::UserCancelled, "cancelled jobs");
    expect(diagnose(0x03004000).category == FailureCategory::Hardware, "Z homing");
    expect(diagnose(0x03004011).category == FailureCategory::Hardware, "flow calibration");
    expect(diagnose(0x07008011).category == FailureCategory::FilamentFeed, "spool empty");
    expect(diagnose(0x03008003).category == FailureCategory::Adhesion, "spaghetti");
    expect(diagnose(0x05004003).category == FailureCategory::Gcode, "file not readable");
    expect(diagnose(0, {}, 0x03004000).category == FailureCategory::Hardware, "the mc code is used when there is no print error");
    const FailureDiagnosis other = diagnose(0x07FF1234);
    expect(other.category == FailureCategory::FilamentFeed && other.confidence < 0.7f && other.title.find("07FF-1234") != std::string::npos, "unlisted AMS code");
    expect(diagnose(0x05001234).category == FailureCategory::Unknown, "unlisted code of the main board");

    expect(diagnose(0, { "0700200000020001" }).category == FailureCategory::FilamentFeed, "HMS of the AMS");
    expect(diagnose(0, { "1200200000020001" }).category == FailureCategory::FilamentFeed, "HMS of the AMS lite");
    expect(diagnose(0, { "0500030007000001" }).category == FailureCategory::Unknown, "a prefix only counts at the beginning");

    PrintFailureRecord record;
    record.mc_print_percent = 5;
    const FailureDiagnosis guess = FailureAnalyzer::analyze_record(record);
    expect(guess.category == FailureCategory::Adhesion && guess.confidence < 0.7f, "early stop without a code is a guess");
    record.print_error = 0x05001234;
    expect(FailureAnalyzer::analyze_record(record).category == FailureCategory::Unknown, "a code is never guessed over");

    std::string error;
    expect(append_user_mc_error(0x05001234, "adhesion", "Mine", "My text", &error), "add a code " + error);
    expect(diagnose(0x05001234).title == "Mine" && diagnose(0x05001234).category == FailureCategory::Adhesion, "own code is used");
}

static void write_file(const fs::path& p, const std::string& text)
{
    fs::create_directories(p.parent_path());
    boost::nowide::ofstream(p.string()) << text;
}

static std::string read_file(const fs::path& p)
{
    boost::nowide::ifstream f(p.string());
    return std::string(std::istreambuf_iterator<char>(f), {});
}

static void test_storage(const fs::path& tmp)
{
    const fs::path data = smart_print_data_dir();
    auto& db    = FailureDatabase::instance();
    auto& store = PrinterLearningStore::instance();
    auto& stack = ConfigVersionStack::instance();

    expect(atomic_write_text_file((tmp / "f.txt").string(), "one") && atomic_write_text_file((tmp / "f.txt").string(), "two"), "write twice");
    expect(read_file(tmp / "f.txt") == "two" && !fs::exists(tmp / "f.txt.tmp"), "second version, no leftovers");
    expect(!atomic_write_text_file((tmp / "no such folder" / "f.txt").string(), "x"), "failure is reported");

    // Backup, new records, merge.
    db.clear_all_data();
    store.clear_all_data();
    PrintFailureRecord record;
    record.record_id = "old";
    record.printer_id = "p";
    record.timestamp_utc_ms = 1000;
    db.append(record);
    db.append_success("p", "a.3mf", {});
    store.record_success("p", "1");
    store.record_success("other", "1");
    const auto backup = export_backup_folder(tmp.string());
    expect(backup.ok, "export " + backup.error);

    store.clear_all_data();
    store.record_failure("p", FailureCategory::Filament, {}, true, "2");
    record.record_id = "new";
    record.timestamp_utc_ms = 2000;
    db.append(record);
    db.append_success("p", "b.3mf", {});
    auto merged = import_backup_folder(backup.path, true);
    expect(merged.ok, "merge " + merged.error);
    expect(db.all_records().size() == 2 && db.all_records().front().record_id == "old", "merge keeps the new failure and does not double the old one");
    expect(db.count_all_successes() == 2, "merge keeps the new success and does not double the old one");
    expect(store.get_profile("p").failed_prints == 1 && store.get_profile("p").successful_prints == 0, "merge keeps the profile that is here");
    expect(store.get_profile("other").successful_prints == 1, "merge adds a printer that is not");

    // Replace; a damaged backup changes nothing.
    write_file(tmp / "bad" / "history.json", "{ damaged");
    expect(!import_backup_folder((tmp / "bad").string(), false).ok && db.all_records().size() == 2, "damaged backup is refused");
    write_file(tmp / "unrelated" / "notes.txt", "hello");
    expect(!import_backup_folder((tmp / "unrelated").string(), true).ok && !fs::exists(data / "notes.txt"), "unrelated folder is refused");
    expect(!import_backup_folder(data.string(), false).ok && db.all_records().size() == 2, "the data folder itself is refused");
    expect(import_backup_folder(backup.path, false).ok && db.all_records().size() == 1 && store.get_profile("p").successful_prints == 1, "replace");

    // Undo list.
    stack.clear();
    stack.push("t", "p", 0, std::vector<ConfigVersionChange>{});
    expect(stack.size() == 0, "nothing changed, nothing to undo");
    ConfigVersionChange change;
    change.key = "brim_type";
    change.scope = "print";
    change.preset = "0.20mm";
    change.old_value = "auto_brim";
    stack.push("t", "p", 2, { change });
    DynamicPrintConfig whole;
    whole.set_key_value("wall_loops", new ConfigOptionInt(2));
    stack.push("assistant", "local", 0, whole);
    stack.load();
    ConfigVersionEntry entry;
    expect(stack.size() == 2 && stack.pop(&entry) && entry.changes.empty() && entry.config.opt_int("wall_loops") == 2, "whole config entry");
    expect(stack.pop(&entry) && entry.plate_index == 2 && entry.changes.size() == 1 && entry.changes[0].preset == "0.20mm"
           && entry.changes[0].old_value == "auto_brim" && entry.changes[0].was_set, "entry with single settings");

    // Delete everything.
    write_file(data / "failure_logs" / "1" / "printer_status.json", "{\"dev_ip\":\"10.0.0.2\"}");
    write_file(data / "history.json.corrupt", "x");
    write_file(data / SMART_PRINT_MIGRATED_MARKER, "1");
    std::string error;
    expect(delete_all_smart_print_data(&error), "delete " + error);
    int left = 0;
    for (fs::directory_iterator it(data), end; it != end; ++it)
        left += it->path().filename() != SMART_PRINT_MIGRATED_MARKER;
    expect(left == 0 && fs::exists(data / SMART_PRINT_MIGRATED_MARKER), "nothing private is left");
    expect(db.all_records().empty() && store.profile_count() == 0 && stack.size() == 0, "nothing is left in memory");

    // Data of an older version: only what is missing, once, and never the folder onto itself.
    const fs::path old = tmp / "apps" / "orca-slicer" / "bambu_smart_print", target = tmp / "apps" / "verslicer" / "bambu_smart_print";
    write_file(old / "history.json", "old history");
    write_file(old / "learning.json", "old learning");
    write_file(old / "failure_logs" / "1" / "manifest.json", "log");
    write_file(target / "history.json", "new history");
    migrate_legacy_smart_print_data((tmp / "apps").string(), target.string());
    expect(read_file(target / "history.json") == "new history" && read_file(target / "learning.json") == "old learning"
           && read_file(target / "failure_logs" / "1" / "manifest.json") == "log", "migration fills the gaps");
    fs::remove(target / "learning.json");
    migrate_legacy_smart_print_data((tmp / "apps").string(), target.string());
    expect(!fs::exists(target / "learning.json"), "deleted data does not come back");
    const fs::path same = tmp / "same" / "BambuStudio" / "bambu_smart_print";
    write_file(same / "history.json", "keep");
    fs::create_directory_symlink(tmp / "same" / "BambuStudio", tmp / "same" / "verslicer");
    migrate_legacy_smart_print_data((tmp / "same").string(), (tmp / "same" / "verslicer" / "bambu_smart_print").string());
    expect(read_file(same / "history.json") == "keep", "one folder under two names");
}

int main(int argc, char** argv)
{
    // The shipped error catalog and rules.
    set_resources_dir(argc > 1 ? argv[1] : SMART_PRINT_TEST_RESOURCES);
    const fs::path tmp = fs::temp_directory_path() / fs::unique_path("smart_print_test_%%%%%%%%");
    fs::create_directories(tmp / "app" / "data");
    set_data_dir((tmp / "app" / "data").string());
    set_smart_print_data_dir_override((tmp / "data").string());
    fs::create_directories(tmp / "data");

    try {
        test_geometry();
        test_settings();
        test_suggestions();
        test_learning();
        test_catalog();
        test_storage(tmp);
    } catch (const std::exception& ex) {
        expect(false, std::string("exception: ") + ex.what());
    }
    boost::system::error_code ec;
    fs::remove_all(tmp, ec);

    if (g_failures == 0) {
        std::cout << "smart_print_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "smart_print_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
