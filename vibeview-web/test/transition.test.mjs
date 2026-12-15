import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {CatalogPreview,catalogActions} from '../src/catalog.ts';

const frames=(...pre)=>[{time:0,pre,post:[],smooth:false}];
const clip=(tracks={},extra={})=>({duration:5,loop:true,bones:{head:tracks},...extra});
const x=n=>clip({position:frames(n,0,0)});
const z=n=>clip({rotation:frames(0,0,n)});
const on=(target,condition)=>({target,condition});
const state=(ids,transitions=[],extra={})=>({
    animations:ids.map(name=>typeof name==='string'?{name}:name),
    onEntry:[],onExit:[],transitions,...extra,
});
const controller=states=>({initialState:'a',states});
function start(animations,controllers={}){
    const target={id:'player',animations,controllers};
    return scene(runtime(initialRuntime,{type:'target',target}),'idle');
}
const scene=(state,scene)=>runtime(state,{type:'simulate',scene,available:true});
const tick=(state,delta)=>runtime(state,{type:'tick',delta,duration:state.duration});
const head=state=>state.pose.bones.get('head');
const pos=state=>head(state).position[0];
const near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-6,actual+' ≠ '+expected);

test('post, pre and parallel slots blend independently, including interrupted curves and delayed scripts',()=>{
    for(const slot of ['player.pre_main','player.post_main','player.parallel_0']){
        const mid=clip({position:frames('20+q.anim_time',0,0)},{timeline:[{time:0,programs:['v.started=1;']}]});
        const model={'main/first':x(10),'main/mid':mid,'main/third':x(0),'main/idle':clip()};
        const controls=controller({
            a:state(['first'],[on('b','ctrl.walk')]),
            b:state(['mid'],[on('c','ctrl.run')],{blendTransition:1,
                blendPoints:[{time:0,value:1},{time:.5,value:.7},{time:1,value:0}]}),
            c:state(['third'],[],{blendTransition:.5}),
        });
        const idle=tick(start(model,{[slot]:controls}),.75);
        const moving=scene(idle,'walk');
        near(pos(moving),10);
        const half=tick(moving,.5);
        near(pos(half),13);
        assert.equal(half.values.has('v.started'),false);
        const interrupted=scene(half,'run');
        near(pos(interrupted),13);
        near(pos(tick(interrupted,.25)),6.5);
        assert.equal(tick(interrupted,1).values.has('v.started'),false);
        const end=tick(half,.5);
        near(pos(end),20);
        assert.equal(end.values.get('v.started'),1);
        near(pos(tick(end,.2)),20.2);
        near(pos(half),13);
    }
});

test('a full state pose is blended once after same-controller weighting and before additive rotations',()=>{
    const controllerA=controller({a:state(['old'],[on('b','ctrl.walk')]),
        b:state(['one','two'],[on('a','ctrl.idle')],{blendTransition:1})});
    const old=clip({rotation:frames(0,0,170),scale:frames(2),position:frames(2,0,0)});
    const a=clip({rotation:frames(0,0,-120),scale:frames(4),position:frames(4,0,0)});
    const b=clip({rotation:frames(0,0,-100),scale:frames(3),position:frames(4,0,0)},{blendWeight:.5});
    const initial=start({'main/old':old,'main/one':a,'main/two':b,'main/parallel0':z(5)},
        {'player.main':controllerA});
    near(head(initial).rotation[2],175);
    const begin=scene(initial,'walk');
    near(head(begin).rotation[2],175);
    const half=tick(begin,.5);
    near(Math.cos(head(half).rotation[2]*Math.PI/180),Math.cos(185*Math.PI/180));
    near(head(half).scale[0],5);
    near(pos(half),4);
    near(head(tick(half,.5)).rotation[2],-165);
});

test('dropped channels ease back over three ticks without pulling a still-driven channel to rest',()=>{
    const first=clip({position:frames(8,0,0),rotation:frames(0,0,90),scale:frames(2)});
    const idle=start({'main/one':first,'main/two':z(30)},{
        'player.post_main':controller({a:state(['one'],[on('b','ctrl.walk')]),b:state(['two'])}),
    });
    const begin=scene(idle,'walk');
    near(pos(begin),8);
    const half=tick(begin,.075);
    near(pos(half),4);
    near(head(half).rotation[2],30);
    near(head(half).scale[1],1.5);
    near(pos(tick(half,.075)),0);
});

test('clearing a live scale variable immediately restores the bind pose even when paused',()=>{
    const base=tick(start({'main/idle':clip({scale:frames('v.size')})}),.2);
    const paused=runtime(base,{type:'pause'});
    const zero=runtime(paused,{type:'edit',name:'v.size',value:0});
    assert.deepEqual(head(zero).scale,[0,0,0]);
    const restored=runtime(zero,{type:'edit',name:'v.size',value:null});
    assert.equal(restored.session.playing,false);
    assert.equal(restored.clock,paused.clock);
    assert.equal(restored.pose.releases.size,0);
    assert.equal(head(restored),undefined);
});

test('one-shot tails use the last actually sampled pose and reveal the layer below',()=>{
    const action=clip({position:frames('10*q.anim_time',0,0)},{duration:1,loop:false});
    const initial=start({'main/idle':x(2),'main/hit':action},{'player.post_main':controller({a:state(['hit'])})});
    const before=tick(initial,.9);
    near(pos(before),9);
    const end=tick(before,.1);
    near(pos(end),9);
    // Bedrock attenuates the ending player's contribution, then blends toward
    // the lower queue with the smallest ending progress of all contributors.
    near(pos(tick(end,.075)),3.25);
    near(pos(tick(end,.15)),2);
});

test('earlier slot writes reach later selection and poses within a frame, never in reverse',()=>{
    const writes=(n)=>clip({},{timeline:[{time:0,programs:['v.x='+n+';']}]});
    const model={'main/pre_parallel0':writes(4),'main/post':clip({position:frames('v.x',0,0)}),
        'main/parallel0':writes(9)};
    const initial=start(model,{'player.post_main':controller({a:state([],[on('b','v.x==4')]),b:state(['post'])})});
    assert.equal(initial.controllers.get('player.post_main').state,'b');
    near(pos(initial),4);
    assert.equal(initial.variables.get('v.x'),9);
    near(pos(tick(initial,.1)),9);
});

test('preview poses use the same entry blend and keep the base clock through hover changes',()=>{
    const target={animations:{'main/gui':x(2),'main/hover':x(7),'main/head':z(90)},
        controllers:{'player.post_main':controller({a:state(['head'],[],{blendTransition:.2})})}};
    const preview=new CatalogPreview(target,catalogActions(target,'gui'));
    near(head(preview.sample(0,false,false)).rotation[2],0);
    const mid=preview.sample(.1,true,false);
    near(head(mid).rotation[2],45);
    near(pos(mid),7);
    const left=preview.sample(.1,false,false);
    near(head(left).rotation[2],90);
    near(pos(preview.sample(.075,false,false)),4.5);
    near(pos(preview.sample(.1,false,false)),2);
});
