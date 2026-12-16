import {test} from 'node:test';
import assert from 'node:assert/strict';
import {setImmediate as tick} from 'node:timers/promises';
import {Group,Vector3} from 'three';
import {JoltSession} from '../src/jolt.ts';

const info={names:['root'],dynamic:[0],bodies:1,joints:0,distances:0,unanchored:[]};
const frame=debug=>new Float32Array([0,0,0,0,0,0,1,...(debug?[1,1,0,0,0,0,0,0,0,0,1]:[])]);
function create(open,game=false,onResult){
    const node=new Group(),model=new Group(),reports=[];
    node.userData.base=new Vector3();
    const bone={name:'root',parent:'',pivot:[0,0,0],rotation:[0,0,0],cubes:[]};
    const session=new JoltSession(model,new Map([['root',node]]),[bone],{json:'{}'},s=>reports.push(s),game,open,onResult);
    return {node,model,session,reports};
}

test('closing while the backend opens cancels pending work and releases a late world once',async()=>{
    let signal,release,closed=0;
    const {session,reports}=create((input,s)=>{
        signal=s;
        assert.equal(input.json,'{}');
        assert(!('cubes' in input.bones[0]));
        return new Promise(resolve=>{release=resolve});
    });
    session.dispose();session.dispose();
    assert(signal.aborted);
    release({...info,step:assert.fail,close:async()=>{closed++}});
    await tick();
    assert.equal(closed,1);assert.deepEqual(reports,[]);
});

test('paused games keep the latest debug shapes, reset on edits and discard pending replies',async()=>{
    const frames=[];
    const {session,model,node}=create(async()=>({...info,close:async()=>{},
        step:packet=>new Promise(resolve=>frames.push({packet:packet.slice(),resolve}))}),true);
    await tick();
    assert.equal(frames[0].packet.length,19);
    assert.equal(frames[0].packet[4],1);
    session.sample(0,[2,0,0]);
    const stale=frame(true);stale[0]=1;
    frames[0].resolve(stale);
    await tick();
    assert.equal(node.position.x,0);
    assert.deepEqual([...frames[1].packet.slice(0,5)],[0,2,0,0,1]);
    frames[1].resolve(frame(true));
    await tick();
    session.debug(true);assert.equal(model.children.length,1);
    session.debug(false);assert.equal(model.children.length,0);
    session.sample(0,[2,0,0]);
    assert.equal(frames.length,2);
    session.sample(.1,[3,0,0]);
    assert.equal(frames[2].packet[0],Math.fround(.1));
    session.dispose();
    frames[2].resolve(stale);
    await tick();
    assert.equal(node.position.x,0);
});

test('playback consumes the latest delta once and a late paused reply restores the authored pose',async()=>{
    let paused=false;
    const result=frame(false);
    result[0]=2;
    const {node,session}=create(async()=>({...info,close:async()=>{},step:async()=>result.slice()}),false,
        commit=>{if(paused)commit()});
    await tick();
    assert.equal(node.position.x,0);
    node.position.x=1;
    session.sample(.02);
    assert.equal(node.position.x,3);
    result[0]=5;
    await tick();
    node.position.x=4;
    session.sample(.04);
    assert.equal(node.position.x,6);
    paused=true;
    await tick();
    assert.equal(node.position.x,9);
    session.dispose();
});

test('invalid samples recover without restarting, malformed replies close the world',async()=>{
    for(const bad of [new Float32Array(0),frame(false).fill(NaN)]){
        const results=[{recoverable:'scale'},frame(false),bad];
        let closed=0;
        const {session,reports}=create(async()=>({...info,close:async()=>{closed++},step:async()=>results.shift()}));
        await tick();
        assert.match(reports.at(-1).error,/scale/);
        session.sample(.01);await tick();
        assert.equal(reports.at(-1).error,undefined);assert.equal(closed,0);
        session.sample(.02);await tick();
        assert.match(reports.at(-1).error,/帧长度|非有限数值/);
        session.dispose();assert.equal(closed,1);
    }
});
