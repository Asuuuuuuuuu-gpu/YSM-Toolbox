// Keep these decisions static so Vite can remove unused service clients.
// The local browser shares the Java service, but has no WebView bridge.
declare const __TOOLBOX_PLATFORM__:'local'|'pages'|'android'|'win32';
export const platform=typeof __TOOLBOX_PLATFORM__==='undefined'?'local':__TOOLBOX_PLATFORM__;
export const standalone=platform!=='local';
export const hasModelService=!standalone;
export const canExport=hasModelService;
declare const __TOOLBOX_JOLT__:boolean;
export const portableJolt=typeof __TOOLBOX_JOLT__!=='undefined' && __TOOLBOX_JOLT__ &&
    typeof WebAssembly!=='undefined' && typeof Worker!=='undefined';
export const hasJolt=portableJolt || hasModelService;
export const canPickFolder=platform!=='android';
export const multiSelect=platform!=='android';
export const modelAccept=hasModelService?'.ysm,.mxc,.zip':'.ysm,.zip,application/zip';
export const desktopLink=platform==='pages'?'../':undefined;
export const edition=hasModelService?'':platform==='win32'?'32位兼容版':'轻量版';
export const supportedModels=hasModelService?'可读取 .ysm、.mxc、.zip，以及含 ysm.json 或 main.json 和 arm.json 的目录。':
    edition+'支持含 ysm.json 的 YSM v1、v2、源模型 ZIP'+(canPickFolder?' 和文件夹':'')+'。YSM v3、MXC 和旧版源目录请使用 Windows 完整版。';
