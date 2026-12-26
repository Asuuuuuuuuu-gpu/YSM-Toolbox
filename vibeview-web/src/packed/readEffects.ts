import type {EffectDefinition,EffectParameter,EffectTexture,ModelEffects} from '../effectTypes.ts';
import {blends,culling,filters,modes,resolutions,resourcePath,routes,shapes,spaces,styles,validateEffects,wraps} from '../effectConfig.ts';
import {check,components,integer,parameterTypes} from '../effectParameters.ts';
import type {Decoder} from './programs.ts';
import {Message} from './proto.ts';
import {bodyOf,parameterTag} from './effectSchema.ts';

function choice<const T extends readonly string[]>(row:Message,k:number,values:T,fallback?:T[number]):T[number]{
    if(!row.has(k)&&fallback!==undefined)return fallback;
    return values[integer(row.num(k,-1),'MXC 枚举 '+k,0,values.length-1)];
}
function texture(t:Message):EffectTexture{
    return {slot:t.num(1,-1),key:t.text(2),wrap:choice(t,3,wraps),filter:choice(t,4,filters),color_space:choice(t,5,spaces)};
}
export function readEffects(data:Message,descriptor:Message,decode:Decoder,picture:(image:Message)=>string,
    bones:Set<string>,player:boolean){
    const config:ModelEffects={textures:Object.create(null),snippets:Object.create(null),bone_groups:Object.create(null),
        hide_base_bones:data.strings(3),effects:[]};
    for(const [key,image] of descriptor.entries(9)){
        check(key&&!Object.hasOwn(config.textures,key),'MXC 特效纹理键无效或重复');
        config.textures[key]=picture(image);
    }
    for(const group of data.many(2)){
        const key=group.text(1),id=group.num(2);
        check(group.has(1)&&(!Object.hasOwn(config.bone_groups,key)||config.bone_groups[key]===id),'MXC 骨骼分组冲突');
        config.bone_groups[key]=id;
    }
    const snippets=data.many(4),used=new Set<number>();
    check(snippets.length<=32,'MXC 着色器片段超过 32 个');
    function shader(index:number,entry:number){
        const s=snippets[index];
        check(s&&s.num(2,-1)===entry&&s.bytes(3).length<=65536,'MXC 着色器索引、入口或大小错误');
        const name=resourcePath(s.text(1));
        if(!used.has(index)){
            const source=s.text(3);
            check(!Object.hasOwn(config.snippets,name)||config.snippets[name]===source,'MXC 同名片段不一致 '+name);
            config.snippets[name]=source;
            used.add(index);
        }
        return name;
    }
    function program(bytes:Uint8Array){
        const q=new Message(bytes);
        check(q.num(1)===1&&q.bytes(2).length&&!q.has(3),'MXC 效果表达式需要 Portable Program v1');
        return decode(bytes);
    }
    function parameter(p:Message,preset:boolean):EffectParameter{
        const name=p.text(1),type=choice(p,2,parameterTypes),n=components(type);
        const mode=integer(p.num(3),'phase',0,2),floats=p.numbers(4,true),programs=p.all(7).map(program);
        check(programs.length===(mode?n:0),'MXC 参数程序数量无效 '+name);
        check((!p.has(5)||type==='INT')&&(!p.has(6)||type==='BOOL')&&(!floats.length||!['INT','BOOL'].includes(type)),
            'MXC 参数默认值类型不符 '+name);
        check(!preset||floats.length===n,'MXC 预设缺少默认值 '+name);
        const values=type==='INT'?[integer(p.num(5),name,-2147483648,2147483647)]:type==='BOOL'?[integer(p.num(6),name,0,1)]:
            floats.length?floats:Array<number>(n).fill(0);
        return {name,type,default:values,...(mode===1?{startup:programs}:mode===2?{dynamic:programs}:{})};
    }
    function effect(item:Message):EffectDefinition{
        const {kind,body:b}=bodyOf(item);
        const common={name:item.text(1),active:item.has(2)?program(item.bytes(2)):undefined,
            parameters:kind==='distortion'?[]:b.many(parameterTag[kind]).map(p=>parameter(p,kind!=='screen'&&kind!=='geometry'))};
        if(kind==='screen')return {...common,kind,uses_depth:!!b.num(1),uses_player_mask:!!b.num(2),
            temp:b.has(3)?shader(b.num(3),2):undefined,temp2:b.has(8)?shader(b.num(8),2):undefined,
            resolution:b.has(4)?choice(b,4,resolutions):undefined,resolution2:b.has(9)?choice(b,9,resolutions):undefined,
            composite:shader(b.num(5,-1),3),textures:b.many(7).map(texture)};
        if(kind==='star')return {...common,kind,shape:choice(b,2,shapes,'CROSS'),points:b.many(1).map(p=>{
            check(p.has(1),'MXC 星芒缺少骨骼');
            const offset=p.numbers(2,true);
            return {bone:p.text(1),offset:offset.length?offset:[0,0,0]};
        })};
        if(kind==='contour')return {...common,kind,style:choice(b,2,styles,'OUTLINE'),groups:b.numbers(1)};
        const surface={...common,bones:b.strings(1),cull_mode:choice(b,kind==='geometry'||kind==='distortion'?4:2,culling,'AUTO')};
        switch(kind){
            case 'distortion':return {...surface,kind,flow_texture_key:b.text(2),effect_scale:b.num(3,-1)};
            case 'fresnel':return {...surface,kind};
            case 'matcap':return {...surface,kind,matcap_texture_key:b.text(4)};
            case 'dissolve':return {...surface,kind,noise_texture_key:b.text(4),mode:choice(b,5,modes,'SCAN')};
            case 'geometry':return {...surface,kind,route:choice(b,2,routes),blend:choice(b,3,blends,'ALPHA'),
                uses_scene_color:!!b.num(5),uses_depth:!!b.num(6),vertex:b.has(7)?shader(b.num(7),0):undefined,
                fragment:shader(b.num(8,-1),1),textures:b.many(10).map(texture)};
        }
    }
    config.effects=data.many(1).map(effect);
    check(used.size===snippets.length,'MXC 包含未使用的着色器片段');
    validateEffects(config,bones,player);
    return config;
}
