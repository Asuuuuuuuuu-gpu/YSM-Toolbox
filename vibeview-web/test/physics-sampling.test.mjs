import test from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as flush} from 'node:timers/promises';
import {Group,Vector3} from 'three';
import {JoltSession} from '../src/jolt.ts';
import {runtime,initialRuntime} from '../src/runtime.ts';
import {evaluateNumber} from '../src/expression.ts';

const source=(quantity,value,initial=false)=>({quantity,value,initial});
const bone={name:'root',pivot:[0,0,0],rotation:[0,0,0],cubes:[]};
const target={id:'player',geometry:{main:[bone]},physics:{json:'{}'},animations:{
    'main/idle':{duration:2,loop:true,bones:{},timeline:[
        {time:0,programs:['v.power=3;']},{time:.3,programs:['v.power=6;']}]}}};
function actor(){
    const loaded=runtime(initialRuntime,{type:'target',target});
    // Game idle enters after its 100 ms transition.
    return tick(runtime(loaded,{type:'simulate',scene:'idle',available:true}),.1);
}
const tick=(state,delta=.05)=>runtime(state,{type:'tick',delta,duration:state.duration});
const edit=(state,value)=>runtime(state,{type:'edit',name:'v.power',value});
const parameters=packet=>[...packet.slice(19)];
const ok=()=>new Float32Array([0,0,0,0,0,0,1,1,1,0,0,0,0,0,0,0,0,1]);
function world(sources,reply=ok,game=true){
    const node=new Group(),packets=[],reports=[],writes=[];
    node.userData.base=new Vector3();
    const session=new JoltSession(new Group(),new Map([['root',node]]),[bone],target.physics,
        state=>reports.push(state),game,async()=>({
            names:['root'],dynamic:[0],bodies:1,joints:0,distances:0,unanchored:[],sources,
            close:async()=>{},step:async input=>{packets.push(input.slice());return reply(input)}
        }),undefined,(current,change)=>writes.push({...current,...change}));
    const submit=state=>session.sample(state.session.age,undefined,state);
    return {session,reports,writes,packets,submit};
}

test('MAIN scripts precede installation and dynamic sources, in two phases but original wire order',async()=>{
    const {session,writes,reports,packets,submit}=world([
        source('GRAVITY','v.count=(v.count??0)+1;return v.count+v.seed;'),
        source('MASS','v.seed=v.power*2;return v.seed;',true),
        source('ACTIVE','-v.power'),source('TARGET_POSE','v.power>4'),
        source('CONE_HALF_ANGLE','v.power*100'),source('GRAVITY_SCALE','q.life_time+q.anim_time*10'),
        source('FRICTION',"ysm.play_sound('a','b',v.illegal=1);ysm.camera_fx('inverse',1);return 2;")
    ]);
    await flush();
    assert.equal(packets.length,0,'no speculative submission before a MAIN sample');
    const start=actor();
    submit(start);await flush();
    assert.deepEqual(parameters(packets[0]),[7,6,1,0,300,Math.fround(.1),2]);
    assert.equal(writes[0].values.get('v.seed'),6);
    assert(!start.values.has('v.seed'));
    assert(!writes[0].variables.has('v.illegal'));
    assert.equal(start.feedback.sounds.length,0);
    assert.equal(start.feedback.visual,undefined);
    const progress=tick(writes[0]);
    submit(progress);await flush();
    assert.deepEqual(parameters(packets[1]),[8,6,1,0,300,Math.fround(.15),2]);
    const paused=runtime(writes.at(-1),{type:'pause'});
    session.debug(true);submit(paused);session.debug(false);submit(paused);
    await flush();
    assert.equal(packets.length,2);
    assert.equal(writes.length,2);
    const seek=runtime(paused,{type:'seek',time:.5});
    assert.equal(seek.session.age,paused.session.age);
    submit(seek);await flush();
    assert.equal(packets[2][0],0);
    assert.deepEqual(parameters(packets[2]).slice(1),[6,1,1,600,Math.fround(.15),2]);
    const arrow=runtime(seek,{type:'seek',time:1.949});
    submit(arrow);await flush();
    const committed=runtime(arrow,{type:'seek',time:1.949});
    assert.equal(arrow,committed);
    submit(committed);await flush();
    assert.equal(packets.length,4,'range input and change at the same tick must not resample MAIN');
    assert.equal(writes.length,4);
    assert.equal(reports.at(-1).error,undefined);
    session.dispose();
});

test('parameter-only edits reset a paused solver, while original worlds keep their packet ABI and cadence',async()=>{
    const start=runtime(actor(),{type:'pause'});
    for(const entries of [undefined,[],[source('RADIUS','v.power',true),source('GRAVITY','v.power')]]){
        const {session,packets,submit}=world(entries);
        submit(start);await flush();
        const edited=edit(start,4);
        submit(edited);submit(edited);await flush();
        assert.equal(packets[0].length,19+(entries?.length??0));
        assert.equal(packets.length,entries?.length?2:1);
        if(entries?.length)assert.deepEqual(parameters(packets[1]),[3,4]);
        session.dispose();
    }
});

test('invalid arithmetic and failed installations retry on new input, first success survives dt=0 and recovery',async()=>{
    const sources=[source('RADIUS','math.sqrt(v.power)',true),source('GRAVITY','v.power*1.5')];
    const {session,packets,reports,submit}=world(sources,input=>input[19]===1?{recoverable:'radius'}:ok());
    const start=actor();
    const bad=edit(start,-1);
    submit(bad);await flush();
    assert.match(reports.at(-1).error,/RADIUS/);
    assert.equal(packets.length,0);
    assert.equal(evaluateNumber('math.sqrt(-1)',0,new Map()),0,'legacy rendering still uses its normal fallback');
    submit(edit(start,1));await flush();
    assert.deepEqual(parameters(packets[0]),[1,1.5]);
    submit(edit(start,4));await flush();
    assert.deepEqual(parameters(packets[1]),[2,6]);
    assert.equal(reports.at(-1).error,undefined);
    submit(edit(start,1e38*10));await flush();
    assert.equal(packets.length,2,'Float32 overflow rejected before the transport');
    assert.match(reports.at(-1).error,/GRAVITY/);
    submit(tick(edit(start,-8)));await flush();
    assert.equal(packets.at(-1)[0],0);
    assert.deepEqual(parameters(packets.at(-1)),[2,-12]);
    assert.equal(reports.at(-1).error,undefined);
    session.dispose();
});

test('delayed replies pin successful initial values but superseded packets never evaluate their programs',async()=>{
    const replies=[];
    const {session,writes,packets,submit}=world([
        source('MASS','v.power',true),source('GRAVITY','v.sampled=v.power;return v.power;')
    ],()=>new Promise(resolve=>replies.push(resolve)));
    const start=actor();
    submit(start);await flush();
    submit(edit(start,4));submit(edit(start,7));submit(edit(start,9));
    assert.equal(writes.length,1);
    replies.shift()(ok());await flush();
    assert.deepEqual(packets.map(parameters),[[3,3],[3,9]]);
    assert.deepEqual(writes.map(w=>w.values.get('v.sampled')),[3,9]);
    session.dispose();replies.shift()(ok());await flush();
    assert.equal(writes.length,2);
});

test('sessions, reload and physics-mode reset each acquire fresh initial source values',async()=>{
    const sources=[source('MASS','v.power',true),source('GRAVITY_SCALE','v.power')];
    const first=world(sources),second=world(sources);
    const start=actor();
    first.submit(start);second.submit(edit(start,9));await flush();
    first.submit(edit(start,10));second.submit(edit(start,10));await flush();
    assert.deepEqual(parameters(first.packets.at(-1)),[3,10]);
    assert.deepEqual(parameters(second.packets.at(-1)),[9,10]);
    first.session.dispose();second.session.dispose();
    const reloaded=runtime(start,{type:'reload',target:{...target}});
    const reset=runtime(edit(reloaded,16),{type:'physics'});
    const third=world(sources,()=>ok().slice(0,7),false);
    third.submit(reset);await flush();
    assert.deepEqual(parameters(third.packets[0]),[16,16]);
    assert.equal(third.packets[0][4],0);
    assert.equal(third.session.completed,1);
    third.session.dispose();
});

test('missing scalars keep coalescing semantics and invalid arithmetic is recoverable',async()=>{
    const {session,packets,reports,submit}=world([source('ACTIVE','v.missing'),
        source('TARGET_POSE','v.missing??1'),source('GRAVITY','v.missing+2'),source('FRICTION','1/v.power')]);
    submit(edit(actor(),0));await flush();
    assert.match(reports.at(-1).error,/FRICTION/);
    assert.equal(packets.length,0);
    submit(edit(actor(),4));await flush();
    assert.deepEqual(parameters(packets[0]),[0,1,2,.25]);
    session.dispose();
});
