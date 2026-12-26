import test from 'node:test';
import assert from 'node:assert/strict';
import * as T from 'three';
import {allowedCalls,validateSnippet} from '../src/effectSnippet.ts';
import {bindings,fragment,preflight} from '../src/effectProgram.ts';
import {createGeometryProgram} from '../src/effectShaders.ts';
import {cameraPass} from '../src/effectCamera.ts';

const screen={kind:'screen',textures:[],parameters:[],composite:'post'};
const geom={kind:'geometry',route:'OVERLAY',textures:[],parameters:[],fragment:'surface'};
const post=(body,prefix='')=>validateSnippet(screen,'composite',prefix+'vec4 ysm_composite(vec2 p){'+body+'}');
const surface=body=>validateSnippet(geom,'fragment','void ysm_fragment(out vec4 c){'+body+'}');

test('custom GLSL grants only declared stage-local inputs on each reference',()=>{
    const fx={...screen,uses_player_mask:true,uses_depth:true,temp:'first',temp2:'second'};
    assert(!allowedCalls(fx,'temp').has('ysm_sample_temp'));
    assert(allowedCalls(fx,'temp2').has('ysm_sample_temp'));
    assert(!allowedCalls(fx,'temp2').has('ysm_temp2_size'));
    assert(allowedCalls(fx,'composite').has('ysm_sample_temp2'));
    const shared={post:'// unused ysm_sample_tex0\nvec4 ysm_composite(vec2 p){return vec4(ysm_sample_depth(p));}'};
    assert.match(fragment(fx,'composite',shared,'post').code,/ysm_sample_depth/);
    assert.throws(()=>fragment(screen,'composite',shared,'post'),/post.*2 行.*ysm_sample_depth/);
    assert.throws(()=>fragment(screen,'composite',{},'post'),/post.*缺少/);
    assert.throws(()=>post('return vec4(ysm_sample_player_mask(p));'),/ysm_sample_player_mask/);
    assert.throws(()=>surface('c=ysm_sample_scene(v_uv);'),/ysm_sample_scene/);
    const verts=allowedCalls({...geom,uses_depth:true,textures:[{slot:1,color_space:'COLOR'},{slot:3,color_space:'DATA'}]},'vertex');
    assert.deepEqual([...verts],['ysm_sample_tex3']);
});

test('author code cannot acquire external uniforms, driver state or raw samplers',()=>{
    for(const prefix of ['#version 410\n','#include "helper"\n','#define S sin\n','layout(location=1) out vec4 raw;',
        'uniform float x;','void main(){}','float ysm_helper(){return 1.;}','struct Data{float v;};'])
        assert.throws(()=>post('return vec4(1.);',prefix));
    for(const body of ['discard;','gl_FragDepth=.7;','vec4 x=texture(fxScene,p);','float x[30];','float x=u_fxArgs[int(p.x)];',
        'fxNormal();','vec3 v=v_camRelPos;','u_time+=1.;','/* unterminated'])
        assert.throws(()=>post(body+'return vec4(1.);'));
    assert.throws(()=>surface('v_worldNormal.y=0.;'),/只读/);
    assert.doesNotThrow(()=>surface('if(v_uv.x<.5)discard;c=vec4(v_worldNormal,1.);'));
    assert.throws(()=>post('return vec4(1.);','//'+ '字'.repeat(22000)),/64 KiB/);
});

test('bounded kernels use a private counter and count helper calls and nested sampling',()=>{
    const result=post('vec4 x=vec4(0.);for(int i=-6;i<=6;++i){x+=tap(p)*float(7-abs(i));}return x;',
        'vec4 tap(vec2 q){return ysm_sample_scene(q);}');
    assert.match(result.source,/for\(int fxLoop\d+=-6;/);
    for(const loop of ['while(true){}','do{}while(true);','for(;;){}','for(int i=0;i<40;++i){}',
        'for(int i=0;i<2;--i){}','for(int i=0;i<020;++i){}','for(int i=0;i<2;++i)continue;',
        'for(int i=0;i<9;++i){for(int j=0;j<9;j++){}}'])
        assert.throws(()=>post(loop+'return vec4(1.);'));
    assert.throws(()=>post('return f(p);','vec4 f(vec2 q){return f(q);}'),/递归/);
    assert.throws(()=>post('for(int i=0;i<22;i++){f(p);}return vec4(0.);',
        'vec4 f(vec2 q){return ysm_sample_scene(q)+ysm_sample_scene(q)+ysm_sample_scene(q);}'),/采样/);
});

test('only direct scene remaps can move transparent coverage',()=>{
    assert(post('return ysm_sample_scene(p-vec2(.1));').remap);
    assert(post('return ((ysm_sample_scene(p-vec2(.1))));').remap);
    assert(post('vec4 c=(ysm_sample_scene(p));return (c);').remap);
    assert(post('if(p.x>.3){vec4 c=ysm_sample_scene(p);return c;}return (ysm_sample_scene(p.yx));').remap);
    assert(!post('return vec4(ysm_sample_scene(p).rgb,1.);').remap);
    assert(!post('if(p.y>.5)return ysm_sample_scene(p);return vec4(0.);').remap);
    assert(!post('return ysm_sample_scene(p)*.5;').remap);
});

test('an authored color, alpha or texture never counts as untouched scene coverage',()=>{
    for(const body of [
        'vec4 c=ysm_sample_scene(p);c.a=0.;return c;',
        'vec4 c=ysm_sample_scene(p);c.rgb=vec3(0.);return c;',
        'vec4 c=ysm_sample_scene(p)*.5;return (c);',
        'vec4 c=vec4(0.);vec4 d=ysm_sample_scene(p);return c;',
        'vec4 c=vec4(0.);{vec4 c=ysm_sample_scene(p);}return c;',
        'vec4 c=ysm_sample_scene(p);return c.bgra;',
        'return (ysm_sample_scene(p)+vec4(.1));',
        'return vec4(0.);',
    ])assert.equal(post(body).remap,false,body);
    assert(!post('vec4 c=ysm_sample_scene(p);setAlpha(c);return c;','void setAlpha(inout vec4 c){c.a=0.;}').remap);
    const textured={...screen,textures:[{slot:0,color_space:'DATA'}]};
    assert(!validateSnippet(textured,'composite','vec4 ysm_composite(vec2 p){vec4 s=ysm_sample_tex0(p);return s;}').remap);
});

test('geometry entry signatures agree with routes and weighted output',()=>{
    const snippets={surface:'void ysm_fragment(out vec4 c,out vec3 e){c=v_color;e=vec3(0.);}',
        move:'vec3 ysm_vertex_offset(vec3 p,vec3 w,vec3 n,vec2 uv){return n*.1;}'};
    const program=createGeometryProgram({...geom,vertex:'move',route:'OVERLAY_AND_EMISSION'},snippets,'weighted');
    assert.match(program.material.vertexShader,/ysm_vertex_offset/);
    assert.match(program.material.fragmentShader,/layout\(location=1\) out vec4 fxOpacity/);
    assert.match(program.material.fragmentShader,/ysm_fragment\(c,e\)/);
    program.material.dispose();
    assert.throws(()=>validateSnippet({...geom,route:'EMISSION'},'fragment','void ysm_fragment(out vec4 c){}'),/签名/);
    assert.throws(()=>validateSnippet(geom,'vertex','void ysm_vertex_offset(){}'),/签名/);
});

test('uniforms keep logical time, camera-relative origins, scaled viewport, parameters and release textures',()=>{
    const camera=new T.PerspectiveCamera(50,1,.1,100);
    camera.position.set(3,2,10);camera.updateMatrixWorld();
    const projection=camera.projectionMatrix.clone();
    const instance={age:.6,duration:1.2,progress:.5,args:[1],params:{power:[.9]},origin:[-1,0,1]};
    const input={camera,position:new T.Vector3(4,5,6),frame:{time:1.6},color:{},base:{},depth:{},mask:{},texture:()=>({})};
    const {uniforms:u,update,release}=bindings({...screen,uses_depth:true,textures:[{slot:0}],
        parameters:[{name:'power',type:'FLOAT',default:[.2]}]});
    update(input,instance,161,121);
    assert.equal(u.u_time.value,1.6);
    assert.equal(u.u_pipelineFlags.value,4);
    assert.deepEqual(u.u_fxArgs.value.toArray(),[1,0,0,0]);
    assert.deepEqual(u.u_entityRelPos.value.toArray(),[1,3,-4]);
    assert.deepEqual(u.u_startupRelPos.value.toArray(),[-4,-2,-9]);
    assert.deepEqual(u.u_viewportSize.value.toArray(),[161,121]);
    assert.equal(u.userZpower.value,.9);
    camera.projectionMatrix.premultiply(new T.Matrix4().set(1,0,0,0,0,1,0,0,0,0,-.5,.5,0,0,0,1));
    update({...input,reversed:true},{...instance,origin:undefined,params:{}},321,241);
    assert(u.u_proj.value.equals(projection));
    assert.equal(u.userZpower.value,.2);
    assert.deepEqual(u.u_startupRelPos.value.toArray(),[1,3,-4]);
    release();
    for(const key of ['fxScene','fxDepth','fxMask','fxBase','fx_tex0'])assert.equal(u[key].value,null);
});

test('failed program allocation never marks a shader as successfully compiled',()=>{
    const gl={createProgram:()=>null};
    const check=preflight({},'v','f');
    for(let i=0;i<2;i++)assert.throws(()=>check({getContext:()=>gl}),/无法分配/);
});

test('camera channels follow runtime order and reset between frames',()=>{
    const pass=cameraPass('');
    const camera=Object.fromEntries(['radial_blur','chromatic_aberration','vignette','focus_lines','desaturate','invert','tint','flash']
        .map((name,i)=>[name,{intensity:(i+1)/10,color:[0,1,.5]}]));
    pass.setup({time:1.6,camera},{});
    const u=pass.material.uniforms;
    assert.deepEqual(u.fxSpatial.value.toArray(),[.1,.2,.3,.4]);
    assert.deepEqual(u.fxTone.value.toArray(),[.5,.6,.7,.8]);
    assert.deepEqual(u.fxTint.value.toArray(),[0,1,.5]);
    pass.setup({time:0,camera:{}},{});
    assert.deepEqual(u.fxTone.value.toArray(),[0,0,0,0]);
    pass.release();
    assert.equal(u.fxScene.value,null);
    pass.material.dispose();
});
