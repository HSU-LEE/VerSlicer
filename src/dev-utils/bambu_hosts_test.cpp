// Which URLs get the X-BBL-* headers (device ID, OS, client version).
#include "slic3r/Utils/BambuHosts.hpp"

#include <cstdio>

int main()
{
    int  failed = 0;
    auto expect = [&failed](const char* url, bool bambu) {
        if (Slic3r::is_bambu_url(url) != bambu) {
            std::printf("FAIL: %s should %sbe a Bambu Lab URL\n", url, bambu ? "" : "not ");
            ++failed;
        }
    };
    for (const char* url : {
        "https://api.bambulab.com/v1/x?y=1",
        "https://api.bambulab.cn",
        "https://status.bambulab.cn/a",
        "https://www.bambulab.cn/",
        "https://makerworld.com/api",
        "https://MakerWorld.com:443/api",
        "https://public-cdn.bblmw.com/f",
        "https://api-dev.bambu-lab.com/",
        "https://bambulab.com?x",
        "https://bambulab.com#f"})
        expect(url, true);
    for (const char* url : {
        "",
        "https://",
        "https:",
        "http://api.bambulab.com/",
        "https://api.github.com/repos/x",
        "https://api.openai.com/v1",
        "https://chatgpt.com/?u=https://bambulab.com",
        "https://evilbambulab.com/",
        "https://bambulab.com.evil.com/",
        "https://bambulab.com@evil.com/",
        "https://evil.com\\@bambulab.com/",
        "https://evil.com/bambulab.com",
        "https://evil.com#.bambulab.com",
        "https://.com",
        "https://www.orcaslicer.com/wiki/bambulab.com"})
        expect(url, false);
    std::printf("bambu_hosts_test: %s\n", failed ? "FAILED" : "all passed");
    return failed ? 1 : 0;
}
