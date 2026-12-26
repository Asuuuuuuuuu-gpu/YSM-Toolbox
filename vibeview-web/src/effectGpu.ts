import type * as T from 'three';
import type {EffectFrame,EffectInstance} from './effectFrame';
import type {EffectDefinition,EffectTexture,ModelEffects} from './effectTypes';

export type GeometryFx=Extract<EffectDefinition,{kind:'geometry'}>;
export type EffectOutput='overlay'|'emission'|'weighted';
// One complete view, not a tile. Never retain input textures across frames.
// Color is premultiplied display RGB, depth is the original scene texture.
// The nearest mask stores group/255 in red, with zero for background.
export interface EffectInputs {
    width:number;height:number;
    renderer:T.WebGLRenderer;
    camera:T.PerspectiveCamera|T.OrthographicCamera;
    reversed:boolean;
    position:T.Vector3;
    color:T.Texture;
    depth:T.DepthTexture;
    mask?:T.Texture;
    base:T.Texture;
    effects?:ModelEffects;
    frame:EffectFrame;
    texture:(binding:EffectTexture)=>T.Texture;
    warn:(message:string)=>void;
}

// Geometry is submitted once per requested output. Use GLSL 3 ShaderMaterial
// with Three's position, normal and uv (flip Y for author UVs). modelMatrix
// includes the bone and root transforms. Output straight RGBA for ALPHA and
// ADDITIVE, provided premultiplied RGBA for PREMULTIPLIED, linear RGB for
// emission (alpha 0). For weighted overlays, let a = clamped opacity,
// z = positive view depth, w = (.25+.125*a)*(1.+4./(4.+z)).
// Output location 0 = vec4(rgb*a,a)*w and location 1 = vec4(a,0,0,0).
// The scene adds depth testing, blending and culling. Both weighted
// attachments use ONE,ONE additive blending, with depth writes disabled.
export interface GeometryProgram {
    material:T.ShaderMaterial;
    update:(input:EffectInputs,instance:EffectInstance,group:number,tint:T.Vector4)=>void;
    release?:()=>void;
}
export interface ScreenProgram {
    // Chain in declaration order, followed by built-in camera channels.
    // Return premultiplied display color respecting transparent coverage.
    render:(input:EffectInputs)=>T.Texture;
    releaseTargets:()=>void;
    dispose:()=>void;
}
