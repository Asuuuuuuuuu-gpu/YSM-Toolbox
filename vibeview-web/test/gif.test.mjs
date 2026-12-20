import test from 'node:test';
import assert from 'node:assert/strict';
import {finishGif,gifFrame} from '../src/gif.ts';
import {recordCard} from '../src/recordCard.ts';
import {cardSource} from '../src/catalogTake.ts';

test('unavailable module workers yield between frames, cancel, and never retry after starting',async t=>{
    const original=Object.getOwnPropertyDescriptor(globalThis,'Worker');
    t.after(()=>{if(original)Object.defineProperty(globalThis,'Worker',original);else delete globalThis.Worker});
    const source=cardSource({targets:[{id:'player',geometry:{main:[]},animations:{}}]});
    const image={width:1,height:1,data:new Uint8ClampedArray([123,45,67,255])};
    let painted=0,closed=0;
    const paint=()=>{painted++;return {canvas:image,getImageData:()=>image}};
    const record=(life=new AbortController(),stop=()=>false,progress=()=>{})=>
        recordCard(source,'base',paint,.15,20,false,false,life.signal,stop,progress);
    globalThis.Worker=class{constructor(){throw new Error('no module workers')}};
    const all=await record();
    assert.equal(all.frames,3);
    assert.equal(painted,3);
    globalThis.Worker=class{
        constructor(){queueMicrotask(()=>this.onerror({preventDefault(){}}))}
        terminate(){closed++}
    };
    const stopped=await record(undefined,()=>true);
    assert.equal(stopped.frames,1);
    assert.equal(closed,1);
    assert.deepEqual(await stopped.file.arrayBuffer(),await finishGif([gifFrame(image,50,false,true,false)]).arrayBuffer());
    const abort=new AbortController();
    await assert.rejects(record(abort,undefined,()=>abort.abort()),{name:'AbortError'});
    assert.equal(painted,5);
    assert.equal(closed,2);
    globalThis.Worker=class{terminate(){closed++}};
    const waiting=new AbortController(),pending=record(waiting);
    waiting.abort();
    await assert.rejects(pending,{name:'AbortError'});
    assert.equal(closed,3);
    assert.equal(painted,5);
    globalThis.Worker=class{
        constructor(){queueMicrotask(()=>this.onmessage({data:'ready'}))}
        postMessage(){queueMicrotask(()=>this.onerror({preventDefault(){}}))}
        terminate(){closed++}
    };
    await assert.rejects(record(),/GIF 编码失败/);
    assert.equal(painted,6);
    assert.equal(closed,4);
});

test('single-play and repeating recordings differ by exactly the GIF loop extension',async()=>{
    const image={width:3,height:1,data:new Uint8ClampedArray([0,0,0,0,75,95,32,255,255,100,80,255])};
    const encode=async loop=>Buffer.from(await finishGif([
        gifFrame(image,40,true,true,loop),gifFrame(image,50,true,false,loop)
    ]).arrayBuffer());
    const once=await encode(false),repeat=await encode(true);
    assert.equal(once.subarray(0,6).toString(),'GIF89a');
    assert.equal(once.at(-1),0x3b);
    assert(!once.includes('NETSCAPE2.0'));
    const start=repeat.indexOf('NETSCAPE2.0')-3;
    assert(start>0);
    assert.deepEqual(Buffer.concat([repeat.subarray(0,start),repeat.subarray(start+19)]),once);
    for(const delay of [4,5])assert(once.includes(Buffer.from([33,249,4,9,delay,0,0,0,44])));
});

test('high-colour frames generate a bounded local palette, contiguous sub-blocks and a terminator',async()=>{
    const data=new Uint8ClampedArray(256*256*4);
    for(let n=0;n<65536;n++)data.set([n&255,n>>8,(n*31)&255,255],4*n);
    const frame=gifFrame({width:256,height:256,data},50,false,false,true);
    const bytes=Buffer.from(await frame.arrayBuffer());
    assert.equal(bytes[8],44);
    assert.equal(bytes[17],0x87);
    let cursor=18+256*3;
    assert.equal(bytes[cursor++],8);
    while(bytes[cursor])cursor+=1+bytes[cursor];
    assert.equal(bytes[cursor],0);
    assert.equal(cursor,bytes.length-1);
});
