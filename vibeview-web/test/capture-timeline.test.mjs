import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clipSampler,recordSequence,sequenceTiming,liveClock} from '../src/captureTimeline.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';

const key='main/take';
const clip={duration:.75,loop:true,bones:{head:{rotation:[
    {time:0,pre:[0,0,0],post:[0,0,0]},{time:.75,pre:[0,0,90],post:[0,0,90]}]}},
    timeline:[{time:0,programs:['v.entries=(v.entries??0)+1;']},
        {time:.25,programs:['v.mid=(v.mid??0)+1;']},
        {time:.75,programs:['v.done=(v.done??0)+1;']}]};
const model={id:'player',animations:{[key]:clip,
    'main/parallel0':{...clip,timeline:[{time:0,programs:['v.unwanted=1;']}]}},
    controllers:{'player.parallel_0':{initialState:'start',states:{start:{
        animations:[{name:'parallel0'}],transitions:[],onEntry:['v.unwanted=1;'],onExit:[]}}}}};

function options(extra={}){
    const frames=[],ends=[];
    const sequence={start:0,end:.75,fps:60,loops:1,signal:new AbortController().signal,
        draw:(time,loop)=>({time,loop}),complete:(end,loop)=>ends.push([end,loop]),
        encoder:{full:false,write:async(frame,stamp)=>{frames.push({...frame,stamp})}},...extra};
    return {sequence,frames,ends};
}

test('isolated clip uses only its own layer, runs endpoint once, and leaves the live player unchanged',async()=>{
    const active=runtime(runtime(initialRuntime,{type:'target',target:model}),{type:'manual',action:key,clip});
    const variables=[...active.variables];
    assert.equal(active.variables.get('v.unwanted'),1);
    const sample=clipSampler(model,key,60,active);
    const output=[];
    const {sequence}=options({draw:time=>{
        const frame=sample(time);
        assert.equal(frame.layers.length,1);
        assert.equal(frame.layers[0].key,key);
        assert(!frame.variables.has('v.unwanted'));
        assert(!frame.variables.has('v.done'));
        output.push(frame.pose.bones.get('head').rotation[2]);
        return {};
    },complete:time=>sample(time)});
    assert.equal(await recordSequence(sequence),.75);
    assert.equal(output.length,45);
    assert.equal(output[0],0);
    assert(output.at(-1)>87&&output.at(-1)<90);
    assert.deepEqual([...sample(.75).variables],[['v.entries',1],['v.mid',1],['v.done',1]]);
    assert.deepEqual([...active.variables],variables);
    assert.equal(active.session.time,0);
    assert.throws(()=>sample(.2));
    assert.equal(clipSampler(model,key,60)(.3).variables.get('v.mid'),1);
});

test('trimmed loops share a single clock with no duplicate endpoint or compounded rounding',async()=>{
    const {sequence,frames,ends}=options({start:.1,end:.85,loops:2,fps:30});
    assert.equal(await recordSequence(sequence),1.5);
    assert.equal(frames.length,45);
    assert.deepEqual(ends,[[.85,0],[.85,1]]);
    for(const [index,{time,loop,stamp}] of frames.entries()){
        assert.equal(stamp,index/30);
        assert(time>=.1&&time<.85);
        assert(Math.abs(time-.1+loop*.75-stamp)<1e-9);
    }
    const exact=options({start:.2,end:.3,loops:10,fps:60});
    await recordSequence(exact.sequence);
    assert.equal(exact.frames.length,60);
    assert.equal(exact.ends.length,10);
    assert.equal(exact.frames.filter(f=>Math.abs(f.time-.2)<1e-8).length,10);
});

test('early stop retains the first accepted frame, while cancellation and encoder failures reject',async()=>{
    const once=options({shouldStop:()=>true});
    assert.equal(await recordSequence(once.sequence),1/60);
    assert.equal(once.frames.length,1);
    assert(!once.ends.length);
    const stop=options({shouldStop:()=>stop.frames.length>=7});
    assert.equal(await recordSequence(stop.sequence),7/60);
    assert.equal(stop.frames.length,7);
    assert(!stop.ends.length);
    const abort=new AbortController();
    const cancel=options({signal:abort.signal,onProgress:()=>abort.abort()});
    await assert.rejects(recordSequence(cancel.sequence),{name:'AbortError'});
    assert.equal(cancel.frames.length,1);
    const failed=options({encoder:{write:async()=>{throw Error('encoder')}}});
    await assert.rejects(recordSequence(failed.sequence),/encoder/);
    for(const bad of [{loops:0},{start:-1},{end:0},{end:Infinity},{loops:NaN},{fps:0}])
        assert.throws(()=>sequenceTiming({...failed.sequence,...bad}));
});

test('async warm-up cannot enqueue a frame after cancellation, including a deferred endpoint',async()=>{
    const life=new AbortController(),canvas={width:120};
    const {sequence,frames}=options({signal:life.signal,draw:async()=>{life.abort();return canvas}});
    await assert.rejects(recordSequence(sequence),{name:'AbortError'});
    assert.equal(frames.length,0);
    assert.equal(canvas.width,0);
    const ending=new AbortController();
    const next=options({signal:ending.signal,loops:2,complete:async()=>ending.abort()});
    await assert.rejects(recordSequence(next.sequence),{name:'AbortError'});
    assert.equal(next.frames.length,45);
});
test('a hidden document contributes no time or catch-up frames to a live take',()=>{
    const clock=liveClock(30,100);
    assert.equal(clock.next(100),0);
    assert.equal(clock.next(115),undefined);
    assert.equal(clock.next(133),.033);
    assert.equal(clock.next(470),.37);
    assert.equal(clock.next(470),undefined);
    clock.visibility(true,500);
    clock.visibility(true,700);
    assert.equal(clock.next(2000),undefined);
    assert.equal(clock.elapsed(2000),.4);
    clock.visibility(false,2500);
    assert.equal(clock.next(2501),.401);
    assert.equal(clock.elapsed(2700),.6);
    assert.throws(()=>liveClock(0,100));
});
