#ifndef slic3r_AiPrivacyConsent_hpp_
#define slic3r_AiPrivacyConsent_hpp_

class wxWindow;

namespace Slic3r { namespace GUI {

/** One-time notice of what the assistant sends to OpenAI. Returns true when the
 *  user has agreed (now or earlier). Bumping kAiPrivacyConsentVersion asks again. */
bool ensure_ai_privacy_consent(wxWindow* parent);

/** Thread-safe: has the user agreed? Every request to OpenAI checks this first,
 *  including the model list and the renewal of the sign-in. */
bool ai_privacy_consent_given();

/** Main thread, at startup: load the stored answer into the thread-safe cache. */
void load_ai_privacy_consent();

// 2: the sign-in moved from the Keychain to an owner-only file (3.2.1).
constexpr const char* kAiPrivacyConsentVersion = "2";

}} // namespace

#endif
