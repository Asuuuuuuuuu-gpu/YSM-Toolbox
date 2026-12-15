import test from 'node:test';
import assert from 'node:assert/strict';
import {mixBoneSamples,sampleLayers} from '../src/layers.ts';

const basePose=()=>({rotation:[8,10,12],position:[2,3,4],scale:[3,4,5]});
const frame=(...pre)=>[{time:0,pre,post:[],smooth:false}];
function layer(tracks,{weight=1,role='main',controller='player.main',condition}={}){
    return {role,controller,condition,key:'main/test',
        clip:{duration:1,loop:true,blendWeight:weight,bones:{head:tracks}}};
}
function render(layers,state=new Map()){
    const pose=basePose(),mainChannels=new Set();
    const samples=sampleLayers(layers,0,0,state);
    mixBoneSamples(pose,samples,state,'Head','head',mainChannels);
    return {pose,mainChannels};
}

test('within a controller, weighted rotations and positions add while weighted scales multiply',()=>{
    const first=layer({rotation:frame(6),position:frame(1,2,3),scale:frame(2)},{weight:.5});
    const second=layer({rotation:frame(5),position:frame(-1,2,1),scale:frame(3)},{weight:.25});
    const result=render([first,second]);
    assert.deepEqual(result.pose,{rotation:[4.25,4.25,4.25],position:[.25,1.5,1.75],scale:[2.25,2.25,2.25]});
    assert.deepEqual(result.mainChannels,new Set(['position','scale','rotation']));
    assert.deepEqual(render([second,first]),result);
});

test('unresolved components preserve the incoming pose until a real sample claims that axis',()=>{
    const first=layer({position:frame('v.x',1,'v.z'),scale:frame('v.size',2,0)});
    const second=layer({position:frame(7,3,'v.z'),scale:frame('v.size',3,5)});
    assert.deepEqual(render([first,second]).pose,{rotation:[8,10,12],position:[7,4,4],scale:[3,6,0]});
    const overrides=new Map([['v.size',0],['v.x',1]]);
    assert.deepEqual(render([first,second],overrides).pose,{rotation:[8,10,12],position:[8,4,4],scale:[0,6,0]});
});

test('disabled and wholly unresolved layers do not take over transition channels',()=>{
    const tracks={position:frame(9),scale:frame(0)};
    const {pose,mainChannels}=render([layer(tracks,{condition:0}),layer(tracks,{weight:0}),
        layer(tracks,{weight:'v.weight'}),layer({rotation:frame('v.angle'),scale:frame('v.size')})]);
    assert.deepEqual(pose,basePose());
    assert.equal(mainChannels.size,0);
});

test('Bedrock parallel controllers replace prior rotations, only built-in parallel predicates add them',()=>{
    const tracks={rotation:frame(1),position:frame(2),scale:frame(3)};
    const before=layer(tracks,{role:'before',controller:'player.pre_parallel_0'});
    const main=layer(tracks);
    const after=layer(tracks,{role:'after',controller:'player.parallel_0'});
    const next=layer(tracks,{role:'after',controller:'player.parallel_1'});
    const ordinary={...next,controller:undefined};
    assert.deepEqual(render([before,main,after,after]).pose,{rotation:[2,2,2],position:[4,4,4],scale:[9,9,9]});
    assert.deepEqual(render([before,main,after,after,next]).pose,{rotation:[1,1,1],position:[2,2,2],scale:[3,3,3]});
    assert.deepEqual(render([before,main,next,ordinary]).pose,{rotation:[2,2,2],position:[2,2,2],scale:[3,3,3]});
    assert.deepEqual(render([before,main,ordinary,ordinary]).pose,{rotation:[3,3,3],position:[2,2,2],scale:[3,3,3]});
});
