import type {AnimationController,Bone,Bundle,ControllerState,Cube,Target,Wheel} from '../types';
import type {PackedPreview} from './v3Preview.ts';
import type {Container} from './container.ts';
import {maxBytes} from '../archive.ts';
import {Message} from './proto.ts';
import {imageFormats,imageUrl} from './images.ts';
import {decodeTable,type Decoder} from './programs.ts';
import {blendCurve,clip} from './playback.ts';
import {readEffects} from './readEffects.ts';
import {previewPhysics} from './mxcPhysics.ts';
import {updateOptions} from '../effectResources.ts';
import {textureDimensions} from './images.ts';
import type {PackedCodec} from './codec.ts';

export function bindPose(b:Message){
    const pivot=b.numbers(3,true),rotation=b.numbers(4,true);
    if(pivot.length!==3||rotation.length!==3||![...pivot,...rotation].every(Number.isFinite))
        throw Error('MXC 骨骼绑定姿势无效 · '+b.text(1));
    return {name:b.text(1),parent:b.text(2),pivot:pivot.map(n=>n/16),rotation};
}

function mesh(c:Message):Cube{
    const pos=c.numbers(2,true),uv=c.numbers(4,true),pi=c.numbers(3),ui=c.numbers(5);
    if(pi.length!==ui.length||pi.length!==c.num(1)*4||pi.length>24||pos.length%3||uv.length%2||
        pi.some(i=>3*i>=pos.length)||ui.some(i=>2*i>=uv.length)||!pos.every(Number.isFinite)||!uv.every(Number.isFinite))
        throw Error('MXC 模型顶点或 UV 数据无效');
    return {pos,uv,pi,ui};
}

export function geometry(geo:Message):Bone[]{
    const cubes=geo.msg(3).all(1);
    let offset=0;
    const bones=geo.many(1).map(b=>{
        const end=offset+b.num(6);
        if(end>cubes.length)throw Error('MXC 模型方块数不符');
        const list:Cube[]=[];
        while(offset<end)list.push(mesh(new Message(cubes[offset++])));
        return {...bindPose(b),cubes:list};
    });
    if(offset!==cubes.length)throw Error('MXC 存在未绑定的方块');
    return bones;
}

function animations(model:Message,decode:Decoder){
    const clips:Target['animations']=Object.create(null);
    const value=(v:Message)=>v.has(1)?v.num(1):decode(v.bytes(2));
    function frames(b:Message,k:number){
        return b.many(k).map(f=>({time:f.num(1),easing:f.num(2),pre:f.many(3).map(value),post:f.many(4).map(value)}));
    }
    for(const [group,file] of model.entries(2)){
        for(const a of file.many(1)){
            const name=a.text(1);
            clips[group+'/'+name]=clip({
                name,duration:a.num(2),loop:a.num(3),blendWeight:a.has(4)?value(a.msg(4)):undefined,
                bones:a.many(5).map(b=>({name:b.text(1),rotation:frames(b,2),position:frames(b,3),scale:frames(b,4)})),
                timeline:a.many(6).map(row=>({time:row.num(2),programs:row.all(1).map(p=>decode(p,'instruction'))})),
                soundEffects:a.many(7).map(row=>({time:row.num(2),effect:row.text(1)})),
            });
        }
    }
    return clips;
}

function controllers(model:Message,decode:Decoder){
    const controls:Record<string,AnimationController>=Object.create(null);
    for(const [,file] of model.entries(3))for(const c of file.many(1)){
        const states:Record<string,ControllerState>=Object.create(null);
        for(const s of c.many(3)){
            const blend=s.msg(6);
            states[s.text(1)]={
                animations:s.many(2).map(r=>({name:r.text(1),condition:decode(r.bytes(2),'read',1)})),
                transitions:s.many(3).map(r=>({target:r.text(1),condition:decode(r.bytes(2))})),
                onEntry:s.all(4).map(p=>decode(p,'instruction')),onExit:s.all(5).map(p=>decode(p,'instruction')),
                soundEffects:s.strings(8).filter(s=>s.trim()),
                ...blendCurve(blend.has(1)?blend.num(1):blend.many(2).map(p=>[p.num(1),p.num(2)])),
            };
        }
        controls[c.text(1)]={initialState:c.text(2,'default'),states};
    }
    return controls;
}

function readWheel(settings:Message,decode:Decoder):Wheel{
    const entries=(rows:Message[])=>rows.map(r=>({key:r.text(1),text:r.text(2)}));
    return {
        entries:entries(settings.many(1)),
        groups:settings.many(3).map(g=>({id:g.text(1),entries:entries(g.many(2))})),
        buttons:settings.many(2).map(b=>({
            id:b.text(1),name:b.text(2),sound:b.text(3),
            forms:b.many(4).map(f=>({
                type:f.text(1),title:f.text(2),description:f.text(3),read:decode(f.bytes(4)),
                step:f.num(5),min:f.num(6),max:f.num(7),write:f.has(9)?decode(f.bytes(9),'instruction'):undefined,
                labels:f.many(8).map(l=>({name:l.text(1),action:decode(l.bytes(2),'instruction')})),
            })),
        })),
    };
}

export function previewMxc(file:Container,filename:string,codec?:Pick<PackedCodec,'decompress'>):PackedPreview{
    const manifest=new Message(file.manifest),info=manifest.msg(3),common=manifest.msg(2),metadata=info.msg(4);
    const settings=info.msg(3),properties=info.msg(2);
    if(!file.modelId||properties.text(1)!==file.modelId)throw Error('MXC 模型标识与清单不一致');
    const strings=new Message(file.blob(common.num(2)).data);
    let total=0;
    function count(n:number){
        if((total+=n)>maxBytes)throw Error('MXC 模型引用数据超出限制');
    }
    function picture(record:Message){
        const {data,encoding,decoded}=file.blob(record.num(1)),width=record.num(3),height=record.num(4);
        const format=record.text(2).toUpperCase();
        textureDimensions(width,height);
        if(encoding&&encoding.toUpperCase()!==format||decoded&&decoded!==width*65536+height)throw Error('MXC 贴图描述不匹配');
        if(format==='ZTX'){
            const length=width*height*4;
            count(length);
            const head=new DataView(data.buffer,data.byteOffset,data.length);
            if(!codec||data.length<=12||head.getUint32(0)!==0x7a747831||head.getUint32(4,true)!==width||
                head.getUint32(8,true)!==height)throw Error('MXC ZTX 贴图头或尺寸无效');
            return imageUrl({bytes:codec.decompress(data.subarray(12),length),width,height,frames:record.num(5,1),encoding:1});
        }
        count(data.length);
        return imageUrl({bytes:data,width,height,frames:record.num(5,1),encoding:imageFormats.indexOf(format)});
    }
    const descriptors=manifest.many(1);
    const player=descriptors.find(d=>d.num(2)===1);
    if(!player||player.text(1)!=='player')throw Error('MXC 缺少玩家模型');
    const targets:Target[]=[],names=new Set<string>();
    let wheel:Wheel|undefined;
    for(const d of descriptors){
        const id=d.text(1),kind=d.num(2)===1?'player':d.num(2)===3?'projectile':d.num(2)===4?'vehicle':undefined;
        if(!kind||!id||names.has(id))throw Error('MXC 模型类型无效或重复');
        names.add(id);
        const {data}=file.blob(d.num(4));
        count(data.length+strings.raw.length+settings.raw.length);
        const model=new Message(data),decode=decodeTable(model,strings,settings);
        if(d===player)wheel=readWheel(settings,decode);
        const target:Target={
            kind,id,matches:d.strings(3),forceCulling:!!d.msg(6).num(4),originVersion:properties.text(3),
            ...updateOptions(properties.has(4)?!!properties.num(4):undefined,properties.has(5)?!!properties.num(5):undefined),
            functions:Object.fromEntries(strings.many(1).map(f=>[f.text(1),decode(f.bytes(2),'function')])),
            geometry:Object.fromEntries(model.entries(1).map(([k,g])=>[k,geometry(g)])),
            textures:Object.create(null),
            animations:animations(model,decode),controllers:controllers(model,decode),
        };
        target.physics=previewPhysics(model,d===player,!!target.geometry.main);
        for(const [key,skin] of d.entries(5)){
            if(Object.hasOwn(target.textures,key))throw Error('MXC 贴图名称重复 '+key);
            target.textures[key]=picture(skin.msg(1));
            for(const channel of [2,3])if(skin.has(channel)){
                const image=skin.msg(channel);
                textureDimensions(image.num(3),image.num(4));
            }
            if(skin.has(4))(target.emissive??=Object.create(null))[key]=picture(skin.msg(4));
        }
        if(model.has(5)){
            if(!target.geometry.main)throw Error('MXC 特效缺少主模型');
            target.effects=readEffects(model.msg(5),d,decode,picture,new Set(target.geometry.main.map(b=>b.name)),kind==='player');
        }
        targets.push(target);
    }
    const languages=new Map(info.many(1).map(l=>[l.text(1),l]));
    const displayName=(languages.get('zh_cn')??languages.get('en_us'))?.many(2).find(e=>e.text(1)==='metadata.name')?.text(2);
    const sounds:PackedPreview['sounds']=Object.create(null);
    for(const s of common.many(1)){
        const parts=[s.bytes(6),...s.numbers(7).map(id=>file.blob(id).data)];
        count(parts.reduce((n,part)=>n+part.length,0));
        sounds[s.text(1)]=new File(parts.map(p=>p.slice()),s.text(1)+'.ogg',{type:'audio/ogg'});
    }
    const p=player.msg(6);
    const bundle:Bundle={
        version:1,format:'MXC',name:metadata.text(1)||filename,authors:metadata.many(4).map(a=>a.text(1)),
        previewAnimation:settings.text(5),defaultTexture:settings.text(4),targets,wheel,expandedBytes:total,
        catalog:{displayName,disableRotation:!!settings.num(6),heightScale:p.num(1),widthScale:p.num(2),
            foreground:settings.has(7)?picture(settings.msg(7)):undefined,background:settings.has(8)?picture(settings.msg(8)):undefined},
    };
    return {bundle,sounds};
}
