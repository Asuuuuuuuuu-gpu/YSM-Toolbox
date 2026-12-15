#pragma once
#include "Common.hpp"

namespace toolbox {
struct Service {
    Handle job, process, pipe;
    DWORD pid = 0;
    unsigned short port = 0;
    const wstring secret = randomHex();
    fs::path scratch, scratchParent;
    string pending;
    string log;

    ~Service() { stop(); }

    wstring origin() const { return L"http://127.0.0.1:" + std::to_wstring(port); }

    // Pass credentials only to the Java child. Avoid leaking JVM overrides,
    // machine-wide agents, or a dependency on an existing Java installation.
    std::vector<wchar_t> environment(fs::path const& home) const {
        Owned<LPWCH,FreeEnvironmentStringsW> inherited(GetEnvironmentStringsW());
        require(bool(inherited), L"无法准备运行环境。");
        const wchar_t* hidden[] = { L"JDK_JAVA_OPTIONS", L"JAVA_TOOL_OPTIONS", L"_JAVA_OPTIONS",
            L"CLASSPATH", L"JAVA_HOME", L"YSM_TOOLBOX_SESSION" };
        std::vector<wstring> list;
        for (auto entry = inherited.value; *entry; entry += wcslen(entry) + 1) {
            auto name = wstring_view(entry).substr(0, wstring_view(entry).find(L'='));
            if (std::none_of(std::begin(hidden), std::end(hidden), [&](auto key) {
                return name.size() == wcslen(key) && _wcsnicmp(name.data(), key, name.size()) == 0;
            })) list.emplace_back(entry);
        }
        list.push_back(L"JAVA_HOME=" + home.wstring());
        list.push_back(L"YSM_TOOLBOX_SESSION=" + secret);
        std::sort(list.begin(), list.end(), [](auto& a, auto& b) { return _wcsicmp(a.c_str(), b.c_str()) < 0; });
        std::vector<wchar_t> block;
        for (const auto& entry : list) {
            block.insert(block.end(), entry.begin(), entry.end());
            block.push_back(0);
        }
        block.push_back(0);
        return block;
    }

    void start(fs::path const& directory, fs::path const& storage) {
        const auto home = directory / L"runtime";
        const auto java = home / L"bin/java.exe";
        for (auto name : {L"runtime/bin/java.exe",L"runtime/bin/server/jvm.dll",L"runtime/lib/modules",
            L"lib/vibeview-core.jar",L"lib/ysm-jolt-physics.jar",L"native/ysm.dll",L"native/toolbox-physics.dll",L"web/index.html"})
            require(fs::is_regular_file(directory / name), wstring(L"应用文件缺失。请完整解压压缩包。\n") + name);
        job.reset(CreateJobObjectW(nullptr, nullptr));
        JOBOBJECT_EXTENDED_LIMIT_INFORMATION limits{};
        limits.BasicLimitInformation.LimitFlags = JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE;
        require(job && SetInformationJobObject(job.value, JobObjectExtendedLimitInformation, &limits, sizeof(limits)),
            L"无法建立服务进程组。");
        SECURITY_ATTRIBUTES inherit{sizeof(SECURITY_ATTRIBUTES), nullptr, TRUE};
        Handle output, input(CreateFileW(L"NUL", GENERIC_READ, FILE_SHARE_READ | FILE_SHARE_WRITE, &inherit, OPEN_EXISTING, 0, nullptr));
        require(input && CreatePipe(&pipe.value, &output.value, &inherit, 65536)
            && SetHandleInformation(pipe.value, HANDLE_FLAG_INHERIT, 0), L"无法连接本机服务。");
        STARTUPINFOEXW startup{};
        startup.StartupInfo.cb = sizeof(startup);
        startup.StartupInfo.dwFlags = STARTF_USESTDHANDLES;
        startup.StartupInfo.hStdInput = input.value;
        startup.StartupInfo.hStdOutput = startup.StartupInfo.hStdError = output.value;
        SIZE_T size = 0;
        InitializeProcThreadAttributeList(nullptr, 1, 0, &size);
        std::vector<BYTE> attributes(size);
        startup.lpAttributeList = reinterpret_cast<PPROC_THREAD_ATTRIBUTE_LIST>(attributes.data());
        require(InitializeProcThreadAttributeList(startup.lpAttributeList, 1, 0, &size), L"无法设置进程参数。");
        Owned<PPROC_THREAD_ATTRIBUTE_LIST,DeleteProcThreadAttributeList> attrs(startup.lpAttributeList);
        HANDLE allowed[] = {input.value, output.value};
        require(UpdateProcThreadAttribute(attrs.value, 0, PROC_THREAD_ATTRIBUTE_HANDLE_LIST, allowed, sizeof(allowed), nullptr, nullptr),
            L"无法设置进程通信。");
        auto environmentBlock = environment(home);
        scratchParent = fs::canonical(storage) / L"temp";
        fs::create_directories(scratchParent);
        require(fs::canonical(scratchParent) == scratchParent, L"临时目录不能指向其他位置。");
        const auto session = scratchParent / (L"session-" + randomHex());
        require(fs::create_directory(session), L"无法创建独立的模型处理目录。");
        scratch = session;
        wstring cmd = L"\"" + java.wstring() + L"\" -Dfile.encoding=UTF-8 -Djava.awt.headless=true "
            L"\"-Djava.io.tmpdir=" + scratch.wstring() + L"\" \"-XX:ErrorFile=" + (storage/L"java-error-%p.log").wstring()
            + L"\" -cp \"lib\\*\" vibeview.core.PreviewServer native\\ysm.dll web 0";
        PROCESS_INFORMATION child{};
        require(CreateProcessW(java.c_str(), cmd.data(), nullptr, nullptr, TRUE, CREATE_SUSPENDED | CREATE_NO_WINDOW |
            CREATE_UNICODE_ENVIRONMENT | EXTENDED_STARTUPINFO_PRESENT, environmentBlock.data(), directory.c_str(), &startup.StartupInfo, &child),
            L"随附 Java 无法启动。请检查应用文件是否完整。");
        process.reset(child.hProcess);
        Handle thread(child.hThread);
        pid = child.dwProcessId;
        if (!AssignProcessToJobObject(job.value, process.value) || ResumeThread(thread.value) == DWORD(-1)) {
            TerminateProcess(process.value, 1);
            fail(L"无法管理本机服务进程。");
        }
    }

    void pump() {
        constexpr std::string_view marker = "YSM Toolbox http://127.0.0.1:";
        for (int i = 0; pipe && i < 64; ++i) {
            DWORD has = 0, n = 0;
            char buffer[8192];
            if (!PeekNamedPipe(pipe.value, nullptr, 0, nullptr, &has, nullptr) || has == 0 ||
                !ReadFile(pipe.value, buffer, std::min<DWORD>(has, sizeof(buffer)), &n, nullptr) || !n) break;
            log.append(buffer,n);
            if (log.size() > 16000) log.erase(0, log.size() - 16000);
            if (port) continue;
            pending.append(buffer, n);
            for (;;) {
                auto newline = pending.find('\n');
                if (newline == string::npos) break;
                std::string_view line(pending.data(), newline);
                if (line.ends_with('\r')) line.remove_suffix(1);
                if (line.starts_with(marker)) {
                    unsigned short value{};
                    const char* end = line.data()+line.size();
                    auto result = std::from_chars(line.data()+marker.size(), end, value);
                    if (result.ec == std::errc() && result.ptr == end && value) port = value;
                }
                pending.erase(0, newline+1);
            }
            if (pending.size() > 65536) pending.clear();
        }
        if (process && WaitForSingleObject(process.value, 0) != WAIT_TIMEOUT) fail(L"本机 Java 服务意外退出。");
    }

    void stop() noexcept {
        job.reset();
        const bool stopped = !process || WaitForSingleObject(process.value, 5000) == WAIT_OBJECT_0;
        process.reset();
        pipe.reset();
        // A process group can be closed mid-export. Clean only the private
        // directory made for this run; never enumerate other sessions.
        if (stopped && !scratch.empty()) try {
            if (scratch.is_absolute() && scratch.parent_path() == scratchParent &&
                scratch.filename().wstring().starts_with(L"session-") && fs::canonical(scratch) == scratch) {
                for (const auto& node : fs::recursive_directory_iterator(scratch)) {
                    if (GetFileAttributesW(node.path().c_str()) & FILE_ATTRIBUTE_REPARSE_POINT) return;
                }
                fs::remove_all(scratch);
                scratch.clear();
            }
        } catch (...) {}
    }

    // Registrations are made only after an OS selection or an exact match
    // with a recorded folder. The WebView never receives the session key.
    IJsonValue grant(const wstring& type, const std::vector<wstring>& paths) const {
        JsonObject body;
        set(body, L"type", type);
        JsonArray list;
        for (const auto& path : paths) list.Append(JsonValue::CreateStringValue(path));
        body.SetNamedValue(L"paths", list);
        return hostRequest(L"/api/desktop/register",body);
    }

    IJsonValue locate(const wstring& grantId, const wstring& relative) const {
        JsonObject body;
        set(body,L"grant",grantId);
        set(body,L"path",relative);
        return hostRequest(L"/api/desktop/locate",body);
    }

    IJsonValue hostRequest(const wchar_t* route, const JsonObject& body) const {
        auto bytes = winrt::to_string(body.Stringify());
        require(bytes.size() <= 1024*1024, L"本次选择的路径过多。请分批打开。");
        Internet http(WinHttpOpen(product, WINHTTP_ACCESS_TYPE_NO_PROXY, WINHTTP_NO_PROXY_NAME, WINHTTP_NO_PROXY_BYPASS, 0));
        require(http && WinHttpSetTimeouts(http.value, 1000, 2000, 10000, 30000), L"无法建立本机连接。");
        Internet connection(WinHttpConnect(http.value, L"127.0.0.1", port, 0));
        require(bool(connection), L"无法连接本机 Java 服务。");
        Internet request(WinHttpOpenRequest(connection.value, L"POST", route, nullptr,
            WINHTTP_NO_REFERER, WINHTTP_DEFAULT_ACCEPT_TYPES, 0));
        DWORD disabled = WINHTTP_DISABLE_REDIRECTS | WINHTTP_DISABLE_COOKIES | WINHTTP_DISABLE_AUTHENTICATION;
        require(request && WinHttpSetOption(request.value, WINHTTP_OPTION_DISABLE_FEATURE, &disabled, sizeof(disabled)),
            L"无法与本机服务交互。");
        const wstring headers = L"Content-Type: application/json\r\nX-YSM-Session: " + secret + L"\r\n";
        auto length = static_cast<DWORD>(bytes.size());
        require(WinHttpSendRequest(request.value, headers.c_str(), static_cast<DWORD>(headers.size()), bytes.data(), length, length, 0)
            && WinHttpReceiveResponse(request.value, nullptr), L"打开操作超时。请稍后重试。");
        DWORD status = 0, size = sizeof(status);
        require(WinHttpQueryHeaders(request.value, WINHTTP_QUERY_STATUS_CODE | WINHTTP_QUERY_FLAG_NUMBER,
            WINHTTP_HEADER_NAME_BY_INDEX, &status, &size, WINHTTP_NO_HEADER_INDEX), L"本机服务未返回状态。");
        string response;
        for (;;) {
            DWORD n = 0;
            char chunk[8192];
            require(WinHttpReadData(request.value, chunk, sizeof(chunk), &n), L"读取服务响应失败。");
            if (!n) break;
            require(response.size() + n <= 2*1024*1024, L"选择的文件过多。请分批打开。");
            response.append(chunk,n);
        }
        if (status < 200 || status >= 300) {
            auto message = response.empty() ? L"本机服务拒绝了该操作。" : wstring(winrt::to_hstring(response.substr(0,1024)));
            fail(message);
        }
        return JsonValue::Parse(winrt::to_hstring(response));
    }
};
} // namespace toolbox
