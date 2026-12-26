import {maxBytes} from './archive.ts';
import {effectConfig,resourcePath,shaderPaths,validateEffects} from './effectConfig.ts';
import {check} from './effectParameters.ts';
import {materialize} from './nativeFile.ts';
import {imageInfo,imageFormats,base64} from './packed/images.ts';
import type {Target} from './types.ts';

export function updateOptions(extra:unknown,shadow:unknown){
    const options:Pick<Target,'individualExtraPlayerUpdate'|'individualShadowPlayerUpdate'>={};
    for(const [name,v] of [['individualExtraPlayerUpdate',extra],['individualShadowPlayerUpdate',shadow]] as const){
        if(v===undefined)continue;
        if(typeof v!=='boolean')throw Error('模型配置 '+name+' 需要布尔值');
        options[name]=v;
    }
    return options;
}

export function modelResources(get:(key:string)=>File,used:Set<string>,warnings:string[],signal?:AbortSignal){
    const imageCache=new Map<string,string>();
    let total=0;
    async function load(path:string,limit=maxBytes){
        signal?.throwIfAborted();
        const file=get(path);
        if(file.size>limit)throw Error(path+' 超出 '+limit+' 字节限制');
        if((total+=file.size)>maxBytes)throw Error('模型特效与纹理资源超过 256 MiB');
        const resolved=await materialize(file,signal);
        signal?.throwIfAborted();
        return resolved;
    }
    async function read(path:string,limit?:number){
        const file=await load(path,limit);
        const bytes=await file.arrayBuffer();
        signal?.throwIfAborted();
        try{return new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
        catch{throw Error(path+' 需要使用 UTF-8 编码')}
    }
    async function image(path:string,legacy?: (file:File)=>Promise<string>){
        const cached=imageCache.get(path);
        if(cached!==undefined)return cached;
        used.add(path);
        const file=await load(path);
        const bytes=new Uint8Array(await file.arrayBuffer());
        signal?.throwIfAborted();
        let info;
        try{info=imageInfo(bytes)}
        catch(e){
            // Existing skins may use an additional browser-native encoding.
            // Never apply this fallback to effect images or oversized textures.
            if(legacy&&!(e instanceof RangeError))return legacy(file);
            throw Error(path+' · '+(e as Error).message);
        }
        if(Math.max(info.width,info.height)>4096)warnings.push(path+' · 长边超过 4096 像素，低配置设备可能无法完整显示。');
        const url='data:image/'+imageFormats[info.encoding].toLowerCase()+';base64,'+base64(bytes);
        imageCache.set(path,url);
        return url;
    }
    async function effects(value:unknown,target:Target){
        const path=resourcePath(value);
        const config=effectConfig(await read(path),path);
        check(target.geometry.main,'未找到主模型 '+target.id);
        validateEffects(config,new Set(target.geometry.main.map(b=>b.name)),target.kind==='player');
        for(const e of config.effects)for(const [,file] of shaderPaths(e)){
            if(!Object.hasOwn(config.snippets,file))config.snippets[file]=await read(file,65536);
        }
        for(const [key,file] of Object.entries(config.textures))config.textures[key]=await image(file);
        return config;
    }
    return {image,effects};
}
