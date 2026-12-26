import {test} from 'node:test';
import assert from 'node:assert/strict';
import {Message,Proto} from '../src/packed/proto.ts';
import {previewPhysics,readPhysics,writePhysics} from '../src/packed/mxcPhysics.ts';
import {MiB} from '../src/archive.ts';

const message=wire=>new Message(wire.finish());
const body=Uint8Array.of(18,2,16,1);
// Independently specified ModelData.physics map entry and mode=1 body.
// A writer and a reader using the same wrong framing must not pass.
const standard=Uint8Array.of(34,12,10,4,109,97,105,110,18,4,...body);

test('MXC physics uses the public main map entry and the solver receives exactly the inner model',()=>{
    const model=new Proto();
    writePhysics(model,body);
    assert.deepEqual(model.finish(),standard);
    const parsed=new Message(standard);
    assert.deepEqual(readPhysics(parsed),body);
    assert.deepEqual(previewPhysics(parsed,true,true),{compiled:Buffer.from(body).toString('base64')});
    assert.equal(readPhysics(new Message()),undefined);
    assert.equal(previewPhysics(new Message(),false,false),undefined);
    assert.match(previewPhysics(parsed,true,false).error,/main/);
    const entry=new Proto().add(2,body).num(90,3).text(1,'main');
    assert.deepEqual(readPhysics(message(new Proto().add(4,entry))),body);
    assert.deepEqual(readPhysics(message(new Proto().pair(4,'main',new Proto()))),new Uint8Array());
});

test('old naked PhysicsModel records load with and without gravity, including split messages',()=>{
    const gravity=new Proto().add(1,new Proto().float(1,0,true).float(2,-9.8).float(3,0,true));
    const gravityBytes=gravity.finish();
    const joined=Uint8Array.of(...gravityBytes,...body);
    for(const raw of [body,joined])assert.deepEqual(readPhysics(message(new Proto().add(4,raw))),raw);
    const split=new Proto().add(4,gravityBytes).add(3,new Proto()).add(4,body);
    assert.deepEqual(readPhysics(message(split)),joined);
    const driven=new Proto().add(1,new Proto().float(1,0,true)).add(2,new Proto().num(2,0,true));
    const data=driven.finish();
    assert.deepEqual(readPhysics(message(new Proto().add(4,data))),data);
});

test('invalid map keys and non-player targets give a local physics warning, never a guessed payload',()=>{
    const main=()=>new Proto().pair(4,'main',body);
    for(const invalid of [
        new Proto().pair(4,'arm',body),new Proto().pair(4,'',body),
        new Proto().add(4,new Proto().add(2,body)),new Proto().add(4,new Proto().text(1,'main')),
        main().pair(4,'arm',body),main().pair(4,'main',body),main().add(4,body)
    ]){
        const row=message(invalid);
        assert.throws(()=>readPhysics(row));
        const problem=previewPhysics(row,true,true);
        assert.match(problem.error,/物理/);
        assert.equal(problem.compiled,undefined);
    }
    assert.match(previewPhysics(new Message(standard),false,true).error,/player/);
});

test('the 10 MiB limit applies to the inner model, with bounded overhead for map framing',()=>{
    const max=new Uint8Array(10*MiB);
    const model=new Proto();
    writePhysics(model,max);
    assert.equal(readPhysics(message(model)).length,max.length);
    const tooLarge=new Uint8Array(max.length+1);
    assert.throws(()=>writePhysics(new Proto(),tooLarge),/10 MiB/);
    assert.match(previewPhysics(message(new Proto().pair(4,'main',tooLarge)),true,true).error,/10 MiB/);
});
