import {materialize} from './desktop.ts';
import {isLegacyMain,isManifest,maxBytes,MiB,modelFormat,parent} from './archive.ts';
import {edition,hasJolt,hasModelService,supportedModels} from './platform.ts';
import {localSounds} from './audio.ts';
import {normalize} from './modelService.ts';
import {readWheel} from './wheel.ts';
import {Vector3,Euler,MathUtils} from 'three';
import {packageSource} from './exportModel.ts';
import type {AnimationController,Bone,Bundle,Clip,ControllerState,Cube,Frame,SoundFrame,Target,TimelineFrame,Tracks,Value,Vec} from './types';
type Raw = Record<string,any>;
const deg = MathUtils.degToRad;
const point = ([x,y,z]:Vec) => [-x/16,y/16,z/16];
const angles = ([x,y,z]:Vec) => [-deg(x),-deg(y),deg(z)];
const faces = ['west','east','north','south','up','down'];
const corners = [[3,2,0,1],[6,7,5,4],[2,6,4,0],[7,3,1,5],[3,7,6,2],[0,4,5,1]];
const faceOrders=[[0,1,2,3,4,5],[1,0,2,3,4,5],[1,0,2,3,5,4]];
// At most 64 face masks × 3 mirroring conventions. Vertex and UV indices
// are immutable, so a gallery can share them across all cubes and models.
const indices=new Map<number,Pick<Cube,'pi'|'ui'>>();
function faceIndices(mask:number,mirror:number){
    const key=mask+64*mirror;
    const cached=indices.get(key);
    if(cached)return cached;
    const pi=faceOrders[mirror].flatMap((face,i)=>mask&(1<<i)?corners[face]:[]);
    const result={pi,ui:pi.map((_,i)=>i)};
    indices.set(key,result);
    return result;
}

function cubeMesh(c:Raw,b:Raw,w:number,h:number):Cube {
    const [x,y,z] = c.size ?? [1,1,1], [ox,oy,oz] = c.origin ?? [0,0,0];
    const pad = c.inflate ?? b.inflate ?? 0;
    const pivot = new Vector3(...point(c.pivot ?? [0,0,0]));
    const r = angles(c.rotation ?? [0,0,0]);
    const euler = new Euler(r[0],r[1],r[2],'ZYX');
    const pos=new Array<number>(24),uv:number[]=[];
    const vertex=new Vector3();
    for(let i=0;i<8;i++){
        vertex.set((-(ox+x)+(i&4 ? x+pad : -pad))/16,
            (oy+(i&2 ? y+pad : -pad))/16,(oz+(i&1 ? z+pad : -pad))/16)
            .sub(pivot).applyEuler(euler).add(pivot).toArray(pos,i*3);
    }
    const boxed=Array.isArray(c.uv);
    const [u,v] = boxed ? c.uv : [0,0];
    const [sx,sy,sz] = [x,y,z].map(Math.floor);
    const box=boxed?[[u+sz+sx,v+sz,sz,sy],[u,v+sz,sz,sy],[u+sz,v+sz,sx,sy],
        [u+sz+sx+sz,v+sz,sx,sy],[u+sz,v,sx,sz],[u+sz+sx,v+sz,sx,-sz]]:undefined;
    let mask=0;
    for(let i=0;i<6;i++){
        const raw=c.uv?.[faces[i]];
        const rect=box ? box[i] : raw?.uv && raw?.uv_size ? [...raw.uv,...raw.uv_size] : null;
        if(!rect) continue;
        mask|=1<<i;
        const [a,bv,du,dv]=rect;
        const left=c.mirror ? a : a+du, right=c.mirror ? a+du : a;
        uv.push(left/w,bv/h,right/w,bv/h,right/w,(bv+dv)/h,left/w,(bv+dv)/h);
    }
    const {pi,ui}=faceIndices(mask,b.mirror||c.mirror?(boxed?1:2):0);
    return {pos,uv,pi,ui};
}
function geometry(raw:Raw):Bone[] {
    const geo=raw['minecraft:geometry']?.[0];
    if(!geo?.bones) throw Error('无法读取 Bedrock 骨骼列表');
    return geo.bones.map((b:Raw)=>({name:b.name,parent:b.parent??'',pivot:point(b.pivot??[0,0,0]),
        rotation:angles(b.rotation??[0,0,0]),cubes:(b.cubes??[]).map((c:Raw)=>cubeMesh(c,b,geo.description?.texture_width||64,geo.description?.texture_height||64))}));
}
const emptyVector:Value[]=[];
function frames(raw:any):Frame[] {
    const keyed=typeof raw==='object' && !Array.isArray(raw) ? Object.entries(raw) : [['0',raw]];
    const vector=(v:any)=>v===undefined ? emptyVector : Array.isArray(v) ? v : [v];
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
    // AnimationBuilder orders bone names by UTF-16 code unit. Two bones can
    // write the same Molang variable or named filter during a single frame.
    for(const name of Object.keys(raw.bones??{}).sort()){
        const channels=raw.bones[name];
        const tracks:Tracks={};
        for(const key of ['rotation','position','scale'] as const){
            if(channels[key]==null)continue;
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
    const dir=parent(missing);
    const candidates=Array.from(files.keys()).filter(path=>path.startsWith(dir)&&/^[^/]+\.png$/i.test(path.slice(dir.length))&&!used.has(path));
    if(candidates.length!==1)return;
    const path=candidates[0];
    const file=await materialize(files.get(path)!);
    if(file.size<24)return;
    const header=new DataView(await file.slice(0,24).arrayBuffer());
    if(header.getUint32(0)!==0x89504e47||header.getUint32(4)!==0x0d0a1a0a||header.getUint32(12)!==0x49484452)return;
    if(header.getUint32(16)===size[0]&&header.getUint32(20)===size[1])return {path,file};
}

export async function readFiles(files:Map<string,File>,archiveName?:string,signal?:AbortSignal):Promise<Bundle>{
    signal?.throwIfAborted();
    const paths=Array.from(files.keys());
    const manifests=paths.filter(isManifest);
    const legacy=paths.filter(path=>isLegacyMain(path,files));
    if(!manifests.length && !legacy.length)throw Error('模型缺少 ysm.json，旧版模型需同时包含 main.json 和 arm.json');
    const prefix=parent(manifests[0]??legacy[0]);
    if(manifests.length>1 || (!manifests.length && legacy.length>1) || legacy.some(path=>!path.startsWith(prefix)))
        throw Error('请选择只包含一个模型的目录');
    const rootName=prefix.split('/').filter(Boolean).pop()||archiveName;
    const members=new Map<string,File>();
    for(const [key,file] of files){
        if(key.startsWith(prefix))members.set(key===manifests[0]?'ysm.json':key.slice(prefix.length),file);
    }
    if(!manifests.length){
        if(!hasModelService)throw Error(supportedModels);
        // The local YSM parser supplies the historical defaults. Keep the original files for export.
        const source={name:rootName||'模型',files:members};
        const body=await packageSource(source,undefined,signal);
        const bundle=await normalize(body,true,signal);
        return {...bundle,name:bundle.name||source.name,source,format:'旧版源文件'};
    }
    const get=(name:string)=>{const file=members.get(name);if(!file) throw Error('缺少文件 '+name);return file};
    const text=async(f:File)=>{
        signal?.throwIfAborted();
        const content=await (await materialize(f,signal)).text();
        signal?.throwIfAborted();
        return content.replace(/^\uFEFF/,'');
    };
    const json=async(f:File)=>JSON.parse(await text(f));
    const m=await json(get('ysm.json'));
    if(!m.files?.player) throw Error('模型清单 ysm.json 缺少 files.player。');
    const properties=m.properties??{};
    const origin=properties.origin_ver??properties.originVer;
    const originVersion=typeof origin==='string'&&origin.trim()?origin:'3.0.0';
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
    for(const name of scripts)functions[name.slice(folder.length,-7)]=await text(get(name));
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
        signal?.throwIfAborted();
        const target:Target={id,functions,kind,matches,originVersion,forceCulling:properties.all_cutout===true,
            textures:Object.create(null),geometry:Object.create(null),animations:Object.create(null)};
        if(id==='player' && spec.physics){
            try{
                const file=get(spec.physics.replaceAll('\\','/').replace(/^\.\//,''));
                const source=await text(file);
                const config=JSON.parse(source);
                target.physics={json:source,chains:config.chains?.length??0,colliders:config.colliders?.length??0};
                if(!hasJolt)warnings.push('此模型包含 Jolt 物理。'+edition+'可预览动作和拖动响应，刚体解算请使用 Windows 完整版。');
            }catch(e){
                signal?.throwIfAborted();
                target.physics={error:'物理配置读取失败 · '+(e instanceof Error?e.message:String(e))};
                if(!hasJolt)warnings.push(target.physics.error!);
            }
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
            if(name){
                // RawModelAssembler stores the single replacement texture under "default".
                const key=kind!=='player' && skins.length===1?'default':texture?.name??name.split('/').pop().replace(/\.[^.]+$/,'');
                target.textures[key]=await dataURL(get(name));
            }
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
    signal?.throwIfAborted();
    const defaultTexture=properties.default_texture||Object.keys(targets[0].textures)[0]||'';
    return {version:1,authors,previewAnimation:properties.preview_animation??'',defaultTexture,
        catalog,name,targets,source,audio:localSounds(sounds),warnings,wheel:readWheel(properties)};
}
type Unpacked=Awaited<ReturnType<typeof import('./unpack.ts').unpack>>;

// A single worker owns the decompression buffers for one large archive.
// The library keeps at most two decoders active. If the host doesn't allow
// workers, choose the same codec on the main thread before sending any data.
async function decode(file:File,signal?:AbortSignal):Promise<Unpacked>{
    signal?.throwIfAborted();
    const inline=async()=>(await import('./unpack.ts')).unpack(file,signal);
    if(file.size<MiB || typeof Worker==='undefined')return inline();
    let worker:Worker;
    try{worker=new Worker(new URL('./unpackWorker.ts',import.meta.url),{type:'module'})}
    catch{return inline()}
    let started=false;
    let cleanup:()=>void;
    return new Promise<Unpacked>((resolve,reject)=>{
        const cancel=()=>reject(signal!.reason);
        signal?.addEventListener('abort',cancel,{once:true});
        worker.onerror=event=>{
            event.preventDefault();
            if(started)reject(Error('模型解包线程异常'));
            else resolve(inline());
        };
        worker.onmessageerror=()=>reject(Error('无法读取解包结果'));
        worker.onmessage=({data})=>{
            if(data.ready){
                started=true;
                try{worker.postMessage(file)}catch(e){reject(e)}
            }else if(data.result)resolve(data.result);
            else reject(data.name?new DOMException(data.error,data.name):Error(data.error));
        };
        cleanup=()=>signal?.removeEventListener('abort',cancel);
    }).finally(()=>{cleanup();worker.terminate()});
}

export async function archiveFiles(file:File,signal?:AbortSignal){
    if(file.size>maxBytes)throw Error('ZIP 超过 256 MiB');
    signal?.throwIfAborted();
    return (await decode(await materialize(file,signal),signal)).files;
}

export async function openFile(file:File,signal?:AbortSignal):Promise<Bundle>{
    signal?.throwIfAborted();
    if(/\.zip$/i.test(file.name))return readFiles(await archiveFiles(file,signal),file.name.slice(0,-4),signal);
    if(!/\.(ysm|mxc)$/i.test(file.name))throw Error(supportedModels);
    if(file.size>maxBytes)throw Error('模型文件超过 256 MiB。');
    const modern=typeof BigInt!=='undefined' && typeof Blob.prototype.stream==='function' &&
        typeof DecompressionStream!=='undefined' && !!globalThis.crypto?.subtle;
    if(!modern && !hasModelService)throw Error('读取 YSM 需要新版浏览器或系统 WebView，请更新后再试。');
    return readContainer(await materialize(file,signal),modern,signal).catch(error=>{
        if(error instanceof DOMException && (error.name==='NotReadableError' || error.name==='SecurityError'))
            throw Error('无法完整读取模型，请把文件保存到本机的「下载」目录后重新选择。');
        throw error;
    });
}

async function readContainer(file:File,modern:boolean,signal?:AbortSignal):Promise<Bundle>{
    const kind=modelFormat(new Uint8Array(await file.slice(0,10).arrayBuffer()));
    signal?.throwIfAborted();
    if(!kind){
        if(!hasModelService && /\.mxc$/i.test(file.name))throw Error(edition+'暂不支持 MXC，请用 Windows 完整版打开。');
        throw Error('无法识别 YSM 或 MXC 文件头，请检查文件是否完整。');
    }
    // Select a decoder once. A failed checksum, malformed tree or invalid
    // member must never cause a retry with the other backend.
    if(hasModelService && (kind==='mxc'||kind==='ysm-v3'||!modern)){
        const bundle=await normalize(file,false,signal);
        return {...bundle,name:bundle.name||file.name};
    }
    const {files,version,expandedBytes}=await decode(file,signal);
    if(!hasModelService && ![...files.keys()].some(isManifest))
        throw Error('此 YSM v'+version+' 不含 ysm.json，旧版模型请使用 Windows 完整版打开。');
    // Only a validated pre-manifest tree may use the legacy source adapter.
    // Every packed model remains view-only, even inside a ZIP or a folder.
    const {source,...preview}=await readFiles(files,file.name.slice(0,-4),signal);
    return {...preview,format:'YSM v'+version,expandedBytes};
}

