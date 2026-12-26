import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {zipSync} from 'fflate';
import {openFile} from '../src/raw.ts';
import {png} from '../src/packed/images.ts';
import {compilePacked} from '../src/packed/produce.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {effectChoices,resolvePreview} from '../src/effectPreview.ts';
import {effectInputs} from '../src/parameterInputs.ts';
import {clipSampler} from '../src/captureTimeline.ts';

// Exercise the portable compiler and reader end to end. Opaque, unsupported
// programs intentionally cannot drive the evaluator or count as playback.
const available=['codec','programs'].every(n=>existsSync(new URL('../../formats/build/'+n+'.mjs',import.meta.url)));
const modules={skip:available?false:'requires shared format modules'};
const near=(a,b)=>assert(Math.abs(a-b)<1e-5,a+' ≠ '+b);
const seek=(state,time)=>runtime(state,{type:'seek',time});
const load=target=>runtime(initialRuntime,{type:'target',target});
const manual=target=>runtime(load(target),{type:'manual',action:'main/idle',clip:target.animations['main/idle']});
const run=(target,at)=>[seek(manual(target),at).effectFrame,clipSampler(target,'main/idle',30)(at).effectFrame];
async function variants(timeline,effects){
    const files=new Map();
    const put=(name,body)=>files.set(name,new File([body],name));
    const json=(name,data)=>put(name,JSON.stringify(data));
    const player={model:{main:'mesh.json',arm:'mesh.json'},texture:['skin.png'],animation:{main:'clip.json'}};
    if(effects){
        player.effects='effects.json';
        json('effects.json',effects);
        if(effects.textures)put('flow.png',png(1,1,Uint8Array.of(140,84,38,255)));
        if(effects.effects.some(e=>e.screen))
            put('impact.frag','vec4 ysm_composite(vec2 uv){return ysm_sample_scene(uv)*(1.0+u_fxProgress*u_fxArgs.x);}');
    }
    json('ysm.json',{properties:{origin_ver:'3.0.0'},files:{player}});
    json('mesh.json',{'minecraft:geometry':[{description:{identifier:'geometry.probe',texture_width:1,texture_height:1},
        bones:[{name:'Tip',pivot:[0,0,0],cubes:[{origin:[0,0,0],size:[1,1,1],uv:[0,0]}]}]}]});
    json('clip.json',{animations:{idle:{animation_length:3,loop:true,timeline}}});
    put('skin.png',png(1,1,Uint8Array.of(255,140,40,255)));
    const zip={};
    for(const [name,file] of files)zip[name]=new Uint8Array(await file.arrayBuffer());
    const raw=await openFile(new File([zipSync(zip)],'source.zip'));
    const compiled=await compilePacked({action:'compile',files,format:'mxc',preview:files.get('skin.png')});
    assert.equal(compiled.warnings,0);
    const {readPacked}=await import('../src/packed/portable.ts');
    const {bundle}=await readPacked({action:'read',format:'mxc',file:new File([compiled.file],'preview.mxc')});
    return [raw.targets[0],bundle.targets[0]];
}

test('ZIP and compiled MXC both expose a timed screen pulse to the panel, live seek, solo and offscreen sampler',modules,async()=>{
    for(const target of await variants({'1':"ysm.fx_pulse('impact',1.2,1);"},{effects:[{name:'impact',screen:{composite:'impact.frag'}}]})){
        const state=load(target);
        const [option]=effectChoices(target);
        assert.equal(option.trigger?.action,'main/idle');
        near(option.trigger.at,1);
        const preview=resolvePreview(state,option.preview);
        near(preview.duration,1.2);
        assert.deepEqual(preview.args,[1,0,0,0]);
        const solo=runtime(state,{type:'previewEffect',effect:preview});
        for(const frame of [...run(target,1.6),seek(solo,.6).effectFrame]){
            assert.equal(frame.instances.length,1);
            const hit=frame.instances[0];
            assert.equal(hit.name,'impact');
            near(hit.progress,.5);near(hit.duration,1.2);
            assert.deepEqual(hit.args,[1,0,0,0]);
        }
        const live=seek(manual(target),1.6);
        const off=runtime(live,{type:'effects',enabled:false});
        assert.equal(clipSampler(target,'main/idle',30,off)(1.6).effectFrame,undefined);
        assert.equal(runtime(off,{type:'effects',enabled:true}).effectFrame,live.effectFrame);
        for(const time of [.99,2.21])for(const frame of run(target,time))assert(!frame.instances.length);
    }
});

test('a persistent star and a second dynamic flash both survive MXC at 1.1 seconds',modules,async()=>{
    const star={points:[{bone:'Tip'}],length:{dynamic:'24+72*ysm.fx_progress()'}};
    const effects={effects:[{name:'antenna',active:'1',star},{name:'flash',star}]};
    for(const target of await variants({'.4':'v.len=.3;', '.8':"ysm.fx_pulse('flash',v.len*2,2,3,4,-5);"},effects)){
        const choice=effectChoices(target).find(o=>o.preview.name==='flash');
        assert.equal(choice.trigger?.at,.8);
        const preview=resolvePreview(load(target),choice.preview);
        near(preview.duration,.6);
        assert.deepEqual(preview.args,[2,3,4,-5]);
        for(const frame of run(target,.8))near(frame.instances.find(i=>i.name==='flash').age,0);
        for(const frame of run(target,1.4))assert.deepEqual(frame.instances.map(i=>i.name),['antenna']);
        for(const frame of run(target,1.1)){
            assert.deepEqual(frame.instances.map(i=>i.name),['antenna','flash']);
            const flash=frame.instances[1];
            near(flash.progress,.5);near(flash.params.length[0],60);
            assert.deepEqual(flash.args,[2,3,4,-5]);
        }
    }
});

test('a camera-only MXC offers its trigger and plays without any effect manifest',modules,async()=>{
    for(const target of await variants({'1':"ysm.camera_pulse('tint',1.2,.8,.5,1,0);"})){
        assert(!target.effects);
        const state=load(target);
        assert(state.effectFrame);
        const [option]=effectChoices(target);
        assert.equal(option.trigger?.action,'main/idle');
        const solo=runtime(state,{type:'previewEffect',effect:resolvePreview(state,option.preview)});
        for(const frame of [...run(target,1.6),seek(solo,.6).effectFrame]){
            near(frame.camera.tint.intensity,.2);
            assert.deepEqual(frame.camera.tint.color,[.5,1,0]);
        }
    }
});

test('compiled bone and continuous camera actions preserve string targets and numeric writes',modules,async()=>{
    const effects={textures:{flow:'flow.png'},effects:[{name:'bend',active:'1',
        distortion:{bones:['Tip'],flow_texture_key:'flow',effect_scale:1}}]};
    const script="ysm.bone_bloom('Tip',.5,1,.5,0);ysm.bone_distortion('Tip',.75);ysm.camera_fx('vignette',.5);";
    for(const target of await variants({'1':script},effects)){
        const options=effectChoices(target).filter(o=>o.trigger);
        assert.equal(options.length,3);
        const distortion=options.find(o=>o.preview.command==='ysm.bone_distortion');
        const solo=runtime(load(target),{type:'previewEffect',effect:resolvePreview(load(target),distortion.preview)});
        assert.deepEqual(solo.effectFrame.instances.map(i=>i.name),['bend']);
        assert.deepEqual(solo.effectFrame.bones.get('Tip'),{distortion:.75});
        for(const frame of run(target,1.6)){
            assert.deepEqual(frame.bones.get('Tip'),{bloom:[.5,.25,0],distortion:.75});
            near(frame.camera.vignette.intensity,.5);
        }
    }
});

test('ZIP and MXC select the first active bone and camera instruction after a reset',modules,async()=>{
    const script={'0':"ysm.camera_fx('vignette',0);ysm.bone_bloom('Tip',0);ysm.camera_pulse('tint',1,0);",
        '.5':"ysm.camera_fx('vignette',.75);ysm.bone_bloom('Tip',2);"};
    for(const target of await variants(script)){
        const options=effectChoices(target);
        assert.equal(options.length,2);
        const live=seek(manual(target),.7).effectFrame;
        for(const option of options){
            assert.equal(option.trigger.at,.5);
            const state=load(target);
            const frame=runtime(state,{type:'previewEffect',effect:resolvePreview(state,option.preview)}).effectFrame;
            if(option.preview.name==='Tip')assert.deepEqual(frame.bones.get('Tip').bloom,live.bones.get('Tip').bloom);
            else assert.equal(frame.camera.vignette.intensity,live.camera.vignette.intensity);
        }
    }
});

test('ZIP and MXC resolve a later hit when an earlier camera or effect call is inactive',modules,async()=>{
    const script={
        '0':"v.temp=0;ysm.camera_fx('vignette',v.temp);v.enabled?ysm.camera_pulse('invert',.25,.8);"+
            "v.enabled?ysm.fx_pulse('flash',.25,1);",
        '.5':"ysm.camera_fx('vignette',.5);ysm.camera_pulse('invert',.5,.8);ysm.fx_pulse('flash',.5,2);",
    };
    const effects={effects:[{name:'flash',star:{points:[{bone:'Tip'}]}}]};
    for(const target of await variants(script,effects)){
        const options=effectChoices(target,'main/idle');
        const pick=(state,name)=>resolvePreview(state,options.find(c=>c.preview.name===name).preview);
        const state=load(target);
        near(pick(state,'vignette').args[0],.5);
        near(pick(state,'invert').duration,.5);
        near(pick(state,'flash').args[0],2);
        const first=runtime(state,{type:'edit',name:'v.enabled',value:1});
        near(pick(first,'invert').duration,.25);
        near(pick(first,'flash').args[0],1);
        assert.equal(state.variables.has('v.temp'),false);
    }
});

test('ZIP and MXC expose effect-only variables, keep live color and latch length only on startup',modules,async()=>{
    const effects={effects:[{name:'star',active:'v.show_star',star:{points:[{bone:'Tip'}],
        length:{startup:'v.star_length'},color:{dynamic:['1','v.green','v.blue']}}}]};
    for(const target of await variants({},effects)){
        assert.deepEqual(effectInputs(target),{names:['v.blue','v.green','v.show_star','v.star_length'],unsupported:0});
        let state=load(target);
        const edit=(name,value)=>state=runtime(state,{type:'edit',name,value});
        const params=()=>state.effectFrame.instances[0].params;
        const replay=()=>state=runtime(state,{type:'previewEffect',effect:effectChoices(target)[0].preview});
        edit('v.star_length',60);
        assert.equal(state.effectFrame.instances.length,0);
        edit('v.show_star',1);
        edit('v.star_length',80);
        edit('v.green',.5);
        assert.equal(params().length[0],60);
        assert.equal(params().color[1],.5);
        replay();
        assert.equal(params().length[0],80);
        edit('v.star_length',90);
        edit('v.green',.75);
        replay();
        assert.equal(params().length[0],90);
        state=runtime(state,{type:'previewEffect'});
        assert.equal(params().length[0],60);
        assert.equal(params().color[1],.75);
        edit('v.show_star',null);
        assert.equal(state.effectFrame.instances.length,0);
        edit('v.show_star',1);
        assert.equal(params().length[0],90);
    }
});
