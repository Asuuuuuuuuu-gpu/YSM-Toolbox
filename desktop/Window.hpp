#pragma once
#include "Bridge.hpp"
#include "UiMonitor.hpp"
#include "WebView2.h"
#include <deque>

namespace toolbox {
constexpr UINT handleRequest = WM_APP + 47;
using Microsoft::WRL::Callback;

struct Window {
    fs::path directory = executableDirectory();
    bool test;
    Preferences prefs;
    UiMonitor uiMonitor;
    Service service;
    HWND hwnd = nullptr;
    std::deque<JsonObject> requests;
    std::future<Registration> pending;
    wstring testFolder;
    ComPtr<ICoreWebView2Environment> environment;
    ComPtr<ICoreWebView2Controller> controller;
    ComPtr<ICoreWebView2> view;
    wstring url;
    ULONGLONG started = GetTickCount64();
    wstring error;
    bool ready = false, busy = false, closing = false, checkSent = false, checkOK = false;
    bool unsavedRecording = false, askingToClose = false;
    int requestedShow = SW_SHOWNORMAL;

    explicit Window(bool smoke) : test(smoke), prefs(smoke ? fs::current_path() / L"test-profile" :
        userDirectory()) {}

    void failWindow(wstring reason) noexcept {
        if (closing || !error.empty()) return;
        error = std::move(reason);
        if (hwnd) PostMessageW(hwnd, WM_CLOSE, 0, 0);
    }
    template<typename F> HRESULT guarded(F&& f) noexcept {
        try { if (!closing) f(); } catch (...) { failWindow(explain()); }
        return S_OK;
    }

    static LRESULT CALLBACK procedure(HWND wnd, UINT message, WPARAM wparam, LPARAM lparam) noexcept {
        auto self = reinterpret_cast<Window*>(GetWindowLongPtrW(wnd, GWLP_USERDATA));
        if (message == WM_NCCREATE) {
            self = static_cast<Window*>(reinterpret_cast<CREATESTRUCTW*>(lparam)->lpCreateParams);
            self->hwnd = wnd;
            SetWindowLongPtrW(wnd, GWLP_USERDATA, reinterpret_cast<LONG_PTR>(self));
        }
        if (self) try { return self->message(message, wparam, lparam); }
        catch (...) { self->failWindow(explain()); return 0; }
        return DefWindowProcW(wnd, message, wparam, lparam);
    }

    bool night() const {
        auto theme = named(prefs.data, L"theme");
        return theme == L"night" || theme == L"dark";
    }
    void colors() {
        BOOL dark = night();
        DwmSetWindowAttribute(hwnd, 20, &dark, sizeof(dark));
        COLORREF caption = dark ? RGB(18,29,49) : RGB(241,242,244);
        COLORREF text = dark ? RGB(233,242,255) : RGB(22,42,72);
        DwmSetWindowAttribute(hwnd, 35, &caption, sizeof(caption));
        DwmSetWindowAttribute(hwnd, 36, &text, sizeof(text));
        if (controller) {
            ComPtr<ICoreWebView2Controller2> modern;
            if (SUCCEEDED(controller.As(&modern))) modern->put_DefaultBackgroundColor(dark
                ? COREWEBVIEW2_COLOR{255,18,29,49} : COREWEBVIEW2_COLOR{255,241,242,244});
        }
    }
    void fit() {
        RECT rect{};
        if (controller && GetClientRect(hwnd, &rect)) controller->put_Bounds(rect);
    }
    void restore() {
        RECT area{};
        SystemParametersInfoW(SPI_GETWORKAREA, 0, &area, 0);
        auto factor = GetDpiForWindow(hwnd);
        LONG width = std::min(area.right-area.left, MulDiv(1420, factor, 96)*1L);
        LONG height = std::min(area.bottom-area.top, MulDiv(900, factor, 96)*1L);
        LONG left = (area.left+area.right-width)/2, top = (area.top+area.bottom-height)/2;
        try {
            auto valid = [&](const wchar_t* key) {
                const double value = prefs.window.GetNamedNumber(key);
                require(value >= -100000 && value <= 100000, L"忽略无效的窗口坐标。");
                return static_cast<LONG>(value);
            };
            LONG x = valid(L"x"), y = valid(L"y"), w = valid(L"w"), h = valid(L"h");
            RECT last{x,y,x+w,y+h};
            auto monitor = MonitorFromRect(&last, MONITOR_DEFAULTTONULL);
            MONITORINFO info{sizeof(info)};
            if (w >= 760 && h >= 500 && monitor && GetMonitorInfoW(monitor, &info)) {
                area = info.rcWork;
                width = std::min(w,area.right-area.left);
                height = std::min(h,area.bottom-area.top);
                left = std::clamp(x,area.left,area.right-width);
                top = std::clamp(y,area.top,area.bottom-height);
                if (prefs.window.GetNamedBoolean(L"max",false)) requestedShow = SW_SHOWMAXIMIZED;
            }
        } catch (...) {}
        SetWindowPos(hwnd, nullptr, left, top, width, height, SWP_NOACTIVATE | SWP_NOZORDER);
    }
    void savePlacement() {
        WINDOWPLACEMENT placement{sizeof(placement)};
        if (!GetWindowPlacement(hwnd, &placement) || prefs.readOnly) return;
        auto bounds = placement.rcNormalPosition;
        auto monitor = MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST);
        MONITORINFO info{sizeof(info)};
        if (GetMonitorInfoW(monitor, &info)) OffsetRect(&bounds, info.rcWork.left-info.rcMonitor.left, info.rcWork.top-info.rcMonitor.top);
        number(prefs.window, L"x", bounds.left);
        number(prefs.window, L"y", bounds.top);
        number(prefs.window, L"w", bounds.right-bounds.left);
        number(prefs.window, L"h", bounds.bottom-bounds.top);
        const bool maximized = placement.showCmd == SW_SHOWMAXIMIZED ||
            (placement.showCmd == SW_SHOWMINIMIZED && (placement.flags & WPF_RESTORETOMAXIMIZED));
        prefs.window.SetNamedValue(L"max", JsonValue::CreateBooleanValue(maximized));
        prefs.save();
    }
    void splash() {
        PAINTSTRUCT ps{};
        auto dc = BeginPaint(hwnd, &ps);
        RECT rect{};
        GetClientRect(hwnd,&rect);
        auto dpi = GetDpiForWindow(hwnd);
        auto px = [dpi](int value) { return MulDiv(value,dpi,96); };
        bool dark = night();
        auto background = CreateSolidBrush(dark ? RGB(18,29,49) : RGB(241,242,244));
        FillRect(dc, &rect, background);
        DeleteObject(background);
        auto center = rect.bottom/2;
        auto icon = static_cast<HICON>(LoadImageW(GetModuleHandleW(nullptr),MAKEINTRESOURCEW(101),IMAGE_ICON,px(52),px(52),LR_SHARED));
        DrawIconEx(dc, (rect.right-px(52))/2, center-px(62), icon,px(52),px(52),0,nullptr,DI_NORMAL);
        SetBkMode(dc, TRANSPARENT);
        auto line = [&](const wchar_t* value, int y, int height, int weight, COLORREF ink) {
            auto font = CreateFontW(-px(height),0,0,0,weight,FALSE,FALSE,FALSE,DEFAULT_CHARSET,
                OUT_DEFAULT_PRECIS, CLIP_DEFAULT_PRECIS,CLEARTYPE_QUALITY,DEFAULT_PITCH,L"Microsoft YaHei UI");
            auto old = SelectObject(dc, font);
            SetTextColor(dc, ink);
            RECT bounds{0,center+px(y),rect.right,center+px(y+height+10)};
            DrawTextW(dc,value,-1,&bounds,DT_SINGLELINE | DT_VCENTER | DT_CENTER);
            SelectObject(dc, old);
            DeleteObject(font);
        };
        line(L"YSM TOOLBOX",0,20,FW_BOLD,dark ? RGB(233,242,255) : RGB(22,42,72));
        line(L"正在启动本地服务",34,13,FW_NORMAL,dark ? RGB(157,191,248) : RGB(65,95,145));
        EndPaint(hwnd, &ps);
    }

    void receive(ICoreWebView2WebMessageReceivedEventArgs* args) {
        TaskString source, value;
        if (FAILED(args->get_Source(&source.value)) || !source || source.value != url ||
            FAILED(args->get_WebMessageAsJson(&value.value)) || !value || wcslen(value.value) > 1024*1024 ||
            WaitForSingleObject(service.process.value, 0) != WAIT_TIMEOUT) return;
        JsonObject data;
        if (!JsonObject::TryParse(value.value, data)) return;
        if (named(data,L"type") == L"ui.pulse") {
            uiMonitor.pulse(data);
            return;
        }
        if (named(data,L"type") == L"record.guard") {
            unsavedRecording = object(data,L"data").GetNamedBoolean(L"unsaved",false);
            return;
        }
        auto id = named(data, L"id");
        if (id.empty() || id.size() > 128 || requests.size() > 64) return;
        if (named(data,L"type") == L"drop.item") {
            // Only WebView2's file object can vouch for a dropped path.
            // Overwrite any text sent by the page, including on older runtimes.
            ComPtr<ICoreWebView2WebMessageReceivedEventArgs2> extra;
            ComPtr<ICoreWebView2ObjectCollectionView> objects;
            ComPtr<IUnknown> item;
            ComPtr<ICoreWebView2File> file;
            TaskString path;
            UINT32 count{};
            const bool local = SUCCEEDED(args->QueryInterface(IID_PPV_ARGS(&extra))) &&
                SUCCEEDED(extra->get_AdditionalObjects(&objects)) && objects &&
                SUCCEEDED(objects->get_Count(&count)) && count == 1 &&
                SUCCEEDED(objects->GetValueAtIndex(0,&item)) && item && SUCCEEDED(item.As(&file)) &&
                SUCCEEDED(file->get_Path(&path.value)) && path;
            set(data,L"nativeDrop",local ? path.value : L"");
        }
        requests.push_back(data);
        // Native modal dialogs must be opened after WebView2's callback returns.
        PostMessageW(hwnd, handleRequest, 0, 0);
    }

    void send(const JsonObject& response) {
        if (closing || !view) return;
        winrt::check_hresult(view->PostWebMessageAsJson(response.Stringify().c_str()));
        if (!requests.empty()) PostMessageW(hwnd,handleRequest,0,0);
    }

    void dispatch() {
        if (busy || pending.valid() || requests.empty() || !view || closing) return;
        auto input = requests.front();
        requests.pop_front();
        if (test && named(input,L"type") == L"selftest.end") {
            auto result = object(input,L"data");
            if (!result.GetNamedBoolean(L"ok",false)) fail(L"桌面自检失败 · " + named(result,L"error"));
            checkOK = true;
            PostMessageW(hwnd,WM_CLOSE,0,0);
            return;
        }
        if (test && named(input,L"type") == L"selftest.canClose") {
            JsonObject response;
            set(response,L"id",named(input,L"id"));
            response.SetNamedValue(L"ok",JsonValue::CreateBooleanValue(canClose()));
            send(response);
            return;
        }
        busy = true;
        Bridge bridge{hwnd,prefs,service,test};
        auto response = bridge.respond(input,pending);
        busy = false;
        if (closing || !view) return;
        if (named(input,L"type") == L"settings.set") colors();
        if (response) send(*response);
    }

    void protectView();
    void openView();
    void runChecks();
    bool watchingUi() const noexcept {
        // WebView2 throttles script timers in an occluded window. Give it
        // the full grace period again when the user returns to the app.
        return ready && !busy && !askingToClose && !IsIconic(hwnd) && IsWindowVisible(hwnd) && GetForegroundWindow() == hwnd;
    }
    bool canClose() {
        if (askingToClose) return false;
        if (!unsavedRecording || !error.empty()) return true;
        // In the hidden self-test, take the same default as the user prompt.
        if (test) return false;
        askingToClose = true;
        auto choice = MessageBoxW(hwnd,L"录制尚未保存。放弃录制并退出工具箱？",
            L"YSM 工具箱",MB_ICONWARNING | MB_YESNO | MB_DEFBUTTON2);
        askingToClose = false;
        return choice == IDYES || !error.empty();
    }
    void timer() {
        service.pump();
        uiMonitor.check(prefs.directory, watchingUi());
        if (pending.valid() && pending.wait_for(std::chrono::seconds(0)) == std::future_status::ready) {
            Bridge bridge{hwnd,prefs,service,test};
            send(bridge.complete(pending.get()));
        }
        if (service.port && url.empty()) {
            url = service.origin() + L"/";
            openView();
        }
        if ((!ready || (test && !checkOK)) && GetTickCount64()-started > 60000)
            fail(L"启动超过 60 秒。请检查运行库和文件完整性。");
        if (test && ready && !checkSent) runChecks();
    }
    LRESULT message(UINT event, WPARAM wp, LPARAM lp) {
        switch (event) {
        case WM_PAINT: splash(); return 0;
        case WM_ERASEBKGND: return 1;
        case WM_GETMINMAXINFO: {
            auto mm = reinterpret_cast<MINMAXINFO*>(lp);
            auto dpi = GetDpiForWindow(hwnd);
            mm->ptMinTrackSize = { MulDiv(820,dpi,96), MulDiv(560,dpi,96) };
            return 0;
        }
        case WM_DPICHANGED: {
            auto b = reinterpret_cast<RECT*>(lp);
            SetWindowPos(hwnd,nullptr,b->left,b->top,b->right-b->left,b->bottom-b->top,SWP_NOZORDER|SWP_NOACTIVATE);
            fit(); return 0;
        }
        case WM_SIZE:
            if (controller) {
                controller->put_IsVisible(wp != SIZE_MINIMIZED);
                if (wp != SIZE_MINIMIZED) fit();
            }
            return 0;
        case WM_MOVE: if(controller) controller->NotifyParentWindowPositionChanged(); return 0;
        case WM_SETFOCUS: if(controller) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC); return 0;
        case WM_TIMER: if (!closing) timer(); return 0;
        case handleRequest: dispatch(); return 0;
        case WM_CLOSE:
            if (!closing) {
                if (!canClose()) return 0;
                closing = true;
                KillTimer(hwnd, 1);
                if (ready) try { savePlacement(); } catch (...) { if (error.empty()) error = explain(); }
                if (controller) controller->Close();
                view.Reset(); controller.Reset(); environment.Reset();
                service.stop();
                DestroyWindow(hwnd);
            }
            return 0;
        case WM_DESTROY:
            PostQuitMessage(error.empty() ? 0 : 1);
            return 0;
        default: return DefWindowProcW(hwnd,event,wp,lp);
        }
    }
};
} // namespace toolbox
