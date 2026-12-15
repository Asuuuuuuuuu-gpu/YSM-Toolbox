import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnostics} from '../src/diagnostics.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';

const commands="ysm.bone_color('Blade',300,-1,12.7);ysm.bone_glow('Blade',22);q.debug_output('start', 2);";
const clip={duration:2,loop:true,bones:{Blade:{scale:[{time:0,pre:['v.size',1,1],post:['q.unknown_value',1,1]}]}},
    timeline:[{time:0,programs:[commands]},{time:.5,programs:["ysm.bone_transparency('Blade',0); fn.missing();"]}]};
const target={id:'player',animations:{'main/idle':clip},geometry:{main:[{name:'Blade',rotation:[0,0,0],pivot:[0,0,0]}]},
    functions:{entry:"fn.entry();",bad:{bytecode:'abc',format:25}}};
function start(){
    const selected=runtime(initialRuntime,{type:'target',target});
    return runtime(selected,{type:'manual',clip,action:'main/idle'});
}
test('diagnostics locates missing inputs, functions, opaque values and timeline fragments without flagging v.size',()=>{
    const index=diagnostics(target);
    assert.equal(index.items.length,3);
    assert.equal(index.items.find(i=>i.kind==='input').path,'main/idle · Blade · scale.x · 0s post');
    assert.equal(index.paths.get(commands)[0],'main/idle · 时间轴 0s #1');
    assert.equal(diagnostics(target),index);
});
test('bone effects, debug output and exceptions commit once and rewind without mutating checkpoints',()=>{
    const s=start();
    assert.deepEqual(s.feedback.tints.get('Blade'),{color:0xff000d,alpha:255,glow:15});
    assert.equal(s.feedback.recent[0].message,'start2');
    const next=runtime(s,{type:'seek',time:1});
    assert.equal(next.feedback.tints.get('Blade').alpha,0);
    assert.equal(next.feedback.recent[0].message,'缺少函数 fn.missing');
    assert.equal(s.feedback.recent.length,1);
    const rewind=runtime(next,{type:'seek',time:.2});
    assert.deepEqual(rewind.feedback.tints,s.feedback.tints);
    assert.deepEqual(rewind.feedback.recent,s.feedback.recent);
    assert.equal(rewind.feedback.seek,true);
    assert.equal(runtime(rewind,{type:'reset'}).feedback.tints.size,0);
});
test('bounded runtime log detects recursion and unsupported commands in reached branches only',()=>{
    const game={...target,functions:{...target.functions,'@player_update':"q.health<0?fn.never(); ysm.unknown(1); fn.entry();"}};
    let s=runtime(initialRuntime,{type:'target',target:game});
    s=runtime(s,{type:'simulate',scene:'idle',available:true});
    for(let i=0;i<100;i++)s=runtime(s,{type:'tick',delta:.016,duration:2});
    const errors=s.feedback.recent.filter(e=>e.kind==='error');
    assert.ok(errors.some(e=>e.message.includes('32 层') && e.count>1));
    assert.ok(errors.some(e=>e.message.includes('ysm.unknown')));
    assert.ok(!errors.some(e=>e.message.includes('never')));
    assert.ok(s.feedback.recent.length<=64);
});
test('sound events distinguish numeric and string IDs, scope, force, loops and silent scrubbing',()=>{
    const soundClip={...clip,timeline:[{time:0,programs:["ysm.play_sound('3','test',7,2,.5); ysm.play_sound(3,'test'); ysm.stop_sound(3);"]},
        {time:.3,programs:["ysm.stop_all_sounds(true);"]}]};
    const selected=runtime(initialRuntime,{type:'target',target:{...target,animations:{'main/test':soundClip}}});
    const s=runtime(selected,{type:'manual',clip:soundClip,action:'main/test'});
    assert.deepEqual(s.feedback.sounds.map(c=>[c.op,c.scope,c.id,c.mode]),[['play','global','s3',7],['play','main/test','n3',0],['stop','main/test','n3',0]]);
    assert.equal(s.feedback.sounds[0].pitch,.5);
    assert.equal(runtime(s,{type:'seek',time:.4}).feedback.sounds.length,0);
});
