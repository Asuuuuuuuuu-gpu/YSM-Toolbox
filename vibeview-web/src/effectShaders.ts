import * as T from 'three';
import type {EffectOutput,GeometryFx,GeometryProgram} from './effectGpu.ts';
import {bindings,fragment,preflight,shaderInputs} from './effectProgram.ts';
export {createScreenProgram} from './effectScreens.ts';

const vertex=`
in vec3 position,normal;
in vec2 uv;
uniform mat4 modelMatrix,projectionMatrix;
uniform mat3 normalMatrix;
uniform vec3 cameraPosition;
uniform vec4 fxTint;
uniform uint fxGroup;
out vec2 v_uv;
out vec3 v_modelPos,v_camRelPos,v_vertexOffset,fxInterpolatedNormal;
out vec4 v_color;
flat out uint v_groupId;
void main(){
    vec3 world=(modelMatrix*vec4(position,1.)).xyz-cameraPosition;
    vec3 n=mat3(u_invView)*normalMatrix*normal;
    fxInterpolatedNormal=dot(n,n)>1e-12?normalize(n):vec3(0.,1.,0.);
    v_modelPos=world-u_entityRelPos;
    v_uv=vec2(uv.x,1.-uv.y);
    v_vertexOffset=ysm_vertex_offset(v_modelPos,world,fxInterpolatedNormal,v_uv);
    if(any(isnan(v_vertexOffset))||any(isinf(v_vertexOffset)))v_vertexOffset=vec3(0.);
    v_camRelPos=world+v_vertexOffset;
    v_color=fxTint;
    v_groupId=fxGroup;
    gl_Position=projectionMatrix*u_view*vec4(v_camRelPos,1.);
}
`;
const surface=`
in vec2 v_uv;
in vec3 v_modelPos,v_camRelPos,v_vertexOffset,fxInterpolatedNormal;
in vec4 v_color;
flat in uint v_groupId;
uniform sampler2D fxBase;
layout(location=0) out vec4 fxColor;
vec3 fxNormal(){
    vec3 n=fxInterpolatedNormal;
    return dot(n,n)>1e-12?normalize(n):vec3(0.,1.,0.);
}
vec4 ysm_sample_base(vec2 uv){ return texture(fxBase,vec2(uv.x,1.-uv.y)); }
float fxViewDepth(){return dot(v_camRelPos,u_cameraForward);}
float ysm_camera_fade(float a,float b){
    float z=fxViewDepth();
    if(!(a>=0.&&b>a&&z>0.))return 1.;
    return clamp((z-a)/(b-a),0.,1.);
}
`;
const fade=`
float ysm_depth_fade(float dist){
    float raw=ysm_sample_depth(gl_FragCoord.xy*u_invViewportSize);
    float scene=ysm_linear_depth(raw),z=fxViewDepth();
    if(raw>=1.||!(dist>0.&&scene>0.&&z>0.))return 1.;
    return clamp((scene-z)/dist,0.,1.);
}
`;
const weighted=`
    float z=fxViewDepth();
    float a=z>0.?clamp(c.a,0.,1.):0.;
    float w=(.25+.125*a)*(1.+4./(4.+max(z,0.)));
    fxColor=vec4(clamp(c.rgb,0.,16.)*a,a)*w;
    fxOpacity=vec4(a,0.,0.,0.);
`;
export function createGeometryProgram(spec:GeometryFx,snippets:Record<string,string>,output:EffectOutput):GeometryProgram{
    const offset=spec.vertex?fragment(spec,'vertex',snippets,spec.vertex).code:
        'vec3 ysm_vertex_offset(vec3 p,vec3 r,vec3 n,vec2 uv){return vec3(0.);}\n';
    const body=fragment(spec,'fragment',snippets,spec.fragment);
    const args=body.arity===2?'c,e':spec.route==='EMISSION'?'e':'c';
    const result=output==='weighted'?weighted:output==='emission'?
        'fxColor=vec4(clamp(fxClean(vec4(e,0.)).rgb,0.,64.),0.);':'fxColor=clamp(c,0.,1.);';
    const vertexShader=shaderInputs(spec,'vertex')+offset+vertex;
    const fragmentShader=shaderInputs(spec,'fragment')+surface+(spec.uses_depth?fade:'')+body.code+`
        ${output==='weighted'?'layout(location=1) out vec4 fxOpacity;':''}
        void main(){
            vec4 c=vec4(0.);
            vec3 e=vec3(0.);
            ysm_fragment(${args});
            if(any(isnan(c))||any(isinf(c)))c=vec4(0.);
            ${result}
        }`;
    const params=bindings(spec);
    const material=new T.RawShaderMaterial({glslVersion:T.GLSL3,vertexShader,fragmentShader,uniforms:params.uniforms});
    const prepare=preflight(material,spec.vertex??'几何顶点',spec.fragment);
    return {material,release:params.release,update(input,instance,group,tint){
        prepare(input.renderer);
        params.update(input,instance,input.width,input.height);
        params.uniforms.fxGroup.value=group;
        params.uniforms.fxTint.value.copy(tint);
    }};
}
