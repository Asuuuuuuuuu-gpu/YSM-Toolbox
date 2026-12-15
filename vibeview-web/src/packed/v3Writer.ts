import {bytesToHex} from '@noble/hashes/utils.js';
import {MiB} from '../archive.ts';
import {codec} from './codec.ts';
import {compiler,describe,sha,texturePaths} from './compile.ts';
import {imageInfo} from './images.ts';
import {entries,nonempty,stem,utf8,type Raw,type Source} from './source.ts';
import {encodeAssets,type V3Assets,type V3Image} from './v3Records.ts';
import {summaryOf} from './v3Summary.ts';
import {animationGroups,groupKey,v3Origin} from './versions.ts';

type Player=NonNullable<V3Assets['player']>;
const order=(id:number)=>id===1?0:id===9?1:id;

export async function writeV3(source:Source){
    const build=compiler(source,true);
    const {player,props,origin}=source;
    const hash=(path:string,role:string)=>utf8.encode(sha(source.get(path,role)));
    const geometry=(path:string)=>({hash:hash(path,'model'),value:build.geometry(path).bytes});
    const animation=(path:string)=>({hash:hash(path,'animation'),value:build.animation(path)});
    const controller=(path:string)=>({hash:hash(path,'controller'),value:build.controller(path)});
    const image=(path:string,role='image')=>{
        const bytes=source.get(path,role);
        try{return imageInfo(bytes)}
        catch(e){throw Error(path+' · '+(e as Error).message)}
    };
    function texture(input:Raw|string):Player['textures'][number][1]{
        const {uv,normal,specular}=texturePaths(input);
        const asset=(path:string,role:string)=>({hash:hash(path,role),value:image(path,role)});
        const pbr:Player['textures'][number][1]['pbr']=[];
        if(nonempty(normal))pbr.push([1,asset(normal,'normal')]);
        if(nonempty(specular))pbr.push([2,asset(specular,'specular')]);
        return {uv:asset(uv,'texture'),pbr};
    }
    const baked:Player={animations:[],controllers:[],textures:[],geometry:[]};
    for(const [k,path] of entries(player.animation)){
        const id=animationGroups.indexOf(groupKey(k));
        if(id<=0)throw Error('YSM v3 不支持动画组 '+k);
        baked.animations.push([id,animation(path)]);
    }
    baked.animations.sort(([a],[b])=>order(a)-order(b));
    for(const path of player.animation_controllers??[])baked.controllers.push([stem(path),controller(path)]);
    for(const t of player.texture??[])baked.textures.push([stem(texturePaths(t).uv),texture(t)]);
    for(const [k,path] of entries(player.model)){
        if(k!=='main'&&k!=='arm')throw Error('YSM v3 不支持玩家模型类型 '+k);
        baked.geometry.push([k==='main'?1:2,geometry(path)]);
    }
    const entities:V3Assets['entities']={vehicles:[],projectiles:[]};
    for(const {kind,spec:f,matches} of source.targets.slice(1)){
        entities[kind==='vehicle'?'vehicles':'projectiles'].push({
            animation:nonempty(f.animation)?animation(f.animation):undefined,
            controller:nonempty(f.controller)?controller(f.controller):undefined,
            geometry:geometry(f.model),texture:texture(f.texture),match:matches,
        });
    }
    const common:V3Assets['common']={sounds:[],languages:[],functions:[]};
    const names=new Set<string>();
    for(const [key,path] of source.sounds){
        const value=source.get(path,'sound');
        if(value.length>4*MiB)throw Error('YSM v3 音效超过 4 MiB，'+path);
        common.sounds.push([key,{hash:hash(path,'sound'),value}]);
    }
    for(const [key,path] of source.functions){
        const name=key.toLowerCase();
        if(names.has(name))throw Error('YSM v3 函数名忽略大小写后重复，'+key);
        names.add(name);
        common.functions.push([name,{hash:hash(path,'function'),value:source.text(path,'function')}]);
    }
    for(const [key,path] of source.languages){
        const value=Object.entries(source.json(path,'language')).filter((e):e is [string,string]=>typeof e[1]==='string');
        common.languages.push([key,{hash:hash(path,'language'),value}]);
    }
    const {metadata,properties}=describe(source,build.geometry(player.model.main).stats);
    const avatars=new Map<string,V3Image>(),gui:[string,V3Image][]=[];
    for(const a of metadata?.authors??[])if(nonempty(a.avatar))avatars.set(a.name,image(a.avatar));
    for(const [name,path] of [['gui_foreground',properties.foreground],['gui_background',properties.background],
        ['thumb-button',props.thumbnail],['thumb-icon',props.icon]]){
        if(nonempty(path))gui.push([name,image(path)]);
    }
    const id=source.digest().slice(0,32);
    const model:V3Assets={
        info:{hash:utf8.encode(id),properties,metadata,avatars:[...avatars],gui,originVersion:v3Origin(origin)},
        player:baked,entities,common,order:'',
        exported:{random:bytesToHex(crypto.getRandomValues(new Uint8Array(8))),timestamp:BigInt(Math.floor(Date.now()/1000)),extra:'YSM Toolbox'},
    };
    const c=await codec();
    const payload=encodeAssets(model),bytes=c.write(payload,summaryOf(model));
    if(sha(c.read(bytes))!==sha(payload))throw Error('YSM v3 导出回读内容不一致');
    return {bytes,modelId:'hash:'+id.padEnd(64,'0'),authorPreview:!!props.thumbnail,warnings:build.warnings()};
}
