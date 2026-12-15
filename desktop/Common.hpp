#pragma once

#define WIN32_LEAN_AND_MEAN
#define NOMINMAX
// Keep local source paths out of WinRT error metadata in the public binary.
#define WINRT_NO_SOURCE_LOCATION
#include <windows.h>
#include <bcrypt.h>
#include <dwmapi.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <winhttp.h>
#include <wrl.h>
#include <winrt/Windows.Foundation.Collections.h>
#include <winrt/Windows.Data.Json.h>
#include <algorithm>
#include <array>
#include <charconv>
#include <cstdint>
#include <filesystem>
#include <fstream>
#include <limits>
#include <memory>
#include <optional>
#include <sstream>
#include <string>
#include <string_view>
#include <utility>
#include <vector>

namespace toolbox {
namespace fs = std::filesystem;
using namespace winrt::Windows::Data::Json;
using std::string, std::wstring, std::wstring_view;
using Microsoft::WRL::ComPtr;
#ifdef _M_IX86
constexpr bool lite = true;
constexpr wchar_t title[] = L"YSM工具箱 · 32位兼容版";
#else
constexpr bool lite = false;
constexpr wchar_t title[] = L"YSM工具箱";
#endif
constexpr wchar_t product[] = L"YSMToolbox";

struct Failure { wstring message; };
[[noreturn]] inline void fail(wstring message) { throw Failure{std::move(message)}; }
inline void require(bool test, const wstring& message) { if (!test) fail(message); }

inline wstring explain() {
    try { throw; }
    catch (const Failure& e) { return e.message; }
    catch (const winrt::hresult_error& e) { return wstring(e.message()); }
    catch (const std::exception& e) {
        try { return wstring(winrt::to_hstring(e.what())); } catch (...) {}
        return L"文件或目录不可用。请检查读取和写入权限。";
    }
    catch (...) { return L"桌面服务未能完成操作。"; }
}

inline wstring json(const JsonObject& value) { return wstring(value.Stringify()); }
inline wstring named(const JsonObject& obj, const wchar_t* key) {
    if (!obj || !obj.HasKey(key)) return {};
    const auto value = obj.Lookup(key);
    return value.ValueType() == JsonValueType::String ? wstring(value.GetString()) : wstring{};
}
inline JsonObject object(const JsonObject& obj, const wchar_t* key) {
    if (obj && obj.HasKey(key) && obj.Lookup(key).ValueType() == JsonValueType::Object)
        return obj.GetNamedObject(key);
    return JsonObject{};
}
inline void set(JsonObject const& obj, const wchar_t* key, const wstring& value) {
    obj.SetNamedValue(key, JsonValue::CreateStringValue(value));
}
inline void number(JsonObject const& obj, const wchar_t* key, double value) {
    obj.SetNamedValue(key, JsonValue::CreateNumberValue(value));
}

template<class T, auto release>
struct Owned {
    T value{};
    explicit Owned(T initial = {}) : value(initial) {}
    Owned(Owned const&) = delete;
    Owned& operator=(Owned const&) = delete;
    ~Owned() { reset(); }
    void reset(T replacement = {}) {
        if (value && value != reinterpret_cast<T>(INVALID_HANDLE_VALUE)) release(value);
        value = replacement;
    }
    explicit operator bool() const { return value && value != reinterpret_cast<T>(INVALID_HANDLE_VALUE); }
};
using Handle = Owned<HANDLE, CloseHandle>;
using Internet = Owned<HINTERNET, WinHttpCloseHandle>;
using TaskString = Owned<PWSTR, CoTaskMemFree>;

inline wstring randomHex() {
    std::array<UCHAR,32> bytes{};
    require(BCryptGenRandom(nullptr, bytes.data(), static_cast<ULONG>(bytes.size()), BCRYPT_USE_SYSTEM_PREFERRED_RNG) == 0,
        L"不能创建本机服务会话。");
    constexpr wchar_t digits[] = L"0123456789abcdef";
    wstring value;
    for (auto b : bytes) { value += digits[b >> 4]; value += digits[b & 15]; }
    return value;
}

inline fs::path executableDirectory() {
    std::array<wchar_t,32768> path{};
    auto n = GetModuleFileNameW(nullptr, path.data(), static_cast<DWORD>(path.size()));
    require(n && n < path.size(), L"找不到程序所在目录。");
    return fs::path(path.data()).parent_path();
}
inline fs::path userDirectory() {
    TaskString dir;
    winrt::check_hresult(SHGetKnownFolderPath(FOLDERID_LocalAppData, KF_FLAG_CREATE, nullptr, &dir.value));
    return fs::path(dir.value) / product;
}

inline void writeAtomic(fs::path const& destination, const string& text) {
    const fs::path temp = destination.parent_path() / (L"pending-" + randomHex() + L".tmp");
    Handle file(CreateFileW(temp.c_str(), GENERIC_WRITE, 0, nullptr, CREATE_NEW, FILE_ATTRIBUTE_NORMAL, nullptr));
    require(bool(file), L"无法写入配置目录。");
    DWORD n = 0;
    bool done = WriteFile(file.value, text.data(), static_cast<DWORD>(text.size()), &n, nullptr)
        && n == text.size() && FlushFileBuffers(file.value);
    file.reset();
    if (!done || !MoveFileExW(temp.c_str(), destination.c_str(), MOVEFILE_REPLACE_EXISTING | MOVEFILE_WRITE_THROUGH)) {
        DeleteFileW(temp.c_str());
        fail(L"配置保存失败，已有配置未更改。");
    }
}

struct Preferences {
    const fs::path directory;
    const fs::path file;
    JsonObject data;
    JsonObject window;
    std::vector<wstring> recent;
    bool readOnly = false;

    explicit Preferences(fs::path path) : directory(std::move(path)), file(directory / L"settings.json") {
        fs::create_directories(directory);
        if (!fs::exists(file)) return;
        try {
            auto length = fs::file_size(file);
            require(length <= 2 * 1024 * 1024, L"配置过大");
            string text(static_cast<size_t>(length), '\0');
            std::ifstream input(file, std::ios::binary);
            require(static_cast<bool>(input.read(text.data(), text.size())), L"配置读取失败");
            auto root = JsonObject::Parse(winrt::to_hstring(text));
            if (root.GetNamedNumber(L"schema", 1) > 1) { readOnly = true; return; }
            data = object(root, L"settings");
            window = object(root, L"window");
            if (root.HasKey(L"folders") && root.Lookup(L"folders").ValueType() == JsonValueType::Array) {
                for (auto item : root.GetNamedArray(L"folders")) {
                    if (item.ValueType() != JsonValueType::String || recent.size() >= 10) continue;
                    wstring pathValue(item.GetString());
                    if (pathValue.find(L'\0') == wstring::npos && fs::path(pathValue).is_absolute())
                        recent.push_back(std::move(pathValue));
                }
            }
        } catch (...) {
            // Keep malformed preferences for recovery. Never replace a future schema.
            std::error_code error;
            fs::copy_file(file, directory / (L"settings-damaged-" + randomHex().substr(0,10) + L".json"), error);
            if (error) readOnly = true;
        }
    }

    void save() const {
        require(!readOnly, L"检测到较新或暂时无法读取的配置。当前会话不会覆盖它。");
        JsonObject root;
        number(root, L"schema", 1);
        root.SetNamedValue(L"settings", data);
        root.SetNamedValue(L"window", window);
        JsonArray folders;
        for (auto const& path : recent) folders.Append(JsonValue::CreateStringValue(path));
        root.SetNamedValue(L"folders", folders);
        auto text = winrt::to_string(root.Stringify());
        require(text.size() <= 2 * 1024 * 1024, L"桌面配置超过 2 MiB。");
        writeAtomic(file, text);
    }

    void replace(const JsonObject& next) {
        JsonObject old = data;
        data = next;
        try { save(); } catch (...) { data = old; throw; }
    }
    bool known(wstring const& path) const {
        return std::find(recent.begin(), recent.end(), path) != recent.end();
    }
    void remember(const wstring& path) {
        std::erase(recent, path);
        recent.insert(recent.begin(), path);
        if (recent.size() > 10) recent.resize(10);
        if (!readOnly) save();
    }
};
} // namespace toolbox
