// Keep these decisions static so Vite can remove unused service clients.
// The local browser shares the Java service, but has no WebView bridge.
declare const __TOOLBOX_PLATFORM__:'local'|'pages'|'android';
export const platform=typeof __TOOLBOX_PLATFORM__==='undefined'?'local':__TOOLBOX_PLATFORM__;
export const standalone=platform!=='local';
export const hasModelService=!standalone;
export const canReadLegacy=()=>typeof BigInt!=='undefined' && typeof Blob.prototype.stream==='function' &&
    typeof DecompressionStream!=='undefined' && !!globalThis.crypto?.subtle;
export const canWriteLegacy=()=>canReadLegacy() && typeof CompressionStream!=='undefined';
declare const __TOOLBOX_FORMATS__:boolean;
export const sharedFormats=(typeof __TOOLBOX_FORMATS__==='undefined'?standalone:__TOOLBOX_FORMATS__) &&
    typeof WebAssembly!=='undefined' && typeof BigInt!=='undefined';
export const canCompile=sharedFormats || hasModelService;
export const canExport=canCompile || canWriteLegacy();
declare const __TOOLBOX_JOLT__:boolean;
export const portableJolt=typeof __TOOLBOX_JOLT__!=='undefined' && __TOOLBOX_JOLT__ &&
    typeof WebAssembly!=='undefined' && typeof Worker!=='undefined';
export const hasJolt=portableJolt || hasModelService;
export const useDocumentTree=platform==='android';
export const modelAccept='.ysm,.mxc,.zip,.7z,application/zip,application/x-7z-compressed';
// A standalone copy of the viewer may have no download page in its parent.
export const desktopLink=platform==='pages'
    ? typeof location==='undefined' || /\/viewer\/(?:index\.html)?$/i.test(location.pathname)
        ? '../' : 'https://asuuuuuuuuu-gpu.github.io/YSM-Toolbox/#downloads'
    : undefined;
export const edition=platform==='android'?'安卓版':platform==='pages'?'网页版':'';
export const supportedModels='可读取 .ysm、.mxc、.zip、.7z、模型包和源模型目录。旧版源模型需同时包含 main.json 和 arm.json。';
