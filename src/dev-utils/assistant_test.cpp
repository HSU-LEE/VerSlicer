#include "../slic3r/GUI/Assistant/AssistantActionRegistry.hpp"
#include "../slic3r/GUI/Assistant/AssistantConfigApply.hpp"
#include "../slic3r/GUI/Assistant/AssistantToolGateway.hpp"
#include "../slic3r/GUI/Assistant/AssistantTransformMath.hpp"
#include "libslic3r/PrintConfig.hpp"
#include "../slic3r/GUI/Assistant/AssistantConfig.hpp"
#include "../slic3r/GUI/Assistant/AssistantIntentContext.hpp"
#include "../slic3r/GUI/Assistant/AssistantModelPick.hpp"
#include "../slic3r/GUI/Assistant/AssistantPresetPick.hpp"
#include "../slic3r/GUI/Assistant/AssistantPurposeProfiles.hpp"
#include "../slic3r/GUI/Assistant/AssistantWeakSpots.hpp"
#include "../slic3r/GUI/Assistant/AssistantLearningSummary.hpp"
#include "libslic3r/BambuSmartPrint/PrintFeedback.hpp"
#include "../slic3r/GUI/Assistant/AssistantModeJudge.hpp"
#include "../slic3r/GUI/Assistant/AssistantSettingRegistry.hpp"
#include "../slic3r/GUI/Assistant/AssistantSettingCatalogBuilder.hpp"

#include <nlohmann/json.hpp>

#include <cmath>
#include <cstdlib>
#include <iostream>
#include <string>
#include <vector>

using namespace Slic3r::GUI;

static int g_failures = 0;

static void expect_true(bool cond, const char* label)
{
    if (!cond) {
        std::cerr << "FAIL: " << label << '\n';
        ++g_failures;
    }
}

static void expect_eq(const std::string& got, const std::string& want, const char* label)
{
    if (got != want) {
        std::cerr << "FAIL: " << label << " got='" << got << "' want='" << want << "'\n";
        ++g_failures;
    }
}

int main()
{
    setenv("OLLAMA_AUTO_CATALOG", "1", 1);

    expect_true(AssistantSettingRegistry::is_allowed_key("brim_width"), "allowed brim_width");
    expect_true(AssistantSettingRegistry::is_allowed_key("enable_support"), "allowed enable_support");
    expect_true(!AssistantSettingRegistry::is_allowed_key("machine_start_gcode"), "block tier3 gcode");
    expect_true(AssistantSettingRegistry::is_allowed_key("brim_width", "print"), "brim_width print scope");
    expect_true(!AssistantSettingRegistry::is_allowed_key("brim_width", "filament"), "brim_width not filament");
    expect_true(AssistantSettingRegistry::is_allowed_key("filament_retraction_length", "filament"), "retraction filament");
    expect_true(!AssistantSettingRegistry::is_allowed_key("filament_retraction_length", "print"), "retraction not print");
    expect_eq(AssistantConfigApply::normalize_key(" Retraction_Length "), "filament_retraction_length",
              "retraction goes to the preset that takes effect");
    expect_eq(AssistantConfigApply::normalize_key("retraction_speed"), "filament_retraction_speed", "retraction speed too");
    expect_eq(AssistantSettingRegistry::scope_for_key("layer_height"), "print", "scope print");
    expect_eq(AssistantSettingRegistry::scope_for_key("nozzle_temperature"), "filament", "scope filament");
    expect_eq(AssistantSettingRegistry::scope_for_key("nozzle_diameter"), "printer", "scope printer");
    expect_eq(AssistantSettingRegistry::scope_for_key("no_such_key"), "", "no scope");
    expect_true(AssistantSettingRegistry::is_virtual_key("enable_brim"), "enable_brim virtual");
    expect_true(AssistantSettingCatalogBuilder::all().size() >= 80, "auto catalog size");

    // Purpose profiles: every key must pass the same checks set_config does,
    // or the review dialog would silently drop part of the profile.
    expect_true(AssistantPurposeProfiles::all().size() >= 6, "purpose profiles present");
    for (const auto& p : AssistantPurposeProfiles::all()) {
        for (auto it = p.options.begin(); it != p.options.end(); ++it) {
            const std::string label = "purpose " + p.id + " key " + it.key();
            expect_true(AssistantSettingRegistry::is_allowed_key(it.key(), "print"), (label + " allowed").c_str());
            expect_true(!AssistantSettingCatalogBuilder::is_restricted_key(it.key()), (label + " not restricted").c_str());
        }
        const auto action = AssistantPurposeProfiles::to_set_config(p.id);
        expect_true(action && (*action)["type"] == "set_config" && (*action)["preset"] == "print",
                    ("purpose " + p.id + " -> set_config").c_str());
    }
    expect_true(AssistantPurposeProfiles::find(" Functional ").has_value(), "purpose lookup trims and lowercases");
    expect_true(!AssistantPurposeProfiles::to_set_config("spaceship").has_value(), "unknown purpose rejected");

    // Weak spots: plain findings, worst first, each with a tool the model can call.
    {
        Slic3r::BambuSmartPrint::ModelAnalysis a;
        a.overhang_face_ratio       = 0.4;
        a.first_layer_contact_ratio = 0.2;
        a.thin_feature_risk         = true;
        const auto spots = AssistantWeakSpots::describe(a);
        expect_true(spots.size() == 3, "weak spots: overhang, small base, thin parts");
        expect_true(spots.size() >= 1 && spots[0]["severity"] == "high", "weak spots sorted worst first");
        for (const auto& s : spots)
            expect_true(s.contains("fix_tool") && s["fix_tool"].contains("tool"), "weak spot has a fix tool");
        Slic3r::BambuSmartPrint::ModelAnalysis fine;
        expect_true(AssistantWeakSpots::describe(fine).empty(), "no weak spots on a plain model");
        fine.fits_bed = false; fine.bed_scale_factor = 0.5;
        const auto big = AssistantWeakSpots::describe(fine);
        expect_true(big.size() == 1 && big[0]["id"] == "too_big", "too big reported");
    }

    // Learning summary in plain words.
    {
        Slic3r::BambuSmartPrint::PrinterLearningProfile p;
        expect_true(AssistantLearningSummary::describe(p)["empty"].get<bool>(), "empty learning");
        p.total_prints = 10; p.successful_prints = 7; p.failed_prints = 3;
        p.failures_by_category["adhesion"] = 2; p.failures_by_category["filament"] = 1;
        p.setting_adjustments["bed_temperature"] = 3.f;
        p.setting_adjustments["initial_layer_speed"] = -5.f;
        const auto s = AssistantLearningSummary::describe(p);
        expect_true(s["success_rate"].get<long>() == 70, "learning success rate");
        expect_true(s["facts"].size() >= 2, "learning facts");
        expect_true(s["facts"][1].get<std::string>().find("first layer") != std::string::npos, "top cause is adhesion");
        expect_true(s["adjustments"].size() == 2, "learning adjustments listed");
        expect_eq(s["adjustments"][0]["change"].get<std::string>(), "+3 °C", "bed temp change text");
        expect_true(s["adjustments"][1]["because"].get<std::string>().find("2 time") != std::string::npos,
                    "learned first-layer speed says why");
        p.user_feedback["warping"] = 1; p.user_feedback["good"] = 4;
        bool reported = false;
        const auto with_reports = AssistantLearningSummary::describe(p);
        for (const auto& f : with_reports["facts"])
            reported = reported || f.get<std::string>().find("reported 1 problem") != std::string::npos;
        expect_true(reported, "user-reported problems counted");
    }

    // Mode judge: the request picks Question or Apply.
    {
        expect_true(AssistantModeJudge::judge("벽 4개로 해줘", false) == std::optional<bool>(true), "change in question mode -> apply");
        expect_true(AssistantModeJudge::judge("Make this stronger", false) == std::optional<bool>(true), "en change -> apply");
        expect_true(AssistantModeJudge::judge("이거 출력 잘될까", false) == std::optional<bool>(true), "check needs tools -> apply");
        expect_true(AssistantModeJudge::judge("리트랙션이 뭐야?", true) == std::optional<bool>(false), "pure question -> question");
        expect_true(AssistantModeJudge::judge("What is ironing?", true) == std::optional<bool>(false), "en question -> question");
        expect_true(!AssistantModeJudge::judge("리트랙션이 뭐야?", false).has_value(), "question stays question");
        expect_true(!AssistantModeJudge::judge("이거 출력 잘될까", true).has_value(), "check stays apply");
        expect_true(!AssistantModeJudge::judge("왜 실패했는지 보고 고쳐줘", true).has_value(), "explain+fix stays apply");
        expect_true(!AssistantModeJudge::judge("안녕", true).has_value(), "small talk keeps mode");
        // Words inside other words, and questions about how to do something, are not requests.
        for (const char* q : {"What does the infill preset do?", "What is z offset in calibration?",
                              "How do I rotate a model in this app?", "회전은 어떻게 하는 거야?", "온도를 올려야 해?",
                              "Explain the setting \"Seam position\" (seam_position) in plain words: what it does, what happens "
                              "if I raise or lower it, and whether my current value suits the model on the plate."}) {
            expect_true(!AssistantModeJudge::judge(q, false).has_value(), q);
            expect_true(AssistantModeJudge::judge(q, true) == std::optional<bool>(false), q);
        }
        for (const char* c : {"infill 30%", "use tree supports", "brim 8 mm wide", "노즐 온도 220도로", "어떻게 좀 고쳐줘",
                              "Make the walls thicker and explain why", "Nozzle temperature 215"})
            expect_true(AssistantModeJudge::judge(c, false) == std::optional<bool>(true), c);
        for (const char* c : {"출력이 실패했어 왜 그래?", "왜 첫 층 속도가 바뀌었어?", "Make the walls thicker and explain why",
                              "선반 받침대로 쓸 부품이야, 튼튼해야 해"})
            expect_true(!AssistantModeJudge::judge(c, true).has_value(), c);

        // Explain is the user's word that nothing changes: no text overrides it. A change is offered instead.
        for (const char* c : {"rotate it 45 degrees", "make it stronger", "what happens if I make it 20% bigger?", "infill 30%",
                              "벽 4개로 해줘", "어떻게 좀 고쳐줘", "Why did my print fail?", "would lower infill be weaker?",
                              "can lower speed help adhesion?", "Is 215 ok?", "이거 출력 잘될까", "안녕", "What is ironing?"})
            expect_true(!AssistantModeJudge::turn_for(c, false).apply, c);
        for (const char* c : {"rotate it 45 degrees", "make it stronger", "infill 30%", "벽 4개로 해줘", "어떻게 좀 고쳐줘"})
            expect_true(AssistantModeJudge::turn_for(c, false).offer_change, c);
        for (const char* q : {"What is ironing?", "Why did my print fail?", "이거 출력 잘될까", "안녕"})
            expect_true(!AssistantModeJudge::turn_for(q, false).offer_change, q);
        // With Change selected only a pure question is not carried out.
        expect_true(AssistantModeJudge::turn_for("rotate it 45 degrees", true).apply && AssistantModeJudge::turn_for("안녕", true).apply,
                    "Change carries requests out");
        expect_true(!AssistantModeJudge::turn_for("What is ironing?", true).apply, "Change only answers a question");
    }

    // Saved presets: only a name the user could pick in the app is accepted.
    {
        Slic3r::PresetBundle bundle;
        const auto add = [](Slic3r::PresetCollection& presets, const char* name, bool visible = true, bool compatible = true) {
            Slic3r::Preset& p = presets.load_preset(std::string(), name, presets.default_preset().config, false);
            p.is_visible    = visible;
            p.is_compatible = compatible;
        };
        add(bundle.printers, "Bambu Lab P1S 0.4 nozzle");
        add(bundle.printers, "Bambu Lab X1 Carbon 0.4 nozzle");
        add(bundle.printers, "Bambu Lab A1 0.4 nozzle", false);
        add(bundle.filaments, "Generic PLA");
        add(bundle.filaments, "Generic PETG");
        add(bundle.filaments, "Generic TPU", true, false);
        bundle.filaments.find_preset("Generic PETG", false, true)->alias = "PETG Basic";
        bundle.filament_presets = {"Generic PLA"};

        expect_eq(pick_assistant_preset(bundle, "printer", "Bambu Lab P1S 0.4 nozzle").name, "Bambu Lab P1S 0.4 nozzle", "exact name");
        const AssistantPresetPick guess = pick_assistant_preset(bundle, "printer", "Bambu Lab P1S");
        const size_t p1s = guess.error.find("\"Bambu Lab P1S 0.4 nozzle\""), x1c = guess.error.find("\"Bambu Lab X1 Carbon");
        expect_true(guess.name.empty() && p1s != std::string::npos && x1c != std::string::npos && p1s < x1c,
                    "guessed printer name: refused, closest first");
        expect_true(guess.error.find("A1") == std::string::npos, "hidden presets are not named");
        const AssistantPresetPick hidden = pick_assistant_preset(bundle, "printer", "Bambu Lab A1 0.4 nozzle");
        expect_true(hidden.name.empty() && hidden.error.find("hidden") != std::string::npos, "hidden preset refused");
        expect_true(pick_assistant_preset(bundle, "filament", "Generic TPU").name.empty(), "incompatible filament refused");
        expect_true(pick_assistant_preset(bundle, "filament", "Generic ABS").name.empty(), "unknown filament refused");
        expect_eq(pick_assistant_preset(bundle, "filament", "petg basic").name, "Generic PETG", "the name shown in the app");
        expect_true(pick_assistant_preset(bundle, "print", "0.20mm Standard").error.find("no saved print preset") != std::string::npos,
                    "unknown process refused");

        bundle.filament_presets = {"Generic PLA", "Generic PETG"};
        const std::string which = pick_assistant_preset(bundle, "filament", "Generic PETG").error;
        expect_true(which.find("filament_index") != std::string::npos && which.find("1 is \"Generic PETG\"") != std::string::npos,
                    "several filaments: asks which one");
        expect_true(pick_assistant_preset(bundle, "filament", "Generic PETG", 2.0).name.empty(), "no third filament");
        expect_eq(pick_assistant_preset(bundle, "filament", "Generic PETG", 0.0).name, "Generic PETG", "first filament");
        expect_eq(pick_assistant_preset(bundle, "printer", "Bambu Lab P1S 0.4 nozzle").name, "Bambu Lab P1S 0.4 nozzle",
                  "a printer needs no filament_index");
    }

    // Post-print feedback maps to the failure category it teaches.
    {
        using Slic3r::BambuSmartPrint::PrintFeedback;
        using Slic3r::BambuSmartPrint::FailureCategory;
        expect_true(PrintFeedback::find("warping") && PrintFeedback::find("warping")->category == FailureCategory::Adhesion,
                    "warping is adhesion");
        expect_true(PrintFeedback::find("stringing")->category == FailureCategory::Filament, "stringing is filament");
        expect_true(PrintFeedback::find("other")->category == FailureCategory::Unknown, "other changes nothing");
        expect_true(!PrintFeedback::find("good") && !PrintFeedback::find("bogus"), "good/bogus are not issues");
        Slic3r::BambuSmartPrint::PrinterLearningProfile q;
        expect_true(PrintFeedback::reason_for(q, "brim_width").empty(), "no reason without history");
        expect_true(PrintFeedback::reason_for(q, "wall_loops").empty(), "unlearned key has no reason");
        q.failures_by_category["filament"] = 3;
        expect_true(PrintFeedback::reason_for(q, "retraction_length").find("3 time") != std::string::npos, "retraction reason");
    }

    nlohmann::json layer = 0.8;
    expect_true(AssistantSettingRegistry::clamp_json_value("layer_height", layer), "clamp layer_height high");
    expect_true(layer.get<double>() <= 0.6, "layer_height clamped max");

    nlohmann::json density = 120;
    AssistantSettingRegistry::clamp_json_value("sparse_infill_density", density);
    expect_true(density.is_string() && density.get<std::string>().find('%') != std::string::npos,
                "density clamp to percent string");

    nlohmann::json temp = 400;
    AssistantSettingRegistry::clamp_json_value("nozzle_temperature", temp);
    expect_true(temp.is_number_integer() && temp.get<int>() <= 300, "nozzle temp clamped");

    // No upper limit is not a limit of 0; text and lists are limited like numbers.
    for (const char* key : {"infill_wall_overlap", "min_bead_width", "support_interface_bottom_layers", "prime_tower_brim_width"}) {
        nlohmann::json v = 5;
        expect_true(!AssistantSettingRegistry::clamp_json_value(key, v), key);
        expect_true(v == 5 || v == "5%", key);
    }
    {
        nlohmann::json v = "5";
        expect_true(AssistantSettingRegistry::clamp_json_value("layer_height", v) && v == "0.6", "text value clamped");
        v = "215,999,nil";
        expect_true(AssistantSettingRegistry::clamp_json_value("nozzle_temperature", v) && v == "215,300,nil", "list clamped per entry");
        v = 0;
        expect_true(!AssistantSettingRegistry::clamp_json_value("top_shell_layers", v) && v == 0, "no top layers is allowed");
        for (const auto& e : AssistantSettingCatalogBuilder::build_catalog(nullptr, false, 2))
            expect_true(!e.contains("max") || e["max"].is_number(), "catalog limits are numbers");
    }

    // What the model wrote, as config text.
    {
        const auto text = [](const char* key, const nlohmann::json& v) {
            std::string out, error;
            return AssistantConfigApply::value_text(key, v, out, error) ? out : "refused: " + error;
        };
        expect_eq(text("nozzle_temperature", "215,220"), "215,220", "a list stays a list");
        expect_eq(text("nozzle_temperature", nlohmann::json::array({215, 220})), "215,220", "a JSON list");
        expect_true(text("layer_height", "0,2").rfind("refused", 0) == 0, "decimal comma refused, not read as 2");
        expect_true(text("wall_loops", "3,4").rfind("refused", 0) == 0, "a list is refused for one value");
        expect_true(text("nozzle_temperature", "215220").rfind("refused", 0) == 0, "215220 degrees refused");
        expect_true(text("layer_height", "0.2 before").rfind("refused", 0) == 0, "words are not part of a number");
        expect_eq(text("default_acceleration", "10,000"), "10000", "thousands separator");
        expect_eq(text("layer_height", " 0.2 mm"), "0.2", "unit removed");
        expect_eq(text("nozzle_temperature", "215 °C"), "215", "degrees removed");
        expect_eq(text("sparse_infill_density", 30), "30%", "density is a percent");
        expect_eq(text("enable_support", "on"), "1", "on is true");
        expect_eq(text("brim_type", "Outer only"), "outer_only", "brim type words");
        expect_eq(text("sparse_infill_pattern", "tri hexagon"), "tri-hexagon", "pattern words");
        expect_true(text("sparse_infill_pattern", "spaghetti").find("gyroid") != std::string::npos, "bad enum lists the choices");
        expect_eq(text("fan_max_speed", "80%"), "80", "fan percent");
    }

    // Writing to a config: lists, brim, supports.
    {
        using Slic3r::DynamicPrintConfig;
        DynamicPrintConfig base;
        base.apply(Slic3r::FullPrintConfig::defaults());
        const auto apply = [](DynamicPrintConfig& cfg, const char* preset, nlohmann::json options) {
            return AssistantConfigApply::apply(cfg, {{"type", "set_config"}, {"preset", preset}, {"options", std::move(options)}}, true);
        };

        DynamicPrintConfig cfg = base;
        cfg.set_deserialize_strict("nozzle_temperature", "270,270");
        expect_true(apply(cfg, "filament", {{"nozzle_temperature", 215}}).ok, "one value for both nozzle variants");
        expect_eq(cfg.opt_serialize("nozzle_temperature"), "215,215", "the list keeps its length");
        expect_true(AssistantConfigApply::mismatches(cfg, {{"type", "set_config"}, {"preset", "filament"},
                                                           {"options", {{"nozzle_temperature", 215}}}}).empty(), "verified");
        expect_true(!apply(cfg, "filament", {{"nozzle_temperature", "215,220,230"}}).ok, "wrong list length refused");
        expect_eq(cfg.opt_serialize("nozzle_temperature"), "215,215", "refused list changes nothing");
        expect_true(apply(cfg, "filament", {{"nozzle_temperature", "215,220"}}).ok, "matching list accepted");
        cfg.set_deserialize_strict("nozzle_temperature", "200");
        expect_true(!apply(cfg, "filament", {{"nozzle_temperature", "215,220"}}).ok, "two values for one filament refused");
        expect_eq(cfg.opt_serialize("nozzle_temperature"), "200", "still 200");

        cfg = base;
        cfg.set_deserialize_strict("brim_type", "auto_brim");
        expect_true(apply(cfg, "print", {{"enable_brim", false}}).ok, "brim off");
        expect_eq(cfg.opt_serialize("brim_type"), "no_brim", "brim off beats auto brim");
        apply(cfg, "print", {{"brim_width", 8}});
        expect_eq(cfg.opt_serialize("brim_type"), "outer_only", "a width turns the brim on");
        apply(cfg, "print", {{"brim_width", 0}});
        expect_eq(cfg.opt_serialize("brim_type"), "no_brim", "width 0 is off");
        apply(cfg, "print", {{"enable_brim", true}, {"brim_type", "brim_ears"}});
        expect_eq(cfg.opt_serialize("brim_type"), "brim_ears", "a chosen brim type is kept");

        apply(cfg, "print", {{"enable_support", true}});
        expect_eq(cfg.opt_serialize("support_type"), "tree(auto)", "tree supports by default");
        apply(cfg, "print", {{"support_type", "hybrid(auto)"}});
        expect_eq(cfg.opt_serialize("support_style"), "tree_hybrid", "hybrid is a style");
        apply(cfg, "print", {{"support_type", "normal"}});
        expect_eq(cfg.opt_serialize("support_type"), "normal(auto)", "normal supports stay normal");
        expect_eq(cfg.opt_serialize("support_style"), "default", "tree style reset with normal supports");
        apply(cfg, "print", {{"support_type", "tree(manual)"}});
        expect_eq(cfg.opt_serialize("support_type"), "tree(manual)", "manual supports stay manual");

        const auto partial = apply(cfg, "print", {{"wall_loops", 4}, {"machine_start_gcode", "M104"}});
        expect_true(partial.ok && partial.changed == 1 && partial.errors.find("machine_start_gcode") != std::string::npos,
                    "a blocked key is named and the rest applies");
        expect_eq(AssistantConfigApply::mismatches(cfg, {{"type", "set_config"}, {"preset", "print"}, {"options", {{"wall_loops", 5}}}})[0],
                  "wall_loops (expected 5, got 4)", "mismatch text");
        for (const auto& p : AssistantPurposeProfiles::all()) {
            DynamicPrintConfig c = base;
            const auto r = apply(c, "print", p.options);
            expect_true(r.ok && r.errors.empty(), ("purpose " + p.id + " applies cleanly: " + r.errors).c_str());
        }
        DynamicPrintConfig vase = base;
        apply(vase, "print", AssistantPurposeProfiles::find("vase")->options);
        expect_true(vase.opt_int("top_shell_layers") == 0 && !vase.opt_bool("enable_support"), "vase is ready for spiral mode");
    }

    // Purpose layer heights follow the nozzle.
    {
        const auto height = [](const char* id, AssistantPurposeProfiles::NozzleLimits n) {
            nlohmann::json a = *AssistantPurposeProfiles::to_set_config(id);
            AssistantPurposeProfiles::fit_to_nozzle(a, n);
            AssistantPurposeProfiles::fit_to_nozzle(a, n);
            return a["options"]["layer_height"].get<double>();
        };
        expect_true(std::abs(height("prototype", {0.4, 0.08, 0.28}) - 0.28) < 1e-9, "0.4 nozzle unchanged");
        expect_true(std::abs(height("prototype", {0.2, 0.04, 0.14}) - 0.14) < 1e-9, "0.2 nozzle fits");
        expect_true(height("prototype", {0.2, 0.0, 0.0}) <= 0.15 + 1e-9, "75% of the nozzle without a printer limit");
        expect_true(std::abs(height("decorative", {0.8, 0.16, 0.56}) - 0.32) < 1e-9, "0.8 nozzle scaled once");
        nlohmann::json own = {{"type", "set_config"}, {"purpose", "prototype"}, {"options", {{"layer_height", 0.1}}}};
        AssistantPurposeProfiles::fit_to_nozzle(own, {0.2, 0.04, 0.14});
        expect_true(own["options"]["layer_height"] == 0.1, "a chosen height is not scaled");
    }

    // Function calls: nothing throws, wrong ones explain themselves.
    {
        const auto normalize = [](const char* name, const char* args) {
            return AssistantToolGateway::normalize(name, nlohmann::json::parse(args));
        };
        const auto null_preset = normalize("set_config", R"({"preset":null,"options":{"wall_loops":4}})");
        expect_true(null_preset.ok && null_preset.action["preset"] == "print", "null preset is the default");
        for (const char* bad : {R"({"purpose":null})", R"({"purpose":7})", R"({"purpose":"spaceship"})", "[]", "null"})
            expect_true(!normalize("set_purpose", bad).ok, bad);
        expect_true(normalize("set_config", R"({"preset":"filament","filament_index":"1","options":{"nozzle_temperature":215}})")
                            .action["filament_index"] == 1, "filament index");
        const auto tall = normalize("transform", R"({"op":"scale","z":2,"object_id":1})");
        expect_true(tall.ok && tall.action["type"] == "scale" && tall.action["object_id"] == 1 && !tall.action.contains("op"),
                    "one-axis scale with a target");
        expect_true(normalize("mirror_mesh", R"({"axis":"y"})").ok && !normalize("mirror_mesh", R"({"axis":"up"})").ok, "enum checked");
        expect_true(normalize("select_preset", R"({"preset":"filament","name":"Generic PETG","filament_index":1})")
                            .action["filament_index"] == 1, "select_preset names the filament");
        expect_true(normalize("import_makerworld", R"({"url":"https://makerworld.com/models/1"})").ok
                        && !normalize("import_makerworld", "{}").ok, "model links can be opened");
        std::string reply = normalize("fly", "{}").error;
        expect_true(!AssistantToolGateway::take_error(reply).empty() && reply.empty(), "tool errors are not shown as an answer");
        for (const auto& t : AssistantToolGateway::assistant_tools()) {
            const std::string name = t["function"]["name"];
            expect_true(t["function"]["parameters"]["properties"].is_object() && t["function"]["parameters"]["required"].is_array(),
                        name.c_str());
            expect_true(name == "transform" || name == "set_purpose" || AssistantActionRegistry::is_allowed_type(name), name.c_str());
        }
        expect_true(AssistantToolGateway::mcp_tools().size() < AssistantToolGateway::assistant_tools().size(), "MCP gets the short list");
    }

    // Rotation and scale maths.
    {
        namespace M = AssistantTransformMath;
        const double rad = 3.14159265358979323846 / 180.0;
        const auto   rz  = [rad](double deg) { return Eigen::AngleAxisd(deg * rad, Eigen::Vector3d::UnitZ()).toRotationMatrix(); };
        for (double deg : {0.0, 45.0, 90.0, 135.0, 180.0, 200.0, 225.0, 315.0, -45.0, -179.0})
            expect_true(std::abs(M::normalize_degrees(M::yaw_degrees(rz(deg)) - deg)) < 1e-6, "yaw read back");
        const Eigen::Matrix3d laid = Eigen::AngleAxisd(90 * rad, Eigen::Vector3d::UnitX()).toRotationMatrix();
        const Eigen::Matrix3d side = Eigen::AngleAxisd(90 * rad, Eigen::Vector3d::UnitY()).toRotationMatrix();
        for (const Eigen::Matrix3d& tilt : {laid, side})
            for (double turn : {30.0, 90.0, 180.0, -120.0})
                expect_true(std::abs(M::normalize_degrees(M::yaw_degrees(rz(turn) * tilt) - M::yaw_degrees(tilt) - turn)) < 1e-6,
                            "a bed turn of a tilted model changes its yaw by that turn");
        expect_true(M::matrices_differ(rz(45), rz(225)) && !M::matrices_differ(rz(45), rz(405)), "180 degrees is a change, 360 is not");
        expect_true(M::normalize_degrees(720) == 0 && M::normalize_degrees(-180) == 180 && M::normalize_degrees(270) == -90, "degrees");

        const auto f = [](const char* a) { return M::scale_factors(nlohmann::json::parse(a)); };
        expect_true(f(R"({"z":2})").z == 2 && f(R"({"z":2})").x == 1, "twice as tall");
        expect_true(f(R"({"x":1,"y":1,"z":2})").z == 2 && f(R"({"x":2,"y":1,"z":1})").y == 1, "axes are separate");
        expect_true(f(R"({"factor":50})").y == 0.5 && f(R"({"x":2,"uniform":true})").z == 2, "factor and uniform");
        expect_true(!f(R"({"factor":1.01})").identity() && f(R"({"factor":1})").identity(), "1% is a change");
        expect_true(f(R"({"x":null,"factor":"2"})").x == 2 && !f(R"({"factor":0})").valid(), "null, text and zero");
    }

    const nlohmann::json priority = AssistantSettingRegistry::build_priority_catalog(nullptr, false, 5);
    expect_true(priority.is_array() && priority.size() == 5, "priority catalog top 5");

    expect_true(AssistantActionRegistry::is_allowed_in_advisor("set_config"), "advisor set_config");
    expect_true(!AssistantActionRegistry::is_allowed_in_advisor("scale"), "advisor blocks scale");

    const std::vector<std::string> models = {"qwen2.5:3b", "mistral:latest"};
    expect_eq(pick_installed_assistant_model(models, "unknown"), "qwen2.5:3b", "pick fallback first");
    expect_eq(pick_installed_assistant_model({"mistral:latest", "qwen2.5:7b"}, ""),
              "mistral:latest", "empty preference picks first account model");
    expect_eq(normalize_assistant_model_tag("qwen2.5"), "qwen2.5:7b", "normalize model tag");
    expect_eq(normalize_assistant_model_tag("qwen2.5:7b"), "qwen2.5:7b", "keep saved 7b tag");
    expect_eq(normalize_assistant_model_tag(""), "", "empty model uses account selection");

    expect_true(assistant_recommended_brim_width_mm(15.0, 15.0) == 8.0, "small footprint wide brim");
    expect_true(assistant_recommended_brim_width_mm(50.0, 50.0) == 5.0, "medium footprint default brim");
    expect_true(assistant_recommended_brim_width_mm(100.0, 100.0) == 3.0, "large footprint narrow brim");

    expect_true(assistant_selection_is_tall_narrow(10.0, 10.0, 35.0), "tall narrow ratio");
    expect_true(!assistant_selection_is_tall_narrow(50.0, 50.0, 80.0), "not tall narrow");

    expect_true(AssistantIntentContext::clamp_filament_index(-1, 4) == 0, "filament idx clamp low");
    expect_true(AssistantIntentContext::clamp_filament_index(9, 4) == 3, "filament idx clamp high");

    if (g_failures == 0) {
        std::cout << "ollama_assistant_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "ollama_assistant_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
