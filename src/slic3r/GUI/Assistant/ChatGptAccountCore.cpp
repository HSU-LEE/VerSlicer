#include "ChatGptAccountCore.hpp"

#include <nlohmann/json.hpp>

#include <algorithm>

namespace Slic3r { namespace GUI { namespace ChatGptAccountCore {

namespace {

std::string string_at(const nlohmann::json& node, const char* key)
{
    if (!node.is_object())
        return {};
    const auto it = node.find(key);
    return it != node.end() && it->is_string() ? it->get<std::string>() : std::string();
}

const nlohmann::json& object_at(const nlohmann::json& node, const char* key)
{
    static const nlohmann::json none = nlohmann::json::object();
    if (!node.is_object())
        return none;
    const auto it = node.find(key);
    return it != node.end() && it->is_object() ? *it : none;
}

std::string text_from_output_item(const nlohmann::json& item)
{
    std::string text;
    const auto  content = item.find("content");
    if (content == item.end() || !content->is_array())
        return text;
    for (const auto& part : *content)
        text += string_at(part, "text");
    return text;
}

/** The stream reports errors by code; give them the HTTP status of the same meaning. */
unsigned status_for_code(const std::string& code)
{
    if (code.find("rate_limit") != std::string::npos || code.find("usage_limit") != std::string::npos
        || code.find("quota") != std::string::npos)
        return 429;
    if (code == "server_error" || code.find("overloaded") != std::string::npos || code.find("unavailable") != std::string::npos)
        return 500;
    return 0;
}

std::string stream_error(const nlohmann::json& event)
{
    const nlohmann::json& response = object_at(event, "response");
    std::string code;
    std::string message;
    for (const nlohmann::json* node : {&object_at(event, "error"), &event, &object_at(response, "error")}) {
        if (message.empty())
            message = string_at(*node, "message");
        if (code.empty())
            code = string_at(*node, "code");
    }
    if (message.empty())
        message = code;
    if (message.empty())
        return "ChatGPT stopped before the reply finished.";
    const unsigned status = status_for_code(code);
    return status == 0 ? message : "ChatGPT HTTP " + std::to_string(status) + ": " + message;
}

} // namespace

std::string json_error_message(const std::string& body)
{
    const nlohmann::json root = nlohmann::json::parse(body, nullptr, false);
    if (!root.is_object())
        return {};
    const std::string text = string_at(root, "error");
    if (!text.empty())
        return text;
    const nlohmann::json& error   = object_at(root, "error");
    const std::string     message = string_at(error, "message");
    return message.empty() ? string_at(error, "code") : message;
}

std::string http_error(unsigned status, const std::string& body)
{
    const std::string message = json_error_message(body);
    return "ChatGPT HTTP " + std::to_string(status) + (message.empty() ? "" : ": " + message);
}

void ResponsesStream::feed(const char* data, size_t size)
{
    m_pending.append(data, size);
    size_t start = 0;
    for (size_t end; (end = m_pending.find('\n', start)) != std::string::npos; start = end + 1)
        handle_line(m_pending.substr(start, end - start));
    m_pending.erase(0, start);
}

void ResponsesStream::finish()
{
    handle_line(std::move(m_pending));
    m_pending.clear();
}

void ResponsesStream::handle_line(std::string line)
{
    if (line.compare(0, 5, "data:") != 0)
        return;
    const nlohmann::json event = nlohmann::json::parse(line.substr(5), nullptr, false);
    if (event.is_object())
        handle_event(event);
}

void ResponsesStream::handle_event(const nlohmann::json& event)
{
    const std::string     type     = string_at(event, "type");
    const nlohmann::json& response = object_at(event, "response");
    if (type == "response.output_text.delta") {
        const std::string delta = string_at(event, "delta");
        text += delta;
        if (m_on_delta && !delta.empty())
            m_on_delta(delta);
    } else if (type == "response.output_item.done") {
        collect_output(nlohmann::json::array({object_at(event, "item")}));
    } else if (type == "response.completed") {
        completed = true;
        // A non-empty final output repeats every item already seen in
        // output_item.done; it is authoritative, so start over instead of
        // running each tool call twice. (Streaming often sends it empty.)
        const auto output = response.find("output");
        if (output != response.end() && output->is_array() && !output->empty()) {
            calls.clear();
            collect_output(*output);
        }
    } else if (type == "response.incomplete") {
        // The reply reached a limit. Its text is still an answer, but a tool call may
        // have been cut in the middle of its arguments, so none of them may run.
        completed = true;
        calls.clear();
        if (text.empty()) {
            const std::string reason = string_at(object_at(response, "incomplete_details"), "reason");
            error = reason.empty() ? "ChatGPT stopped before the reply finished."
                                   : "ChatGPT stopped before the reply finished (" + reason + ").";
        }
    } else if (type == "response.failed" || type == "error") {
        error = stream_error(event);
    }
}

void ResponsesStream::collect_output(const nlohmann::json& output)
{
    for (const auto& item : output) {
        const std::string type = string_at(item, "type");
        if (type == "function_call") {
            calls.emplace_back(string_at(item, "name"), string_at(item, "arguments"));
        } else if (type == "message") {
            const std::string message = text_from_output_item(item);
            if (!message.empty())
                text = message;
        }
    }
}

std::vector<std::string> parse_models(const std::string& body)
{
    const nlohmann::json root = nlohmann::json::parse(body);
    const nlohmann::json list = root.contains("models") ? root["models"] : root.value("data", nlohmann::json::array());
    std::vector<std::string> names;
    for (const auto& model : list) {
        if (!model.is_object() || (model.contains("visibility") && string_at(model, "visibility") != "list"))
            continue;
        const std::string slug = string_at(model, "slug");
        const std::string name = slug.empty() ? string_at(model, "id") : slug;
        if (!name.empty())
            names.push_back(name);
    }
    return names;
}

bool is_chatgpt_model_name(const std::string& model)
{
    // Settings of older versions can still hold a local model tag such as "qwen2.5:7b".
    return !model.empty() && model.find(':') == std::string::npos && model.find("qwen") == std::string::npos;
}

std::string pick_model(const std::string& want, const std::vector<std::string>& models)
{
    if (models.empty() || is_chatgpt_model_name(want) || std::find(models.begin(), models.end(), want) != models.end())
        return want;
    return models.front();
}

KeyLookup find_signing_key(const std::string& jwks, const std::string& kid, std::string& n_b64, std::string& e_b64)
{
    const nlohmann::json root = nlohmann::json::parse(jwks, nullptr, false);
    if (!root.is_object() || !root.contains("keys") || !root["keys"].is_array())
        return KeyLookup::Unreadable;
    for (const auto& key : root["keys"]) {
        if (string_at(key, "kid") == kid && string_at(key, "kty") == "RSA") {
            n_b64 = string_at(key, "n");
            e_b64 = string_at(key, "e");
            return KeyLookup::Found;
        }
    }
    return KeyLookup::Missing;
}

}}} // namespace
