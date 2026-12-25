#include "AssistantModeJudge.hpp"

#include <boost/algorithm/string.hpp>

#include <algorithm>
#include <cctype>
#include <initializer_list>

namespace Slic3r { namespace GUI {

namespace {

bool has_any(const std::string& text, std::initializer_list<const char*> words)
{
    for (const char* w : words)
        if (text.find(w) != std::string::npos)
            return true;
    return false;
}

// Lower case, every ASCII sign a space, one space at both ends, so " set " finds
// the word "set" and not the end of "preset" or "offset".
std::string spaced(const std::string& text)
{
    std::string out = " ";
    for (unsigned char c : text) {
        const char o = c < 0x80 && !std::isalnum(c) ? ' ' : static_cast<char>(std::tolower(c));
        if (o != ' ' || out.back() != ' ')
            out += o;
    }
    if (out.back() != ' ')
        out += ' ';
    return out;
}

bool is_english_change_verb(const std::string& word)
{
    static const char* verbs[] = {"make", "set", "change", "turn", "increase", "decrease", "reduce", "raise", "lower",
                                  "rotate", "scale", "resize", "apply", "enable", "disable", "add", "remove", "slice",
                                  "arrange", "undo", "revert", "fix", "use", "put", "move", "delete", "copy", "duplicate",
                                  "clone", "split", "mirror", "repair", "switch", "export", "limit", "slow", "flip", "lay",
                                  "center", "optimize", "strengthen"};
    for (const char* v : verbs)
        if (word == v)
            return true;
    return false;
}

// "Rotate it", "please set ...", "can you turn on ...": the first real word is the change.
bool starts_with_change_verb(const std::string& s)
{
    static const char* lead_in[] = {"please", "can", "could", "would", "will", "you", "ok", "okay", "now", "then", "just",
                                    "and", "so", "also", "hey", "hi", "let", "us", "lets", "s"};
    size_t pos = 1;
    while (pos < s.size()) {
        const size_t      end  = s.find(' ', pos);
        const std::string word = s.substr(pos, end - pos);
        if (is_english_change_verb(word))
            return true;
        bool skip = false;
        for (const char* l : lead_in)
            skip = skip || word == l;
        if (!skip || end == std::string::npos)
            return false;
        pos = end + 1;
    }
    return false;
}

bool mentions_change_verb(const std::string& s)
{
    for (size_t pos = 1; pos < s.size();) {
        const size_t end = s.find(' ', pos);
        if (is_english_change_verb(s.substr(pos, end - pos)))
            return true;
        if (end == std::string::npos)
            break;
        pos = end + 1;
    }
    return false;
}

// Korean "explain it to me" ends like a command ("설명해줘"); take those out first.
std::string without_explain_requests(std::string t)
{
    for (const char* w : {"알려", "설명해", "설명 해", "설명 좀 해", "가르쳐", "말해", "보여"})
        for (const char* end : {" 주세요", "주세요", " 줘", "줘", " 줄래", "줄래", " 봐", "봐"})
            boost::algorithm::replace_all(t, std::string(w) + end, " ");
    return t;
}

// An explicit request to do something. It wins over any question form:
// "어떻게 좀 고쳐줘", "Make the walls thicker and explain why".
bool commands_change(const std::string& text, const std::string& s)
{
    const std::string t = without_explain_requests(text);
    return starts_with_change_verb(s)
        || has_any(t, {"해줘", "해 줘", "해주세요", "해 주세요", "해줄래", "해 줄래", "어줘", "어 줘", "어주세요", "어 주세요",
                       "여줘", "여 줘", "여주세요", "여 주세요", "아줘", "아 줘", "아주세요", "아 주세요", "꿔줘", "꿔 줘",
                       "꿔주세요", "꿔 주세요", "려줘", "려 줘", "려주세요", "려 주세요", "켜줘", "켜 줘", "켜주세요", "켜 주세요",
                       "꺼줘", "꺼 줘", "꺼주세요", "꺼 주세요", "춰줘", "춰 줘", "춰주세요", "춰 주세요", "워줘", "워 줘",
                       "워주세요", "워 주세요", "쳐줘", "쳐 줘", "쳐주세요", "쳐 주세요", "빼줘", "빼 줘", "빼주세요",
                       "시켜줘", "시켜 줘", "해라", "하자"})
        || has_any(s, {" fix it ", " fix this ", " slice it ", " make it ", " make this ", " undo it ", " print me ", " find me "});
}

// A change named without a request form: "infill 30%", "브림 8mm로", "서포트 켜",
// or a short "nozzle temperature 215".
bool mentions_change(const std::string& t, const std::string& s)
{
    if (has_any(t, {"바꿔", "변경", "켜", "꺼", "올려", "낮춰", "줄여", "늘려", "키워", "돌려", "적용", "추가", "넣어", "지워",
                    "맞춰", "고쳐", "되돌려"})
        || mentions_change_verb(s))
        return true;
    const bool short_text = std::count(s.begin(), s.end(), ' ') <= 6;
    for (size_t i = 0; i < t.size(); ++i) {
        if (!std::isdigit(static_cast<unsigned char>(t[i])))
            continue;
        if (short_text && i > 0)
            return true;
        size_t end = i;
        while (end < t.size() && (std::isdigit(static_cast<unsigned char>(t[end])) || t[end] == '.'))
            ++end;
        const std::string rest = boost::algorithm::trim_left_copy(t.substr(end));
        for (const char* unit : {"%", "mm", "°", "도", "개", "배", "겹", "로", "으로"})
            if (rest.rfind(unit, 0) == 0)
                return true;
        i = end;
    }
    return false;
}

// Asks what something is.
bool asks_for_definition(const std::string& t, const std::string& s)
{
    return has_any(t, {"뭐야", "뭐예요", "뭐에요", "뭔가요", "뭔지", "뭐지", "무엇", "무슨", "차이", "의미", "설명해"})
        || has_any(s, {" what is ", " what s ", " what are ", " what does ", " what do ", " explain ", " difference ",
                       " meaning ", " tell me about "});
}

// Asks how, why, when or whether.
bool asks_question(const std::string& t, const std::string& s)
{
    return asks_for_definition(t, s)
        || has_any(t, {"왜", "어떻게", "어떤", "언제", "알려", "가르쳐", "야 해?", "야해?", "야 돼?", "야돼?", "야 하나", "야하나",
                       "야 되나", "나요", "가요?", "까요", "인가", "되나", "될까", "좋아?", "좋을까"})
        || has_any(s, {" what ", " why ", " how ", " when ", " which ", " should i ", " do i ", " does ", " is it ",
                       " is there ", " can i ", " tell me "});
}

// Wants this plate, printer or print looked at, which needs tools even though it is a question.
bool asks_for_check(const std::string& t, const std::string& s)
{
    return has_any(t, {"잘될까", "잘 될까", "잘뽑", "잘 뽑", "잘나올", "잘 나올", "실패", "망했", "망쳤", "문제 있", "문제있",
                       "괜찮을까", "배웠", "바뀌었", "바꼈", "바뀐", "카메라", "점검", "확인해"})
        || has_any(s, {" will this print ", " will it print ", " print well ", " fail ", " failed ", " fails ", " any problem",
                       " weak spot", " learned ", " learnt ", " camera ", " check "});
}

} // namespace

std::optional<bool> AssistantModeJudge::judge(const std::string& user_text, bool apply_mode)
{
    const std::string t = boost::algorithm::to_lower_copy(user_text);
    const std::string s = spaced(user_text);

    std::optional<bool> want;
    if (commands_change(t, s))
        want = true;
    else if (asks_for_check(t, s) && !asks_for_definition(t, s))
        want = true;
    else if (asks_question(t, s))
        want = false;
    else if (mentions_change(t, s))
        want = true;

    return want && *want != apply_mode ? want : std::nullopt;
}

AssistantModeJudge::Turn AssistantModeJudge::turn_for(const std::string& user_text, bool apply_mode)
{
    if (apply_mode)
        return {judge(user_text, true).value_or(true), false};
    const std::string t = boost::algorithm::to_lower_copy(user_text);
    const std::string s = spaced(user_text);
    return {false, commands_change(t, s) || (!asks_question(t, s) && !asks_for_check(t, s) && mentions_change(t, s))};
}

}} // namespace Slic3r::GUI
