import test from 'node:test';
import assert from 'node:assert/strict';
import {environment, initialPlayback, playback} from '../src/playback.ts';
import {evaluate, evaluateNumber, symbols} from '../src/expression.ts';
import {selectLayers,sampleLayers,mixTracks} from '../src/layers.ts';
import {animate} from '../src/clock.ts';

const clip={duration:2,loop:false,bones:{}};
const simulate=(scene,available=true)=>({type:'simulate',scene,available});
const tick=(delta,duration=2)=>({type:'tick',delta,duration});

test('card throttling includes skipped frames and excludes time spent in a hidden document',t=>{
    const pending=new Map(),samples=[];
    let id=0,now=100;
    t.mock.method(performance,'now',()=>now);
    t.after(()=>{
        delete globalThis.requestAnimationFrame;
        delete globalThis.cancelAnimationFrame;
        delete globalThis.document;
    });
    globalThis.document=Object.assign(new EventTarget(),{hidden:false});
    globalThis.requestAnimationFrame=fn=>{pending.set(++id,fn);return id};
    globalThis.cancelAnimationFrame=key=>pending.delete(key);
    function frame(ms){
        now+=ms;
        const callbacks=[...pending.values()];
        pending.clear();
        for(const callback of callbacks)callback(now);
    }
    const dispose=animate(delta=>samples.push(delta),()=>50);
    frame(20);
    frame(40);
    document.hidden=true;
    document.dispatchEvent(new Event('visibilitychange'));
    frame(60000);
    document.hidden=false;
    document.dispatchEvent(new Event('visibilitychange'));
    frame(50);
    dispose();
    frame(70);
    assert.deepEqual(samples,[.06,.05]);
    assert.equal(pending.size,0);
});

test('simulation loops its clip clock while model age continues through scene changes',()=>{
    let state=playback(initialPlayback,simulate('idle'));
    state=playback(state,tick(2.5));
    assert.equal(state.time,0.5);
    assert.equal(state.age,2.5);
    state=playback(state,simulate('walk'));
    assert.equal(state.time,0);
    assert.equal(state.age,2.5);
    assert.equal(state.action,'main/walk');
    state=playback(state,{type:'seek',time:.25});
    assert.equal(state.age,2.5);
    assert.equal(state.age+state.parallelOffset,2.75);
    state=playback(state,simulate('run'));
    assert.equal(state.time,0);
    assert.equal(state.age+state.parallelOffset,2.75);
    state=playback(state,{type:'reset'});
    assert.deepEqual(state,initialPlayback);
    assert.equal(playback(state,tick(5)),state);
    assert.equal(playback(state,simulate('idle',false)).playing,false);
});

test('manual playback, seeking and zero-length expression clips',()=>{
    let state=playback(initialPlayback,{type:'manual',action:'extra/wave',clip});
    assert.equal(state.playing,false);
    state=playback(state,{type:'speed',speed:2});
    state=playback(state,{type:'toggle',duration:2});
    state=playback(state,tick(1.5));
    assert.equal(state.time,2);
    assert.equal(state.age,2);
    assert.equal(state.playing,false);
    state=playback(state,{type:'toggle',duration:2});
    assert.equal(state.age,0);
    state=playback(state,{type:'seek',time:.7});
    assert.equal(state.age,.7);
    assert.equal(state.playing,false);
    state=playback(playback(state,simulate('idle')),tick(1,0));
    assert.equal(state.age,2);
    assert.equal(state.time,2);
});

test('scene changes blend for 0.1 s with independent parallel and model clocks',()=>{
    const simulateWalk={...simulate('walk'),blend:true};
    let state=playback(playback(initialPlayback,simulate('idle')),tick(.75));
    state=playback(state,simulateWalk);
    state=playback(state,tick(.04));
    assert.equal(state.time,0);
    assert.equal(state.age,.79);
    assert(Math.abs(state.transitionLeft-.06)<1e-9);
    state=playback(state,tick(.1));
    assert(Math.abs(state.time-.04)<1e-9);
    assert.equal(state.transitionLeft,0);
    state=playback(state,{...simulate('run'),blend:true});
    state=playback(state,{type:'seek',time:.3});
    assert.equal(state.transitionLeft,0);
    assert.equal(state.time,.3);
});

test('scenario inputs, explicit overrides, and elapsed vs local animation time',()=>{
    const env=environment('sneak',new Map([['query.health',7]]));
    assert.equal(env.get('query.is_sneaking'),1);
    assert.equal(env.get('query.is_sprinting'),0);
    assert.equal(env.get('query.health'),7);
    assert.equal(environment('sneak',new Map()).get('query.health'),20);
    env.set('query.life_time',3);
    env.set('roaming.size',2);
    const read=v=>evaluate(v,.25,env,-1);
    assert.equal(read('return q.life_time() - query.anim_time;'),2.75);
    assert.equal(read('v.roaming.size + r.size + roaming.size'),6);
    assert.equal(read('q.is_sneaking ? math.sin(90) * v.roaming.size : 0'),2);
    assert.equal(read('((query.is_sneaking)?(math.sin(90.0)*roaming.size):0.0)'),2);
    assert.equal(read('v.x = 8;'),-1);
    assert.equal(read('v.size ?? 1'),1);
    assert.equal(read('false ?? 7'),0);
    for(const field of ['roaming.missing','v.roaming.missing','variable.roaming.missing','r.missing']){
        assert.equal(read(field),0);
        assert.equal(read(field+' ?? 9'),0);
    }
    assert.equal(read('v.missing ?? 9'),9);
    assert.equal(read('true ? null : 0 ?? 5'),5);
    env.set('v.size',0);
    assert.equal(read('v.size ?? 1'),0);
    assert.equal(read({format:1,bytecode:'opaque'}),-1);
    const frame={time:0,pre:['r.size','v.roaming.size','q.health()'],post:[],smooth:false};
    const inventory=symbols([{...clip,bones:{Head:{scale:[frame]}}}]);
    assert.deepEqual(inventory,{names:['query.health','roaming.size'],unsupported:0});
});

test('unset custom variables retain the input pose, including components of weighted layers',()=>{
    const env=new Map();
    const frame=pre=>[{time:0,pre,post:[],smooth:false}];
    for(const name of ['v.size','variable.size','t.size','temp.size']){
        assert.equal(evaluateNumber(name,0,env),undefined);
        assert.equal(evaluate(name,0,env,1),1);
        assert.equal(evaluate(name,0,env,0),0);
        assert.equal(evaluate(name+' ?? 3',0,env,1),3);
    }
    const base=()=>({position:[4,5,6],rotation:[10,20,30],scale:[2,3,4]});
    const tracks={position:frame(['v.size']),rotation:frame(['-v.size']),scale:frame(['v.size','2*v.size','math.abs(v.size)'])};
    const render=()=>{
        const pose=base();
        mixTracks(pose,tracks,0,env,0.5,'after');
        return pose;
    };
    assert.deepEqual(render(),base());
    assert.equal(env.size,0);
    env.set('v.size',0);
    assert.deepEqual(render(),{position:[0,0,0],rotation:[10,20,30],scale:[.5,.5,.5]});
    env.delete('v.size');
    assert.deepEqual(render(),base());
    env.set('roaming.size',0);
    assert.equal(evaluate('v.roaming.size ?? 3',0,env,1),0);
});

test('parallel slots sort around the main clip and use their own cycling sample time',()=>{
    const f=n=>[{time:0,pre:[n],post:[],smooth:false}];
    const layer=(n,blendWeight)=>({...clip,blendWeight,bones:{root:{rotation:f(n),position:f(n),scale:f(n)}}});
    const animations={'main/parallel2':layer(4,.5),'main/idle':layer(10,1),'main/parallel8':layer(70),
        'main/pre_parallel0':layer(7),'extra/parallel1':layer(80),'main/parallel0':layer(2,1)};
    const env=new Map();
    const layers=selectLayers(animations,'main/idle',true);
    assert.deepEqual(layers.map(l=>l.key),['main/pre_parallel0','main/idle','main/parallel0','main/parallel2']);
    const samples=sampleLayers(layers,.125,5.5,env);
    assert.deepEqual(samples.map(l=>l.time),[1.5,.125,1.5,1.5]);
    const pose={rotation:[0,0,0],position:[0,0,0],scale:[1,1,1]};
    for(const l of samples)mixTracks(pose,l.clip.bones.root,l.time,env,l.weight,l.role);
    assert.deepEqual(pose,{rotation:[14,14,14],position:[2,2,2],scale:[2.5,2.5,2.5]});
    assert.deepEqual(selectLayers(animations,'main/idle',false).map(l=>l.key),['main/idle']);
    assert.deepEqual(selectLayers(animations,'',false),[]);
    assert.equal(selectLayers(animations,'main/walk',true).length,3);
    const gated=selectLayers({'main/idle':layer(4,'v.weight')},'main/idle',true);
    assert.equal(sampleLayers(gated,0,0,env).length,0);
    env.set('v.weight',0);
    assert.equal(sampleLayers(gated,0,0,env)[0].weight,0);
});
