#pragma once
#include "Service.hpp"
#include <future>

namespace toolbox {
inline std::vector<wstring> choose(HWND owner, const wstring& type) {
    const bool model = type == L"choose.model";
    const bool output = type == L"choose.output";
    ComPtr<IFileOpenDialog> dialog;
    winrt::check_hresult(CoCreateInstance(CLSID_FileOpenDialog, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&dialog)));
    FILEOPENDIALOGOPTIONS options{};
    winrt::check_hresult(dialog->GetOptions(&options));
    options |= FOS_FORCEFILESYSTEM | FOS_PATHMUSTEXIST | FOS_NOCHANGEDIR | FOS_DONTADDTORECENT;
    options |= model ? FOS_ALLOWMULTISELECT | FOS_FILEMUSTEXIST : FOS_PICKFOLDERS;
    winrt::check_hresult(dialog->SetOptions(options));
    winrt::check_hresult(dialog->SetTitle(model ? L"选择模型" : (output ? L"选择导出目录" : L"选择模型文件夹")));
    winrt::check_hresult(dialog->SetOkButtonLabel(model ? L"打开" : (output ? L"选择此目录" : L"读取文件夹")));
    if (model) {
        const COMDLG_FILTERSPEC types[] = {
            {L"模型文件 (*.ysm, *.mxc, *.zip, *.7z)", L"*.ysm;*.mxc;*.zip;*.7z"},
            {L"YSM 模型", L"*.ysm"}, {L"MXC 模型", L"*.mxc"}, {L"压缩包", L"*.zip;*.7z"}
        };
        winrt::check_hresult(dialog->SetFileTypes(static_cast<UINT>(std::size(types)), types));
    }
    auto hr = dialog->Show(owner);
    if (hr == HRESULT_FROM_WIN32(ERROR_CANCELLED)) return {};
    winrt::check_hresult(hr);
    ComPtr<IShellItemArray> items;
    winrt::check_hresult(dialog->GetResults(&items));
    DWORD count{};
    winrt::check_hresult(items->GetCount(&count));
    std::vector<wstring> selected;
    for (DWORD i = 0; i < count; ++i) {
        ComPtr<IShellItem> item;
        TaskString path;
        winrt::check_hresult(items->GetItemAt(i, &item));
        winrt::check_hresult(item->GetDisplayName(SIGDN_FILESYSPATH, &path.value));
        fs::path absolute(path.value);
        require(absolute.is_absolute(), L"请选择磁盘上的文件或文件夹。");
        if (model) {
            auto extension = absolute.extension();
            require(!_wcsicmp(extension.c_str(), L".ysm") || !_wcsicmp(extension.c_str(), L".mxc") ||
                !_wcsicmp(extension.c_str(), L".zip") || !_wcsicmp(extension.c_str(), L".7z"), L"只支持 .ysm、.mxc、.zip 和 .7z 模型。");
        }
        selected.push_back(absolute.wstring());
    }
    return selected;
}


struct Registration {
    wstring id, type, selected;
    wstring result, error;
};

inline void revealModel(const JsonObject& location, bool test) {
    const auto path = named(location,L"path");
    require(fs::path(path).is_absolute(), L"无法定位模型，请刷新列表。");
    const bool folder = location.GetNamedBoolean(L"folder");
    const auto attrs = GetFileAttributesW(path.c_str());
    require(attrs != INVALID_FILE_ATTRIBUTES && !(attrs & FILE_ATTRIBUTE_REPARSE_POINT) &&
        bool(attrs & FILE_ATTRIBUTE_DIRECTORY) == folder,L"模型位置已变更，请刷新列表。");
    if (folder) {
        if (!test) require(reinterpret_cast<INT_PTR>(ShellExecuteW(nullptr,L"explore",path.c_str(),nullptr,nullptr,SW_SHOWNORMAL)) > 32,
            L"无法打开模型目录，请检查文件权限。");
        return;
    }
    // Use the shell item ID, not an explorer.exe command line. Never execute a model.
    Owned<PIDLIST_ABSOLUTE,CoTaskMemFree> item;
    winrt::check_hresult(SHParseDisplayName(path.c_str(),nullptr,&item.value,0,nullptr));
    if (!test) winrt::check_hresult(SHOpenFolderAndSelectItems(item.value,0,nullptr,0));
}

struct Bridge {
    HWND window;
    Preferences& preferences;
    const Service& service;
    bool test;

    // Dispatch file pickers on the STA and perform Java I/O on a worker.
    // A large model conversion can otherwise stall all window input.
    std::optional<JsonObject> respond(JsonObject const& input, std::future<Registration>& pending) {
        JsonObject response;
        auto id = named(input,L"id"), type = named(input, L"type");
        set(response,L"id",id);
        try {
            if (type == L"settings.get" || type == L"settings.set") {
                if (type == L"settings.set") {
                    require(input.HasKey(L"data") && input.Lookup(L"data").ValueType() == JsonValueType::Object, L"配置应为对象。");
                    preferences.replace(input.GetNamedObject(L"data"));
                }
                response.SetNamedValue(L"data",preferences.data);
            } else {
                std::vector<wstring> paths;
                if (type == L"reveal.model") {
                    auto data = object(input,L"data");
                    paths = {named(data,L"grant"),named(data,L"path")};
                    require(!paths.front().empty() && data.HasKey(L"path"),L"缺少模型位置。");
                } else if (type == L"drop.item") {
                    const auto path = named(input,L"nativeDrop");
                    require(!path.empty(),L"请通过选择器打开模型。");
                    type = object(input,L"data").GetNamedBoolean(L"folder",false) ? L"choose.folder" : L"choose.model";
                    paths.push_back(path);
                } else if (type == L"reopen.folder") {
                    const auto path = named(object(input, L"data"), L"path");
                    require(preferences.known(path), L"请通过选择器重新授权此目录。");
                    type = L"choose.folder";
                    paths.push_back(path);
                } else {
                    require(type == L"choose.folder" || type == L"choose.model" || type == L"choose.output", L"未知的桌面操作。");
                    require(!test, L"自动检查期间不打开系统选择器。");
                    paths = choose(window,type);
                }
                if (paths.empty()) response.SetNamedValue(L"data",JsonValue::CreateNullValue());
                else {
                    pending = std::async(std::launch::async, [server=&service,id,type,paths=std::move(paths)] {
                        Registration reply{id,type,paths.front(),{},{}};
                        try {
                            winrt::init_apartment();
                            try {
                                auto result = type == L"reveal.model" ? server->locate(paths[0],paths[1]) : server->grant(type,paths);
                                reply.result = wstring(result.Stringify());
                            }
                            catch (...) { reply.error = explain(); }
                            winrt::uninit_apartment();
                        } catch (...) { reply.error = explain(); }
                        return reply;
                    });
                    return std::nullopt;
                }
            }
            response.SetNamedValue(L"ok", JsonValue::CreateBooleanValue(true));
        } catch (...) {
            set(response,L"error",explain());
            response.SetNamedValue(L"ok",JsonValue::CreateBooleanValue(false));
        }
        return response;
    }

    JsonObject complete(Registration const& reply) {
        JsonObject response;
        set(response,L"id",reply.id);
        try {
            if (!reply.error.empty()) fail(reply.error);
            if (reply.type == L"reveal.model") {
                revealModel(JsonObject::Parse(reply.result),test);
                response.SetNamedValue(L"data",JsonValue::CreateNullValue());
                response.SetNamedValue(L"ok",JsonValue::CreateBooleanValue(true));
                return response;
            }
            auto registered = JsonArray::Parse(reply.result);
            require(registered.Size() != 0,L"本机服务未返回选择结果。");
            if (reply.type == L"choose.folder") {
                auto canonical = named(registered.GetObjectAt(0),L"path");
                preferences.remember(canonical.empty() ? reply.selected : canonical);
            }
            response.SetNamedValue(L"data",registered);
            response.SetNamedValue(L"ok",JsonValue::CreateBooleanValue(true));
        } catch (...) {
            set(response,L"error",explain());
            response.SetNamedValue(L"ok",JsonValue::CreateBooleanValue(false));
        }
        return response;
    }
};
} // namespace toolbox
