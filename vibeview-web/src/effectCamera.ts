import * as T from 'three';
import type {EffectInputs} from './effectGpu.ts';
import {precision,sceneSource} from './effectProgram.ts';

// Eight channels in the upstream uber pass order. Radial and chromatic
// offsets share taps. Streaks advance on the model clock, never wall time.
const shader=precision+sceneSource+`
uniform vec4 fxSpatial,fxTone;
uniform vec3 fxTint;
uniform float u_time;
layout(location=0) out vec4 fxColor;
// A transparent tap carries no color. Weight the radial average by
// coverage and use the center channel for a missing chromatic sample.
vec4 shifted(vec2 p,vec2 offset){
    vec4 c=ysm_sample_scene(p);
    if(fxSpatial.y>0.){
        vec4 red=ysm_sample_scene(p+offset),blue=ysm_sample_scene(p-offset);
        if(red.a>0.)c.r=red.r;
        if(blue.a>0.)c.b=blue.b;
    }
    return vec4(c.rgb*c.a,c.a);
}
float noise1D(float x){
    x=fract(x*.1031);
    x*=33.33+x;
    return fract(2.*x*x);
}
float streaks(vec2 d,float r,vec2 size){
    if(r<=.35)return 0.;
    float angle=atan(d.y*size.y,d.x*size.x);
    float id=mod(floor((angle+3.14159265)*(96./6.2831853)),96.);
    float frame=mod(floor(u_time*18.),4096.);
    float start=.45+.4*noise1D(id*3.7+frame*57.);
    return step(.68,noise1D(id+frame*131.))*smoothstep(start,start+.35,r);
}
void main(){
    vec2 size=ysm_scene_size();
    vec2 uv=gl_FragCoord.xy/size;
    vec2 d=uv-.5;
    float r=length(d)*2.;
    vec2 offset=.025*fxSpatial.y*d;
    vec4 taps=shifted(uv,offset);
    if(fxSpatial.x>0.){
        for(int i=1;i<8;i++)taps+=shifted(uv-d*(.12*fxSpatial.x)*(float(i)/7.),offset);
    }
    vec3 c=taps.a>0.?taps.rgb/taps.a:vec3(0.);
    c*=1.-fxSpatial.z*smoothstep(.45,1.35,r);
    if(fxSpatial.w>0.)c=mix(c,vec3(1.),fxSpatial.w*streaks(d,r,size));
    c=mix(c,vec3(dot(c,vec3(.2126,.7152,.0722))),fxTone.x);
    c=mix(c,1.-c,fxTone.y);
    c=mix(c,fxTint,fxTone.z);
    c=mix(c,vec3(1.),fxTone.w);
    float coverage=texelFetch(fxScene,ivec2(gl_FragCoord.xy),0).a;
    fxColor=vec4(c*coverage,coverage);
}
`;
const clamp=(v:number)=>Number.isFinite(v)?Math.min(1,Math.max(0,v)):0;
export function cameraPass(vertexShader:string){
    const uniforms={u_time:{value:0},fxScene:{value:null as T.Texture|null},fxSpatial:{value:new T.Vector4()},
        fxTone:{value:new T.Vector4()},fxTint:{value:new T.Vector3()}};
    const material=new T.RawShaderMaterial({glslVersion:T.GLSL3,vertexShader,fragmentShader:shader,
        depthWrite:false,depthTest:false,blending:T.NoBlending,uniforms});
    function setup(frame:EffectInputs['frame'],source:T.Texture){
        const c=frame.camera;
        uniforms.fxSpatial.value.set(clamp(c.radial_blur?.intensity??0),clamp(c.chromatic_aberration?.intensity??0),
            clamp(c.vignette?.intensity??0),clamp(c.focus_lines?.intensity??0));
        uniforms.fxTone.value.set(clamp(c.desaturate?.intensity??0),clamp(c.invert?.intensity??0),
            clamp(c.tint?.intensity??0),clamp(c.flash?.intensity??0));
        const [r=1,g=1,b=1]=c.tint?.color??[];
        uniforms.fxTint.value.set(clamp(r),clamp(g),clamp(b));
        uniforms.fxScene.value=source;
        uniforms.u_time.value=frame.time;
    }
    return {material,setup,release:()=>{uniforms.fxScene.value=null}};
}
