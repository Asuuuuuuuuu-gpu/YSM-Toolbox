import test from 'node:test';
import assert from 'node:assert/strict';
import {packedSounds,soundFiles} from '../src/audio.ts';

test('packed sound data is fetched only on demand, with the original bytes and abort signal',async t=>{
    const body=new Blob(['model']);
    const {signal}=new AbortController();
    const routes=[];
    t.mock.method(globalThis,'fetch',async(url,options)=>{
        routes.push(url);
        assert.equal(options.body,body);
        assert.equal(options.signal,signal);
        assert.equal(options.redirect,'error');
        const data=new FormData();
        data.set('index','[["bell"]]');
        data.set('0',new File(['OggS'],'test.ogg',{type:'audio/ogg'}));
        return new Response(data);
    });
    assert.equal(packedSounds(body,0,true),undefined);
    const source=packedSounds(body,1,true),packed=packedSounds(body,1,false);
    assert.equal(routes.length,0);
    assert.equal((await source.load(signal)).bell.type,'audio/ogg');
    assert.equal(await (await packed.load(signal)).bell.text(),'OggS');
    assert.deepEqual(routes,['/api/audio/source','/api/audio']);
});
import {clipSounds} from '../src/timeline.ts';
import {feedback} from '../src/feedback.ts';
import {runtime,initialRuntime} from '../src/runtime.ts';
import {readFiles} from '../src/raw.ts';

const frame=(time,effect)=>({time,effect});
const clip={duration:1,loop:true,bones:{},soundEffects:[frame(0,'start'),frame(.2,'one'),
    frame(.2,'two'),frame(.8,'last'),frame(1,'end'),frame(1.5,'outside')]};
const tick=(s,delta)=>runtime(s,{type:'tick',delta,duration:s.duration});
const played=s=>s.feedback.sounds.filter(c=>c.op==='play').map(c=>c.name);

test('source effects retain chronological order and simultaneous declarations',async()=>{
    const sources={
        'ysm.json':{files:{player:{animation:{main:'anim.json'},animation_controllers:['ctrl.json']}}},
        'anim.json':{animations:{idle:{sound_effects:{'.2':[{effect:'one'},{effect:'two'}],'0':{effect:'start'},
            bad:{effect:'never'},'-1':{effect:'never'},'2':[null,{effect:' '},false]}}}},
        'ctrl.json':{animation_controllers:{'player.main':{states:{
            default:{sound_effects:[{effect:'enter'},{effect:' '},{effect:'nested/image'}]}
        }}}}
    };
    const {targets:[target]}=await readFiles(new Map(Object.entries(sources).map(([name,item])=>
        [name,new File([JSON.stringify(item)],name)])));
    assert.deepEqual(target.animations['main/idle'].soundEffects,clip.soundEffects.slice(0,3));
    assert.deepEqual(target.controllers['player.main'].states.default.soundEffects,['enter','nested/image']);
});

test('sound boundaries are independent from timeline flush, pause and seek',()=>{
    const commands=(from,to,loop=true,seek=false)=>{
        const out=feedback();out.seek=seek;
        clipSounds(clip,from,to,loop,out,'layer');
        return out.sounds.map(c=>c.op==='play'?c.name:c.op);
    };
    assert.deepEqual(commands(null,0),['start']);
    assert.deepEqual(commands(0,.2),['one','two']);
    assert.deepEqual(commands(.2,.2),[]);
    assert.deepEqual(commands(.2,1),['last','end']);
    assert.deepEqual(commands(1,1.1),['clear','start']);
    assert.deepEqual(commands(.2,3.3),['clear','start','one','two']);
    assert.deepEqual(commands(0,3,false),['one','two','last','end']);
    assert.deepEqual(commands(0,3,true,true),[]);
    const out=feedback();
    clipSounds({...clip,soundEffects:Array(120).fill(frame(0,'n'))},null,0,true,out);
    assert.equal(out.sounds.length,64);
});

test('manual replay restores the zero-time sound once and scrubbing stays silent',()=>{
    const once={...clip,loop:false},target={id:'player',animations:{'main/a':once}};
    let s=runtime(initialRuntime,{type:'target',target});
    s=runtime(s,{type:'manual',action:'main/a',clip:once});
    assert.deepEqual(played(s),['start']);
    s=runtime(s,{type:'toggle',duration:1});
    s=tick(s,.24);
    assert.deepEqual(played(s),['one','two']);
    s=runtime(s,{type:'seek',time:1});
    assert.deepEqual(played(s),[]);
    s=runtime(s,{type:'toggle',duration:1});
    assert.deepEqual(played(s),['start']);
    assert.deepEqual(played(tick(s,.1)),[]);
});

test('state entry precedes clip audio, respects blends, conditions, and releases only its own scope',()=>{
    const state=(animation,name,other={})=>({animations:[animation],onEntry:[],onExit:[],transitions:[],soundEffects:[name],...other});
    const target={id:'player',animations:{'main/idle':clip},controllers:{'player.main':{initialState:'a',states:{
        a:state({name:'idle'},'enter',{blendTransition:.25,transitions:[{target:'b',condition:'q.is_sneaking'}]}),
        b:state({name:'idle',condition:0},'sneak')
    }}}};
    let s=runtime(initialRuntime,{type:'target',target});
    s=runtime(s,{type:'simulate',scene:'idle',available:true});
    assert.deepEqual(played(s),['enter']);
    assert.deepEqual(played(tick(s,.1)),[]);
    s=tick(s,.25);
    assert.deepEqual(played(s),['start']);
    assert.notEqual(s.feedback.sounds[0].scope,'player.main');
    s=runtime(s,{type:'edit',name:'query.is_sneaking',value:1});
    assert.deepEqual(played(s),['sneak']);
    assert.equal(s.feedback.sounds[0].op,'clear');
    assert.equal(s.feedback.sounds[0].scope,'player.main');
    assert.deepEqual(played(tick(s,.5)),[]);
});

test('packed audio aliases share one File, names never become URL or object properties on the prototype',()=>{
    const form=new FormData();
    form.set('index',JSON.stringify([['bell','nested/铃','__proto__']]));
    form.set('0',new File(['OggS'],'0.ogg',{type:'audio/ogg'}));
    const result=soundFiles(form,3);
    assert.equal(Object.getPrototypeOf(result),null);
    assert.equal(result.bell,result['nested/铃']);
    assert.equal(result.bell,result.__proto__);
    assert.throws(()=>soundFiles(form,2),/数量/);
    form.set('index',JSON.stringify([['a','a']]));
    assert.throws(()=>soundFiles(form,2),/名称/);
    form.delete('0');
    assert.throws(()=>soundFiles(form,2),/数据/);
});

test('inactive Bedrock layers execute variable assignments without invoking ACTION arguments or nested effects',()=>{
    const calls="v.count=(v.count??0)+1; fn.effects();";
    const idle={...clip,timeline:[{time:0,programs:[calls]},{time:.2,programs:[calls]}]};
    const target={id:'player',animations:{'main/idle':idle},
        geometry:{main:[{name:'root',rotation:[0,0,0],pivot:[0,0,0]}]},
        functions:{effects:"ysm.play_sound(0,fn.label()); ysm.bone_glow('root',9); q.debug_output('action');",
            label:"v.arg=1; return 'bell';"},
        controllers:{'player.main':{initialState:'a',states:{a:{animations:[{name:'idle',condition:'q.is_sneaking'}],
            transitions:[],onEntry:[],onExit:[]}}}}};
    let s=runtime(initialRuntime,{type:'target',target});
    s=runtime(s,{type:'simulate',scene:'idle',available:true});
    assert.equal(s.variables.get('v.count'),1);
    assert.equal(s.variables.has('v.arg'),false);
    assert.equal(s.feedback.tints.size,0);
    assert.deepEqual(s.feedback.recent,[]);
    assert.deepEqual(played(s),[]);
    s=runtime(s,{type:'edit',name:'query.is_sneaking',value:1});
    assert.deepEqual(played(s),[]);
    s=tick(s,.21);
    assert.equal(s.variables.get('v.count'),2);
    assert.equal(s.variables.get('v.arg'),1);
    assert.equal(s.feedback.tints.size,1);
    assert.ok(s.feedback.recent.some(n=>n.message==='action'));
    assert.deepEqual(played(s),['one','two','bell']);
});
