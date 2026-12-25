#ifndef slic3r_MakerWorldSearchService_hpp_
#define slic3r_MakerWorldSearchService_hpp_

#include "MakerWorldTypes.hpp"

#include <functional>
#include <string>

class wxString;
class wxWindow;

namespace Slic3r { namespace GUI {

class MakerWorldSearchService
{
public:
    static MakerWorldSearchContext build_context();

    static MakerWorldSearchResult search_sync(const std::string& query, const MakerWorldSearchContext& ctx);

    static void search_async(const std::string& query, const MakerWorldSearchContext& ctx,
                             std::function<void(MakerWorldSearchResult)> callback);

    /** Warm staffpick pool in background (no UI). Safe to call repeatedly. */
    static void prefetch_staffpick_pool();

    /** Find the download address. Several requests, up to a minute: call on a worker
     *  thread, with a context built on the main thread. */
    static MakerWorldImportPayload resolve_import(const MakerWorldCandidate& candidate, const MakerWorldSearchContext& ctx);
    static MakerWorldImportPayload resolve_import_from_url(const std::string& url, const MakerWorldSearchContext& ctx);

    /** The same without blocking: call on the main thread, `callback` runs there too. */
    static void resolve_import_async(const MakerWorldCandidate& candidate, std::function<void(MakerWorldImportPayload)> callback);
    static void resolve_import_from_url_async(const std::string& url, std::function<void(MakerWorldImportPayload)> callback);

    /** The user's Bambu Cloud token (main thread). Only for URLs that pass is_bambu_token_url(). */
    static std::string download_access_token();

    /** Strip search boilerplate from user chat text. */
    static std::string normalize_search_query(const std::string& user_text);

    /** MakerWorld web search URL (browser fallback). */
    static std::string makerworld_search_page_url(const std::string& query);

private:
    static void resolve_async(std::function<MakerWorldImportPayload(const MakerWorldSearchContext&)> resolve,
                              std::function<void(MakerWorldImportPayload)> callback);
};

}} // namespace

#endif
