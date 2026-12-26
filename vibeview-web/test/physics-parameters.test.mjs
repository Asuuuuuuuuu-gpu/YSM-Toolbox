import {existsSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {physicsBones} from '../src/physicsBones.ts';
import {Message} from '../src/packed/proto.ts';

const available=['compiler','solver'].every(name=>existsSync(new URL('../../physics/build/browser/'+name+'.mjs',import.meta.url)));
const requiresPhysics={skip:available?false:'requires the shared physics modules'};
const root={name:'root',parent:'',pivot:[0,1,0],rotation:[0,0,0]};
const bones=physicsBones([root,{...root,name:'top',parent:'root',pivot:[.2,1,0]},
    {...root,name:'tip',parent:'top',pivot:[.2,.75,0],cubes:[{pos:[.1,.5,0,.3,.75,0]}]}]);
const chain={root_bone:'top',endpoint_offset:'auto',limit_pose:'ANIMATION',
    target_pose:{animation_if:'q.life_time >= 0.4'},active:'v.show',
    radius:{curve:[.045,.035],multiplier:'v.width'},pull:{curve:[.8,.25],multiplier:'v.pull'},
    limit_angle:'v.max_angle'};
const json=JSON.stringify({gravity:['v.force',-9.81,0],chains:[chain]});

test('automatic physics endpoints use the centroid of every vertex without transferring meshes',()=>{
    assert.deepEqual(bones[2].center,[.2,.625,0]);
    assert(!('cubes' in bones[2]));
    assert(!('center' in bones[0]));
});

test('source, public PhysicsModel and compiled plans agree on the two parameter phases',requiresPhysics,async()=>{
    const {compilePhysics,expandPhysics}=await import('../../physics/build/browser/compiler.mjs');
    const compile=input=>{
        const out=JSON.parse(compilePhysics(JSON.stringify({bones,...input})));
        assert.equal(out.error,undefined);
        return out;
    };
    const raw=compile({json}),compiled=compile({json,export:true}).data;
    const wire=new Message(Buffer.from(compiled,'base64'));
    assert.equal(wire.many(5).length,6);
    assert(wire.many(5).every(s=>s.msg(1).num(1)===1&&s.msg(1).bytes(2).length));
    assert(wire.many(2).some(b=>b.num(24)>0),'chain adds inertia');
    assert(wire.many(3).every(j=>j.num(15)===1),'limit_pose follows animation');
    assert.deepEqual(compile({compiled}),raw);
    assert.deepEqual(raw.sources.map(s=>s.quantity),['GRAVITY','CHAIN_RADIUS','ACTIVE','CHAIN_PULL','TARGET_POSE','CONE_HALF_ANGLE']);
    assert.deepEqual(raw.sources.map(s=>s.initial),[false,true,false,false,false,false]);
    const slots=new Float32Array(raw.slots);
    assert.equal(slots.length,20);
    assert.equal(expandPhysics(Float32Array.of(2,-1,1,1,0,45),slots),false);
    assert.equal(expandPhysics(Float32Array.of(2,1,1,.5,1,45),slots),true);
    assert(Math.abs(slots[0]-.045)<1e-6&&Math.abs(slots[1]-.035)<1e-6);
    assert(Math.abs(slots.at(-1)-Math.PI/4)<1e-6);
    assert.equal(expandPhysics(Float32Array.of(200,1,0,1,0,0),slots),true);
    assert(Math.abs(Math.hypot(...slots.subarray(2,5))-100)<1e-4);
    assert.equal(slots.at(-1),0);
    const invalid=JSON.stringify({chains:[{...chain,active:'v.x + '}]});
    assert(JSON.parse(compilePhysics(JSON.stringify({bones,json:invalid,export:true}))).error);
});

test('the real Worker solver rejects invalid startup data, disables and re-enables a chain',requiresPhysics,async t=>{
    const before=globalThis.self;
    let response;
    globalThis.self={postMessage(value){response=value}};
    t.after(()=>{if(before===undefined)delete globalThis.self;else globalThis.self=before});
    await import('../src/physicsWorker.ts');
    async function send(data){
        response=undefined;
        await self.onmessage({data});
        assert(response);
        assert.equal(response.error,undefined);
        return response;
    }
    const info=await send({bones,json});
    const end=5+14*info.names.length;
    const frame=new Float32Array(end+info.sources.length);
    for(let i=0;i<info.names.length;i++)frame.fill(1,11+14*i,14+14*i);
    frame[4]=1;
    frame.set([5,-1,1,.5,1,45],end);
    assert((await send(frame)).recoverable);
    frame[end+1]=1;
    const live=await send(frame);
    const first=7*info.dynamic.length+11;
    assert(Math.abs(live[first+1]-.045)<1e-6);
    frame[0]=1/60;
    frame[end+2]=0;
    const disabled=await send(frame);
    assert.equal(Math.abs(disabled[first]),0);
    frame[end+2]=1;
    assert((await send(frame))[first]);
    frame[end]=NaN;
    assert((await send(frame)).recoverable);
    frame[end]=0;
    assert((await send(frame)).every(Number.isFinite));
});
