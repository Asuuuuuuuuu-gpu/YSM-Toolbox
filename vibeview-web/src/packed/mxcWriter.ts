import {blake3} from '@noble/hashes/blake3.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import index from '../../../vibeview-core/src/main/resources/ysm-animations.json' with {type:'json'};
import {MiB} from '../archive.ts';
import {codec} from './codec.ts';
import {compiler,describe,parseOutput,sha,texturePaths,type Stats} from './compile.ts';
import {newContainer,openContainer} from './container.ts';
import {unbase64} from './images.ts';
import {media,modelInfo,modelSettings} from './mxcInfo.ts';
import {geometry as readGeometry} from './mxcPreview.ts';
import {physicsBones} from '../physicsBones.ts';
import {roaming} from './programs.ts';
import {Message,Proto} from './proto.ts';
import {entries,nonempty,stem,utf8,type Source} from './source.ts';
import {animationGroups} from './versions.ts';
import {writeEffects} from './writeEffects.ts';
import {writePhysics} from './mxcPhysics.ts';

const builtin=new Map(index.defaultAnimations.map(row=>[row.domain+'\0'+row.name,row.acceptedPayloadHashes]));
type Target=Source['targets'][number];

function filter(data:Uint8Array,target:Target,key:string){
    const domain=target.kind==='player'?(key==='fp_arm'?'player/first-person':'player/main'):
        target.kind+'/'+sha(utf8.encode([...target.matches].sort().join('\0'))).slice(0,16)+'/main';
    const filtered=new Proto();
    for(const bytes of new Message(data).all(1)){
        const name=new Message(bytes).text(1);
        // Matching just a clip name would delete authors' modified versions.
        if(!builtin.get(domain+'\0'+name)?.includes(bytesToHex(blake3(bytes))))filtered.add(1,bytes);
    }
    return filtered.finish();
}

async function encodePhysics(source:Source,geometry:Uint8Array){
    const path=source.player.physics;
    const json=source.text(path,'physics');
    if(source.get(path,'physics').length>10*MiB)throw Error('物理定义超过 10 MiB');
    const bones=physicsBones(readGeometry(new Message(geometry)));
    const {compilePhysics,setPhysicsDigest}=await import('../../../physics/build/browser/compiler.mjs');
    setPhysicsDigest(text=>sha(utf8.encode(text)));
    const result=compilePhysics(JSON.stringify({bones,json,export:true}));
    return unbase64(parseOutput<{data:string}>(result,path).data);
}

function stats(data:Stats){
    return new Proto().num(1,data.bones).num(2,data.cubes).num(3,data.faces);
}

export async function writeMxc(source:Source,preview?:Uint8Array){
    const engine=await codec(),build=compiler(source,false),out=newContainer(engine),pictures=media(source,out);
    const {player}=source;
    const main=build.geometry(player.model?.main);
    const desc=describe(source,main.stats);
    const settings=modelSettings(desc.properties);
    const targets:{descriptor:Proto;data:Message}[]=[];
    function target(row:Target){
        const {kind,id,matches,spec}=row;
        const player=kind==='player';
        const geo=player?main:build.geometry(spec.model);
        const payload=new Proto().pair(1,'main',geo.bytes);
        if(player)payload.pair(1,'arm',build.geometry(spec.model.arm).bytes);
        for(const [key,path] of entries(player?spec.animation:nonempty(spec.animation)?{main:spec.animation}:{})){
            if(!key||!animationGroups.includes(key))throw Error('MXC 不支持动画组 '+key);
            const file=filter(build.animation(path),row,key);
            if(file.length)payload.pair(2,key,file);
        }
        const controllers=player?spec.animation_controllers??[]:nonempty(spec.controller)?[spec.controller]:[];
        for(const path of controllers)payload.pair(3,player?stem(path):'main',build.controller(path));
        const descriptor=new Proto().text(1,id).num(2,player?1:kind==='projectile'?3:4);
        for(const match of matches)descriptor.text(3,match,true);
        if(Object.hasOwn(spec,'effects'))payload.add(5,writeEffects(source,spec.effects,build,pictures,geo.bytes,player,descriptor));
        function finish(){
            const textures=new Map<string,Proto>();
            if(player)for(const t of spec.texture)textures.set(stem(texturePaths(t).uv),pictures.texture(t));
            const bytes=payload.finish();
            descriptor.num(4,out.add(bytes,'zstd'));
            if(!player)textures.set('default',pictures.texture(spec.texture));
            for(const [k,v] of textures)descriptor.pair(5,k,v);
            descriptor.add(6,settings).add(7,stats(geo.stats));
            targets.push({descriptor,data:new Message(bytes)});
        }
        return {payload,finish};
    }

    const base=target(source.targets[0]);
    if(nonempty(player.physics))writePhysics(base.payload,await encodePhysics(source,main.bytes));
    base.finish();
    const info=modelInfo(source,desc,build,pictures,preview);
    for(const row of source.targets.slice(1))if(row.matches.length)target(row).finish();
    const strings=new Proto();
    for(const [name,path] of source.functions){
        const [[body]]=build.programs([['USER_FUNCTION',source.text(path,'molang-func')]]);
        strings.add(1,new Proto().text(1,name).add(2,body));
    }
    const stringData=new Message(strings.finish()),common=new Proto(),manifest=new Proto();
    const stringsId=out.add(stringData.raw,'zstd');
    if(source.sounds.length){
        const {writeSounds}=await import('./sounds.ts');
        await writeSounds(source,out.add,common);
    }
    common.num(2,stringsId);
    const id=source.declared??'hash:'+source.digest();
    const wheel=new Message(info.settings.finish());
    for(const {descriptor,data} of targets){
        for(const field of roaming(data,stringData,wheel))descriptor.text(8,field);
        manifest.add(1,descriptor);
    }
    manifest.add(2,common).add(3,info.finish(id));
    const bytes=out.finish(manifest.finish(),id,desc.metadata?.name??'');
    const checked=openContainer(bytes,engine);
    if(checked.modelId!==id||sha(checked.manifest)!==sha(manifest.finish()))throw Error('MXC 导出清单回读不一致');
    // The manifest comparison above guarantees the same descriptor order.
    for(const [index,target] of new Message(checked.manifest).many(1).entries()){
        if(sha(targets[index].data.raw)!==sha(checked.blob(target.num(4)).data))
            throw Error('MXC 模型或物理定义回读不一致 · '+target.text(1));
    }
    return {bytes,modelId:id,authorPreview:info.authored,warnings:build.warnings()};
}
