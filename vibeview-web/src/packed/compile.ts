import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import * as runtime from '../../../formats/build/programs.mjs';
import {unbase64} from './images.ts';
import {entries,nonempty,stem,utf8,type Raw,type Source} from './source.ts';
import type {V3Model} from './v3Records.ts';
import {maxBytes} from '../archive.ts';

export const sha=(data:Uint8Array)=>bytesToHex(sha256(data));
runtime.setDigest(value=>sha(utf8.encode(value)));

export interface Stats {bones:number;cubes:number;faces:number;heightScale:number;widthScale:number}

export function parseOutput<T>(result:string,context:string):T{
    const values=JSON.parse(result);
    if(values.error!=null)throw Error(context+' · '+values.error);
    return values;
}

export function compiler(source:Source,v3:boolean){
    const merge=source.props.merge_multiline_expr===true;
    const historical=v3||/^[012](?:\.|$)/.test(source.origin);
    const memo=new Map<string,{bytes:Uint8Array;stats:Stats}>();
    let warnings=0,total=0;
    function compile(path:string,role:'model'|'animation'|'controller'){
        const key=path+'\0'+role;
        let cached=memo.get(key);
        if(!cached){
            const text=source.text(path,role);
            const result=role==='model'?runtime.geometryData(text,v3):
                (role==='animation'?runtime.animationData:runtime.controllerData)(text,merge,historical,v3);
            const {data,warnings:problems,...stats}=parseOutput<Stats&{data:string;warnings?:string[]}>(result,path);
            warnings+=problems?.length??0;
            const bytes=unbase64(data);
            if((total+=bytes.length)>maxBytes)throw Error('编译后的模型数据超过 256 MiB');
            cached={bytes,stats};
            memo.set(key,cached);
        }
        return cached;
    }
    function programs(jobs:([string,string]|['lines',string[]])[]){
        const result=runtime.encodePrograms(JSON.stringify(jobs),historical);
        const values=parseOutput<{data:string[][];warnings:string[]}>(result,'Molang');
        warnings+=values.warnings.length;
        return values.data.map(row=>row.map(unbase64));
    }
    const geometry=(path:string)=>compile(path,'model');
    const animation=(path:string)=>compile(path,'animation').bytes;
    const controller=(path:string)=>compile(path,'controller').bytes;
    return {geometry,animation,controller,programs,warnings:()=>warnings};
}
export type Compiler=ReturnType<typeof compiler>;

const string=(value:unknown)=>String(value??'');
const list=(rows:Raw[]|undefined)=>rows?.filter(Boolean)??[];
function number(v:unknown,fallback:number){
    if(v==null)return fallback;
    const result=Number(v);
    if(!Number.isFinite(result))throw Error('ysm.json 出现无效数值 '+String(v));
    return result;
}
function scale(v:unknown,geometry:number){
    const result=Math.fround(number(v,0.7));
    return result===Math.fround(0.7)?geometry:result;
}

export function describe({manifest:{metadata:m},props:p,player}:Source,stats:Stats){
    const authors=list(m?.authors).map(a=>({
        name:string(a.name),role:string(a.role),comment:string(a.comment),contact:entries(a.contact),avatar:string(a.avatar),
    }));
    const metadata=m?{name:string(m.name),tips:string(m.tips),license:string(m.license?.type??'All Rights Reserved'),
        licenseDescription:string(m.license?.desc),authors,links:entries(m.link)}:undefined;
    const texture=player.texture?.[0],first=typeof texture==='string'?texture:texture?.uv;
    if(!nonempty(first))throw Error('缺少玩家模型贴图');
    const properties:V3Model['info']['properties']={
        heightScale:scale(p.height_scale,stats.heightScale),widthScale:scale(p.width_scale,stats.widthScale),
        extra:entries(p.extra_animation),
        buttons:list(p.extra_animation_buttons).map(b=>({
            id:string(b.id),name:string(b.name),sound:string(b.sound),forms:list(b.config_forms).map(f=>({
                type:string(f.type),title:string(f.title),description:string(f.description),value:string(f.value),
                step:number(f.step,1),min:number(f.min,0),max:number(f.max,100),labels:entries(f.labels),
            })),
        })),
        groups:list(p.extra_animation_classify).map(g=>({id:string(g.id),entries:entries(g.extra_animation)})),
        defaultTexture:nonempty(p.default_texture)?p.default_texture:stem(first),previewAnimation:string(p.preview_animation),
        free:!!p.free,renderLayersFirst:!!p.render_layers_first,allCutout:!!(p.force_culling??p.all_cutout),disableRotation:!!p.disable_preview_rotation,
        guiNoLighting:!!p.gui_no_lighting,mergeMultiline:!!p.merge_multiline_expr,
        foreground:string(p.gui_foreground),background:string(p.gui_background),
    };
    return {metadata,properties};
}

export function texturePaths(t:Raw|string){
    if(typeof t==='string')return {uv:t};
    if(!nonempty(t?.uv))throw Error('模型贴图缺少 uv 路径');
    return {uv:t.uv,normal:t.normal as string|undefined,specular:t.specular as string|undefined};
}
