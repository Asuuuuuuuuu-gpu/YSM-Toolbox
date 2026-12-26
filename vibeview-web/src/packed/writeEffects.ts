import type {EffectDefinition,EffectParameter,EffectTexture} from '../effectTypes.ts';
import {blends,culling,effectConfig,filters,kinds,modes,resolutions,resourcePath,routes,shapes,spaces,styles,validateEffects,wraps} from '../effectConfig.ts';
import {check,parameterTypes} from '../effectParameters.ts';
import type {Value} from '../types.ts';
import type {Compiler} from './compile.ts';
import type {media} from './mxcInfo.ts';
import type {Source} from './source.ts';
import {Message,Proto} from './proto.ts';
import {parameterTag} from './effectSchema.ts';

function binding(t:EffectTexture){
    return new Proto().num(1,t.slot,true).text(2,t.key).num(3,wraps.indexOf(t.wrap),true)
        .num(4,filters.indexOf(t.filter),true).num(5,spaces.indexOf(t.color_space),true);
}

export function writeEffects(source:Source,path:unknown,build:Compiler,pictures:ReturnType<typeof media>,
    geometry:Uint8Array,player:boolean,descriptor:Proto){
    const file=resourcePath(path),config=effectConfig(source.text(file,'effects'),file);
    validateEffects(config,new Set(new Message(geometry).many(1).map(b=>b.text(1))),player);
    for(const [key,image] of Object.entries(config.textures))
        descriptor.pair(9,key,pictures.asset(image,'effects/texture'));

    const model=new Proto(),indices=new Map<string,number>();
    function shader(path:string,entry:number){
        const key=entry+'\0'+path;
        let index=indices.get(key);
        if(index===undefined){
            const bytes=source.get(path,'effects/shader');
            check(bytes.length<=65536,'着色器片段超过 64 KiB '+path);
            source.text(path,'effects/shader'); // Validate UTF-8 without changing the original bytes.
            index=indices.size;
            indices.set(key,index);
            model.add(4,new Proto().text(1,path).num(2,entry,true).add(3,bytes));
        }
        return index;
    }
    const compiled=new Map<string,Uint8Array>();
    function expression(expr:Value){
        check(typeof expr==='string','需要原始表达式');
        let bytes=compiled.get(expr);
        if(!bytes){
            const warnings=build.warnings();
            [[bytes]]=build.programs([['EXPRESSION',expr]]);
            check(build.warnings()===warnings&&new Message(bytes).num(1)===1&&new Message(bytes).has(2),
                '无法无损编译特效表达式 '+expr);
            compiled.set(expr,bytes);
        }
        return bytes;
    }
    function parameter(p:EffectParameter){
        const row=new Proto().text(1,p.name).num(2,parameterTypes.indexOf(p.type),true).num(3,p.dynamic?2:p.startup?1:0,true);
        if(p.type==='BOOL')row.num(6,p.default[0],true);
        else if(p.type==='INT')row.int32(5,p.default[0]);
        else row.floats(4,p.default);
        for(const expr of p.startup??p.dynamic??[])row.add(7,expression(expr));
        return row;
    }
    function definition(e:EffectDefinition){
        const row=new Proto().text(1,e.name),body=new Proto();
        if(e.active!==undefined)row.add(2,expression(e.active));
        if('bones' in e){
            for(const bone of e.bones)body.text(1,bone,true);
            body.num(e.kind==='distortion'||e.kind==='geometry'?4:2,culling.indexOf(e.cull_mode),true);
        }
        for(const p of e.parameters)body.add(parameterTag[e.kind],parameter(p));
        switch(e.kind){
            case 'distortion':body.text(2,e.flow_texture_key).float(3,e.effect_scale,true);break;
            case 'fresnel':break;
            case 'matcap':body.text(4,e.matcap_texture_key);break;
            case 'dissolve':body.text(4,e.noise_texture_key).num(5,modes.indexOf(e.mode),true);break;
            case 'star':
                for(const point of e.points)body.add(1,new Proto().text(1,point.bone,true).floats(2,point.offset));
                body.num(2,shapes.indexOf(e.shape),true);break;
            case 'contour':body.numbers(1,e.groups).num(2,styles.indexOf(e.style),true);break;
            case 'geometry':
                body.num(2,routes.indexOf(e.route),true).num(3,blends.indexOf(e.blend),true)
                    .num(5,+e.uses_scene_color).num(6,+e.uses_depth);
                if(e.vertex)body.num(7,shader(e.vertex,0),true);
                body.num(8,shader(e.fragment,1),true);
                for(const t of e.textures)body.add(10,binding(t));
                break;
            case 'screen':
                body.num(1,+e.uses_depth).num(2,+e.uses_player_mask);
                if(e.temp)body.num(3,shader(e.temp,2),true);
                if(e.resolution)body.num(4,resolutions.indexOf(e.resolution),true);
                if(e.temp2)body.num(8,shader(e.temp2,2),true);
                if(e.resolution2)body.num(9,resolutions.indexOf(e.resolution2),true);
                body.num(5,shader(e.composite,3),true);
                for(const t of e.textures)body.add(7,binding(t));
                break;
        }
        return row.add(kinds.indexOf(e.kind)+3,body);
    }
    for(const e of config.effects)model.add(1,definition(e));
    for(const [bone,id] of Object.entries(config.bone_groups))model.add(2,new Proto().text(1,bone,true).num(2,id,true));
    for(const key of config.hide_base_bones)model.text(3,key,true);
    return model;
}
