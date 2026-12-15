import {MiB} from './archive.ts';
import {materialize} from './nativeFile.ts';
import {modelJson} from './modelJson.ts';

export const packJson='ysm-pack.json',packPng='ysm-pack.png';
export interface PackText {name:string;description:string}
export interface PackManifest extends PackText {lang?:Record<string,Partial<PackText>>}
export interface ModelPack extends PackText {
    manifest:PackManifest;
    cover?:File;
    warning?:string;
}

const text=(s:unknown)=>typeof s==='string'?s.trim():'';
const code=(s:string)=>s.toLowerCase().replaceAll('-','_');
function translations(raw:unknown){
    const lang:NonNullable<PackManifest['lang']>=Object.create(null);
    if(raw && typeof raw==='object' && !Array.isArray(raw)){
        for(const [locale,fields] of Object.entries(raw)){
            if(!fields || typeof fields!=='object' || Array.isArray(fields))continue;
            const name=text(fields.name),description=text(fields.description);
            if(name||description)lang[code(locale)]={...(name && {name}),...(description && {description})};
        }
    }
    return lang;
}

// The toolbox UI uses zh_cn. Follow YSM's selected locale, en_us, then
// per-field manifest defaults. An absent title falls back to the directory.
export function packText(manifest:PackManifest,locale='zh_cn'):PackText{
    const local=manifest.lang?.[code(locale)]??manifest.lang?.en_us;
    return {name:local?.name||manifest.name,description:local?.description||manifest.description};
}

export async function packCover(file:File,signal?:AbortSignal){
    if(file.size>16*MiB)throw Error('封面超过 16 MiB');
    const png=await materialize(file,signal);
    const header=new DataView(await png.slice(0,24).arrayBuffer());
    signal?.throwIfAborted();
    if(header.byteLength<24 || header.getUint32(0)!==0x89504e47 || header.getUint32(4)!==0x0d0a1a0a ||
        header.getUint32(12)!==0x49484452)throw Error('封面必须为 PNG 图片');
    const width=header.getUint32(16),height=header.getUint32(20);
    if(!width || !height || width*height>16*1024*1024)throw Error('封面尺寸无效或超过 1600 万像素');
    return png;
}

export async function readPack(files:ReadonlyMap<string,File>,fallback:string,signal?:AbortSignal):Promise<ModelPack>{
    const json=files.get(packJson),png=files.get(packPng);
    let manifest:PackManifest={name:fallback,description:''},cover:File|undefined;
    const warnings:string[]=[];
    const warn=(error:unknown)=>{
        signal?.throwIfAborted();
        warnings.push(error instanceof Error?error.message:String(error));
    };
    signal?.throwIfAborted();
    if(json)try{
        if(json.size>MiB)throw Error(packJson+' 超过 1 MiB');
        const {data}=modelJson(await (await materialize(json,signal)).text(),packJson,warnings);
        if(!data || Array.isArray(data) || typeof data!=='object')throw Error(packJson+' 应为 JSON 对象');
        manifest={name:text(data.name)||fallback,description:text(data.description),lang:translations(data.lang)};
    }catch(error){warn(error)}
    if(png)try{cover=await packCover(png,signal)}catch(error){warn(error)}
    signal?.throwIfAborted();
    return {...packText(manifest),manifest,cover,warning:warnings.join(' · ')||undefined};
}
