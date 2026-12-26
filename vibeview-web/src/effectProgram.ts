import * as T from 'three';
import type {EffectInputs} from './effectGpu.ts';
import type {EffectInstance} from './effectFrame.ts';
import {allowedCalls,parameterName,validateSnippet,type CustomEffect,type Stage} from './effectSnippet.ts';

export const precision='precision highp float; precision highp int; precision highp sampler2D;\n';
const frame=`
uniform mat4 u_view,u_invView,u_proj,u_invProj,u_viewProj,u_invViewProj;
uniform vec2 u_viewportSize,u_invViewportSize,u_nearFar,u_fogStartEnd;
uniform vec4 u_fxArgs,u_fogColor;
uniform vec3 u_cameraForward,u_startupRelPos,u_entityRelPos;
uniform float u_time,u_fxAge,u_fxDuration,u_fxProgress;
uniform uint u_pipelineFlags;
float fxFinite(float v){ return isnan(v)||isinf(v)?0.:v; }
vec4 fxClean(vec4 v){ return vec4(fxFinite(v.x),fxFinite(v.y),fxFinite(v.z),fxFinite(v.w)); }
`;

// The viewport stores premultiplied display RGB. Authored scene reads use
// straight display RGB, while COLOR textures are already decoded by WebGL.
export const sceneSource=`
uniform sampler2D fxScene;
vec4 ysm_sample_scene(vec2 p){
    vec4 c=textureLod(fxScene,p,0.);
    return c.a>0.?vec4(c.rgb/c.a,c.a):vec4(0.);
}
vec2 ysm_scene_size(){return vec2(textureSize(fxScene,0));}
`;
const depthSource=`
uniform sampler2D fxDepth;
uniform bool fxReversed;
float ysm_sample_depth(vec2 p){
    float d=textureLod(fxDepth,p,0.).x;
    return fxReversed?1.-d:d;
}
float ysm_linear_depth(float d){
    vec2 zw=u_invProj[2].zw*(2.*d-1.)+u_invProj[3].zw;
    return zw.y==0.?u_nearFar.y:-zw.x/zw.y;
}
vec3 ysm_reconstruct_cam_rel_pos(vec2 p,float d){
    vec4 q=u_invViewProj*vec4(p*2.-1.,d*2.-1.,1.);
    return q.w==0.?vec3(0.):q.xyz/q.w;
}
`;
const maskSource=`
uniform sampler2D fxMask;
uint ysm_fetch_player_mask(ivec2 p){
    if(any(lessThan(p,ivec2(0)))||any(greaterThanEqual(p,textureSize(fxMask,0))))return 0u;
    return uint(round(texelFetch(fxMask,p,0).r*255.));
}
uint ysm_sample_player_mask(vec2 p){
    if(!all(greaterThanEqual(p,vec2(0.)))||!all(lessThan(p,vec2(1.))))return 0u;
    return ysm_fetch_player_mask(ivec2(p*vec2(textureSize(fxMask,0))));
}
`;

export function shaderInputs(spec:CustomEffect,stage:Stage){
    const calls=allowedCalls(spec,stage);
    let source=precision+frame;
    for(const p of spec.parameters){
        if(!['FLOAT','VEC2','VEC3','VEC4','INT','BOOL'].includes(p.type))throw Error('未知着色器参数类型');
        source+='uniform '+p.type.toLowerCase()+' '+parameterName(p.name)+';\n';
    }
    if(calls.has('ysm_sample_scene'))source+=sceneSource;
    if(calls.has('ysm_sample_depth'))source+=depthSource;
    if(calls.has('ysm_sample_player_mask'))source+=maskSource;
    for(const suffix of ['tex0','tex1','tex2','tex3','temp','temp2']){
        if(!calls.has('ysm_sample_'+suffix))continue;
        source+=`
uniform sampler2D fx_${suffix};
vec4 ysm_sample_${suffix}(vec2 p){ return textureLod(fx_${suffix},p,0.); }
vec2 ysm_${suffix}_size(){ return vec2(textureSize(fx_${suffix},0)); }
`;
    }
    return source;
}

export function fragment(spec:CustomEffect,stage:Stage,snippets:Record<string,string>,file:string){
    try{
        if(!Object.hasOwn(snippets,file))throw Error('缺少着色器片段');
        const result=validateSnippet(spec,stage,snippets[file]);
        return {code:'\n#line 1\n'+result.source+'\n#line 1\n',arity:result.arity,remap:result.remap};
    }catch(e){throw Error(file.slice(0,96)+' · '+(e as Error).message)}
}

// Link once before the first draw. Three normally reports invalid GLSL
// after binding the program, too late to preserve the last successful pass.
export function preflight(material:T.RawShaderMaterial,vertex:string,fragment:string){
    let context:WebGLRenderingContext|null=null;
    let failure:Error|undefined;
    return (renderer:T.WebGLRenderer)=>{
        const gl=renderer.getContext();
        if(context===gl){if(failure)throw failure;return}
        const program=gl.createProgram();
        if(!program)throw Error('无法分配 WebGL 着色器程序');
        context=gl;failure=undefined;
        function compile(stage:number,source:string,name:string){
            const shader=gl.createShader(stage);
            if(!shader)throw Error('设备无法创建着色器');
            try{
                gl.shaderSource(shader,'#version 300 es\n'+source);
                gl.compileShader(shader);
                if(!gl.getShaderParameter(shader,gl.COMPILE_STATUS)){
                    const reason=(gl.getShaderInfoLog(shader)??'').trim().slice(0,200);
                    throw Error(name.slice(0,96)+' · 着色器编译失败 '+reason);
                }
                gl.attachShader(program!,shader);
            }finally{gl.deleteShader(shader)}
        }
        try{
            compile(gl.VERTEX_SHADER,material.vertexShader,vertex);
            compile(gl.FRAGMENT_SHADER,material.fragmentShader,fragment);
            gl.linkProgram(program);
            if(!gl.getProgramParameter(program,gl.LINK_STATUS))
                throw Error(fragment.slice(0,96)+' · 着色器链接失败 '+(gl.getProgramInfoLog(program)??'').slice(0,200));
        }catch(e){failure=e as Error;throw failure}
        finally{gl.deleteProgram(program)}
    };
}

const uniform=(value:unknown=null):T.IUniform=>({value});
const matrix=()=>uniform(new T.Matrix4());
const unreverse=new T.Matrix4().set(1,0,0,0, 0,1,0,0, 0,0,-2,1, 0,0,0,1);

export function bindings(spec:CustomEffect){
    const uniforms:Record<string,T.IUniform>=Object.create(null);
    const samplers=['fxScene','fxDepth','fxMask','fxBase','fx_temp','fx_temp2',...spec.textures.map(t=>'fx_tex'+t.slot)];
    for(const name of samplers)uniforms[name]=uniform();
    Object.assign(uniforms,{
        u_view:matrix(),u_invView:matrix(),u_proj:matrix(),u_invProj:matrix(),u_viewProj:matrix(),u_invViewProj:matrix(),
        u_viewportSize:uniform(new T.Vector2()),u_invViewportSize:uniform(new T.Vector2()),
        u_nearFar:uniform(new T.Vector2()),u_cameraForward:uniform(new T.Vector3()),u_entityRelPos:uniform(new T.Vector3()),
        u_startupRelPos:uniform(new T.Vector3()),u_fxArgs:uniform(new T.Vector4()),
        u_fogColor:uniform(new T.Vector4(0,0,0,0)),u_fogStartEnd:uniform(new T.Vector2()),
        u_time:uniform(),u_fxAge:uniform(),u_fxDuration:uniform(),u_fxProgress:uniform(),u_pipelineFlags:uniform(),
        fxReversed:uniform(),fxGroup:uniform(),fxTint:uniform(new T.Vector4()),
    });
    const params=spec.parameters.map(p=>({p,binding:uniforms[parameterName(p.name)]=uniform()}));
    function update(input:EffectInputs,instance:EffectInstance,width:number,height:number){
        const u=uniforms,{camera,position}=input;
        u.u_time.value=input.frame.time;
        u.u_fxAge.value=instance.age;u.u_fxDuration.value=instance.duration;u.u_fxProgress.value=instance.progress;
        const [a=0,b=0,c=0,d=0]=instance.args;
        u.u_fxArgs.value.set(a,b,c,d);
        u.u_viewportSize.value.set(width,height);
        u.u_invViewportSize.value.set(1/width,1/height);
        u.u_nearFar.value.set(camera.near,camera.far);
        u.u_view.value.copy(camera.matrixWorldInverse).setPosition(0,0,0);
        u.u_invView.value.copy(camera.matrixWorld).setPosition(0,0,0);
        // Expose the same [-1,1] forward clip convention on both Three depth paths.
        u.u_proj.value.copy(camera.projectionMatrix);
        if(input.reversed)u.u_proj.value.premultiply(unreverse);
        u.u_invProj.value.copy(u.u_proj.value).invert();
        u.u_viewProj.value.multiplyMatrices(u.u_proj.value,u.u_view.value);
        u.u_invViewProj.value.multiplyMatrices(u.u_invView.value,u.u_invProj.value);
        u.u_cameraForward.value.set(0,0,-1).transformDirection(camera.matrixWorld);
        u.u_entityRelPos.value.subVectors(position,camera.position);
        if(instance.origin)u.u_startupRelPos.value.fromArray(instance.origin).sub(camera.position);
        else u.u_startupRelPos.value.copy(u.u_entityRelPos.value);
        u.u_pipelineFlags.value=spec.uses_depth?4:0;
        u.fxReversed.value=input.reversed;
        u.fxDepth.value=input.depth;u.fxScene.value=input.color;u.fxMask.value=input.mask??null;u.fxBase.value=input.base;
        for(const slot of spec.textures)u['fx_tex'+slot.slot].value=input.texture(slot);
        for(const {p,binding} of params){
            const value=Object.hasOwn(instance.params,p.name)?instance.params[p.name]:p.default;
            binding.value=p.type.startsWith('VEC')?value:value[0];
        }
    }
    function release(){for(const name of samplers)uniforms[name].value=null}
    return {uniforms,update,release};
}
