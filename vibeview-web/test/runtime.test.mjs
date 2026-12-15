import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {sampleLayers} from '../src/layers.ts';
import {blendProgress,leaf} from '../src/controller.ts';
import {evaluateNumber,inspectExpression} from '../src/expression.ts';

function clip(duration=1,events=[],loop=true){
    return {duration,loop,bones:{},timeline:events.map(([time,...programs])=>({time,programs}))};
}
function state(actions,properties={}){
    const animations=actions.map(action=>typeof action==='string'?{name:action}:action);
    return {animations,transitions:[],onEntry:[],onExit:[],...properties};
}
const controller=states=>({states,initialState:'default'});
const target=(animations,controllers)=>({type:'target',target:{id:'player',animations,controllers}});
const simulation=(scene='idle')=>({type:'simulate',scene,available:true});
const edit=(name,value)=>({type:'edit',name,value});
const tick=(session,delta)=>runtime(session,{type:'tick',delta,duration:session.duration});
const seek=(session,time)=>runtime(session,{type:'seek',time});
const toggle=session=>runtime(session,{type:'toggle',duration:session.duration});

test('manual idle runs the parallel slots in order, scrubs without duplicate writes and keeps the selected clock',()=>{
    const channel=(x)=>[{time:0,pre:[x,0,0],post:[],smooth:false}];
    const before=clip(.4,[[0,'v.order=1;'],[.1,'v.count=(v.count??0)+1;']]);
    const idle=clip(1,[[0,'v.order=v.order*10+2;']]);
    idle.bones.Head={position:channel('v.order'),rotation:channel(10)};
    const after=clip(2,[[0,'v.order=v.order*10+3;']]);
    after.bones.Head={rotation:channel(5)};
    after.bones.Other={position:channel('v.order')};
    const actions={'main/pre_parallel0':before,'main/idle':idle,'main/parallel0':after,'main/unused':clip()};
    const loaded=runtime(initialRuntime,target(actions,{'player.main':controller({default:state(['unused'])})}));
    assert.equal(loaded.layers.length,0);
    const first=runtime(loaded,{type:'manual',action:'main/idle',clip:idle});
    assert.deepEqual(first.layers.map(l=>l.key),['main/pre_parallel0','main/idle','main/parallel0']);
    assert.equal(first.pose.bones.get('Head').position[0],12);
    assert.equal(first.pose.bones.get('Head').rotation[0],15);
    assert.equal(first.pose.bones.get('Other').position[0],123);
    assert.equal(first.duration,1);
    assert.equal(first.session.playing,false);
    const playing=tick(toggle(first),.2);
    assert.equal(playing.values.get('v.count'),1);
    const paused=seek(playing,.15);
    assert.equal(paused.values.get('v.count'),1);
    assert.equal(seek(paused,.15).values.get('v.count'),1);
    assert(!seek(paused,0).values.has('v.count'));
    const solo=runtime(paused,{type:'manual',action:'main/parallel0',clip:after});
    assert.deepEqual(solo.layers.map(l=>l.key),['main/parallel0']);
    assert.equal(solo.duration,2);
    assert.equal(runtime(solo,{type:'reset'}).layers.length,0);
});

test('switching off the selected loop after a wrap preserves its time and the parallel clock',()=>{
    const layer=duration=>({...clip(duration),bones:{Root:{position:[{time:0,pre:['q.anim_time',0,0],post:[]}]}}});
    const main=layer(1),after=clip(4);
    after.bones.Tail=layer(4).bones.Root;
    const loaded=runtime(initialRuntime,target({'main/idle':main,'main/parallel2':after}));
    const first=runtime(loaded,{type:'manual',action:'main/idle',clip:main});
    const play=tick(toggle(first),1.25);
    const once=tick(runtime(play,{type:'loop',loop:false}),.125);
    assert.equal(once.pose.bones.get('Root').position[0],.375);
    assert.equal(once.pose.bones.get('Tail').position[0],1.375);
    const end=tick(once,1);
    assert.equal(end.session.playing,false);
    assert.equal(end.pose.bones.get('Root').position[0],1);
    assert.equal(toggle(end).pose.bones.get('Tail').position[0],0);
});

test('script writes remain live under explicit zero and disappear with the model session',()=>{
    const model=target({'main/idle':clip(),'main/pre_parallel6':clip(.0417,[[0,'v.xue=q.health/q.max_health;']])});
    const loaded=runtime(initialRuntime,model);
    assert.equal(loaded.values.size,0);
    const idle=runtime(loaded,simulation());
    assert.equal(idle.variables.get('v.xue'),1);
    assert(!idle.values.has('v.size'));
    const locked=runtime(runtime(idle,edit('v.xue',0)),edit('query.health',5));
    const updated=tick(locked,.25);
    assert.equal(locked.variables.get('v.xue'),1);
    assert.equal(updated.values.get('v.xue'),0);
    assert.equal(updated.variables.get('v.xue'),.25);
    assert.equal(runtime(updated,edit('v.xue',null)).values.get('v.xue'),.25);
    const stopped=runtime(updated,{type:'reset'});
    assert.equal(stopped.variables.size,0);
    assert.equal(runtime(stopped,model).overrides.size,0);
});

test('manual seek rebuilds an action once from its start, pause and redraw do not write',()=>{
    const sample=clip(2,[[0,'v.count=(v.count??0)+1;'],[.5,'v.count=v.count+1;'],[1,'v.count=v.count+2;']],false);
    const loaded=runtime(initialRuntime,target({'main/test':sample}));
    const selected=runtime(loaded,{type:'manual',action:'main/test',clip:sample});
    assert.equal(selected.values.get('v.count'),1);
    let paused=seek(selected,1.5);
    for(const [time,value] of [[1.5,4],[.5,2],[0,1],[.5,2],[2,4]]){
        paused=seek(paused,time);
        assert.equal(paused.values.get('v.count'),value);
        assert.equal(tick(paused,.5),paused);
    }
    const restarted=toggle(paused);
    assert.equal(restarted.mainTime,0);
    assert.equal(restarted.values.get('v.count'),1);
    assert.equal(tick(restarted,.5).values.get('v.count'),2);
});

test('first matching transition runs exit then entry, time zero waits for blend completion',()=>{
    const main=controller({
        default:state(['idle'],{onEntry:['v.stage=1;'],onExit:['v.stage=v.stage*10+2;'],transitions:[
            {target:'moving',condition:'ctrl.walk()'}, {target:'other',condition:'q.ground_speed>0'},
        ]}),
        moving:state(['main/custom'],{blendTransition:.25,onEntry:['v.stage=v.stage*10+3;']}),
        other:state(['idle']),
    });
    const animations={'main/idle':clip(),'main/custom':clip(2,[[0,'v.stage=v.stage*10+4;'],[.5,'v.stage=5;']]),
        'main/parallel0':clip(1,[[0,'v.once=(v.once??0)+1;']])};
    const idle=runtime(runtime(initialRuntime,target(animations,{'player.main':main})),simulation());
    const walk=runtime(tick(idle,.1),simulation('walk'));
    assert.equal(walk.session.action,'main/custom');
    assert.equal(walk.values.get('v.stage'),123);
    assert.equal(tick(walk,.249).values.get('v.stage'),123);
    assert.equal(tick(walk,.25).values.get('v.stage'),1234);
    assert.equal(tick(tick(walk,.25),.1).values.get('v.stage'),1234);
    assert.equal(walk.values.get('v.once'),1);
    assert.equal(walk.session.transitionLeft,.25);
    assert.equal(tick(walk,.1).mainTime,0);
    assert.equal(tick(walk,.75).values.get('v.stage'),5);
    assert.equal(seek(seek(walk,.5),0).values.get('v.stage'),1234);
    assert.equal(blendProgress(1,.5,[{time:0,value:1},{time:.5,value:.8},{time:1,value:0}]).toFixed(2),'0.20');
});

test('a disabled controller layer still advances scripts, completion counts applied actions only',()=>{
    const main=controller({
        default:state([{name:'hidden',condition:'v.show'},'idle'],{
            transitions:[{target:'done',condition:'q.all_animations_finished'}],
        }),
        done:state(['done']),
    });
    const model=target({'main/hidden':clip(2,[[.25,'v.hit=1;']]),'main/idle':clip(.5),'main/done':clip()},
        {'player.main':main});
    const idle=runtime(runtime(initialRuntime,model),simulation());
    const halfway=tick(idle,.25);
    assert.equal(halfway.values.get('v.hit'),1);
    assert.deepEqual(sampleLayers(halfway.layers,.25,.25,halfway.values).map(layer=>layer.key),['main/idle']);
    const end=tick(halfway,.25);
    assert.equal(end.controllers.get('player.main').state,'default');
    assert.deepEqual(sampleLayers(end.layers,.5,.5,end.values).map(l=>[l.key,l.time]),[['main/idle',.5]]);
    const finished=tick(end,.05);
    assert.equal(finished.controllers.get('player.main').state,'default');
    assert.equal(tick(finished,.05).session.action,'main/done');
    assert.equal(tick(tick(runtime(end,edit('v.show',1)),.05),.05).controllers.get('player.main').state,'default');
});

test('controller completion distinguishes a held last pose from a one-shot at the same tick',()=>{
    const main=controller({
        default:state(['a'],{transitions:[{target:'done',condition:'q.any_animation_finished'}]}),
        done:state(['done']),
    });
    function start(hold){
        const model=target({'main/a':{...clip(.3,[],false),hold},'main/done':clip()},{'player.main':main});
        return runtime(runtime(initialRuntime,model),simulation());
    }
    const ended=tick(start(false),.3);
    assert.equal(ended.session.action,'main/a');
    assert.equal(tick(ended,.01).session.action,'main/done');
    const held=tick(tick(start(true),.1),.2);
    assert.equal(held.session.action,'main/a');
    assert.equal(tick(held,.01).session.action,'main/a');
    assert.equal(tick(tick(held,.01),.01).session.action,'main/done');
});

test('an open-ended instruction track never completes just because its final event ran',()=>{
    const main=controller({
        default:state(['timer'],{transitions:[{target:'done',condition:'q.any_animation_finished'}]}),
        done:state(['done']),
    });
    const timer=clip(0,[[.25,'v.hits=(v.hits??0)+1;']]);
    const model=target({'main/timer':timer,'main/done':clip()},{'player.main':main});
    const started=runtime(runtime(initialRuntime,model),simulation());
    const later=tick(tick(started,.25),5);
    assert.equal(later.session.action,'main/timer');
    assert.equal(later.variables.get('v.hits'),1);
    assert.equal(later.session.time,5.25);
});

test('empty states are cycle bounded, children exit before their parents and builtins resume',()=>{
    const main=controller({
        default:state([],{transitions:[{target:'ysm-entry-hat',condition:1}]}),
        'ysm-entry-hat':state([],{transitions:[{target:'ysm-builtin',condition:'ctrl.run'}],onExit:['v.exited=v.exited+1;']}),
        'ysm-builtin':state([]),
    });
    const child=controller({default:state(['hat'],{onExit:['v.exited=1;']})});
    const empty=controller({
        default:state([],{transitions:[{target:'next',condition:1}]}),
        next:state([],{transitions:[{target:'default',condition:1}]}),
    });
    const model=target({'main/hat':clip(),'main/run':clip(),'main/parallel0':clip()},
        {'player.main':main,'player.main.hat':child,'player.parallel_0':empty});
    const idle=runtime(runtime(initialRuntime,model),simulation());
    assert.equal(leaf(idle.controllers.get('player.main')).name,'player.main.hat');
    assert.deepEqual(idle.layers.map(layer=>layer.key),['main/hat']);
    const run=runtime(idle,simulation('run'));
    assert.equal(run.values.get('v.exited'),2);
    assert.equal(run.session.action,'main/run');
});

test('each simulation owns its response history, position axes accept source and compiled forms',()=>{
    const response=clip(.01,[[0,"v.x=ysm.second_order('x轴',query.position(0.0),2.0,0.6,0.0);",
        "v.yaw=ysm.first_order('yaw',-0.07*q.yaw_speed,.5);"]]);
    const model=target({'main/idle':clip(),'main/parallel1':response});
    const loaded=runtime(initialRuntime,model);
    let start=runtime(loaded,simulation());
    assert.deepEqual(inspectExpression('q.position(0.0)').names,['query.position(0)']);
    start=runtime(start,edit('query.position(0)',2));
    start=runtime(start,edit('query.yaw_speed',4));
    const advanced=tick(tick(tick(start,.016),.016),.016);
    assert(advanced.variables.get('v.x')>0);
    assert(advanced.variables.get('v.yaw')<0);
    assert.equal(evaluateNumber('q.position(v.axis??0)',0,advanced.values),2);
    assert.equal(start.dynamics.get('x轴').value,0);
    assert.equal(runtime(advanced,{type:'reset'}).dynamics.size,0);
    assert.equal(runtime(loaded,simulation()).values.get('v.x'),0);
});

test('named slots follow the game ordering, resolve across animation files and expose jump inputs',()=>{
    const model=target({'main/jump':clip(),'main/check':clip(),'extra/check':clip(),'arm/check':clip()}, {
        'player.parallel_tail':controller({default:state(['check'])}),
        'player.pre_main_head':controller({default:state(['main/check'])}),
        'player.post_main':controller({default:state([],{
            transitions:[{target:'rise',condition:'ctrl.jump && q.vertical_speed>0 && !q.is_on_ground'}],
        }),rise:state(['extra/check'])}),
    });
    const jumping=runtime(runtime(initialRuntime,model),simulation('jump'));
    assert.equal(jumping.controllers.get('player.post_main').state,'rise');
    assert.deepEqual(jumping.layers.map(layer=>layer.key),['main/check','main/jump','extra/check','arm/check']);
    const swimming=runtime(jumping,simulation('swim'));
    assert.equal(swimming.values.get('query.is_swimming'),1);
    assert.equal(swimming.values.get('query.is_in_water'),1);
    assert.equal(swimming.values.get('ctrl.jump'),0);
});

test('one-shot and hold animations finish independently while parallel scripts continue',()=>{
    const once=clip(1,[[1,'v.end=(v.end??0)+1;']],false);
    const model=target({'main/once':once,'main/held':{...once,hold:true,timeline:[]},
        'main/parallel1':clip(2,[[1.5,'v.late=1;']])}, {
        'player.main':controller({default:state(['once','held'])}),
    });
    const start=runtime(runtime(initialRuntime,model),simulation());
    const end=tick(tick(start,1),.5);
    assert.equal(end.session.time,1);
    assert.equal(end.session.playing,true);
    assert.equal(end.values.get('v.end'),1);
    assert.equal(end.values.get('v.late'),1);
    const samples=sampleLayers(end.layers,end.mainTime,end.session.age,end.values);
    assert.deepEqual(samples.map(layer=>[layer.key,layer.time]),[['main/held',1],['main/parallel1',1.5]]);
});

test('loop endpoint renders and runs end scripts before the next cycle, even across pause',()=>{
    const action=clip(1,[[0,'v.n=(v.n??0)+1;'],[1,'v.n=v.n*10;']]);
    const start=runtime(runtime(initialRuntime,target({'main/idle':action})),simulation());
    assert.equal(start.session.transitionLeft,.1);
    assert.equal(start.values.has('v.n'),false);
    const end=tick(start,1.1);
    assert.equal(end.session.time,1);
    assert.equal(end.values.get('v.n'),10);
    const resumed=toggle(toggle(end));
    assert.equal(resumed.session.time,1);
    const next=tick(resumed,.25);
    assert.equal(next.session.time,.25);
    assert.equal(next.values.get('v.n'),11);
    assert.equal(tick(next,.25).values.get('v.n'),11);
});

test('resuming an already completed game action preserves parallel clocks and does not replay scripts',()=>{
    const model=target({'main/a':clip(1,[[1,'v.done=1;']],false),
        'main/parallel0':clip(5,[[1.5,'v.late=1;']])},
        {'player.main':controller({default:state(['a'])})});
    const end=tick(runtime(runtime(initialRuntime,model),simulation()),1.75);
    const resumed=tick(toggle(toggle(end)),.25);
    assert.equal(resumed.session.time,1);
    assert.equal(resumed.mainTime,2);
    assert.equal(resumed.values.get('v.done'),1);
    assert.equal(resumed.values.get('v.late'),1);
    assert.deepEqual(sampleLayers(resumed.layers,resumed.mainTime,resumed.session.age,resumed.values)
        .map(l=>[l.key,l.time]),[['main/parallel0',2]]);
});
