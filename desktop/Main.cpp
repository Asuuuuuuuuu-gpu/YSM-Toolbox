#include "Window.hpp"

namespace toolbox {

void Window::protectView() {
    ComPtr<ICoreWebView2Settings> settings;
    winrt::check_hresult(view->get_Settings(&settings));
    winrt::check_hresult(settings->put_IsWebMessageEnabled(!lite));
    winrt::check_hresult(settings->put_AreHostObjectsAllowed(FALSE));
    settings->put_AreDefaultContextMenusEnabled(FALSE);
    settings->put_AreDevToolsEnabled(FALSE);
    settings->put_IsStatusBarEnabled(FALSE);
    settings->put_IsBuiltInErrorPageEnabled(FALSE);
    settings->put_IsZoomControlEnabled(FALSE);
    ComPtr<ICoreWebView2Settings3> keys;
    if (SUCCEEDED(settings.As(&keys))) keys->put_AreBrowserAcceleratorKeysEnabled(FALSE);
    ComPtr<ICoreWebView2Settings4> forms;
    if (SUCCEEDED(settings.As(&forms))) {
        forms->put_IsGeneralAutofillEnabled(FALSE);
        forms->put_IsPasswordAutosaveEnabled(FALSE);
    }

    EventRegistrationToken token{};
    winrt::check_hresult(view->add_NavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [this](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
            TaskString dest;
            if (FAILED(args->get_Uri(&dest.value)) || !dest || dest.value != url) args->put_Cancel(TRUE);
            return S_OK;
        }).Get(), &token));
    winrt::check_hresult(view->add_FrameNavigationStarting(Callback<ICoreWebView2NavigationStartingEventHandler>(
        [](ICoreWebView2*, ICoreWebView2NavigationStartingEventArgs* args) -> HRESULT {
            return args->put_Cancel(TRUE);
        }).Get(), &token));
    winrt::check_hresult(view->add_NewWindowRequested(Callback<ICoreWebView2NewWindowRequestedEventHandler>(
        [](ICoreWebView2*, ICoreWebView2NewWindowRequestedEventArgs* args) -> HRESULT {
            return args->put_Handled(TRUE);
        }).Get(), &token));
    winrt::check_hresult(view->add_PermissionRequested(Callback<ICoreWebView2PermissionRequestedEventHandler>(
        [](ICoreWebView2*, ICoreWebView2PermissionRequestedEventArgs* args) -> HRESULT {
            return args->put_State(COREWEBVIEW2_PERMISSION_STATE_DENY);
        }).Get(), &token));
    winrt::check_hresult(view->AddWebResourceRequestedFilter(L"*", COREWEBVIEW2_WEB_RESOURCE_CONTEXT_ALL));
    winrt::check_hresult(view->add_WebResourceRequested(Callback<ICoreWebView2WebResourceRequestedEventHandler>(
        [this](ICoreWebView2*, ICoreWebView2WebResourceRequestedEventArgs* args) -> HRESULT {
            return guarded([&] {
                ComPtr<ICoreWebView2WebResourceRequest> request;
                TaskString address;
                if (SUCCEEDED(args->get_Request(&request)) && request && SUCCEEDED(request->get_Uri(&address.value)) && address) {
                    const wstring_view value(address.value);
                    const wstring origin = lite ? liteOrigin : url;
                    if (value.starts_with(origin) || value.starts_with(L"blob:" + origin) || value.starts_with(L"data:")) return;
                }
                ComPtr<ICoreWebView2WebResourceResponse> blocked;
                winrt::check_hresult(environment->CreateWebResourceResponse(nullptr, 403, L"Local only", L"", &blocked));
                winrt::check_hresult(args->put_Response(blocked.Get()));
            });
        }).Get(), &token));
    winrt::check_hresult(view->add_WebMessageReceived(Callback<ICoreWebView2WebMessageReceivedEventHandler>(
        [this](ICoreWebView2*, ICoreWebView2WebMessageReceivedEventArgs* args) -> HRESULT {
            return guarded([&] { receive(args); });
        }).Get(), &token));
    winrt::check_hresult(view->add_ProcessFailed(Callback<ICoreWebView2ProcessFailedEventHandler>(
        [this](ICoreWebView2*, ICoreWebView2ProcessFailedEventArgs* args) -> HRESULT {
            COREWEBVIEW2_PROCESS_FAILED_KIND kind{};
            if (SUCCEEDED(args->get_ProcessFailedKind(&kind)) &&
                (kind == COREWEBVIEW2_PROCESS_FAILED_KIND_BROWSER_PROCESS_EXITED ||
                 kind == COREWEBVIEW2_PROCESS_FAILED_KIND_RENDER_PROCESS_EXITED))
                failWindow(L"界面渲染进程意外退出，请重启工具箱。");
            return S_OK;
        }).Get(), &token));
    winrt::check_hresult(view->add_NavigationCompleted(Callback<ICoreWebView2NavigationCompletedEventHandler>(
        [this](ICoreWebView2*, ICoreWebView2NavigationCompletedEventArgs* args) -> HRESULT {
            return guarded([&] {
                BOOL succeeded = FALSE;
                winrt::check_hresult(args->get_IsSuccess(&succeeded));
                if (!succeeded && !ready) fail(L"无法载入本机界面。请检查 web 目录与 Java 服务。");
                if (succeeded) {
                    ready = true;
                    fit();
                    if (!test) controller->MoveFocus(COREWEBVIEW2_MOVE_FOCUS_REASON_PROGRAMMATIC);
                }
            });
        }).Get(), &token));
}

void Window::openView() {
    auto callback = Callback<ICoreWebView2CreateCoreWebView2EnvironmentCompletedHandler>(
        [this](HRESULT hr, ICoreWebView2Environment* env) -> HRESULT {
            return guarded([&] {
                require(SUCCEEDED(hr) && env, L"无法创建 WebView2 环境。请检查 Microsoft Edge WebView2 运行时和配置目录。");
                environment = env;
                auto finish = Callback<ICoreWebView2CreateCoreWebView2ControllerCompletedHandler>(
                    [this](HRESULT result, ICoreWebView2Controller* ctrl) -> HRESULT {
                        return guarded([&] {
                            require(SUCCEEDED(result) && ctrl, L"无法初始化桌面窗口。请检查 WebView2 运行时。");
                            controller = ctrl;
                            winrt::check_hresult(controller->get_CoreWebView2(&view));
                            if (lite) {
                                ComPtr<ICoreWebView2_3> mapping;
                                winrt::check_hresult(view.As(&mapping));
                                winrt::check_hresult(mapping->SetVirtualHostNameToFolderMapping(
                                    L"viewer.ysm-toolbox.invalid",(directory / L"web").c_str(),
                                    COREWEBVIEW2_HOST_RESOURCE_ACCESS_KIND_DENY));
                            }
                            colors();
                            fit();
                            protectView();
                            controller->put_IsVisible(TRUE);
                            winrt::check_hresult(view->Navigate(url.c_str()));
                        });
                    });
                winrt::check_hresult(environment->CreateCoreWebView2Controller(hwnd,finish.Get()));
            });
        });
    const auto profile = prefs.directory / L"WebView2";
    auto hr = CreateCoreWebView2EnvironmentWithOptions(nullptr, profile.c_str(), nullptr, callback.Get());
    require(SUCCEEDED(hr), L"没有可用的 Microsoft Edge WebView2 运行时。请先安装与系统架构匹配的运行时。");
}

void Window::runChecks() {
    checkSent = true;
    if (lite) {
        winrt::check_hresult(view->ExecuteScript(
            LR"JS((() => {
                const types = document.querySelector('input[accept]')?.accept.split(',');
                return !!document.querySelector('.start-version')?.textContent.includes('32位兼容版')
                    && !!types?.includes('.ysm') && types.includes('.zip')
                    && isSecureContext && !!crypto.subtle && typeof BigInt === 'function'
                    && typeof DecompressionStream === 'function' && typeof Blob.prototype.stream === 'function'
                    && !!document.createElement('canvas').getContext('webgl2');
            })())JS",
            Callback<ICoreWebView2ExecuteScriptCompletedHandler>([this](HRESULT hr, LPCWSTR value) -> HRESULT {
                return guarded([&] {
                    require(SUCCEEDED(hr),L"无法验证32位兼容版窗口。");
                    if (!value || wstring_view(value) != L"true") { checkSent = false; return; }
                    checkOK = true;
                    PostMessageW(hwnd, WM_CLOSE, 0, 0);
                });
            }).Get()));
        return;
    }
    const wstring folder(JsonValue::CreateStringValue(testFolder).Stringify());
    const wstring probe = L"((selectedPath)=>{" + wstring(LR"JS(
        (() => {
            const host = window.chrome.webview;
            let sequence = 0;
            const invoke = (type,data={}) => new Promise((resolve,reject) => {
                const id = 'native-test-' + (++sequence);
                const receive = event => {
                    if (event.data.id !== id) return;
                    host.removeEventListener('message', receive);
                    resolve(event.data);
                };
                host.addEventListener('message', receive);
                host.postMessage({id,type,data});
            });
            const finish = (ok,error = '') => host.postMessage({id:'report',type:'selftest.end',data:{ok,error}});
            (async () => {
                if (!document.querySelector('[aria-label="选择模型"]') || !document.querySelector('[aria-label="选择文件夹"]'))
                    throw Error('首页未载入');
                const stage = document.querySelector('.art-stage');
                if (!stage || !document.querySelector('.entry-row')) throw Error('起始页入口未就绪');
                const index = await fetch('/portraits/index.json');
                if (!index.ok || !Array.isArray(await index.json())) throw Error('无法读取立绘目录');
                const gl = document.createElement('canvas').getContext('webgl2');
                if (!gl) throw Error('WebGL 2 未启动');
                gl.getExtension('WEBGL_lose_context')?.loseContext();
                if (selectedPath) {
                    const waitFor = async (selector) => {
                        const end = Date.now()+16000;
                        while (Date.now() < end) {
                            const el = document.querySelector(selector);
                            if (el) return el;
                            const error = document.querySelector('[role="alert"],.card-error,.notice');
                            if (error) throw Error(error.textContent);
                            await new Promise(r=>setTimeout(r,80));
                        }
                        throw Error('未找到 '+selector);
                    };
                    const recent = await waitFor('.recent-folders button[title]');
                    if (recent.title !== selectedPath) throw Error('最近目录与测试目录不一致');
                    recent.click();
                    (await waitFor('.model-card')).click();
                    await waitFor('.canvas canvas');
                    if (document.querySelector('.resources h2')?.textContent !== '离线预览') throw Error('测试模型加载失败');
                    (await waitFor('[aria-label="对比背景"]')).click();
                    await waitFor('.stage[data-contrast="true"]');
                    (await waitFor('[aria-label="收起面板"]')).click();
                    await waitFor('.inspector[hidden]');
                    (await waitFor('[aria-label="展开面板"]')).click();
                    await waitFor('.inspector:not([hidden])');
                    (await waitFor('.modes input[value="game"]')).click();
                    await waitFor('.movement-pad');
                    (await waitFor('.viewer-title button')).click();
                    await waitFor('.library:not([hidden]) .model-card');
                }
                const settings = await invoke('settings.get');
                if (!settings.ok) throw Error('设置读取失败');
                const next = {...settings.data, theme:'day', desktopTest:'目录 · 物理模型', pageSize:12};
                const saved = await invoke('settings.set',next);
                if (!saved.ok) throw Error(saved.error);
                const verify = await invoke('settings.get');
                if (!verify.ok || verify.data.desktopTest !== next.desktopTest || verify.data.pageSize !== 12)
                    throw Error('设置回读失败');
                if (selectedPath) {
                    const reopened = await invoke('reopen.folder',{path:selectedPath});
                    if (!reopened.ok) throw Error(reopened.error);
                    if (reopened.data?.length !== 1 || !reopened.data[0].id || reopened.data[0].type !== 'choose.folder')
                        throw Error('授权结果无效');
                }
                const rejected = await invoke('reopen.folder',{path:'unselected-folder'});
                if (rejected.ok) throw Error('未经选择的目录被接受');
                if ((await invoke('invalid')).ok) throw Error('意外接受未知请求');
                finish(true);
            })().catch(error => finish(false,String(error)));
        })();
    )JS") + L"})(" + folder + L");";
    winrt::check_hresult(view->ExecuteScript(probe.c_str(), nullptr));
}

int run(HINSTANCE instance, bool test, bool verifyRegister, bool restore) {
    Window app(test);
    bool preferencesRestored = named(app.prefs.data,L"desktopTest") == L"目录 · 物理模型" && app.prefs.window.HasKey(L"w");
    WNDCLASSEXW wc{sizeof(WNDCLASSEXW)};
    wc.style = CS_HREDRAW | CS_VREDRAW;
    wc.hInstance = instance;
    wc.hIcon = LoadIconW(instance,MAKEINTRESOURCEW(101));
    wc.hIconSm = static_cast<HICON>(LoadImageW(instance,MAKEINTRESOURCEW(101),IMAGE_ICON,16,16,LR_DEFAULTCOLOR));
    wc.hCursor = LoadCursorW(nullptr,IDC_ARROW);
    wc.lpszClassName = product;
    wc.lpfnWndProc = Window::procedure;
    require(RegisterClassExW(&wc) != 0, L"无法注册应用窗口。");
    require(CreateWindowExW(0,product,title,WS_OVERLAPPEDWINDOW | WS_CLIPCHILDREN,
        CW_USEDEFAULT,CW_USEDEFAULT,1150,760,nullptr,nullptr,instance,&app) != nullptr, L"无法创建应用窗口。");
    app.colors();
    app.restore();
    if (!test) {
        ShowWindow(app.hwnd,app.requestedShow);
        UpdateWindow(app.hwnd);
    }
    bool registered = false;
    try {
        if (restore) require(preferencesRestored,L"重启未恢复测试配置。");
        if (lite) {
            app.url = wstring(liteOrigin) + L"index.html";
            app.openView();
        } else app.service.start(app.directory,app.prefs.directory);
        require(SetTimer(app.hwnd,1,50,nullptr) != 0,L"无法初始化服务监控。");
        MSG msg{};
        while (GetMessageW(&msg,nullptr,0,0) > 0) {
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
            if (!app.closing && verifyRegister && !registered && app.service.port) {
                // The self-test profile is always isolated from normal user preferences.
                const auto root = app.prefs.directory / L"授权测试 · 目录";
                fs::create_directories(root);
                app.testFolder = root.wstring();
                JsonArray recent;
                recent.Append(JsonValue::CreateStringValue(app.testFolder));
                app.prefs.data.SetNamedValue(L"recent",recent);
                if (restore) require(app.prefs.known(app.testFolder),L"重启未恢复最近目录。");
                else {
                    app.service.grant(L"choose.folder",{app.testFolder});
                    app.prefs.remember(app.testFolder);
                }
                registered = true;
            }
        }
        if (!app.error.empty()) fail(app.error);
        if (test) {
            require(app.checkOK,L"桌面自检未正常结束。");
            JsonObject report;
            number(report,L"pid",app.service.pid);
            number(report,L"port",app.service.port);
            report.SetNamedValue(L"registered",JsonValue::CreateBooleanValue(registered));
            report.SetNamedValue(L"preview",JsonValue::CreateBooleanValue(registered && app.checkOK));
            report.SetNamedValue(L"restored",JsonValue::CreateBooleanValue(preferencesRestored));
            report.SetNamedValue(L"ok",JsonValue::CreateBooleanValue(true));
            writeAtomic(fs::current_path()/L"selftest.json",winrt::to_string(report.Stringify()));
        }
        return 0;
    } catch (...) {
        if (!app.closing) SendMessageW(app.hwnd,WM_CLOSE,0,0);
        if (!app.service.log.empty()) try { writeAtomic(app.prefs.directory/L"last-service-error.log",app.service.log); } catch (...) {}
        throw;
    }
}
} // namespace toolbox

int WINAPI wWinMain(HINSTANCE instance,HINSTANCE,PWSTR parameters,int) {
    using namespace toolbox;
    SetDefaultDllDirectories(LOAD_LIBRARY_SEARCH_SYSTEM32 | LOAD_LIBRARY_SEARCH_APPLICATION_DIR);
    bool test = wstring_view(parameters).starts_with(L"--self-test");
    bool restore = wstring_view(parameters).find(L"--restore") != wstring_view::npos;
    bool registration = wstring_view(parameters).find(L"--registration") != wstring_view::npos;
    try {
        winrt::init_apartment(winrt::apartment_type::single_threaded);
        SetEnvironmentVariableW(L"WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS",nullptr);
        SetEnvironmentVariableW(L"WEBVIEW2_USER_DATA_FOLDER",nullptr);
        SetEnvironmentVariableW(L"WEBVIEW2_BROWSER_EXECUTABLE_FOLDER",nullptr);
        int code = run(instance,test,registration && test,restore && test);
        winrt::uninit_apartment();
        return code;
    } catch (...) {
        auto message = explain();
        if (!test) MessageBoxW(nullptr,message.c_str(),title,MB_OK|MB_ICONERROR);
        else try { writeAtomic(fs::current_path()/L"selftest-error.txt",winrt::to_string(message)); } catch (...) {}
        return 1;
    }
}
