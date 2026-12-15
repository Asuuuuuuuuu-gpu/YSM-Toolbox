import type {AnimationController,Bone,Bundle,ControllerState,Cube,Target,Wheel} from '../types';
import {blendCurve,clip} from './playback.ts';
import type {SoundFiles} from '../audio.ts';
import {defaultEntries} from '../wheel.ts';
import {imageUrl} from './images.ts';
import {decodeV3,type V3Geometry,type V3Model,type V3Player,type V3Replacement} from './v3Records.ts';
import {animationGroups,originName} from './versions.ts';

export interface PackedPreview {bundle:Bundle;sounds:SoundFiles}

function expandCube({quads}:V3Geometry['bones'][number]['cubes'][number]):Cube{
    if(quads.length>6)throw Error('YSM v3 方块面数超过 6');
    const pos:number[]=[],uv:number[]=[],pi:number[]=[],ui:number[]=[];
    const coords=new Map<string,number>(),mapping=new Map<string,number>();
    function add(values:number[],index:Map<string,number>,indices:number[],v:number[]){
        const k=v.join(','),i=index.get(k);
        indices.push(i??index.size);
        if(i===undefined){index.set(k,index.size);values.push(...v)}
    }
    for(const q of quads)for(let i=3;i<23;i+=5){
        add(pos,coords,pi,q.slice(i,i+3));
        add(uv,mapping,ui,q.slice(i+3,i+5));
    }
    return {pos,uv,pi,ui};
}

function geometry(model:V3Geometry):Bone[]{
    return model.bones.map(({name,parent,pivot,rotation,cubes})=>({
        name,parent,pivot:pivot.map(n=>n/16),rotation,cubes:cubes.map(expandCube),
    }));
}

function controllerList(files:V3Player['controllers']):Record<string,AnimationController>{
    const controllers:Record<string,AnimationController>=Object.create(null);
    for(const [,file] of files)for(const [name,control] of file.value){
        const states:Record<string,ControllerState>=Object.create(null);
        for(const [id,state] of control.states){
            states[id]={
                animations:state.animations.map(([name,value])=>({name,condition:value.trim()?value:1})),
                transitions:state.transitions.map(([target,value])=>({target,condition:value.trim()?value:0})),
                onEntry:state.onEntry,onExit:state.onExit,soundEffects:state.soundEffects.filter(s=>s.trim()),
                ...blendCurve(state.blendTransition),
            };
        }
        controllers[name]={initialState:control.initialState||'default',states};
    }
    return controllers;
}

function replacement(source:V3Replacement):V3Player{
    return {
        animations:source.animation?[[1,source.animation]]:[],
        controllers:source.controller?[['main',source.controller]]:[],
        textures:[['default',source.texture]],geometry:[[1,source.geometry]],
    };
}
function ordered<T>(pairs:[string,T][]){
    return pairs.slice().sort(([a],[b])=>a<b?-1:a>b?1:0);
}
function wheelOf({extra,groups,buttons}:V3Model['info']['properties']):Wheel{
    const entries=(pairs:[string,string][])=>ordered(pairs).map(([key,text])=>({key,text}));
    return {
        entries:extra.length?entries(extra):defaultEntries,
        groups:groups.map(g=>({id:g.id,entries:entries(g.entries)})),
        buttons:buttons.map(b=>({...b,forms:b.forms.map(({value,labels,...fields})=>({
            ...fields,read:value||0,write:value?value+'=t.value':undefined,
            labels:ordered(labels).map(([name,action])=>({name,action})),
        }))})),
    };
}

export function previewV3(data:Uint8Array,filename:string):PackedPreview{
    const {version,model}=decodeV3(data);
    const {info,player,common,entities}=model,{metadata,properties:p}=info;
    if(!player?.textures.length)throw Error('YSM v3 缺少玩家模型或贴图');
    const functions=Object.fromEntries(ordered(common.functions).map(([k,f])=>[k,f.value]));
    const targets:Target[]=[];
    function add(files:V3Player,id:string,kind:Target['kind'],matches:string[]){
        const rig:Target['geometry']=Object.create(null),animations:Target['animations']=Object.create(null);
        for(const [key,geo] of files.geometry){
            if(key!==1&&key!==2)throw Error('未知的玩家模型类型 '+key);
            rig[key===1?'main':'arm']=geometry(geo.value);
        }
        for(const [key,file] of files.animations){
            const group=animationGroups[key];
            if(!group)throw Error('未知的 YSM v3 动画组 '+key);
            for(const item of file.value)animations[group+'/'+item.name]=clip(item);
        }
        targets.push({id,kind,matches,functions,originVersion:originName(info.originVersion),forceCulling:p.allCutout,
            textures:Object.fromEntries(ordered(files.textures).map(([k,t])=>[k,imageUrl(t.uv.value)])),
            geometry:rig,animations,controllers:controllerList(files.controllers)});
    }
    add(player,'player','player',[]);
    for(const [kind,items] of [['projectile',entities.projectiles],['vehicle',entities.vehicles]] as const)
        items.forEach((item,i)=>add(replacement(item),kind+'-'+(i+1),kind,item.match));
    const gui=new Map(info.gui);
    function artwork(key:string){
        const image=gui.get(key);
        if(image)return imageUrl(image);
    }
    const lang=new Map(common.languages);
    const displayName=metadata?.name?new Map((lang.get('zh_cn')??lang.get('en_us'))?.value).get('metadata.name'):undefined;
    const sounds:SoundFiles=Object.create(null);
    for(const [name,{value}] of common.sounds){
        if(value[0]===79&&value[1]===103&&value[2]===103&&value[3]===83)
            sounds[name]=new File([value.slice()],name+'.ogg',{type:'audio/ogg'});
    }
    const bundle:Bundle={
        version:1,format:'YSM v3',legacyInnerVersion:version,name:metadata?.name||filename,expandedBytes:data.byteLength,
        authors:metadata?.authors.map(a=>a.name)??[],previewAnimation:p.previewAnimation,defaultTexture:p.defaultTexture,
        catalog:{disableRotation:p.disableRotation,widthScale:p.widthScale,heightScale:p.heightScale,displayName,
            background:artwork('gui_background'),foreground:artwork('gui_foreground')},
        targets,wheel:wheelOf(p),
    };
    return {bundle,sounds};
}
