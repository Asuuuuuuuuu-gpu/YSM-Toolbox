#pragma once
#include "Common.hpp"
#include <cstdio>

namespace toolbox {

// A blocked WebView cannot write its own diagnostics. Keep the latest
// coarse location in memory and let the native message loop detect stalls.
struct UiMonitor {
    static constexpr auto script = LR"JS((() => {
        const ping = () => {
            const gallery = document.querySelector('.library:not([hidden])');
            const page = Number(gallery?.querySelector('[aria-current="page"]')?.textContent) || 0;
            const mode = gallery ? 'gallery' : document.querySelector('.stage')?.dataset.mode || 'home';
            window.chrome.webview.postMessage({type:'ui.pulse', mode, page});
        };
        document.addEventListener('click', event => {
            if (event.target.closest?.('.pager button,.modes')) setTimeout(ping, 0);
        }, true);
        document.addEventListener('visibilitychange', () => { if (!document.hidden) ping(); });
        window.addEventListener('focus', ping);
        ping();
        setInterval(ping, 2000);
    })())JS";
    ULONGLONG lastPulse = 0, lastCheck = 0;
    const char* location = "loading";
    unsigned page = 0;
    bool reported = false;

    void pulse(const JsonObject& data) noexcept {
        try {
            const auto mode = named(data,L"mode");
            const auto n = data.GetNamedNumber(L"page",0);
            location = mode==L"gallery" ? "gallery" : mode==L"physics" ? "physics" :
                       mode==L"game" ? "game" : mode==L"viewer" ? "viewer" : "home";
            page = n > 0 && n <= 1000000 ? static_cast<unsigned>(n) : 0;
            lastPulse = GetTickCount64();
            reported = false;
        } catch (...) {}
    }

    void record(const fs::path& directory, const char* event) noexcept {
        try {
            SYSTEMTIME t{};
            GetLocalTime(&t);
            char entry[256]{};
            sprintf_s(entry,"%04d-%02d-%02d %02d:%02d:%02d local  event=%s  view=%s  page=%u  last_pulse_ms=%llu\r\n",
                t.wYear,t.wMonth,t.wDay,t.wHour,t.wMinute,t.wSecond,event,location,page,
                lastPulse ? GetTickCount64()-lastPulse : 0ULL);
            writeAtomic(directory / L"last-ui-error.log",entry);
            reported = true;
        } catch (...) { reported = true; }
    }

    void check(const fs::path& directory, bool active) noexcept {
        if (!lastPulse) return;
        const auto now = GetTickCount64();
        // Allow for system sleep, minimized windows and modal dialogs.
        if (!active || now-lastCheck > 5000) lastPulse = now;
        lastCheck = now;
        if (!reported && now-lastPulse >= 10000) record(directory,"ui_unresponsive");
    }
};
}
