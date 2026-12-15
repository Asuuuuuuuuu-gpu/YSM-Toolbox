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
            {L"模型文件 (*.ysm, *.mxc, *.zip)", L"*.ysm;*.mxc;*.zip"},
            {L"YSM 模型", L"*.ysm"}, {L"MXC 模型", L"*.mxc"}, {L"ZIP 压缩包", L"*.zip"}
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
                !_wcsicmp(extension.c_str(), L".zip"), L"只支持 .ysm、.mxc 和 .zip 模型。");
        }
        selected.push_back(absolute.wstring());
    }
    return selected;
}


struct Registration {
    wstring id, type, selected;
    wstring result, error;
};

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
                if (type == L"reopen.folder") {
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
                            try { reply.result = wstring(server->grant(type,paths).Stringify()); }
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
