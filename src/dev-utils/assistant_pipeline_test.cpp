// Headless Assistant pipeline tests (no verslicer.app required).
// Build: cmake --build build --target assistant_pipeline_test
// Run:   ctest -R assistant_pipeline_test --output-on-failure
// macOS app bundle (manual QA only): build/<arch>/src/Release/verslicer.app

#include "../slic3r/GUI/Assistant/AssistantActionJsonExtract.hpp"
#include "../slic3r/GUI/Assistant/AssistantActionPipelineCore.hpp"
#include "../slic3r/GUI/Assistant/AssistantAgentGoalPlanner.hpp"
#include "../slic3r/GUI/Assistant/AssistantBenchmarkScenarios.hpp"
#include "../slic3r/GUI/Assistant/AssistantJsonUtil.hpp"
#include "../slic3r/GUI/Assistant/AssistantSettingRegistry.hpp"
#include "../slic3r/GUI/Assistant/AssistantSettingSearch.hpp"

#include <nlohmann/json.hpp>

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

static bool action_has_type(const nlohmann::json& root, const char* type)
{
    if (!root.contains("actions") || !root["actions"].is_array())
        return false;
    for (const auto& a : root["actions"]) {
        if (a.is_object() && a.value("type", "") == type)
            return true;
    }
    return false;
}

int main()
{
    setenv("OLLAMA_AUTO_CATALOG", "1", 1);

    {
        nlohmann::json root = {
            {"actions",
             nlohmann::json::array({{{"type", "set_config"},
                                     {"preset", "print"},
                                     {"options", {{"brim_width", 5}}}},
                                    {{"type", "set_config"},
                                     {"preset", "print"},
                                     {"options", {{"brim_width", 5}}}},
                                    {{"type", "arrange"}}})}};
        AssistantActionPipelineCore::dedupe_actions_in_turn(root);
        expect_true(root["actions"].is_array() && root["actions"].size() == 2, "dedupe duplicate set_config");
        expect_true(action_has_type(root, "arrange"), "dedupe keeps arrange");
    }

    {
        const nlohmann::json rotate = {{"type", "rotate"}, {"x", 0.0}, {"y", 0.0}, {"z", 90.0}};
        const std::string  fp1      = AssistantActionPipelineCore::action_fingerprint(rotate);
        const std::string  fp2      = AssistantActionPipelineCore::action_fingerprint(rotate);
        expect_eq(fp1, fp2, "rotate fingerprint stable");
        expect_true(!fp1.empty(), "rotate fingerprint non-empty");
    }

    {
        const std::string text = R"(Here is the plan:
```json
{"message":"ok","actions":[{"type":"arrange"}]}
```)";
        const nlohmann::json root = extract_assistant_action_json(text);
        expect_true(root.contains("actions") && root["actions"].is_array() && root["actions"].size() == 1,
                    "extract fenced json");
        expect_true(action_has_type(root, "arrange"), "extract keeps arrange action");
    }

    {
        const auto& scenarios = assistant_benchmark_scenarios();
        expect_true(scenarios.size() >= 25, "benchmark scenarios wired");
        for (const auto& sc : scenarios) {
            if (!sc.check(sc.user_request))
                std::cerr << "FAIL scenario: " << sc.id << '\n';
            expect_true(sc.check(sc.user_request), sc.id);
        }
    }

    {
        const auto keys = AssistantSettingSearch::keys_from_planner_json(
            R"({"intent":"x","candidate_keys":["layer_height"],"message":"ok"})");
        expect_true(keys.size() == 1 && keys[0] == "layer_height", "planner keys parse");
    }

    {
        const std::string repaired = repair_assistant_json_text(R"({"a":1,})");
        expect_true(repaired.find(",}") == std::string::npos, "repair strips trailing comma");
    }

    {
        const auto keys = AssistantSettingSearch::candidate_keys_for_request("increase infill", 2, 5);
        expect_true(!keys.empty(), "infill candidate keys");
    }

    {
        const nlohmann::json hint = AssistantAgentGoalPlanner::build_plan_hint("turn on supports", false);
        expect_true(hint.contains("hint") && !hint.contains("candidate_keys"), "plan hint has no keyword keys");
        expect_true(!AssistantAgentGoalPlanner::should_auto_finish_after_apply("turn on supports", false, {}),
                    "apply does not end the loop");
    }

    {
        expect_true(!AssistantSettingRegistry::is_allowed_key("machine_start_gcode", "print"),
                    "tier3 key blocked for sanitize strip");
    }

    // The agent recognises its own finished reply.
    {
        const auto done = extract_assistant_action_json(R"({"message":"Infill is now 30%.","done":true,"actions":[]})");
        expect_true(assistant_reply_is_done(done), "done reply recognised");
        expect_eq(done.value("message", ""), "Infill is now 30%.", "done reply keeps its message");
        expect_true(!action_has_type(done, "set_config"), "done reply has no actions");
        for (const char* text : {R"({"message":null,"done":"true"})", R"({"status":"Complete","message":"ok"})",
                                 R"({"done":1,"message":["x"],"status":null})"})
            expect_true(assistant_reply_is_done(extract_assistant_action_json(text)), text);
        for (const char* text : {R"({"message":"x","done":null})", R"({"message":"x","done":false,"status":"working"})"})
            expect_true(!assistant_reply_is_done(extract_assistant_action_json(text)), text);
        const auto both = extract_assistant_action_json(
            R"({"message":"plan"} then {"message":"go","actions":[{"type":"arrange"}]})");
        expect_true(action_has_type(both, "arrange"), "the object with actions wins over a message");

        using K = AssistantReplyKind;
        const nlohmann::json talk = {{"message", "A brim is an outline."}};
        expect_true(assistant_classify_reply(done, false, false, false) == K::FinalAnswer, "done ends the run");
        expect_true(assistant_classify_reply(talk, false, false, false) == K::AskOnce, "prose first: ask once");
        expect_true(assistant_classify_reply(talk, false, false, true) == K::FinalAnswer, "prose after asking is final");
        expect_true(assistant_classify_reply(talk, false, true, false) == K::FinalAnswer, "prose after a tool is final");
        expect_true(assistant_classify_reply(done, true, true, true) == K::Actions, "actions run before done");
    }

    // Prose is never turned into settings.
    {
        const auto kept = extract_assistant_action_json_with_repair(
            R"({"message":"Infill was layer_height: 0.2 before, I left it.","done":true,"actions":[]})");
        expect_true(assistant_reply_is_done(kept) && !action_has_type(kept, "set_config"), "finished reply is not mined for settings");
        for (const char* prose : {"I kept layer_height: 0.2 before the change.", "sparse_infill_density: 35% 로 올리고 벽을 늘렸어요",
                                  "nozzle_temperature: 215,220", "set layer_height = 0.2 mm then slice"}) {
            bool threw = false;
            try {
                (void) extract_assistant_action_json_with_repair(prose);
            } catch (const std::exception&) {
                threw = true;
            }
            expect_true(threw && try_salvage_assistant_action_json(prose).empty(), prose);
        }
        const auto lines = try_salvage_assistant_action_json("Settings:\n- wall_loops: 4\n\"layer_height\": 0.16,\n");
        expect_true(lines["actions"][0]["options"].value("wall_loops", 0) == 4
                        && lines["actions"][0]["options"].value("layer_height", 0.0) == 0.16 && lines.value("recovered", false),
                    "whole setting lines are recovered and marked");

        std::string korean = "wall_loops: 4\n";
        for (int pad = 0; pad < 4; ++pad) {
            std::string text = std::string(pad, 'a');
            for (int i = 0; i < 120; ++i)
                text += "가";
            bool ok = true;
            try {
                (void) try_salvage_assistant_action_json(text + "\n" + korean).dump();
            } catch (const std::exception&) {
                ok = false;
            }
            expect_true(ok, "long Korean message is cut between letters");
        }
        expect_eq(assistant_utf8_prefix("가나다", 4), "가", "utf8 prefix");
        expect_eq(assistant_utf8_prefix("abc", 9), "abc", "utf8 prefix keeps short text");
    }

    // Repair keeps strings and closes brackets in the right order.
    {
        const auto cut = extract_assistant_action_json_with_repair(
            R"({"message":"a, ] b","actions":[{"type":"set_config","options":{"enable_support":true)");
        expect_eq(cut.value("message", ""), "a, ] b", "repair leaves strings alone");
        expect_true(cut["actions"][0]["options"].value("enable_support", false), "repair closes [ and { in order");
    }

    // Duplicates are per model.
    {
        nlohmann::json root;
        root["actions"] = nlohmann::json::parse(
            R"([{"type":"select_object","object_id":0},{"type":"rotate","z":45},{"type":"rotate","z":45},
                {"type":"select_object","object_id":1},{"type":"rotate","z":45},{"type":"repair_mesh","object_id":0},
                {"type":"repair_mesh","object_id":1},{"type":"mirror_mesh","axis":"x"},{"type":"mirror_mesh","axis":"y"},
                {"type":"clone_selection"},{"type":"clone_selection"}])");
        AssistantActionPipelineCore::dedupe_actions_in_turn(root);
        expect_true(root["actions"].size() == 10, "only the repeated rotate is dropped");

        const auto observes = [](const std::string& t) { return t == "get_state" || t == "select_object"; };
        const auto fp = [&](const char* actions, const char* selected) {
            return AssistantActionPipelineCore::step_fingerprint({{"actions", nlohmann::json::parse(actions)}}, selected, observes);
        };
        const char* first = R"([{"type":"select_object","object_id":0},{"type":"rotate","z":45}])";
        expect_true(fp(first, "") != fp(R"([{"type":"select_object","object_id":1},{"type":"rotate","z":45}])", "0"),
                    "same turn on another model is a new step");
        expect_eq(fp(first, ""), fp(first, "0"), "repeated step is recognised");
        expect_eq(fp(first, ""), fp(R"([{"type":"rotate","z":45}])", "0"), "repeated without the select is recognised");
        expect_true(fp(R"([{"type":"rotate","z":45}])", "0") != fp(R"([{"type":"rotate","z":45}])", "1"), "selection counts");
        expect_eq(fp(R"([{"type":"get_state"},{"type":"select_object","object_id":1}])", "0"), "", "reading changes nothing");
    }

    // Object numbers inside a batch follow the models.
    {
        using Core = AssistantActionPipelineCore;
        const std::vector<size_t> before{11, 12, 13};
        expect_true(Core::current_indexes({1}, before, {12, 13}) == std::vector<int>{0}, "object 1 after object 0 was deleted");
        expect_true(Core::current_indexes({0}, before, {12, 13}) == std::vector<int>{-1}, "a deleted object is gone");
        expect_true(Core::current_indexes({7, 2}, before, before) == (std::vector<int>{-1, 2}), "unknown object number");
        expect_true(Core::object_refs({{"object_id", "2"}}) == std::vector<int>{2}, "object id as text");
        expect_true(Core::object_refs({{"object_ids", {0, 2}}}) == (std::vector<int>{0, 2}), "object ids");
        expect_true(Core::object_refs({{"object_id", nullptr}}).empty() && Core::object_refs({{"object_id", "dragon"}}) == std::vector<int>{-1},
                    "null and bad object ids");
    }

    if (g_failures == 0) {
        std::cout << "ollama_pipeline_test: all passed\n";
        return EXIT_SUCCESS;
    }
    std::cerr << "ollama_pipeline_test: " << g_failures << " failure(s)\n";
    return EXIT_FAILURE;
}
