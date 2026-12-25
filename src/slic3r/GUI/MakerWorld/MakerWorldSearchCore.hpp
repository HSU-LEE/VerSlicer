#ifndef slic3r_MakerWorldSearchCore_hpp_
#define slic3r_MakerWorldSearchCore_hpp_

#include "MakerWorldTypes.hpp"

#include <string>
#include <vector>

namespace Slic3r { namespace GUI {

/** Strip zero-width chars and trim; safe pre-search cleanup (no full ICU NFC). */
std::string sanitize_search_text(const std::string& query);

/** Extract MakerWorld keywords from chat text (strips search boilerplate). */
std::string normalize_makerworld_search_query(const std::string& user_text);

/** File name for a downloaded model: no path separators, at most 80 bytes plus ".3mf",
 *  never cut inside a character. */
std::string model_file_name(const std::string& title, const std::string& fallback);

std::vector<MakerWorldCandidate> parse_hits_json(const std::string& body);
std::vector<MakerWorldCandidate> filter_by_query(const std::vector<MakerWorldCandidate>& in, const std::string& query);
/** Build search keyword variants; optional translated_english from Assistant translation.
 *  The translation comes first: MakerWorld's titles and tags are mostly English. */
std::vector<std::string> search_query_variants(const std::string& query,
                                               const std::string& translated_english = {});

std::vector<std::string> tokenize_query(const std::string& query);

int score_candidate(const MakerWorldCandidate& c, const std::vector<std::string>& tokens, const std::string& phrase_lower,
                    bool deprioritize_login_required);

std::vector<MakerWorldCandidate> merge_candidates(std::vector<MakerWorldCandidate> base,
                                                    const std::vector<MakerWorldCandidate>& extra);

std::vector<MakerWorldCandidate> rank_and_dedupe(std::vector<MakerWorldCandidate> candidates, const std::string& query,
                                                 int limit, bool deprioritize_login_required = true);
/** Same, for a query and its translation: a candidate counts with the wording it matches best. */
std::vector<MakerWorldCandidate> rank_and_dedupe(std::vector<MakerWorldCandidate> candidates,
                                                 const std::vector<std::string>& wordings, int limit,
                                                 bool deprioritize_login_required = true);

/** Why a search came back empty, from the HTTP status of every request it made
 *  (0 = no answer at all). */
enum class SearchFailure { NoMatches, Unreachable, ServerTrouble, SignInExpired };
SearchFailure classify_search_failure(const std::vector<unsigned>& statuses);

std::vector<MakerWorldCandidate> filter_by_query_scored(const std::vector<MakerWorldCandidate>& in,
                                                        const std::string& query, int limit);

}} // namespace

#endif
