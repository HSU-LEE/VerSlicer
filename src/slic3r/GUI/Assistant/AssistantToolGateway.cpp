#include "AssistantToolGateway.hpp"
#include "AssistantJsonUtil.hpp"
#include "AssistantPurposeProfiles.hpp"

#ifndef ASSISTANT_HEADLESS_TEST
#include "AssistantActionPipeline.hpp"
#include "AssistantActionWorkflow.hpp"
#include "AssistantExecutionPolicy.hpp"
#include "AssistantToolResult.hpp"
#endif

#include <algorithm>
#include <cmath>

namespace Slic3r { namespace GUI {

namespace {

nlohmann::json obj_schema(nlohmann::json properties, nlohmann::json required = nlohmann::json::array())
{
    // nlohmann::json{} is null. ChatGPT rejects a null properties object.
    if (!properties.is_object())
        properties = nlohmann::json::object();
    if (!required.is_array())
        required = nlohmann::json::array();
    return nlohmann::json{
        {"type", "object"},
        {"properties", std::move(properties)},
        {"required", std::move(required)},
        {"additionalProperties", false},
    };
}

nlohmann::json number_prop(const char* description)
{
    return nlohmann::json{{"type", "number"}, {"description", description}};
}

nlohmann::json tool_def(const char* name, const char* description, nlohmann::json schema)
{
    return nlohmann::json{
        {"name", name},
        {"description", description},
        {"inputSchema", std::move(schema)},
    };
}

const nlohmann::json kTarget = {{"object_id", {{"type", "integer"}, {"description", "id from get_state"}}},
                                {"object_name", {{"type", "string"}}}};

nlohmann::json names(const std::vector<std::string>& list) { return list; }

nlohmann::json with(nlohmann::json base, const nlohmann::json& more)
{
    base.update(more);
    return base;
}

// Offered to ChatGPT and to local MCP clients.
const std::vector<nlohmann::json>& shared_tool_defs()
{
    static const std::vector<nlohmann::json> defs = {
        tool_def("get_state",
                 "Read the plate, selection, model size_mm, position_mm, rotation_z_deg, and slice state.",
                 obj_schema({})),
        tool_def("list_objects",
                 "List models on the plate with size_mm, position_mm, and rotation_z_deg.",
                 obj_schema({})),
        tool_def("find_setting",
                 "Find a slicer setting by the user's words. Then call set_config with the returned key, preset, and enum value.",
                 obj_schema({{"query", {{"type", "string"}, {"description", "Words the user used for the setting"}}}},
                            nlohmann::json::array({"query"}))),
        tool_def("set_config",
                 "Change print, filament, or printer settings. options keys must come from find_setting. Does not slice.",
                 obj_schema({{"preset", {{"type", "string"}, {"enum", {"print", "filament", "printer"}}}},
                              {"options", {{"type", "object"}, {"description", "Setting key to one value"}}},
                              {"filament_index", {{"type", "integer"},
                                                  {"description", "With several filaments: which one to change, 0 is the "
                                                                  "first. Leave out for the one open for editing."}}}},
                            nlohmann::json::array({"options"}))),
        tool_def("show_weak_spots",
                 "Find where the models on the plate are likely to fail (overhangs, small base, tipping, thin "
                 "parts, too big), highlight overhangs on the 3D view and select the worst model. Use it when the "
                 "user asks if a model will print well, or before suggesting fixes. Then explain the problems in plain "
                 "words and offer the fixes. Call a fix_tool only when the user asked for fixes or agrees; "
                 "when there are no problems, say it should print well.",
                 obj_schema({})),
        tool_def("camera_watch",
                 "The printer's own camera AI (AI print monitoring, spaghetti, first-layer, nozzle clumping and air "
                 "printing checks). Without enable: report which are on. With enable true: turn the supported ones "
                 "on (asks the user to allow printer control). Use when the user wants the print watched.",
                 obj_schema({{"enable", {{"type", "boolean"}, {"description", "true to turn the camera checks on"}}}})),
        tool_def("what_was_learned",
                 "Read what Smart Print learned about the current printer from past prints (success rate, the most "
                 "common failure cause, settings it adjusted). Use it when the user asks what VerSlicer knows about "
                 "their printer, or why a suggestion changed.",
                 obj_schema({})),
        tool_def("report_print_result",
                 "Record how the last finished print came out when the user tells you (good, or what went wrong), "
                 "so Smart Print learns from it for this printer. Only when the user describes a real print result.",
                 obj_schema({{"result", {{"type", "string"},
                                         {"enum", {"good", "first_layer_lifted", "warping", "stringing", "layer_shift",
                                                   "rough_walls", "other"}}}}},
                            nlohmann::json::array({"result"}))),
        tool_def("set_purpose",
                 "Set the print up for what it is for, when the user describes the use instead of settings "
                 "(a toy, a bracket, a vase, a quick fit test, a gift). Applies a fixed, reviewed set of print "
                 "settings; prefer this over guessing many set_config keys.",
                 obj_schema({{"purpose", {{"type", "string"}, {"enum", AssistantPurposeProfiles::ids()},
                                          {"description", "decorative, functional, toy, vase, prototype or gift"}}}},
                            nlohmann::json::array({"purpose"}))),
        tool_def("select_object",
                 "Select a model by object_id or object_name.",
                 obj_schema(kTarget)),
        tool_def("transform",
                 "Change a model: the one named by object_id or object_name, else the selected one. Axes are the bed's. "
                 "rotate: z is degrees added around the bed. scale: factor is a multiplier for the whole model (0.5 is half, 2 is "
                 "double); use x, y, z instead to stretch single axes (z 2 is twice as tall). translate: x, y, z are millimeters.",
                 obj_schema(with(kTarget,
                             {{"op", {{"type", "string"}, {"enum", {"rotate", "scale", "translate"}}}},
                              {"x", number_prop("Degrees for rotate, millimeters for translate, multiplier for scale")},
                              {"y", number_prop("Degrees for rotate, millimeters for translate, multiplier for scale")},
                              {"z", number_prop("Degrees added around the bed for rotate, millimeters for translate, multiplier for scale")},
                              {"factor", number_prop("Scale multiplier. Numbers above 20 are percent.")},
                              {"absolute", {{"type", "boolean"}, {"description", "rotate z is a bed angle instead of a delta"}}}}),
                            nlohmann::json::array({"op"}))),
        tool_def("slice", "Slice the current plate.", obj_schema({})),
        tool_def("export_gcode", "Export G-code for the sliced plate. Asks the user to confirm.", obj_schema({})),
        tool_def("delete_selection", "Delete the selected models. Asks the user to confirm.", obj_schema({})),
    };
    return defs;
}

// Only for the chat, where every call also passes the app's own checks and review.
const std::vector<nlohmann::json>& chat_tool_defs()
{
    static const std::vector<nlohmann::json> defs = {
        tool_def("wiki_search", "Search the printer maker's help pages.",
                 obj_schema({{"query", {{"type", "string"}}}}, names({"query"}))),
        tool_def("printer_diagnostics",
                 "Read the printer's current error code, alerts and print stage, with suspect areas and settings to "
                 "check. Call it first when the user says a print failed.",
                 obj_schema({})),
        tool_def("printer_control",
                 "Change the connected printer now. Only when the user asks. The user must allow it once.",
                 obj_schema({{"target", {{"type", "string"}, {"enum", {"nozzle_temp", "bed_temp", "chamber_temp", "print_speed"}}}},
                             {"value", {{"type", "string"},
                                        {"description", "Degrees Celsius (0 is off), or silent, standard, sport or ludicrous for print_speed"}}}},
                            names({"target", "value"}))),
        tool_def("arrange", "Spread the models out on the plate.", obj_schema({})),
        tool_def("arrange_objects", "Print the models one after another (by object) and spread them out for that.", obj_schema({})),
        tool_def("clone_selection", "Copy a model.",
                 obj_schema(with(kTarget, {{"copies", {{"type", "integer"}, {"description", "How many copies to add, 1 to 50"}}}}))),
        tool_def("split_object", "Split a model made of loose parts into separate objects.", obj_schema(kTarget)),
        tool_def("repair_mesh", "Repair a model with holes or bad edges: every part that needs it.", obj_schema(kTarget)),
        tool_def("mirror_mesh", "Mirror a whole model, with all its parts.",
                 obj_schema(with(kTarget, {{"axis", {{"type", "string"}, {"enum", {"x", "y", "z"}}}}}))),
        tool_def("add_plate", "Add a build plate and select it.", obj_schema({})),
        tool_def("select_plate", "Select a build plate.",
                 obj_schema({{"plate_index", {{"type", "integer"}, {"description", "0 is the first plate"}}}}, names({"plate_index"}))),
        tool_def("delete_plate", "Delete the current build plate. Asks the user to confirm.", obj_schema({})),
        tool_def("select_preset", "Switch to another saved preset. Asks the user to confirm.",
                 obj_schema({{"preset", {{"type", "string"}, {"enum", {"print", "filament", "printer"}}}},
                             {"name", {{"type", "string"}, {"description", "Preset name. When there is none with this name, the "
                                                                           "result lists the closest ones; never invent one."}}},
                             {"filament_index", {{"type", "integer"},
                                                 {"description", "For a filament preset with several filaments: which one to "
                                                                 "switch, 0 is the first."}}}},
                            names({"preset", "name"}))),
        tool_def("save_project", "Save the project. Asks the user to confirm.", obj_schema({})),
        tool_def("rollback_apply", "Undo the last settings change the assistant made.", obj_schema({})),
        tool_def("ui_select_tab", "Show another tab of the app.",
                 obj_schema({{"tab", {{"type", "string"}, {"enum", {"prepare", "preview", "monitor", "smart_print", "home"}}}}}, names({"tab"}))),
        tool_def("open_calibration", "Open the calibration tab.", obj_schema({})),
        tool_def("run_smart_print", "Open Smart Print. The user starts the print there.", obj_schema({})),
        tool_def("makerworld_search", "Search MakerWorld for a model to print.",
                 obj_schema({{"query", {{"type", "string"}}}}, names({"query"}))),
        tool_def("import_makerworld", "Load the model behind a MakerWorld link or a direct link to a .3mf file. Asks the user first.",
                 obj_schema({{"url", {{"type", "string"}}}}, names({"url"}))),
        tool_def("makerworld_find_and_print",
                 "Search MakerWorld, let the user pick a model, then load and slice it. Does not send it to the printer.",
                 obj_schema({{"query", {{"type", "string"}}}}, names({"query"}))),
    };
    return defs;
}

const nlohmann::json* find_def(const std::string& name)
{
    for (const auto* defs : {&shared_tool_defs(), &chat_tool_defs()})
        for (const auto& def : *defs)
            if (def["name"] == name)
                return &def;
    return nullptr;
}

/** The arguments the schema names, read as its types. Missing, null and wrong ones are left out. */
nlohmann::json typed_arguments(const nlohmann::json& schema, const nlohmann::json& args)
{
    nlohmann::json out = nlohmann::json::object();
    for (const auto& prop : schema["properties"].items()) {
        const std::string& key  = prop.key();
        const std::string  type = AssistantJson::str(prop.value(), "type");
        if (!args.contains(key) || args[key].is_null())
            continue;
        if (type == "number" || type == "integer") {
            if (const auto n = AssistantJson::number(args, key.c_str())) {
                if (type == "integer")
                    out[key] = static_cast<int>(std::lround(std::clamp(*n, -1e6, 1e6)));
                else
                    out[key] = *n;
            }
        } else if (type == "boolean") {
            if (const auto b = AssistantJson::boolean(args[key]))
                out[key] = *b;
        } else if (type == "string") {
            // printer_control takes "215" and 215.
            const std::string v = args[key].is_string() ? args[key].get<std::string>()
                                : args[key].is_number() ? args[key].dump() : std::string();
            if (!v.empty())
                out[key] = v;
        } else if (type == "object" && args[key].is_object()) {
            out[key] = args[key];
        }
    }
    return out;
}

nlohmann::json parse_arguments(const nlohmann::json& arguments)
{
    if (arguments.is_object())
        return arguments;
    if (arguments.is_string()) {
        try {
            nlohmann::json parsed = nlohmann::json::parse(arguments.get<std::string>());
            if (parsed.is_object())
                return parsed;
        } catch (...) {
        }
    }
    return nlohmann::json::object();
}

} // namespace

nlohmann::json AssistantToolGateway::assistant_tools()
{
    nlohmann::json tools = nlohmann::json::array();
    for (const auto* defs : {&shared_tool_defs(), &chat_tool_defs()})
        for (const auto& def : *defs) {
            tools.push_back({
                {"type", "function"},
                {"function",
                 {{"name", def["name"]},
                  {"description", def["description"]},
                  {"parameters", def["inputSchema"]}}},
            });
        }
    return tools;
}

nlohmann::json AssistantToolGateway::mcp_tools()
{
    nlohmann::json tools = nlohmann::json::array();
    for (const auto& def : shared_tool_defs())
        tools.push_back(def);
    return tools;
}

// Runs on the network thread: no app state, and nothing may throw.
AssistantNormalizedTool AssistantToolGateway::normalize(const std::string& name, const nlohmann::json& arguments)
{
    AssistantNormalizedTool out;
    const auto fail = [&out](const std::string& why) {
        out.error = kErrorPrefix + why;
        return out;
    };
    const nlohmann::json* def = find_def(name);
    if (!def)
        return fail("Unknown tool: " + name);

    const nlohmann::json& schema = (*def)["inputSchema"];
    const nlohmann::json  args   = typed_arguments(schema, parse_arguments(arguments));
    for (const auto& key : schema["required"])
        if (!args.contains(key.get<std::string>()))
            return fail(name + " requires " + key.get<std::string>());
    for (const auto& prop : schema["properties"].items())
        if (args.contains(prop.key()) && prop.value().contains("enum")) {
            const auto& allowed = prop.value()["enum"];
            if (std::find(allowed.begin(), allowed.end(), args[prop.key()]) == allowed.end())
                return fail(name + " " + prop.key() + " must be one of " + allowed.dump());
        }

    if (name == "set_config") {
        if (args["options"].empty())
            return fail("set_config requires options");
        out.action = {{"type", "set_config"}, {"preset", AssistantJson::str(args, "preset", "print")}, {"options", args["options"]}};
        if (args.contains("filament_index"))
            out.action["filament_index"] = args["filament_index"];
    } else if (name == "set_purpose") {
        const auto action = AssistantPurposeProfiles::to_set_config(AssistantJson::str(args, "purpose"));
        if (!action)
            return fail("set_purpose requires a known purpose");
        out.action = *action;
    } else if (name == "transform") {
        const std::string op   = AssistantJson::str(args, "op");
        const bool        axes = args.contains("x") || args.contains("y") || args.contains("z");
        if (op == "rotate" && !axes)
            return fail("rotate requires z (degrees added around the bed), or x or y");
        if (op == "scale" && !axes && !args.contains("factor"))
            return fail("scale requires factor, or x, y or z for single axes");
        if (op == "translate" && !axes)
            return fail("translate requires x, y, or z in millimeters");
        out.action         = args;
        out.action["type"] = op;
        out.action.erase("op");
    } else {
        if (name == "select_object" && args.empty())
            return fail("select_object requires object_id or object_name");
        out.action         = args;
        out.action["type"] = name;
    }

    out.ok = true;
    return out;
}

std::string AssistantToolGateway::take_error(std::string& text)
{
    const size_t pos = text.find(kErrorPrefix);
    if (pos == std::string::npos)
        return {};
    const std::string error = text.substr(pos);
    text.erase(pos);
    return error;
}

#ifndef ASSISTANT_HEADLESS_TEST

nlohmann::json AssistantToolGateway::call(const std::string& name, const nlohmann::json& arguments)
{
    const AssistantNormalizedTool normalized = normalize(name, arguments);
    const auto failure = [](const std::string& text) {
        return nlohmann::json{
            {"content", nlohmann::json::array({{{"type", "text"}, {"text", text}}})},
            {"isError", true},
        };
    };
    if (!normalized.ok)
        return failure(normalized.error);
    for (const auto& def : chat_tool_defs())
        if (def["name"] == name)
            return failure("Unknown tool: " + name);

    nlohmann::json root = {
        {"message", ""},
        {"done", false},
        {"actions", nlohmann::json::array({normalized.action})},
    };
    // The same range and key checks as a chat reply.
    AssistantPipelineOptions opt;
    opt.apply_mode = true;
    const AssistantPipelineResult piped = AssistantActionPipeline::process_actions(root, opt);
    if (piped.actions_empty) {
        std::string why = "Not allowed.";
        for (const std::string& w : piped.sanitized.warnings)
            why += " " + w;
        return failure(why);
    }
    const AssistantWorkflowRun run =
        AssistantActionWorkflow::execute_with_policy(root, nullptr, assistant_execution_policy_for_assist_loop());
    nlohmann::json results = assistant_tool_results_from_workflow(root, run);
    const bool     failed  = run.cancelled || results.empty();
    return nlohmann::json{
        {"content", nlohmann::json::array({{{"type", "text"}, {"text", results.dump(2)}}})},
        {"isError", failed},
    };
}

#endif

}} // namespace
