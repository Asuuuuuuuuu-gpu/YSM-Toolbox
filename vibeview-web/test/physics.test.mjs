import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {move,rest,motionInputs} from '../src/physics.ts';
import {evaluateNumber,inspectExpression} from '../src/expression.ts';
import {mixBoneSamples,sampleLayers} from '../src/layers.ts';

const hair="ysm.second_order('HairY',math.clamp(-3*q.vertical_speed+v.offset,-60,60),2,0.6,0)";
const yaw="ysm.first_order('转向',query.yaw_speed,0.2)";
const frame={time:0,pre:[hair+'+0.5*'+yaw,0,'q.position_delta(0)'],post:[],smooth:false};
const clip={duration:1,loop:true,bones:{Hair:{rotation:[frame],scale:[{...frame,pre:['v.size']}]}}};
const timeline={duration:.01,loop:true,bones:{},timeline:[{time:0,programs:[
    "v.lag=ysm.second_order('位置',q.position(0),2,0.6,0);",
    "v.speed=2*ysm.first_order('速度',q.ground_speed,0.2);",
]}]};
const target={id:'player',animations:{'main/idle':clip,'main/parallel0':timeline}};
const load=()=>runtime(initialRuntime,{type:'target',target});
const start=()=>runtime(load(),{type:'physics'});
const tick=(state,goal,delta=1/60)=>runtime(state,{type:'motion',delta,goal});
function pose(state){
    const result={position:[0,0,0],scale:[1,1,1],rotation:[0,0,0]};
    const values=Object.assign(new Map(state.values),{responses:state.dynamics});
    const samples=sampleLayers(state.layers,state.session.time,state.session.age,values);
    mixBoneSamples(result,samples,values,'Hair');
    return result;
}

test('camera-plane movement supplies signed velocity, position and delta at the sample time',()=>{
    const motion=move(rest,[.1,-.2,.3],.02);
    const inputs=motionInputs(motion);
    assert.equal(inputs.get('query.ground_speed'),Math.hypot(motion.position[0],motion.position[2])/.02);
    assert.equal(inputs.get('query.vertical_speed'),motion.position[1]/.02);
    for(const key of ['query.yaw_speed','query.body_y_rotation','ysm.head_yaw','ysm.head_pitch'])
        assert.equal(inputs.get(key),0);
    assert.equal(evaluateNumber('query.position_delta(1.0)',0,inputs),motion.position[1]);
    assert.equal(evaluateNumber('q.position(2)',0,inputs),-motion.position[2]);
    assert.deepEqual(inspectExpression(hair).names,['query.vertical_speed','v.offset']);
    assert.equal(move(rest,[1,1,1],0),rest);
    assert.equal(move(rest,[1,1,1],NaN),rest);
});

test('sideways drag, reversal and release never rotate the root or activate yaw responses',()=>{
    let state=start();
    for(let i=0;i<150;i++){
        state=tick(state,i<20?[i<10?1:-1,0,.2]:undefined);
        assert.equal(state.values.get('query.body_y_rotation'),0);
        assert.equal(state.values.get('query.yaw_speed'),0);
        assert.equal(state.dynamics.get('转向')?.value??0,0);
    }
});

test('fast drags produce stronger bone motion, with inertial lag and decay on release',()=>{
    function drag(steps,distance){
        let state=tick(start());
        let peak=0;
        for(let i=1;i<=steps;i++){
            state=tick(state,[0,distance*i/steps,0]);
            peak=Math.max(peak,Math.abs(pose(state).rotation[0]));
        }
        return {state,peak};
    }
    const fast=drag(14,.6);
    assert(fast.peak>drag(60,.6).peak*2);
    assert(fast.peak>drag(14,.2).peak*2);
    let state=fast.state;
    assert(pose(state).rotation[0]<0);
    assert.deepEqual(pose(state).scale,[1,1,1]);
    assert(!state.values.has('v.offset') && !state.values.has('v.size'));
    let swungBack=false;
    for(let i=0;i<180;i++){
        state=tick(state);
        if(pose(state).rotation[0]>.1)swungBack=true;
    }
    assert(swungBack);
    assert.equal(state.motion,rest);
    assert(Math.abs(pose(state).rotation[0])<.001);
});

test('timeline and keyframe responses share a session, and redisplay is read-only',()=>{
    let state=start();
    for(let i=0;i<14;i++)state=tick(state,[.5,.2,.25]);
    assert(state.variables.get('v.lag')<0 && state.variables.get('v.speed')>0);
    assert(state.dynamics.has('转向') && state.dynamics.has('HairY'));
    const snapshot=structuredClone(state.dynamics);
    const first=pose(state);
    assert(first.rotation[0]<0);
    assert.deepEqual(pose(state),first);
    assert.deepEqual(state.dynamics,snapshot);
    const changed=runtime(state,{type:'edit',name:'v.size',value:0});
    assert.deepEqual(pose(changed).scale,[0,0,0]);
    const reset=runtime(changed,{type:'physics'});
    assert.deepEqual(pose(reset).rotation,[0,0,0]);
    assert.equal(reset.motion,rest);
    assert.equal(reset.overrides.get('v.size'),0);
    const game=runtime(state,{type:'simulate',scene:'idle',available:true});
    assert.equal(game.motion,undefined);
    assert.equal(game.values.get('query.position(0)'),0);
    assert.equal(game.variables.get('v.lag'),0);
    const viewer=runtime(state,{type:'reset'});
    assert.equal(viewer.session.mode,'static');
    assert.equal(viewer.motion,undefined);
    assert.equal(viewer.dynamics.size,0);
    assert.equal(tick(viewer,[1,0,0]),viewer);
});

test('physics supports models without response tracks and clears the drag on target change',()=>{
    const empty={id:'player',animations:{}};
    const loaded=runtime(initialRuntime,{type:'target',target:empty});
    const moving=tick(runtime(loaded,{type:'physics'}),[1,0,0]);
    assert(moving.motion.position[0]>0);
    assert.equal(moving.dynamics.size,0);
    const switched=runtime(moving,{type:'target',target:{id:'arrow',animations:{}}});
    assert.equal(switched.motion,undefined);
    assert.equal(switched.session.mode,'static');
});

test('the test bench uses real time and preserves the playback speed on return',()=>{
    const slow=runtime(load(),{type:'speed',speed:.1});
    const state=tick(runtime(slow,{type:'physics'}),[.1,.2,.3],.05);
    assert.equal(state.session.age,.05);
    assert.equal(runtime(state,{type:'reset'}).session.speed,.1);
});
test('six drag directions map to Minecraft world axes and preserve model-local Jolt motion at every yaw',async()=>{
    const {modelToWorld,worldToModel}=await import('../src/physics.ts');
    for(const axis of [0,1,2])for(const sign of [-1,1]){
        const goal=[0,0,0];
        goal[axis]=sign*.3;
        const state=tick(start(),goal);
        const delta=state.values.get('query.position_delta('+axis+')');
        assert.equal(Math.sign(delta),axis===1?sign:-sign);
        assert.equal(state.velocity[axis],delta/state.motion.seconds);
        if(axis===0)assert.equal(Math.sign(state.values.get('ysm.input_horizontal')),sign);
        if(axis===2)assert.equal(Math.sign(state.values.get('ysm.input_vertical')),-sign);
        if(axis===1)assert.equal(Math.sign(state.values.get('query.vertical_speed')),sign);
        for(const yaw of [0,45,90,180,-60]){
            const roundTrip=worldToModel(modelToWorld(goal,yaw),yaw);
            assert.ok(roundTrip.every((x,i)=>Math.abs(x-goal[i])<1e-8));
        }
    }
});
test('orthogonal drag inputs are exactly zero even when the body is rotated',()=>{
    for(const yaw of [0,90,-120,180]){
        const x=motionInputs(move(rest,[.1,0,0],1/60),yaw);
        const z=motionInputs(move(rest,[0,0,.1],1/60),yaw);
        assert.equal(x.get('ysm.input_vertical'),0);
        assert.equal(x.get('ysm.input_horizontal'),1);
        assert.equal(z.get('ysm.input_horizontal'),0);
        assert.equal(z.get('ysm.input_vertical'),-1);
    }
});
