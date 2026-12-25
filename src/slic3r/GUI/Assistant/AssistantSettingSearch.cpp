#include "AssistantSettingSearch.hpp"

#include "AssistantActionJsonExtract.hpp"
#include "AssistantSettingCatalogBuilder.hpp"
#include "AssistantSettingRegistry.hpp"

#include "libslic3r/PrintConfig.hpp"

#include <boost/algorithm/string.hpp>

#include <nlohmann/json.hpp>

#ifndef ASSISTANT_HEADLESS_TEST
#include <wx/intl.h>
#include <wx/string.h>
#endif

#include <algorithm>
#include <cmath>
#include <optional>
#include <unordered_map>

namespace Slic3r { namespace GUI {

namespace {

// Headless tests have no wx; labels stay untranslated there.
std::string translate_label(const std::string& source)
{
#ifndef ASSISTANT_HEADLESS_TEST
    return wxGetTranslation(wxString::FromUTF8(source)).utf8_string();
#else
    return source;
#endif
}

int score_token(const std::string& haystack, const std::string& token)
{
    if (token.empty())
        return 0;
    if (boost::iequals(haystack, token))
        return 100;
    if (boost::icontains(haystack, token))
        return 60;
    return 0;
}

int score_phrase(const std::string& haystack, const std::string& query)
{
    int score = score_token(haystack, query);
    if (haystack.size() >= 2 && boost::icontains(query, haystack))
        score = std::max(score, 75);
    return score;
}

void consider_phrase(int& score, const std::string& haystack, const std::string& query)
{
    if (!haystack.empty())
        score = std::max(score, score_phrase(haystack, query));
}

void consider_translated(int& score, const std::string& source, const std::string& query)
{
    if (source.empty())
        return;
    consider_phrase(score, source, query);
    const std::string translated = translate_label(source);
    if (!translated.empty() && translated != source)
        consider_phrase(score, translated, query);
}

int score_spec(const AssistantAutoSettingSpec& sp, const std::string& query)
{
    int score = 0;
    consider_phrase(score, sp.key, query);
    consider_translated(score, sp.label, query);
    consider_translated(score, sp.category, query);
    consider_translated(score, sp.tooltip, query);
    if (sp.key.size() >= 4 && boost::icontains(query, sp.key))
        score = std::max(score, 65);
    // Everyday words for the common settings ("infill 20%", "walls").
    if (const AssistantSettingSpec* common = AssistantSettingRegistry::find_spec(sp.key)) {
        std::vector<std::string> words;
        boost::split(words, std::string(common->aliases), [](char c) { return c == ','; });
        for (const std::string& word : words)
            consider_phrase(score, boost::trim_copy(word), query);
    }
    if (const ConfigOptionDef* def = print_config_def.get(sp.key)) {
        for (const std::string& label : def->enum_labels)
            consider_translated(score, label, query);
        for (const std::string& value : def->enum_values)
            consider_phrase(score, value, query);
    }
    for (size_t pos = 0; pos < sp.key.size(); ++pos) {
        if (sp.key[pos] != '_')
            continue;
        const std::string part = sp.key.substr(pos + 1);
        if (part.size() >= 4 && boost::icontains(query, part))
            score = std::max(score, 60);
    }
    return score;
}

} // namespace

std::vector<AssistantSettingSearchHit> AssistantSettingSearch::search(const std::string& query, int max_tier,
                                                                 size_t limit)
{
    if (query.empty())
        return {};

    std::vector<AssistantSettingSearchHit> hits;
    for (const AssistantAutoSettingSpec& sp : AssistantSettingCatalogBuilder::all()) {
        if (static_cast<int>(sp.tier) > max_tier || sp.virtual_key)
            continue;
        const int score = score_spec(sp, query);
        if (score <= 0)
            continue;
        hits.push_back({sp.key, score});
    }

    std::sort(hits.begin(), hits.end(), [](const AssistantSettingSearchHit& a, const AssistantSettingSearchHit& b) {
        if (a.score != b.score)
            return a.score > b.score;
        const int pa = AssistantSettingCatalogBuilder::find(a.key)->context_priority;
        const int pb = AssistantSettingCatalogBuilder::find(b.key)->context_priority;
        return pa != pb ? pa > pb : a.key < b.key;
    });
    if (hits.size() > limit)
        hits.resize(limit);
    return hits;
}

std::vector<std::string> AssistantSettingSearch::candidate_keys_for_request(const std::string& query, int max_tier,
                                                                           size_t limit)
{
    std::vector<std::string> keys;
    for (const AssistantSettingSearchHit& hit : search(query, max_tier, limit)) {
        if (keys.size() >= limit)
            break;
        keys.push_back(hit.key);
    }
    return keys;
}

nlohmann::json AssistantSettingSearch::lookup(const std::vector<std::string>& keys,
                                           const DynamicPrintConfig* print_cfg,
                                           const DynamicPrintConfig* filament_cfg, bool ko_ui)
{
    nlohmann::json arr = nlohmann::json::array();
    for (const std::string& key : keys) {
        const AssistantAutoSettingSpec* sp = AssistantSettingCatalogBuilder::find(key);
        if (!sp || sp->virtual_key || sp->tier == AssistantSettingTier::Restricted)
            continue;
        const DynamicPrintConfig* cfg = print_cfg;
        if (sp->preset_scope == "filament")
            cfg = filament_cfg;
        nlohmann::json e;
        e["key"]          = sp->key;
        e["value_type"]   = sp->value_type;
        e["unit"]         = sp->unit;
        if (std::isfinite(sp->min_v))
            e["min"] = sp->min_v;
        if (std::isfinite(sp->max_v))
            e["max"] = sp->max_v;
        e["label"]        = sp->label;
        e["category"]     = sp->category;
        e["format"]       = sp->format;
        e["preset_scope"] = sp->preset_scope;
        e["ai_tier"]      = static_cast<int>(sp->tier);
        if (!sp->tooltip.empty())
            e["description"] = sp->tooltip;
        if (const ConfigOptionDef* def = print_config_def.get(sp->key)) {
            if (!def->enum_values.empty())
                e["enum_values"] = def->enum_values;
            if (!def->enum_labels.empty()) {
                nlohmann::json labels = nlohmann::json::array();
                for (const std::string& label : def->enum_labels)
                    labels.push_back(translate_label(label));
                e["enum_labels"] = std::move(labels);
            }
        }
        if (cfg && cfg->has(sp->key))
            e["current"] = cfg->opt_serialize(sp->key);
        else
            e["current"] = nullptr;
        (void) ko_ui;
        arr.push_back(std::move(e));
    }
    return arr;
}

std::vector<std::string> AssistantSettingSearch::keys_from_planner_json(const std::string& planner_text)
{
    std::vector<std::string> keys;
    try {
        const nlohmann::json root = extract_assistant_action_json_with_repair(planner_text);
        if (root.contains("candidate_keys") && root["candidate_keys"].is_array()) {
            for (const auto& k : root["candidate_keys"]) {
                if (k.is_string())
                    keys.push_back(k.get<std::string>());
            }
        }
    } catch (...) {
    }
    return keys;
}

}} // namespace
