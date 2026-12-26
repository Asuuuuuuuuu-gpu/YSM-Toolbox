import type {Value} from './types';

// Source and MXC both use this structured-cloneable representation. Texture
// entries are image URLs. Shader fields are relative keys into snippets.
export interface ModelEffects {
    bone_groups:Record<string,number>;
    hide_base_bones:string[];
    textures:Record<string,string>;
    snippets:Record<string,string>;
    effects:EffectDefinition[];
}
export interface EffectParameter {
    name:string;
    type:'FLOAT'|'VEC2'|'VEC3'|'VEC4'|'INT'|'BOOL';
    default:number[];
    startup?:Value[];
    dynamic?:Value[];
}
export interface EffectTexture {
    slot:number;
    key:string;
    wrap:'REPEAT'|'CLAMP';
    filter:'LINEAR'|'NEAREST';
    color_space:'COLOR'|'DATA';
}
export type EffectResolution='FULL'|'HALF'|'QUARTER';
export type EffectCull='AUTO'|'BACK'|'FRONT'|'NONE';
interface Surface {bones:string[];cull_mode:EffectCull}
export type EffectDefinition={
    name:string;
    active?:Value;
    parameters:EffectParameter[];
}&(
    | Surface&{kind:'distortion';flow_texture_key:string;effect_scale:number}
    | Surface&{kind:'fresnel'}
    | Surface&{kind:'matcap';matcap_texture_key:string}
    | Surface&{kind:'dissolve';noise_texture_key:string;mode:'SCAN'|'DISSOLVE'}
    | {kind:'star';shape:'CROSS'|'HORIZONTAL';points:{bone:string;offset:number[]}[]}
    | {kind:'contour';style:'OUTLINE'|'AURA'|'RIM';groups:number[]}
    | Surface&{kind:'geometry';vertex?:string;fragment:string;uses_depth:boolean;uses_scene_color:boolean;
        route:'OVERLAY'|'EMISSION'|'OVERLAY_AND_EMISSION';
        blend:'ALPHA'|'ADDITIVE'|'PREMULTIPLIED'|'REPLACE_REFRACT'|'WEIGHTED_OIT';textures:EffectTexture[]}
    | {kind:'screen';uses_depth:boolean;uses_player_mask:boolean;textures:EffectTexture[];
        temp?:string;temp2?:string;resolution?:EffectResolution;resolution2?:EffectResolution;composite:string}
);
