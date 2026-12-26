import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime,initialRuntime} from '../src/runtime.ts';
import {effectChoices,resolvePreview} from '../src/effectPreview.ts';
import {effectInputs} from '../src/parameterInputs.ts';
import {layerId} from '../src/animationDebug.ts';

const action='main/idle';
const clip=(...keys)=>({loop:true,duration:3,bones:{},timeline:keys.map(([time,program])=>({time,programs:[program]}))});
const geometry={main:[{name:'arm',pivot:[0,0,0],parent:'',rotation:[],cubes:[]}]};
const target=(value=1)=>({
    id:'player',geometry,animations:{
        [action]:clip([.2,"v.light="+value+";v.count=(v.count??0)+1;ysm.fx_pulse('flare',1.2);"]),
        'main/walk':clip(),
    },effects:{effects:[{name:'flare',kind:'screen',parameters:[
        {name:'alpha',type:'FLOAT',default:[0],dynamic:['v.light']},
        {name:'seed',type:'FLOAT',default:[0],startup:['v.light']},
    ]}]},
});
const load=target=>runtime(initialRuntime,{type:'target',target});
const edit=(state,value)=>runtime(state,{type:'edit',name:'v.light',value});
const solo=state=>runtime(state,{type:'previewEffect',effect:resolvePreview(state,effectChoices(state.target)[0].preview)});
const back=state=>runtime(state,{type:'previewEffect'});
const params=state=>state.effectFrame.instances[0].params;
const enabled=(state,enabled)=>runtime(state,{type:'effects',enabled});
function held(){
    const model=target();
    const play=runtime(load(model),{type:'manual',action,clip:model.animations[action]});
    return edit(runtime(play,{type:'seek',time:.5}),.6);
}

for(const [label,event,value] of [
    ['edit',{type:'edit',name:'v.light',value:.25},.25],
    ['remove',{type:'edit',name:'v.light',value:null},undefined],
    ['clear',{type:'preset',values:{}},undefined],
    ['preset',{type:'preset',values:{'v.light':.75}},.75],
]){
    test('follow after solo and replay resamples a paused '+label+' without relatching startup or repeating keys',()=>{
        const start=held();
        const changed=runtime(solo(start),event);
        const replay=solo(runtime(changed,{type:'speed',speed:1.5}));
        const resumed=back(runtime(replay,{type:'seek',time:.9}));
        assert.deepEqual(resumed.session,{...start.session,speed:1.5});
        assert.equal(resumed.overrides.get('v.light'),value);
        assert.equal(resumed.values.get('v.light'),value??1);
        assert.deepEqual(params(resumed).alpha,[value??1]);
        assert.deepEqual(params(resumed).seed,[1]);
        assert.equal(resumed.variables.get('v.count'),1);
        assert.equal(resumed.effectFrame.instances.length,1);
        assert.equal(start.overrides.get('v.light'),.6);
        assert.equal(resumed.beforeSolo,undefined);
    });
}

test('returning from solo preserves layer, mix and tracing edits without changing the held time',()=>{
    const initial=held();
    const muted=runtime(initial,{type:'mix',id:layerId(initial.layers[0]),patch:{mute:true}});
    const unmuted=runtime(solo(muted),{type:'mix'});
    const custom=[{kind:'clip',side:'after',name:'main/walk'}];
    const changed=runtime(runtime(unmuted,{type:'layers',custom}),{type:'trace',name:'player.main'});
    const result=back(solo(edit(changed,.4)));
    assert.deepEqual(result.session,initial.session);
    assert.deepEqual(result.debug.custom,custom);
    assert.equal(result.tracing,'player.main');
    assert.equal(result.debug.mix.size,0);
    assert.deepEqual(result.layers.map(l=>l.key),[action,'main/walk']);
    assert.deepEqual(params(result).alpha,[.4]);
    assert.equal(result.variables.get('v.count'),1);
});

test('a simultaneous layer and input edit resamples a paused 2° arm at 9° with no duplicate cues',()=>{
    const model=target();
    const main=model.animations[action];
    main.bones.arm={rotation:[{time:0,pre:[0,0,'v.angle'],post:[]}]};
    main.timeline[0].programs.push("ysm.play_sound('voice','bell');");
    const selected=runtime(load(model),{type:'manual',action,clip:main});
    const turn=(s,value)=>runtime(s,{type:'edit',name:'v.angle',value});
    const playing=runtime(turn(selected,2),{type:'toggle',duration:3});
    const hit=runtime(playing,{type:'tick',delta:.5,duration:3});
    const initial=runtime(hit,{type:'pause'});
    assert.equal(initial.pose.bones.get('arm').rotation[2],2);
    assert.equal(initial.feedback.sounds.filter(c=>c.name==='bell').length,1);
    const custom=[{kind:'clip',side:'after',name:'main/walk'}];
    const preview=runtime(turn(solo(initial),9),{type:'layers',custom});
    const resumed=back(preview);
    assert.equal(resumed.pose.bones.get('arm').rotation[2],9);
    assert.equal(resumed.session.time,.5);
    assert.equal(resumed.clock,initial.clock);
    assert.equal(resumed.session.playing,false);
    assert.equal(resumed.variables.get('v.count'),1);
    assert.equal(resumed.effectFrame.instances.length,1);
    assert.equal(resumed.effectFrame.instances[0].age,initial.effectFrame.instances[0].age);
    assert.deepEqual(resumed.feedback.sounds,[]);
    assert.deepEqual(back(solo(hit)).feedback.sounds,[]);
    assert.equal(hit.feedback.sounds.length,1);
});

for(const playing of [false,true]){
    test('reload during solo rebinds the original action to the new file, playing='+playing,()=>{
        const original=held(),replacement=target(.35);
        const start=playing?runtime(original,{type:'toggle',duration:3}):original;
        const edited=runtime(edit(solo(start),.4),{type:'speed',speed:.5});
        const refreshed=runtime(solo(edited),{type:'reload',target:replacement});
        assert.equal(refreshed.soloEffect,undefined);
        assert.equal(refreshed.beforeSolo,undefined);
        assert.equal(refreshed.target,replacement);
        assert.equal(refreshed.layers[0].clip,replacement.animations[action]);
        assert.equal(refreshed.session.action,action);
        assert.equal(refreshed.session.time,.5);
        assert.equal(refreshed.session.speed,.5);
        assert.equal(refreshed.session.playing,playing);
        assert.equal(refreshed.overrides.get('v.light'),.4);
        assert.deepEqual(params(refreshed).alpha,[.4]);
        assert.deepEqual(params(edit(refreshed,null)).alpha,[.35]);
        assert.equal(refreshed.variables.get('v.count'),1);
        const missing=runtime(edited,{type:'reload',target:{...replacement,animations:{}}});
        assert.equal(missing.session.mode,'static');
        assert.equal(missing.session.time,0);
        assert.equal(missing.session.playing,false);
        assert.equal(missing.overrides.get('v.light'),.4);
        assert.equal(missing.effectFrame.instances.length,0);
        const other=runtime(edited,{type:'reload',target:{...replacement,id:'vehicle'}});
        assert.equal(other.overrides.size,0);
        assert.equal(other.beforeSolo,undefined);
    });
}

test('an implicit solo reveal is temporary, explicit changes survive replay, follow, action changes and refresh',()=>{
    const disabled=enabled(held(),false);
    const preview=solo(solo(disabled));
    assert.equal(preview.effectsOff,false);
    const explicitOff=solo(enabled(preview,false));
    assert.equal(explicitOff.effectsOff,true);
    for(const finish of [back,s=>runtime(s,{type:'reload',target:target()}),
        s=>runtime(s,{type:'manual',action,clip:s.target.animations[action]})]){
        assert.equal(finish(preview).effectsOff,true);
        assert.equal(finish(explicitOff).effectsOff,true);
        assert.equal(finish(enabled(explicitOff,true)).effectsOff,false);
        assert.equal(finish(enabled(solo(held()),false)).effectsOff,true);
    }
});

test('directly switching from solo to physics or game restores the checkbox, including explicit changes',()=>{
    const temporary=solo(enabled(held(),false));
    const changed=enabled(enabled(temporary,false),true);
    for(const event of [{type:'physics'},{type:'simulate',scene:'idle',available:true}]){
        for(const [start,off] of [[temporary,true],[changed,false],[enabled(solo(held()),false),true]]){
            const switched=runtime(start,event);
            assert.equal(switched.beforeSolo,undefined);
            assert.equal(switched.soloEffect,undefined);
            assert.equal(switched.effectsOff,off);
            assert.equal(runtime(switched,{type:'reset'}).effectsOff,off);
        }
    }
});

const commands=(...keys)=>({id:'player',geometry,animations:{[action]:clip(...keys)}});
test('skip definite resets before deduplication, keep independent channels, pulse boundaries and valid black tints',()=>{
    const reset="ysm.camera_fx('vignette',0);ysm.bone_bloom('arm',0);ysm.camera_pulse('flash',1,0);"+
        "ysm.camera_pulse('invert',-1,2);ysm.bone_bloom('arm',2,0,0,0);ysm.bone_bloom('arm',2,1,-1,0);"+
        "ysm.camera_fx('focus_lines',-0);ysm.camera_fx('flash',-1);ysm.camera_fx('tint',1e50);";
    assert.deepEqual(effectChoices(commands([0,reset])),[]);
    const on="ysm.camera_fx('vignette',.75);ysm.bone_bloom('arm',2);ysm.camera_pulse('flash',601,.01);"+
        "ysm.camera_fx('tint',1,0,0,0);";
    const model=commands([0,reset],[.5,on],[1,reset]);
    const choices=effectChoices(model);
    assert.equal(choices.length,4);
    for(const choice of choices)assert.equal(choice.trigger.at,.5);
    const frames=choices.map(({preview})=>runtime(load(model),{type:'previewEffect',effect:preview}).effectFrame);
    assert.equal(frames[0].camera.vignette.intensity,.75);
    assert.deepEqual(frames[1].bones.get('arm').bloom,[2,2,2]);
    assert.equal(choices[2].preview.duration,600);
    assert.equal(frames[2].camera.flash.intensity,.01);
    assert.deepEqual(frames[3].camera.tint.color,[0,0,0]);
    const played=runtime(load(model),{type:'manual',action,clip:model.animations[action]});
    assert.equal(runtime(played,{type:'seek',time:1}).effectFrame.camera.vignette,undefined);
});

test('preferred action wins only for eligible commands, dynamic channels resolve in isolation on demand',()=>{
    const model=commands([0,"ysm.camera_fx('vignette',.25);ysm.camera_fx('flash',.5);"]);
    model.animations.walk=clip([0,"ysm.camera_fx('vignette',0);ysm.camera_fx('flash',0);"],
        [.5,"v.written=1;ysm.camera_fx('vignette',v.amount);v.flag?ysm.camera_fx('invert',.7);ysm.bone_bloom('arm',1,0,v.flag,0);"]);
    const choices=effectChoices(model,'walk');
    assert.deepEqual(choices.map(c=>c.trigger.action),['walk','walk','walk',action]);
    const state=load(model);
    for(const {preview} of choices.slice(0,3)){
        assert(preview.source);
        assert.equal(resolvePreview(state,preview),undefined);
    }
    const first=runtime(state,{type:'edit',name:'v.amount',value:.8});
    const valid=runtime(first,{type:'edit',name:'v.flag',value:.25});
    assert.deepEqual(choices.slice(0,3).map(c=>resolvePreview(valid,c.preview).args),[[.8],[.7],[1,0,.25,0]]);
    assert.equal(valid.variables.has('v.written'),false);
});

test('solo resolves the earliest active call per command, preserving prior script writes and branch priority',()=>{
    const model=target();
    model.animations[action]=clip(
        [0,"v.init=0;ysm.camera_fx('vignette',v.init);v.enabled?ysm.camera_pulse('invert',.25,.8);"+
            "ysm.bone_bloom('arm',v.init);v.enabled?ysm.fx_pulse('flare',.1,4);"],
        [.2,'v.n=3;'],
        [.5,"ysm.camera_fx('vignette',.5);ysm.camera_pulse('invert',.5,.8);"+
            "ysm.bone_bloom('arm',v.n);ysm.fx_pulse('flare',1,v.n,q.anim_time);"],
        [.8,"ysm.camera_fx('vignette',1);ysm.camera_pulse('invert',2,.6);ysm.fx_pulse('flare',2,7);"]);
    const state=load(model);
    const options=effectChoices(model,action);
    assert.equal(options.length,4);
    const pick=(name,s=state)=>resolvePreview(s,options.find(c=>c.preview.name===name).preview);
    assert.deepEqual(pick('vignette').args,[.5]);
    assert.deepEqual(pick('invert').args,[.5,.8]);
    assert.deepEqual(pick('arm').args,[1,3,3,3]);
    assert.deepEqual(pick('flare').args,[3,.5,0,0]);
    const on=runtime(state,{type:'edit',name:'v.enabled',value:1});
    assert.equal(pick('invert',on).duration,.25);
    assert.equal(pick('flare',on).duration,.1);
    assert.equal(state.variables.size,0);
    assert.equal(state.feedback.visual?.pulses.length,0);
});

test('a 3.x condition spanning JSON array entries stays nested during choice discovery',()=>{
    const model=commands([0,''],[.8,"ysm.camera_fx('vignette',.75);"]);
    model.animations[action].timeline[0].programs=[
        'v.outer?{','v.inner?{',"ysm.camera_fx('vignette',.25);",'};','};',
    ];
    const state=load(model),[option]=effectChoices(model);
    const outer=runtime(state,{type:'edit',name:'v.outer',value:1});
    const both=runtime(outer,{type:'edit',name:'v.inner',value:1});
    assert.deepEqual([state,outer,both].map(s=>resolvePreview(s,option.preview).args[0]),[.75,.75,.25]);
});

test('an inactive preferred clip never borrows a namesake from another action or its parallel player',()=>{
    const model=commands([0,"v.flag?ysm.camera_fx('vignette',1);"],[.5,"v.flag?ysm.camera_fx('vignette',.7);"]);
    model.animations['main/walk']=clip([0,"ysm.camera_fx('vignette',.25);"]);
    model.animations['main/parallel0']=clip([0,"ysm.camera_fx('vignette',.4);"]);
    const state=load(model);
    const [blocked]=effectChoices(model,action);
    assert.equal(resolvePreview(state,blocked.preview),undefined);
    const [walk]=effectChoices(model,'main/walk');
    assert.deepEqual(resolvePreview(state,walk.preview).args,[.25]);
});

test('long candidate lists execute each instruction key once, stopping at the first successful key',()=>{
    const model=commands(),main=model.animations[action];
    const n=256;
    let reads=0;
    main.duration=n;
    main.timeline=Array.from({length:n},(_,time)=>({
        time,get programs(){
            reads++;
            return ["v.n=(v.n??0)+1;v.n>=250?ysm.camera_fx('vignette',v.n);"];
        },
    }));
    const state=load(model),[choice]=effectChoices(model);
    reads=0;
    assert.deepEqual(resolvePreview(state,choice.preview).args,[250]);
    assert.equal(reads,250);
    assert.equal(state.variables.has('v.n'),false);
});

test('effect-only input inspection follows functions and excludes pulse clocks, temporaries and constant expressions',()=>{
    const model=target();
    const fx=model.effects.effects[0];
    fx.parameters=[{dynamic:['ysm.fx_age()+ysm.fx_duration()+ysm.fx_progress()+ysm.fx_arg(0)+t.tmp+q.anim_time+q.life_time']}];
    assert.equal(effectInputs(model),undefined);
    assert.equal(effectInputs(commands()),undefined);
    fx.active='variable.show_star';
    fx.parameters.push({startup:['v.star_length']},{dynamic:['1','fn.green()','v.blue']});
    model.functions={green:'return t.tmp+v.green+v.blue+roaming.tint;'};
    assert.deepEqual(effectInputs(model),{names:['roaming.tint','v.blue','v.green','v.show_star','v.star_length'],unsupported:0});
});
