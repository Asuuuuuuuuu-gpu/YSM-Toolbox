import {validRelativePath} from './archive.ts';
import {modelJson} from './modelJson.ts';
import type {EffectDefinition,EffectTexture,ModelEffects} from './effectTypes.ts';
import {check,customParameters,fields,integer,list,number,object,oneOf,presetFields,presetParameters,text,validateParameters} from './effectParameters.ts';

export const culling=['AUTO','BACK','FRONT','NONE'] as const;
export const routes=['OVERLAY','EMISSION','OVERLAY_AND_EMISSION'] as const;
export const blends=['ALPHA','ADDITIVE','PREMULTIPLIED','REPLACE_REFRACT','WEIGHTED_OIT'] as const;
export const resolutions=['FULL','HALF','QUARTER'] as const;
export const shapes=['CROSS','HORIZONTAL'] as const;
export const styles=['OUTLINE','AURA','RIM'] as const;
export const modes=['SCAN','DISSOLVE'] as const;
export const wraps=['REPEAT','CLAMP'] as const,filters=['LINEAR','NEAREST'] as const,spaces=['COLOR','DATA'] as const;
export const kinds=['distortion','geometry','screen','fresnel','matcap','dissolve','star','contour'] as const;
export const shaderFields=['vertex','fragment','temp','temp2','composite'] as const;
export type ShaderField=typeof shaderFields[number];
export function resourcePath(value:unknown){
    const path=text(value,'文件路径');
    check(path.length<=8192&&validRelativePath(path)&&!/[\\:*?"<>|\x00-\x1f]/.test(path),'无效的模型内路径 '+path);
    return path;
}
export function emissivePath(texture:unknown,uv:string,origin:string,exists:(path:string)=>boolean){
    if(texture&&typeof texture==='object'&&'emissive' in texture&&texture.emissive!=='')
        return resourcePath(texture.emissive);
    if(!/^\d+(?:\.\d+)*(?:-[A-Za-z0-9._-]+)?(?:\+[A-Za-z0-9._-]+)?$/.test(origin)||Number(/^\d+/.exec(origin)![0])<3)return;
    const dot=uv.lastIndexOf('.');
    if(dot<=uv.lastIndexOf('/')+1||dot===uv.length-1)return;
    const path=uv.slice(0,dot)+'_e'+uv.slice(dot);
    if(exists(path))return resourcePath(path);
}
function optionalFlag(v:unknown,key:string){
    check(v===undefined||typeof v==='boolean',key+' 需要布尔值');
    return v===true;
}
function bindings(v:unknown):EffectTexture[]{
    return list(v===undefined?[]:v,'textures').map(value=>{
        const t=object(value,'texture');
        fields(t,['slot','key','wrap','filter','color_space']);
        return {slot:integer(t.slot,'slot',0,3),key:text(t.key,'key'),wrap:oneOf(t.wrap,wraps,'wrap'),
            filter:oneOf(t.filter,filters,'filter'),color_space:oneOf(t.color_space,spaces,'color_space')};
    });
}
function effect(item:unknown,hidden:Map<string,boolean>):EffectDefinition{
    const row=object(item,'effects');
    fields(row,['name','active',...kinds]);
    const selected=kinds.filter(key=>Object.hasOwn(row,key));
    check(selected.length===1,'每项只能指定一种效果');
    const kind=selected[0],b=object(row[kind],kind),name=text(row.name,'name');
    const style=kind==='contour'&&'style' in b?oneOf(b.style,styles,'style'):'OUTLINE';
    const preset=presetFields(kind,style);
    const common={name,active:'active' in row?text(row.active,'active'):undefined,
        parameters:kind==='geometry'||kind==='screen'?customParameters(b.parameters):presetParameters(preset,b)};
    const keys=preset.map(p=>p[0]);
    if(kind==='star'){
        fields(b,['points','shape',...keys]);
        const points=list(b.points,'points').map(p=>{
            const pt=object(p,'points');
            fields(pt,['bone','offset']);
            const offset='offset' in pt?list(pt.offset,'offset').map(v=>number(v,'offset')):[0,0,0];
            return {bone:text(pt.bone,'bone'),offset};
        });
        return {...common,kind,points,shape:'shape' in b?oneOf(b.shape,shapes,'shape'):'CROSS'};
    }
    if(kind==='contour'){
        fields(b,['groups','style',...keys]);
        const groups='groups' in b?list(b.groups,'groups').map(v=>integer(v,'group',1,255)):[];
        check(!('groups' in b)||groups.length,'groups 不能为空');
        return {...common,kind,groups,style};
    }
    if(kind==='screen'){
        fields(b,['uses_depth','uses_player_mask','temp','temp2','resolution','resolution2','composite','textures','parameters']);
        return {...common,kind,uses_depth:optionalFlag(b.uses_depth,'uses_depth'),
            uses_player_mask:optionalFlag(b.uses_player_mask,'uses_player_mask'),textures:bindings(b.textures),
            temp:'temp' in b?resourcePath(b.temp):undefined,temp2:'temp2' in b?resourcePath(b.temp2):undefined,
            resolution:'resolution' in b?oneOf(b.resolution,resolutions,'resolution'):undefined,
            resolution2:'resolution2' in b?oneOf(b.resolution2,resolutions,'resolution2'):undefined,
            composite:resourcePath(b.composite)};
    }
    const bones=list(b.bones,'bones').map(v=>text(v,'bone'));
    const surface={...common,bones,cull_mode:'cull_mode' in b?oneOf(b.cull_mode,culling,'cull_mode'):'AUTO' as const};
    const allowed=['bones','hide_base','cull_mode',...keys];
    if('hide_base' in b)for(const bone of bones){
        const hide=optionalFlag(b.hide_base,'hide_base');
        check(!hidden.has(bone)||hidden.get(bone)===hide,'骨骼的 hide_base 相互冲突 '+bone);
        hidden.set(bone,hide);
    }
    switch(kind){
        case 'fresnel':fields(b,allowed);return {...surface,kind};
        case 'matcap':
            fields(b,[...allowed,'matcap_texture_key']);
            return {...surface,kind,matcap_texture_key:text(b.matcap_texture_key,'matcap_texture_key')};
        case 'dissolve':
            fields(b,[...allowed,'noise_texture_key','mode']);
            return {...surface,kind,noise_texture_key:text(b.noise_texture_key,'noise_texture_key'),
                mode:'mode' in b?oneOf(b.mode,modes,'mode'):'SCAN'};
        case 'distortion':
            fields(b,[...allowed,'flow_texture_key','effect_scale']);
            return {...surface,kind,flow_texture_key:text(b.flow_texture_key,'flow_texture_key'),
                effect_scale:number(b.effect_scale,'effect_scale',0)};
        case 'geometry':
            fields(b,[...allowed,'route','blend','vertex','fragment','uses_scene_color','uses_depth','textures','parameters']);
            return {...surface,kind,route:oneOf(b.route,routes,'route'),blend:'blend' in b?oneOf(b.blend,blends,'blend'):'ALPHA',
                uses_scene_color:optionalFlag(b.uses_scene_color,'uses_scene_color'),uses_depth:optionalFlag(b.uses_depth,'uses_depth'),
                vertex:'vertex' in b?resourcePath(b.vertex):undefined,fragment:resourcePath(b.fragment),textures:bindings(b.textures)};
    }
}

// File references are resolved only against the current source's member map.
// The intermediate table holds root-relative texture paths, never fetch URLs.
export function effectConfig(json:string,path:string){
    const warnings:string[]=[];
    const root=object(modelJson(json,path,warnings).data,path);
    check(!warnings.length,path+' 含重复字段');
    fields(root,['bone_groups','textures','effects']);
    const hidden=new Map<string,boolean>();
    const effects=list('effects' in root?root.effects:[],'effects').map(v=>effect(v,hidden));
    const config:ModelEffects={effects,hide_base_bones:[...hidden].filter(([,v])=>v).map(([key])=>key),
        textures:Object.create(null),snippets:Object.create(null),bone_groups:Object.create(null)};
    if('bone_groups' in root)for(const [key,value] of Object.entries(object(root.bone_groups,'bone_groups')))
        config.bone_groups[key]=integer(value,'bone_groups',1,255);
    if('textures' in root)for(const [key,value] of Object.entries(object(root.textures,'textures')))
        config.textures[text(key,'纹理键')]=resourcePath(value);
    return config;
}
export function shaderPaths(e:EffectDefinition):[ShaderField,string][]{
    if(e.kind!=='geometry'&&e.kind!=='screen')return [];
    return shaderFields.flatMap((field):[ShaderField,string][]=>{
        const path=(e as Partial<Record<ShaderField,string>>)[field];
        return path?[[field,path]]:[];
    });
}
export function validateEffects(config:ModelEffects,bones:ReadonlySet<string>,player:boolean){
    const hidden=new Set(config.hide_base_bones),seen=new Set<string>(),snippets=new Set<string>();
    function bone(key:string){check(bones.has(key),'找不到 main 骨骼 '+key)}
    function texture(key:string){check(!!key&&Object.hasOwn(config.textures,key),'找不到特效贴图 '+key)}
    for(const key of hidden)bone(key);
    for(const [key,id] of Object.entries(config.bone_groups)){bone(key);integer(id,'bone_groups',1,255)}
    let stars=0;
    for(const e of config.effects){
        check(e.name&&!seen.has(e.name),'效果名称为空或重复 '+e.name);seen.add(e.name);
        validateParameters(e.parameters,presetFields(e.kind,e.kind==='contour'?e.style:undefined));
        if('bones' in e){
            check(e.bones.length,'未指定骨骼 '+e.name);
            for(const key of e.bones){
                bone(key);
                if(e.kind==='matcap'||e.kind==='dissolve')check(hidden.has(key)===(e.kind==='dissolve'&&e.mode==='DISSOLVE'),
                    'hide_base 与效果模式冲突 '+key);
            }
        }
        if(e.kind==='star'){
            check(e.points.length&&(stars+=e.points.length)<=32,'星芒点数须为 1 至 32');
            for(const p of e.points){
                bone(p.bone);
                check(p.offset.length===3&&p.offset.every(Number.isFinite),'星芒位置无效');
            }
        }else if(e.kind==='contour'){
            check(e.groups.length===new Set(e.groups).size,'轮廓分组重复');
            e.groups.forEach(group=>integer(group,'groups',1,255));
        }else if(e.kind==='matcap')texture(e.matcap_texture_key);
        else if(e.kind==='dissolve')texture(e.noise_texture_key);
        else if(e.kind==='distortion'){number(e.effect_scale,'effect_scale',0);texture(e.flow_texture_key)}
        else if(e.kind==='geometry'||e.kind==='screen'){
            if(e.kind==='screen'){
                check(player,'屏幕效果仅允许玩家目标');
                check((!e.temp2&&!e.resolution||e.temp)&&(!e.resolution2||e.temp2),'缺少前置处理片段');
                if(e.temp2)check(e.resolution&&e.resolution!=='FULL'&&e.resolution2!=='FULL','双前置遍需要低分辨率');
            }else check(e.route!=='EMISSION'||e.blend!=='WEIGHTED_OIT','纯发光不能使用加权透明混合');
            const slots=new Set<number>();
            for(const t of e.textures){
                integer(t.slot,'slot',0,3);
                check(!slots.has(t.slot),'重复纹理槽位 '+t.slot);
                slots.add(t.slot);texture(t.key);
            }
            for(const [key,path] of shaderPaths(e)){
                snippets.add((key==='temp2'?'temp':key)+'\0'+resourcePath(path));
                check(snippets.size<=32,'最多 32 个着色器片段');
            }
        }
    }
}
