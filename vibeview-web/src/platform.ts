// Defined by Vite at build time. The desktop host and development server
// can use the local Java service. Static files and the APK never send models.
declare const __TOOLBOX_PLATFORM__:'local'|'pages'|'android'|'win32';
export const platform=typeof __TOOLBOX_PLATFORM__==='undefined'?'local':__TOOLBOX_PLATFORM__;
export const standalone=platform!=='local';
export const android=platform==='android';
export const edition=platform==='win32'?'32位兼容版':'轻量版';
export const supportedModels=edition+'支持含 ysm.json 的 YSM v1、v2、源模型 ZIP'+(android?'':' 和文件夹')+'。YSM v3、MXC 和旧版源目录请使用 Windows 完整版。';
