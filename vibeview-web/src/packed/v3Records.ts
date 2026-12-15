// V3 is an outer container. Its inner layout evolved independently from the
// behaviour level recorded in ModelInfo. Field order here is the wire order.
import {Reader,Writer,bytes,flag,float,list,long,optional,pairs,str,struct,uint,when,type Field,type Parsed} from './binary.ts';

const strings=list(str),stringMap=pairs(str,str);
const hashed=<T>(field:Field<T>)=>struct({hash:bytes,value:field});
const molang:Field<number|string|null>={
    read(r){
        switch(r.uint()){
            case 0:return null;
            case 1:return r.float();
            case 2:return r.string();
            default:throw Error('YSM v3 动画值类型无效');
        }
    },
    write(w,v){
        if(v===null)w.byte(0);
        else if(typeof v==='number'){w.byte(1);w.float(v)}
        else {w.byte(2);w.string(v)}
    },
};
const vec=list(float,3),values=list(molang,3);
const frames=list(struct({time:float,easing:uint,pre:values,post:optional(values)}));
const tracks=list(struct({name:str,rotation:frames,position:frames,scale:frames}));
const events=list(struct({programs:strings,time:float})),sounds=list(struct({effect:str,time:float}));
const extraInfo=struct({name:str,tips:str,extraNames:strings,authors:strings,license:str,free:flag});
const metadata=struct({
    name:str,tips:str,license:str,licenseDescription:str,
    authors:list(struct({name:str,role:str,contact:stringMap,comment:str})),links:stringMap,
});
const buttons=list(struct({id:str,name:str,sound:str,forms:list(struct({
    type:str,title:str,description:str,value:str,step:float,min:float,max:float,labels:stringMap,
}))}));
const groups=list(struct({id:str,entries:stringMap}));
const exported=optional(struct({random:str,timestamp:long,extra:str}));
const points=pairs(float,float);
const blend:Field<number|[number,number][]>={
    read:r=>r.flag()?r.float():points.read(r),
    write(w,v){w.byte(+(typeof v==='number'));if(typeof v==='number')w.float(v);else points.write(w,v)},
};

function fields(v:number){
    const animation=list(struct({
        name:str,duration:float,loop:uint,
        startDelay:when(v>=10,optional(molang),undefined),
        loopDelay:when(v>=10,optional(molang),undefined),
        blendWeight:when(v>=10,optional(molang),undefined),
        override:when(v>=10,optional(flag),undefined),
        bones:tracks,timeline:events,soundEffects:when(v>=11,sounds,[]),
    }));
    const controllers=pairs(str,struct({
        initialState:str,states:pairs(str,struct({
            animations:pairs(str,str),transitions:pairs(str,str),onEntry:strings,onExit:strings,
            blendTransition:v>=15?blend:float,shortest:flag,soundEffects:when(v>=28,strings,[]),
        })),
    }));
    // Normal, followed by four (xyz,uv) vertices.
    const quad=list(float,23);
    const cube=struct({quads:list(quad),zero:list(flag,3)});
    const cubes=v===5?legacyQuads(quad):list(cube);
    const geometry=struct({
        bones:list(struct({
            parent:str,cubes,name:str,dontRender:flag,hidden:flag,cubesHidden:flag,hideChildren:flag,reset:flag,
            pivot:vec,rotation:vec,
        })),
        identifier:str,textureHeight:float,textureWidth:float,boundsHeight:float,boundsWidth:float,
        boundsOffset:list(float),heightScale:float,widthScale:float,extraInfo:optional(extraInfo),
        variables:stringMap,initialize:strings,preAnimation:strings,globalCount:when(v===5,uint,0),
    });
    const image=struct({bytes,width:uint,height:uint,encoding:when(v>=23,uint,1),frames:when(v>=23,uint,1)});
    const properties=struct({
        heightScale:float,widthScale:float,extra:stringMap,buttons:when(v>=12,buttons,[]),groups:when(v>=12,groups,[]),
        defaultTexture:str,previewAnimation:str,free:flag,renderLayersFirst:when(v>=8,flag,false),
        allCutout:when(v>=13,flag,false),disableRotation:when(v>=14,flag,false),guiNoLighting:when(v>=17,flag,false),
        mergeMultiline:when(v>=32,flag,false),foreground:when(v>=20,str,''),background:when(v>=20,str,''),
    });
    return {animation,controllers,geometry,image,properties};
}

function legacyQuads(quad:Field<number[]>):Field<{quads:number[][];zero:boolean[]}[]>{
    const quads=list(quad);
    return {
        read:r=>quads.read(r).map(q=>({quads:[q],zero:[false,false,false]})),
        write:(w,cubes)=>quads.write(w,cubes.flatMap(c=>c.quads)),
    };
}

function layout<A,C,G>(v:number,animation:Field<A>,controllers:Field<C>,geometry:Field<G>){
    const {image,properties}=fields(v);
    const texture=struct({uv:hashed(image),pbr:pairs(uint,hashed(image))});
    const player=struct({
        animations:pairs(uint,hashed(animation)),controllers:pairs(str,hashed(controllers)),
        textures:pairs(str,texture),geometry:pairs(uint,hashed(geometry)),
    });
    const replacement=struct({
        animation:optional(hashed(animation)),controller:when(v>=22,optional(hashed(controllers)),undefined),
        texture,geometry:hashed(geometry),match:when(v>=27,strings,[]),
    });
    const common=struct({sounds:pairs(str,hashed(bytes)),functions:pairs(str,hashed(str)),languages:pairs(str,hashed(stringMap))});
    const info=struct({
        hash:bytes,metadata:optional(metadata),properties,avatars:pairs(str,image),gui:when(v>=20,pairs(str,image),[]),
        originVersion:when(v>=27,uint,0),
    });
    const replacements=list(replacement),keyed=pairs(str,replacement);
    const entities:Field<{vehicles:Parsed<typeof replacements>;projectiles:Parsed<typeof replacements>}>=v>=27?
        struct({vehicles:replacements,projectiles:replacements}):{
            read(r){
                const read=()=>keyed.read(r).map(([k,t])=>({...t,match:[k]}));
                return {projectiles:read(),vehicles:v>=21?read():[]};
            },
            write(){throw Error('请使用 v3 内部版本 32 导出')},
        };
    return struct({common,entities,player:optional(player),info,exported,order:str});
}

function current(v:number){
    const {animation,controllers,geometry}=fields(v);
    return layout(v,animation,controllers,geometry);
}

// The compiler already serialized these three records in wire order. Avoid
// constructing tens of thousands of short-lived JS arrays for their keyframes.
const compiled:Field<Uint8Array>={
    read(){throw Error('预编译记录仅供写入')},
    write:(w,data)=>w.raw(data),
};
const assets=layout(32,compiled,compiled,compiled);
export type V3Assets=Parsed<typeof assets>;
export function encodeAssets(model:V3Assets){
    const w=new Writer();
    w.fixed(32);
    assets.write(w,model);
    return w.finish();
}
const latest=current(32);
export type V3Model=Parsed<typeof latest>;
export type V3Player=NonNullable<V3Model['player']>;
export type V3Animation=V3Player['animations'][number][1]['value'][number];
export type V3Geometry=V3Player['geometry'][number][1]['value'];
export type V3Image=V3Player['textures'][number][1]['uv']['value'];
export type V3Replacement=V3Model['entities']['vehicles'][number];

export function encodeV3(model:V3Model){
    const w=new Writer();
    w.fixed(32);
    latest.write(w,model);
    return w.finish();
}

export function decodeV3(data:Uint8Array){
    const reader=new Reader(data);
    const version=reader.fixed();
    if(version<1||version>32)throw Error('未支持的 YSM v3 内部版本 '+version);
    const model=version<19?legacy(reader,version):(version===32?latest:current(version)).read(reader);
    reader.end();
    return {version,model};
}

// Before 19 the player and arrow shared maps. Source digests followed all
// assets in separate maps, and unnamed controller files used digest map order.
function legacy(r:Reader,v:number):V3Model{
    const {geometry,animation,controllers,image,properties}=fields(v);
    const empty=new Uint8Array(0);
    const read=<T>(field:Field<T>)=>field.read(r);
    const hashes=pairs(str,bytes);
    read(list(uint));
    const models=read(pairs(uint,optional(geometry))),files=read(pairs(uint,optional(animation)));
    const controls=v>=10?read(list(optional(controllers))):[],names=v>=10?read(hashes):[];
    const oldName=(s:string)=>v===1?s==='arrow.png'?'/ARROW\\':s.replace(/\.png$/,''):s;
    const textures=read(pairs(str,struct({uv:v>=3?image:optional(image),pbr:when(v>=3,pairs(uint,image),[])})));
    function assets<T>(since:number,entry:Field<T>):[string,{hash:Uint8Array;value:T}][]{
        if(v<since)return [];
        const items=read(pairs(str,entry)),byName=new Map(read(hashes));
        return items.map(([k,value])=>[k,{hash:byName.get(k)??empty,value}]);
    }
    const common={sounds:assets(11,bytes),functions:assets(16,str),languages:assets(18,stringMap)};
    const avatars=v>=4?read(pairs(str,image)):[];
    const geoHash=new Map(read(pairs(uint,bytes))),animHash=new Map(read(pairs(uint,bytes)));
    const texHash=new Map(read(pairs(str,struct({uv:bytes,pbr:when(v>=3,pairs(uint,bytes),[])})))
        .map(([k,t])=>[oldName(k),t]));
    const hash=r.bytes(),info=v>=2?read(optional(struct({metadata:optional(metadata),properties}))):undefined;
    const player:V3Player={geometry:[],animations:[],textures:[],controllers:[]};
    const arrow:Partial<V3Replacement>={match:['arrow']};
    for(const [k,value] of models){
        if(!value)continue;
        const geo={hash:geoHash.get(k)??empty,value};
        if(k===3)arrow.geometry=geo;
        else player.geometry.push([k,geo]);
    }
    for(const [k,value] of files){
        if(!value)continue;
        const file={hash:animHash.get(k)??empty,value};
        if(k===5)arrow.animation=file;
        else player.animations.push([k,file]);
    }
    if(controls.length!==names.length)throw Error('YSM v3 控制器文件与名称数量不同');
    controls.forEach((value,i)=>{if(value)player.controllers.push([names[i][0],{hash:names[i][1],value}])});
    for(const [k,{uv,pbr}] of textures){
        if(!uv)continue;
        const name=oldName(k),digest=texHash.get(name),byType=new Map(digest?.pbr);
        const texture:V3Replacement['texture']={
            uv:{hash:digest?.uv??empty,value:uv},pbr:pbr.map(([type,value])=>[type,{hash:byType.get(type)??empty,value}]),
        };
        if(name==='/ARROW\\')arrow.texture=texture;
        else player.textures.push([name,texture]);
    }
    const main=player.geometry.find(([k])=>k===1)?.[1].value,extra=main?.extraInfo;
    const fallback=extra?{
        name:extra.name,tips:extra.tips,license:extra.license,licenseDescription:'',links:[],
        authors:extra.authors.map(name=>({name,role:'',contact:[],comment:''})),
    }:undefined;
    return {
        common,player,entities:{vehicles:[],projectiles:arrow.geometry&&arrow.texture?
            [{animation:arrow.animation,controller:undefined,geometry:arrow.geometry,texture:arrow.texture,match:['arrow']}]:[]},
        info:{hash,avatars,gui:[],originVersion:0,metadata:info?info.metadata:fallback,properties:info?.properties??{
            heightScale:main?.heightScale??1,widthScale:main?.widthScale??1,extra:(extra?.extraNames??Array(8).fill('')).map((s,i)=>['extra'+i,s]),
            buttons:[],groups:[],defaultTexture:player.textures[0]?.[0]??'',previewAnimation:'',free:extra?.free??false,
            renderLayersFirst:false,allCutout:false,disableRotation:false,guiNoLighting:false,mergeMultiline:false,foreground:'',background:'',
        }},
        exported:v>=6?read(exported):undefined,order:'',
    };
}
