import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {clipSampler} from '../src/captureTimeline.ts';
import {evaluateNumber,inspectExpression} from '../src/expression.ts';
import {hasVisuals} from '../src/effectSampler.ts';
import {cameraChannels} from '../src/effectActions.ts';
import {effectChoices,resolvePreview} from '../src/effectPreview.ts';

const scalar=(name,fields)=>({name,type:'FLOAT',default:[0],...fields});
const effect=(name,fields)=>({kind:'screen',name,parameters:[],...fields});
const impact=effect('impact',{parameters:[
    scalar('power',{startup:['ysm.fx_arg(0)']}),
    scalar('instant',{startup:['query.life_time']}),
    scalar('age',{dynamic:['ysm.fx_age()']}),
    scalar('duration',{dynamic:['ysm.fx_duration()']}),
    scalar('fraction',{dynamic:['ysm.fx_progress()']}),
]});
const pulse="ysm.fx_pulse('impact', 1.2, 1.0);";
const clip=(timeline=[],duration=3)=>({duration,loop:true,bones:{},
    timeline:timeline.map(([time,...programs])=>({time,programs}))});
const model=(effects=[impact],timeline=[[1,pulse]],extras={})=>({
    id:'player',geometry:{main:[{name:'Shell',pivot:[0,0,0],parent:'',rotation:[],cubes:[]}]},
    animations:{'main/idle':clip(timeline)},effects:effects&&{effects},...extras});
const load=target=>runtime(initialRuntime,{type:'target',target});
const manual=target=>runtime(load(target),{type:'manual',action:'main/idle',clip:target.animations['main/idle']});
const tick=(state,delta)=>runtime(state,{type:'tick',delta,duration:state.duration});
const toggle=state=>runtime(state,{type:'toggle',duration:state.duration});
const seek=(state,time)=>runtime(state,{type:'seek',time});
const play=state=>runtime(state,{type:'simulate',scene:'idle',available:true});
const edit=(state,name,value)=>runtime(state,{type:'edit',name,value});
const instances=state=>state.effectFrame.instances;
const near=(a,b)=>assert(Math.abs(a-b)<1e-7,a+' ≠ '+b);

test('solo resolves dynamic pulse arguments on the associated timeline without touching the paused animation',()=>{
    const target=model([impact],[
        [.25,'v.len=.75;v.p=2;'],
        [.6,"v.len=v.len*2;ysm.fx_pulse('impact',v.len,v.p,q.anim_time,v.boost,-4);"+
            "ysm.play_sound('solo','unrelated');ysm.camera_pulse('flash',1,1);v.p=9;"]
    ]);
    const held=edit(seek(manual(target),.1),'v.boost',5);
    const option=effectChoices(target)[0];
    assert.equal(option.preview.duration,undefined);
    const preview=resolvePreview(held,option.preview);
    assert.equal(preview.duration,1.5);
    assert.deepEqual(preview.args,[2,.6,5,-4]);
    const solo=runtime(held,{type:'previewEffect',effect:preview});
    const half=seek(solo,.75);
    assert.equal(instances(half)[0].progress,.5);
    assert.deepEqual(instances(half)[0].params.power,[2]);
    assert.deepEqual(half.effectFrame.camera,{});
    assert.deepEqual(half.feedback.sounds,[]);
    assert.equal(half.variables.has('v.p'),false);
    const back=runtime(half,{type:'previewEffect'});
    assert.equal(back.pose,held.pose);
    assert.equal(back.feedback,held.feedback);
    assert.equal(back.variables.has('v.p'),false);
    assert.deepEqual(back.feedback.sounds,[]);
    assert.deepEqual(resolvePreview(half,option.preview),preview);
});

test('dynamic directed camera and bone previews sample their own writes and do not fake a suppressed pulse',()=>{
    const target=model([impact],[[.4,
        "v.r=.5;ysm.camera_pulse('tint',v.r*3,.8,v.r,1,0);ysm.camera_fx('flash',v.r);"+
        "ysm.bone_bloom('Shell',v.r,1,.2,0);v.enabled?ysm.fx_pulse('impact',v.r,4);"]]);
    const held=load(target);
    const [blocked,tint,flash,bloom]=effectChoices(target).map(o=>resolvePreview(held,o.preview));
    assert.equal(blocked,undefined);
    assert.deepEqual(tint.args,[1.5,.8,.5,1,0]);
    assert.deepEqual(flash.args,[.5]);
    const solo=effect=>runtime(held,{type:'previewEffect',effect});
    near(seek(solo(tint),.75).effectFrame.camera.tint.intensity,.2);
    assert.deepEqual(solo(bloom).effectFrame.bones.get('Shell').bloom,[.5,.1,0]);
    assert.deepEqual(solo(flash).effectFrame.camera,{flash:{intensity:.5}});
});

test('previewing a bone distortion command activates only matching authored flow maps',()=>{
    const directed="ysm.bone_distortion('Shell',2);";
    const ripple={kind:'distortion',name:'ripple',active:1,bones:['Shell'],parameters:[]};
    const target=model([impact,ripple,{...ripple,name:'elsewhere',bones:['Left']}],[[1,directed]]);
    const state=load(target);
    const option=effectChoices(target).find(o=>o.trigger);
    const preview=runtime(state,{type:'previewEffect',effect:resolvePreview(state,option.preview)});
    assert.deepEqual(instances(preview).map(i=>i.name),['ripple']);
    assert.deepEqual(preview.effectFrame.bones.get('Shell'),{distortion:2});
    assert.deepEqual(effectChoices(model(null,[[1,directed]])),[]);
});

test('manifest metadata and comments alone never create a visual timeline',()=>{
    const empty=model([],[[1,"// ysm.camera_fx('invert',1);"]]);
    empty.effects.bone_groups={Shell:1};
    assert.equal(hasVisuals(empty),false);
    assert.equal(load(empty).effectFrame,undefined);
    assert.equal(hasVisuals({...empty,emissive:{skin:'mask'}}),true);
    assert.equal(hasVisuals(model(null,[[0,"v.x?ysm.camera_fx('invert',1);"]])),true);
});

test('clock-only activations start on their condition edge at seek, playback, rewind and trimmed capture',()=>{
    for(const condition of ['q.anim_time>=1','q.life_time>=1']){
        const star=effect('test',{kind:'star',active:condition,parameters:[
            scalar('rotation',{dynamic:['90*ysm.fx_age()']}),
            scalar('power',{startup:['q.life_time']}),
            scalar('intensity',{default:[2],dynamic:['math.sqrt(-1)']}),
        ]});
        const target=model([star],[]);
        const start=manual(target);
        let played=toggle(start);
        for(let i=0;i<48;i++)played=tick(played,1/30);
        const direct=seek(start,1.6);
        assert.equal(instances(seek(direct,.99)).length,0);
        near(instances(seek(direct,1))[0].age,0);
        for(const state of [direct,played,seek(seek(direct,2.3),1.6),seek(seek(direct,.9),1.6),clipSampler(target,'main/idle',30)(1.6)]){
            const [item]=instances(state);
            near(item.age,.6);near(item.params.rotation[0],54);
            near(item.params.power[0],1);
            assert.equal(item.params.intensity[0],2);
        }
    }
});

test('clock probing never replays writes and does not scan long clips frame by frame',()=>{
    const target=model([effect('side',{active:'v.calls=(v.calls??0)+1;return q.anim_time>=1;'}),
        effect('late',{active:'q.anim_time >= 6000'})],[]);
    target.animations['main/idle'].duration=10000;
    const base=manual(target);
    const state=seek(base,8000);
    assert.equal(state.variables.get('v.calls'),base.variables.get('v.calls')+1);
    near(instances(state).find(i=>i.name==='late').age,2000);
});

test('impact has identical local and captured progress at 1.6 s, with a silent seek and independent checkpoints',()=>{
    const target=model();
    const base=manual(target);
    const direct=seek(base,1.6),playing=tick(tick(toggle(base),.9),.7);
    const sample=clipSampler(target,'main/idle',30);
    assert.equal(instances(sample(0)).length,0);
    const trimmed=sample(1.6);
    for(const state of [playing,direct,trimmed,seek(seek(direct,2.7),1.6)]){
        const [hit]=instances(state);
        assert.equal(instances(state).length,1);
        assert.equal(hit.name,'impact');
        near(hit.progress,.5);near(hit.age,.6);
        near(hit.params.fraction[0],.5);near(hit.params.age[0],.6);
        assert.deepEqual(hit.args,[1,0,0,0]);
        assert.deepEqual(hit.params.duration,[1.2]);
        near(hit.params.instant[0],1);
        assert.deepEqual(hit.params.power,[1]);
    }
    assert.equal(direct.feedback.seek,true);
    assert.deepEqual(direct.feedback.sounds,[]);
    assert.equal(instances(seek(base,1)).at(0).progress,0);
    assert.equal(instances(seek(direct,.99)).length,0);
    assert.equal(instances(seek(direct,2.2)).length,0);
    assert.equal(instances(sample(2.2)).length,0);
    near(instances(trimmed)[0].progress,.5);
    assert.equal(tick(direct,.1),direct);
    assert.equal(instances(base).length,0);
    const fast=runtime(toggle(direct),{type:'speed',speed:2});
    near(instances(tick(fast,.15))[0].progress,.75);
    near(instances(tick(playing,3))[0].progress,.5);
    assert.equal(instances(runtime(direct,{type:'reset'})).length,0);
});

test('a scrub between keyframes preserves the activation edge and startup values, without changing script sampling time',()=>{
    const entry=effect('impact',{active:'v.enabled',parameters:[
        scalar('stored',{startup:['v.power']}),
        scalar('live',{dynamic:['v.power']}),
    ]});
    const target=model([entry],[
        [.4,'v.enabled=1;v.power=2;'],
        [.7,"v.power=3;ysm.fx_pulse('impact',2);"],
        [1.2,'v.power=5;v.clock=q.anim_time;'],
        [1.7,'v.enabled=0;'],[2,'v.enabled=1;'],
    ]);
    const base=manual(target);
    for(const state of [seek(base,1.6),tick(toggle(base),1.6),clipSampler(target,'main/idle',30)(1.6)]){
        const [held,hit]=instances(state);
        near(held.age,1.2);near(hit.age,.9);
        assert.deepEqual(held.params.stored,[2]);
        assert.deepEqual(hit.params.stored,[3]);
        assert.deepEqual(hit.params.live,[5]);
    }
    near(seek(base,1.6).variables.get('v.clock'),1.6);
    near(instances(seek(base,2.2))[0].age,.2);
});

test('inspector offers the authored pulse, keeps scripts inert and handles a camera-only model',()=>{
    const target=model([impact],[[1,pulse+"// ysm.camera_fx('flash',1);"]]);
    const [item]=effectChoices(target);
    assert.deepEqual(item.trigger,{action:'main/idle',at:1});
    assert.deepEqual(item.preview.args,[1,0,0,0]);
    const camera=model(null,[[1,"ysm.camera_pulse('tint',1.2,.8,1,0,0);"]]);
    const [option]=effectChoices(camera);
    const first=runtime(load(camera),{type:'previewEffect',effect:option.preview});
    assert.equal(first.layers.length,0);
    near(seek(first,.6).effectFrame.camera.tint.intensity,.2);
    assert.equal(seek(first,1.2).effectFrame.camera.tint,undefined);
    assert.deepEqual(effectChoices(model(null,[])),[]);
});

test('layer clocks, entry delay and parallel loops use their own trigger times',()=>{
    const target=model();
    target.animations['main/parallel0']=clip([[.3,"ysm.fx_pulse('impact',.7,2);"]],1);
    const main=manual(target);
    const frame=tick(toggle(main),1.6);
    assert.equal(instances(frame).length,2);
    near(instances(frame)[0].age,.6);
    near(instances(frame)[1].age,.3);
    assert.deepEqual(instances(frame)[1].args,[2,0,0,0]);
    const sim=play(load(model()));
    assert.equal(instances(tick(sim,1.05)).length,0);
    near(instances(tick(sim,1.7))[0].progress,.5);
    near(instances(seek(sim,1.6))[0].progress,.5);
});

test('persistent condition latches once, re-arms and coexists with its own pulse; queries are instance-only',()=>{
    const steady=effect('impact',{active:'v.enabled && !ysm.fx_duration()',parameters:[
        scalar('latch',{startup:['v.color']}),
        scalar('current',{dynamic:['v.color']}),
        scalar('index',{dynamic:['ysm.fx_arg(4) + ysm.fx_arg(-1)']}),
        scalar('progress',{dynamic:['ysm.fx_progress()']}),
    ]});
    let state=manual(model([steady]));
    state=edit(edit(state,'v.color',2),'v.enabled',1);
    state=edit(tick(toggle(state),1.6),'v.color',5);
    const [held,transient]=instances(state);
    near(held.age,1.6);near(transient.progress,.5);
    assert.deepEqual(held.params.latch,[2]);
    assert.deepEqual(transient.params.latch,[2]);
    assert.deepEqual(held.params.current,[5]);
    assert.deepEqual(held.params.progress,[0]);
    assert.deepEqual(transient.params.index,[0]);
    state=edit(edit(state,'v.enabled',0),'v.enabled',1);
    assert.deepEqual(instances(state)[0].params.latch,[5]);
    assert.equal(instances(state)[0].age,0);
    for(const q of ['ysm.fx_age()','ysm.fx_arg(0)','ysm.fx_duration()','ysm.fx_progress()'])
        assert.equal(evaluateNumber(q,2,state.values),0);
});

test('static time advances without animating bones, solo replays only the selected declaration and returns to the held pose',()=>{
    const star=effect('star',{kind:'star',active:1,parameters:[
        scalar('rotation',{dynamic:['45*ysm.fx_age()']}),
        scalar('width',{dynamic:['500']}),
        scalar('intensity',{dynamic:['-1']}),
    ]});
    const base=load(model([star,impact]));
    assert.equal(base.session.playing,false);
    assert.equal(instances(base).length,1);
    const played=tick(toggle(base),.75);
    assert.equal(played.layers.length,0);
    assert.equal(played.pose,base.pose);
    assert.equal(instances(played)[0].params.rotation[0],33.75);
    assert.equal(instances(played)[0].params.width[0],8);
    assert.equal(instances(played)[0].params.intensity[0],0);
    near(instances(seek(played,.2))[0].params.rotation[0],9);
    const paused=toggle(played);
    assert.equal(tick(paused,.4),paused);
    const solo=runtime(paused,{type:'previewEffect',effect:{name:'impact',duration:1.2,args:[.5,0,0,0]}});
    const middle=tick(solo,.6);
    assert.equal(instances(middle).length,1);
    near(instances(middle)[0].progress,.5);
    assert.deepEqual(instances(middle)[0].params.power,[.5]);
    const end=tick(middle,1);
    assert.equal(end.session.playing,false);
    assert.equal(instances(end).length,0);
    assert.equal(instances(toggle(end))[0].age,0);
    const back=runtime(end,{type:'previewEffect'});
    assert.equal(back.effectFrame,paused.effectFrame);
    const plain=load(model(null,[]));
    assert.equal(plain.effectFrame,undefined);
    assert.equal(toggle(plain).session.playing,false);
    assert.equal(hasVisuals(plain.target),false);
    assert(load(model(null,[],{emissive:{main:'map'}})).effectFrame);
});

test('bone writes persist, remain local to the named bone and can be disabled without using the sound queue',()=>{
    const glass=effect('glass',{kind:'distortion',bones:['Shell'],active:1});
    const state=manual(model([glass],[[0,"ysm.bone_bloom('Shell',2,1,.5,.25);ysm.bone_distortion('Shell',3);"],
        [.4,"ysm.bone_bloom('Shell',-1);ysm.bone_bloom('missing',1);"],[.5,"ysm.bone_bloom('Shell',0);"]]));
    const early=seek(state,.45),late=seek(early,.7);
    assert.equal(early.effectFrame.bones.size,1);
    assert.deepEqual(early.effectFrame.bones.get('Shell'),{bloom:[2,1,.5],distortion:3});
    assert.deepEqual(late.effectFrame.bones.get('Shell'),{bloom:[0,0,0],distortion:3});
    assert.deepEqual(seek(late,.2).effectFrame.bones.get('Shell'),early.effectFrame.bones.get('Shell'));
    const off=runtime(late,{type:'effects',enabled:false});
    assert.equal(clipSampler(state.target,'main/idle',24,off)(.5).effectFrame,undefined);
    assert.equal(runtime(late,{type:'target',target:model()}).effectFrame.bones.size,0);
});

test('all eight local camera channels, decay, shared quota, newest tint tie and invalid calls',()=>{
    const commands=cameraChannels.map(name=>"ysm.camera_fx('"+name+"',.25);").join('');
    const scripts=commands+"ysm.camera_pulse('tint',2,1,2,-1,.5);ysm.camera_pulse('flash',1,2);ysm.camera_fx('INVERT',20);";
    const state=manual(model(null,[[0,scripts],[1.5,"ysm.camera_fx('tint',0);"]]));
    assert.deepEqual(Object.keys(state.effectFrame.camera),cameraChannels);
    const one=seek(state,1).effectFrame.camera;
    assert.deepEqual(one.tint,{intensity:.25,color:[1,0,.5]});
    assert.deepEqual(one.flash,{intensity:.25});
    assert.deepEqual(one.invert,{intensity:.25});
    near(seek(state,1.5).effectFrame.camera.tint.intensity,.0625);
    assert.equal(seek(state,2).effectFrame.camera.tint,undefined);
    assert.deepEqual(manual(model(null,[[0,scripts]],{id:'car',kind:'vehicle'})).effectFrame.camera,{});
    const many=manual(model([effect('impact',{kind:'star'})],[[0,"ysm.camera_pulse('flash',1,1);"+pulse.repeat(35)]]));
    assert.equal(instances(many).length,15);
    assert.equal(instances(manual(model([impact],[[0,pulse.repeat(9)]]))).length,4);
    assert.equal(inspectExpression('ysm.fx_arg(0,1)').supported,false);
});

test('controller entry, exit and wheel actions fire, disabled layers and parameter programs cannot enqueue actions',()=>{
    const item=(animations,extra)=>({animations,transitions:[],onEntry:[],onExit:[],...extra});
    const target=model([impact, effect('constant',{active:"ysm.fx_pulse('impact',1);return 1;"})],
        [[.1,"ysm.fx_pulse('impact',v.muted=1);"]],{
            controllers:{'player.main':{initialState:'first',states:{
                first:item([{name:'idle',condition:0}],{onEntry:[pulse],onExit:["ysm.camera_fx('flash',.6);"],
                    transitions:[{target:'second',condition:'v.next'}]}),
                second:item([{name:'idle'}],{}),
            }}},
        });
    const first=play(load(target));
    assert.equal(instances(first).length,2);
    const next=tick(first,.3);
    assert.equal(instances(next).length,2);
    assert.equal(next.variables.has('v.muted'),false);
    const changed=edit(next,'v.next',1);
    near(changed.effectFrame.camera.flash.intensity,.6);
    const button=runtime(changed,{type:'config',program:"ysm.camera_pulse('flash',2,.8);ysm.fx_pulse('impact',1);"});
    assert.equal(instances(button).length,3);
    near(button.effectFrame.camera.flash.intensity,.8);
});
