import {materialize} from './desktop.ts';
import {edition,standalone,supportedModels} from './platform.ts';
import {readWheel} from './wheel.ts';
import {Vector3,Euler,MathUtils} from 'three';
import {unzipSync} from 'fflate';
import {packageSource} from './exportModel.ts';
import type {AnimationController,Bone,Bundle,Clip,ControllerState,Cube,Frame,SoundFrame,Target,TimelineFrame,Tracks,Value,Vec} from './types';
type Raw = Record<string,any>;
const deg = MathUtils.degToRad;
const point = ([x,y,z]:Vec) => [-x/16,y/16,z/16];
const angles = ([x,y,z]:Vec) => [-deg(x),-deg(y),deg(z)];
const faces = ['west','east','north','south','up','down'];
const corners = [[3,2,0,1],[6,7,5,4],[2,6,4,0],[7,3,1,5],[3,7,6,2],[0,4,5,1]];

function cubeMesh(c:Raw,b:Raw,w:number,h:number):Cube {
    const [x,y,z] = c.size ?? [1,1,1], [ox,oy,oz] = c.origin ?? [0,0,0];
    const pad = c.inflate ?? b.inflate ?? 0;
    const pivot = new Vector3(...point(c.pivot ?? [0,0,0]));
    const r = angles(c.rotation ?? [0,0,0]);
    const euler = new Euler(r[0],r[1],r[2],'ZYX');
    const pos:number[]=[], uv:number[]=[], pi:number[]=[], ui:number[]=[];
    for(let i=0;i<8;i++){
        const v = new Vector3((-(ox+x)+(i&4 ? x+pad : -pad))/16,
            (oy+(i&2 ? y+pad : -pad))/16,(oz+(i&1 ? z+pad : -pad))/16);
        pos.push(...v.sub(pivot).applyEuler(euler).add(pivot).toArray());
    }
    const [u,v] = Array.isArray(c.uv) ? c.uv : [0,0];
    const [sx,sy,sz] = [x,y,z].map(Math.floor);
    const box=[[u+sz+sx,v+sz,sz,sy],[u,v+sz,sz,sy],[u+sz,v+sz,sx,sy],
        [u+sz+sx+sz,v+sz,sx,sy],[u+sz,v,sx,sz],[u+sz+sx,v+sz,sx,-sz]];
    for(let i=0;i<6;i++){
        const raw=c.uv?.[faces[i]];
        const rect=Array.isArray(c.uv) ? box[i] : raw?.uv && raw?.uv_size ? [...raw.uv,...raw.uv_size] : null;
        if(!rect) continue;
        const [a,bv,du,dv]=rect;
        const left=c.mirror ? a : a+du, right=c.mirror ? a+du : a;
        const offset=uv.length/2;
        uv.push(left/w,bv/h,right/w,bv/h,right/w,(bv+dv)/h,left/w,(bv+dv)/h);
        const order=b.mirror || c.mirror ? [1,0,2,3,...(Array.isArray(c.uv)?[4,5]:[5,4])] : [0,1,2,3,4,5];
        pi.push(...corners[order[i]]);
        ui.push(offset,offset+1,offset+2,offset+3);
    }
    return {pos,uv,pi,ui};
}
function geometry(raw:Raw):Bone[] {
    const geo=raw['minecraft:geometry']?.[0];
    if(!geo?.bones) throw Error('无法读取 Bedrock 骨骼列表');
    return geo.bones.map((b:Raw)=>({name:b.name,parent:b.parent??'',pivot:point(b.pivot??[0,0,0]),
        rotation:angles(b.rotation??[0,0,0]),cubes:(b.cubes??[]).map((c:Raw)=>cubeMesh(c,b,geo.description?.texture_width||64,geo.description?.texture_height||64))}));
}
function frames(raw:any):Frame[] {
    if(raw==null)return [];
    const keyed=typeof raw==='object' && !Array.isArray(raw) ? Object.entries(raw) : [['0',raw]];
    const vector=(v:any)=>v===undefined ? [] : Array.isArray(v) ? v : [v];
    return keyed.map(([t,v]:any)=>({time:Number(t),pre:vector(v?.vector??v?.pre??v?.post??v),
        post:vector(v?.post),smooth:(v?.lerp_mode??v?.easing)==='catmullrom'})).sort((a,b)=>a.time-b.time);
}
function effects(value:unknown):string[]{
    return (Array.isArray(value)?value:[value]).map(entry=>entry?.effect)
        .filter((effect):effect is string=>typeof effect==='string' && !!effect.trim());
}
function clip(raw:Raw,merge:boolean):Clip {
    const bones:Record<string,Tracks>=Object.create(null);
    const timeline:TimelineFrame[]=[];
    for(const [key,value] of Object.entries(raw.timeline??{})){
        const time=Number(key);
        if(!key.trim() || !Number.isFinite(time) || time<0)continue;
        const programs=instructions(value,merge,true);
        if(programs.length)timeline.push({time,programs});
    }
    timeline.sort((first,second)=>first.time-second.time);
    const soundEffects:SoundFrame[]=[];
    for(const [key,value] of Object.entries(raw.sound_effects??{})){
        const time=Number(key);
        if(!key.trim()||!Number.isFinite(time)||time<0)continue;
        for(const effect of effects(value))soundEffects.push({time,effect});
    }
    soundEffects.sort((a,b)=>a.time-b.time);
    // YSM infers length from bone tracks only. Without a timed bone, zero
    // denotes an open-ended clock, even if there are instruction keyframes.
    let last=0;
    for(const [name,channels] of Object.entries<Raw>(raw.bones??{})){
        const tracks:Tracks={};
        for(const key of ['position','rotation','scale'] as const){
            const f=frames(channels[key]);
            if(f.length){tracks[key]=f;last=Math.max(last,f[f.length-1].time)}
        }
        bones[name]=tracks;
    }
    const mode=String(raw.loop).toLowerCase();
    const duration=Number.isFinite(raw.animation_length) && raw.animation_length>=0?raw.animation_length:last;
    return {duration,loop:mode==='true' || mode==='loop',hold:mode==='hold_on_last_frame',
        blendWeight:raw.blend_weight,bones,timeline,soundEffects};
}
function condition(value:unknown,fallback:number):Value {
    if(typeof value==='boolean')return Number(value);
    if(typeof value==='number' || (typeof value==='string' && value.trim()))return value;
    return fallback;
}
function instructions(value:unknown,merge:boolean,timeline=false):string[] {
    if(typeof value==='string')return [value];
    const lines=Array.isArray(value)?value.filter(item=>typeof item==='string'):[];
    // Animation.readTimeline appends a newline to non-empty arrays. Controller
    // instructions are joined only when there are multiple entries.
    if(merge && lines.length && (timeline||lines.length>1))return [lines.join('\n')+(timeline?'\n':'')];
    return lines;
}
function controllerState(raw:Raw,merge:boolean):ControllerState {
    const state:ControllerState={animations:[],transitions:[],
        onEntry:instructions(raw.on_entry,merge),onExit:instructions(raw.on_exit,merge)};
    const sounds=effects(raw.sound_effects);
    if(sounds.length)state.soundEffects=sounds;
    for(const entry of raw.animations??[]){
        if(typeof entry==='string')state.animations.push({name:entry});
        else if(entry && typeof entry==='object'){
            const [name]=Object.keys(entry);
            if(name)state.animations.push({name,condition:condition(entry[name],1)});
        }
    }
    for(const entry of raw.transitions??[]){
        if(!entry || typeof entry!=='object')continue;
        const [target]=Object.keys(entry);
        if(target)state.transitions.push({target,condition:condition(entry[target],0)});
    }
    const blend=raw.blend_transition;
    if(Number.isFinite(blend))state.blendTransition=Math.max(0,blend);
    else if(blend && typeof blend==='object'){
        const points=Object.entries<number>(blend).map(([time,value])=>({time:Number(time),value}))
            .filter(point=>Number.isFinite(point.time) && point.time>=0 && Number.isFinite(point.value))
            .sort((left,right)=>left.time-right.time);
        if(points.length>=2){
            state.blendPoints=points;
            state.blendTransition=points[points.length-1].time;
        }
    }
    return state;
}
function controller(raw:Raw,merge:boolean):AnimationController {
    const states:Record<string,ControllerState>=Object.create(null);
    for(const [name,state] of Object.entries<Raw>(raw.states??{}))states[name]=controllerState(state,merge);
    return {initialState:raw.initial_state??'default',states};
}
async function dataURL(file:Blob):Promise<string>{
    file=await materialize(file);
    return new Promise((resolve,reject)=>{const reader=new FileReader();reader.onload=()=>resolve(String(reader.result));reader.onerror=reject;reader.readAsDataURL(file)});
}
async function normalize(body:Blob,endpoint:string):Promise<Bundle>{
    if(standalone)throw Error(supportedModels);
    const response=await fetch(endpoint,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body});
    if(!response.ok) throw Error((await response.text()).slice(0,300));
    const bundle=await response.json();
    for(const target of bundle.targets){
        target.functions=bundle.functions;
        target.originVersion=bundle.originVersion;
    }
    const packedAudio=bundle.soundCount>0?{count:bundle.soundCount,body,source:endpoint==='/api/normalize/source'}:undefined;
    return {...bundle,packedAudio,source:undefined,format:response.headers.get('X-YSM-Format')??undefined};
}

interface Definition {id:string;kind:NonNullable<Target['kind']>;spec:Raw;matches:string[]}
function renderTargets(files:Raw){
    const result:Definition[]=[{id:'player',kind:'player',matches:[],spec:files.player}];
    function add(kind:'vehicle'|'projectile',source:Raw|Raw[]|undefined,arrow?:Raw){
        // ModelFilesWarper accepts both ID maps and arrays with a match list.
        // Keep each role in its own namespace, as in RawModelAssembler.
        const rows=Object.entries<Raw>(source??{});
        if(arrow)rows.push(['minecraft:arrow',arrow]);
        rows.forEach(([name,spec],i)=>{
            if(!spec)return;
            const matches:string[]=Array.isArray(spec.match)?spec.match.filter((v:unknown)=>typeof v==='string'):[];
            if(!Array.isArray(source)||spec===arrow)matches.push(name);
            if(!matches.length)return;
            result.push({id:kind+'/'+String(i).padStart(4,'0'),kind,spec,matches:[...new Set(matches)]});
        });
    }
    add('projectile',files.projectiles,files.arrow);
    add('vehicle',files.vehicles);
    return result;
}

// An undeclared texture is never added to the source tree or the export manifest.
// Only offer a preview if the unused candidate is unique and its PNG size matches.
export async function previewSkin(files:Map<string,File>,used:Set<string>,missing:string,size?:[number,number]){
    if(!size||!size.every(v=>Number.isInteger(v)&&v>0))return;
    const dir=missing.slice(0,missing.lastIndexOf('/')+1);
    const candidates=Array.from(files.keys()).filter(path=>path.startsWith(dir)&&/^[^/]+\.png$/i.test(path.slice(dir.length))&&!used.has(path));
    if(candidates.length!==1)return;
    const path=candidates[0];
    const file=await materialize(files.get(path)!);
    if(file.size<24)return;
    const header=new DataView(await file.slice(0,24).arrayBuffer());
    if(header.getUint32(0)!==0x89504e47||header.getUint32(4)!==0x0d0a1a0a||header.getUint32(12)!==0x49484452)return;
    if(header.getUint32(16)===size[0]&&header.getUint32(20)===size[1])return {path,file};
}

export async function readFiles(files:Map<string,File>,archiveName?:string):Promise<Bundle>{
    const paths=Array.from(files.keys());
    const root=(path:string)=>path.slice(0,path.lastIndexOf('/')+1);
    const manifests=paths.filter(path=>/(^|\/)ysm\.json$/i.test(path));
    const legacy=paths.filter(path=>/(^|\/)main\.json$/.test(path) && files.has(root(path)+'arm.json'));
    if(!manifests.length && !legacy.length)throw Error('模型缺少 ysm.json，旧版模型需同时包含 main.json 和 arm.json');
    const prefix=root(manifests[0]??legacy[0]);
    if(manifests.length>1 || (!manifests.length && legacy.length>1) || legacy.some(path=>!path.startsWith(prefix)))
        throw Error('请选择只包含一个模型的目录');
    const rootName=prefix.split('/').filter(Boolean).pop()||archiveName;
    const members=new Map<string,File>();
    for(const [key,file] of files){
        if(key.startsWith(prefix))members.set(key===manifests[0]?'ysm.json':key.slice(prefix.length),file);
    }
    if(!manifests.length){
        if(standalone)throw Error(supportedModels);
        // The local YSM parser supplies the historical defaults. Keep the original files for export.
        const source={name:rootName||'模型',files:members};
        const body=await packageSource(source);
        const bundle=await normalize(body,'/api/normalize/source');
        return {...bundle,name:bundle.name||source.name,source,format:'旧版源文件'};
    }
    const get=(name:string)=>{const file=members.get(name);if(!file) throw Error('缺少文件 '+name);return file};
    const json=async(f:File)=>JSON.parse((await f.text()).replace(/^\uFEFF/,''));
    const m=await json(get('ysm.json'));
    if(!m.files?.player) throw Error('模型清单 ysm.json 缺少 files.player。');
    const properties=m.properties??{};
    const merge=properties.merge_multiline_expr===true;
    let playerDescription:Raw|undefined;
    const rootPath=String(m.files.function_path??'').trim()||'functions';
    const folder=rootPath.replaceAll('\\','/').replace(/^\.\//,'').replace(/\/+$/,'')+'/';
    const scripts=[...members.keys()].filter(name=>name.startsWith(folder) && /\.molang$/i.test(name));
    // RawModelSource emits the sorted files of a directory before visiting
    // each sorted child directory. The first coded handler wins.
    scripts.sort((a,b)=>{
        const x=a.split('/'),y=b.split('/');
        for(let i=0;i<Math.min(x.length,y.length);i++){
            if((i===x.length-1)!==(i===y.length-1))return i===x.length-1?-1:1;
            if(x[i]!==y[i])return x[i]<y[i]?-1:1;
        }
        return 0;
    });
    const functions:Record<string,Value>=Object.create(null);
    for(const name of scripts)functions[name.slice(folder.length,-7)]=(await get(name).text()).replace(/^\uFEFF/,'');
    const targets:Target[]=[],warnings:string[]=[];
    const sounds:Record<string,File>=Object.create(null);
    const soundDir=(String(m.files.sound_path || m.files.player.sound_path || 'sounds').replaceAll('\\','/').replace(/^\.\//,'').replace(/\/+$/,'')+'/');
    for(const [path,file] of members)if(path.startsWith(soundDir) && /\.(ogg|wav|mp3|flac|opus)$/i.test(path)){
        sounds[path.slice(soundDir.length).replace(/\.[^.]+$/,'')]=file;
    }
    const definitions=renderTargets(m.files);
    const skinsOf=(spec:Raw):any[]=>Array.isArray(spec.texture)?spec.texture:[spec.texture];
    const used=new Set<string>();
    for(const {spec} of definitions)for(const item of skinsOf(spec)){
        const names=typeof item==='string'?[item]:Object.values(item??{});
        for(const path of names)if(typeof path==='string')used.add(path);
    }
    for(const {id,spec,kind,matches} of definitions){
        const target:Target={id,functions,kind,matches,originVersion:m.properties?.origin_ver??m.properties?.originVer,forceCulling:m.properties?.all_cutout===true,
            textures:Object.create(null),geometry:Object.create(null),animations:Object.create(null)};
        if(id==='player' && spec.physics && standalone){
            warnings.push('此模型包含 Jolt 物理。'+edition+'可预览动作和拖动响应，刚体解算请使用 Windows 完整版。');
        }else if(id==='player' && spec.physics){
            try{
                const file=get(spec.physics.replaceAll('\\','/').replace(/^\.\//,''));
                const source=(await file.text()).replace(/^\uFEFF/,'');
                const config=JSON.parse(source);
                target.physics={json:source,chains:config.chains?.length??0,colliders:config.colliders?.length??0};
            }catch(e){target.physics={error:'物理配置读取失败 · '+(e instanceof Error?e.message:String(e))}}
        }
        const entries=(value:any):[string,string][]=>typeof value==='string' ? [['main',value]] : Object.entries(value??{});
        let skinSize:[number,number]|undefined;
        for(const [key,name] of entries(spec.model)){
            const model=await json(get(name));
            target.geometry[key]=geometry(model);
            const info=model['minecraft:geometry']?.[0]?.description;
            if(id==='player' && key==='main')playerDescription=info;
            if(key==='main'&&info)skinSize=[info.texture_width,info.texture_height];
        }
        for(const [group,name] of entries(spec.animation)){
            for(const [key,value] of Object.entries<Raw>((await json(get(name))).animations??{}))
                target.animations[group+'/'+key]=clip(value,merge);
        }
        const controllerPaths=spec.animation_controllers??spec.controller??[];
        for(const path of typeof controllerPaths==='string'?[controllerPaths]:controllerPaths){
            const definitions=(await json(get(path))).animation_controllers;
            const controllers=target.controllers??=Object.create(null);
            for(const [name,definition] of Object.entries<Raw>(definitions??{}))
                controllers[name]=controller(definition,merge);
        }
        const skins=skinsOf(spec);
        for(const texture of skins){
            const name=typeof texture==='string'?texture:texture?.uv;
            if(name && !members.has(name)){
                const fallback=kind==='player'&&skins.length===1?await previewSkin(members,used,name,skinSize):undefined;
                if(fallback){
                    target.textures['临时预览 · '+fallback.file.name]=await dataURL(fallback.file);
                    warnings.push('未找到清单引用的贴图 '+name+'。仅预览时使用 '+fallback.path+'，请检查清单和贴图文件。');
                }else warnings.push(id+' 缺少贴图 '+name+'，预览已跳过。请检查清单和贴图文件。');
                continue;
            }
            if(name)target.textures[texture?.name??name.split('/').pop().replace(/\.[^.]+$/,'')]=await dataURL(get(name));
        }
        if(skins.some(t=>typeof t==='string'||t?.uv) && !Object.keys(target.textures).length)throw Error(warnings.at(-1)??'没有可用贴图');
        targets.push(target);
    }
    const hasName=typeof m.metadata?.name==='string' && !!m.metadata.name.trim();
    const name=hasName?m.metadata.name:rootName||'模型';
    // Match the Chinese catalog label used by the packaged-model reader.
    // Optional translation files must never prevent opening the model.
    const languages=(String(m.files.language_path??'').trim()||'lang').replaceAll('\\','/').replace(/^\.\//,'').replace(/\/+$/,'');
    const language=members.get(languages+'/zh_cn.json')??members.get(languages+'/en_us.json');
    const localized=hasName&&language?(await json(language).catch(()=>null))?.['metadata.name']:undefined;
    const thumbnail=members.get(m.properties?.thumbnail);
    const source={name:rootName||name,files:members,thumbnail:thumbnail && await materialize(thumbnail)};
    const authors=Array.isArray(m.metadata?.authors)?m.metadata.authors.map((a:Raw)=>a?.name).filter((n:unknown)=>typeof n==='string'):[];
    async function artwork(path:unknown){
        if(typeof path!=='string'||!path)return;
        const image=members.get(path.replaceAll('\\','/').replace(/^\.\//,''));
        if(image)return dataURL(image).catch(()=>undefined);
    }
    // RawModelAssembler and the V3 writer inherit only the player's main
    // geometry, independently per axis, when the manifest uses the default.
    const scale=(n:unknown,geometry:unknown)=>{
        const value=n===undefined || n===.7?geometry:n;
        return typeof value==='number' && Number.isFinite(value) && value>0?value:.7;
    };
    const catalog={disableRotation:properties.disable_preview_rotation===true,
        displayName:typeof localized==='string'?localized:undefined,
        widthScale:scale(properties.width_scale,playerDescription?.ysm_width_scale),
        heightScale:scale(properties.height_scale,playerDescription?.ysm_height_scale),
        background:await artwork(properties.gui_background),foreground:await artwork(properties.gui_foreground)};
    return {version:1,authors,previewAnimation:properties.preview_animation,defaultTexture:properties.default_texture,
        catalog,name,targets,source,sounds,warnings,wheel:readWheel(properties)};
}
/** Read one archive in memory. Never unpack arbitrary paths on the local disk. */
export async function archiveFiles(file:File):Promise<Map<string,File>>{
    const limit=256*1024*1024;
    if(file.size>limit)throw Error('ZIP 超过 256 MiB');
    const paths=new Map<string,string>();
    const seen=new Set<string>();
    let bytes=0;
    const archive=unzipSync(new Uint8Array(await file.arrayBuffer()),{filter:f=>{
        const name=f.name.replaceAll('\\','/').replace(/^(\.\/)+/,'');
        if(name.endsWith('/'))return false;
        if(!name || name.includes('\0') || /^[A-Za-z]:/.test(name) ||
           name.split('/').some(part=>!part||part==='..'||part==='.'))throw Error('ZIP 内路径无效 '+name);
        if(seen.has(name))throw Error('ZIP 中有重名文件 '+name);
        if(seen.size>=10000)throw Error('ZIP 文件数量超过 10000');
        bytes+=f.originalSize;
        if(bytes>limit)throw Error('ZIP 展开超过 256 MiB');
        seen.add(name);
        paths.set(f.name,name);
        return true;
    }});
    const files=new Map<string,File>();
    for(const [key,content] of Object.entries(archive)){
        const path=paths.get(key)!;
        files.set(path,new File([content as Uint8Array<ArrayBuffer>],path.slice(path.lastIndexOf('/')+1),{
            type:/\.png$/i.test(path)?'image/png':'',lastModified:file.lastModified}));
    }
    return files;
}

export async function openFile(file:File):Promise<Bundle>{
    if(/\.zip$/i.test(file.name))return readFiles(await archiveFiles(file),file.name.slice(0,-4));
    if(standalone){
        if(/\.mxc$/i.test(file.name))throw Error(edition+'暂不支持 MXC，请用 Windows 完整版打开。');
        if(!/\.ysm$/i.test(file.name))throw Error(supportedModels);
        if(typeof BigInt==='undefined' || typeof Blob.prototype.stream!=='function' || typeof DecompressionStream==='undefined')
            throw Error('读取 YSM 需要新版浏览器或系统 WebView，请更新后再试。');
        const {readLegacyArchive}=await import('./legacyArchive.ts');
        const {files,version,expandedBytes}=await readLegacyArchive(file).catch(error=>{
            if(error?.name==='NotReadableError' || error?.name==='SecurityError')
                throw Error('无法完整读取模型，请把文件保存到本机的「下载」目录后重新选择。');
            throw error;
        });
        if(![...files.keys()].some(path=>/(^|\/)ysm\.json$/i.test(path)))
            throw Error('此 YSM v'+version+' 不含 ysm.json，旧版模型请使用 Windows 完整版打开。');
        // A packed model is view-only, including when it appears inside a ZIP or a folder.
        const {source,...preview}=await readFiles(files,file.name.slice(0,-4));
        return {...preview,format:'YSM v'+version,expandedBytes};
    }
    const bundle=await normalize(await materialize(file),'/api/normalize');
    return {...bundle,name:bundle.name||file.name};
}

