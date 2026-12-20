import test from 'node:test';
import assert from 'node:assert/strict';
import {unzipSync} from 'fflate';
import {createRecordingEncoder,recordingLimits,recordingSupport} from '../src/recordEncoder.ts';
import {recordSequence} from '../src/captureTimeline.ts';
import {gifFrame,finishGif} from '../src/gif.ts';

const options={width:4,height:2,fps:60,format:'png',transparent:true,loop:true};
const encoder=(format='png',life=new AbortController())=>createRecordingEncoder({...options,format},life.signal);
function image(i){
    const data=new Uint8ClampedArray(4*2*4);
    data.set([i,10,12,255,20,30,40,100]);
    return {data,width:4,height:2};
}
const frame=i=>({width:4,height:2,getContext:()=>({getImageData:()=>image(i)}),
    toBlob:cb=>cb(new Blob([image(i).data],{type:'image/png'}))});
const bytes=async blob=>new Uint8Array(await blob.arrayBuffer());

test('PNG sequence stores accepted frames and exact 60 fps timestamps without retaining canvases',async()=>{
    const sink=await encoder(),life=new AbortController();
    const canvases=[];
    const duration=await recordSequence({start:0,end:.75,loops:1,fps:60,signal:life.signal,encoder:sink,
        draw:()=>{const c=frame(canvases.length);canvases.push(c);return c}});
    const result=await sink.finish(duration);
    assert.equal(result.duration,.75);
    assert.equal(result.frames,45);
    assert.equal(sink.encoded,45);
    assert.equal(result.dropped,0);
    assert(canvases.every(c=>!c.width));
    assert.equal(result.extension,'zip');
    const zip=unzipSync(await bytes(result.file));
    const timing=JSON.parse(new TextDecoder().decode(zip['timing.json']));
    assert.deepEqual(timing,{duration:.75,fps:60,times:Array.from({length:45},(_,i)=>i/60),dropped:0});
    assert.deepEqual(zip['frame-000045.png'],new Uint8Array(image(44).data));
    assert.deepEqual(await bytes(await result.preview(11)),zip['frame-000012.png']);
    result.dispose();
    await assert.rejects(result.preview(0),/不可用/);
});

test('GIF delays use accumulated boundaries at 60 fps and preview frames are self-contained',async()=>{
    const sink=await encoder('gif'),expected=[];
    for(let i=0;i<45;i++){
        await sink.write(frame(i),i/60);
        const delay=(Math.round((i+1)*100/60)-Math.round(i*100/60))*10;
        expected.push(gifFrame(image(i),delay,true,!i,true));
    }
    const result=await sink.finish(.75);
    assert.equal(result.frames,45);
    assert.deepEqual(await bytes(result.file),await bytes(finishGif(expected)));
    for(const i of [0,13,44]){
        const data=await bytes(await result.preview(i));
        assert.equal(new TextDecoder().decode(data.slice(0,6)),'GIF89a');
        assert.equal(data.at(-1),59);
    }
    result.dispose();
});

test('live backpressure skips GPU reads, preserves gaps and drains accepted work on stop',async()=>{
    const sink=await encoder();
    let reads=0;
    const draw=()=>frame(++reads);
    assert(sink.offer(draw,0));
    assert.equal(reads,1);
    assert(sink.offer(draw,.02));
    assert(!sink.offer(draw,.04));
    assert.equal(reads,2);
    await new Promise(resolve=>setTimeout(resolve,0));
    assert(sink.offer(draw,.22));
    const take=await sink.finish(.265);
    assert.equal(take.frames,3);
    assert.equal(take.dropped,1);
    assert.equal(take.duration,.265);
    assert.deepEqual(take.times,[0,.02,.22]);
    const first=await bytes(take.file);
    assert.deepEqual(await bytes(take.file),first);
});

test('stop retains a single frame, cancellation releases pending input, errors are explicit',async()=>{
    const sink=await encoder();
    assert(sink.offer(()=>frame(10),.01));
    const take=await sink.finish(0);
    assert.equal(take.frames,1);
    assert.equal(take.duration,1/60);
    assert.deepEqual(take.times,[0]);
    const life=new AbortController(),pending=await encoder('png',life),queued=frame(7);
    assert(pending.offer(()=>queued,0));
    life.abort();
    assert.equal(queued.width,0);
    await assert.rejects(pending.finish(0),{name:'AbortError'});
    const broken=await encoder();
    const wrong={...frame(1),width:16};
    await assert.rejects(broken.write(wrong,0),/尺寸/);
    assert.equal(wrong.width,0);
    assert.match(broken.error.message,/尺寸/);
    const empty=await encoder();
    await assert.rejects(empty.finish(0),/尚未/);
});

test('size, duration and codec limits are reported before sampling',async()=>{
    const max=recordingLimits(options);
    const sink=await encoder();
    assert(sink.offer(()=>frame(1),0));
    await new Promise(resolve=>setTimeout(resolve,0));
    assert(!sink.offer(()=>assert.fail(),max.seconds));
    assert(sink.full);
    const take=await sink.finish(max.seconds+10);
    assert.equal(take.duration,max.seconds);
    assert.ok(max.bytes<=192*1024**2);
    assert.match(await recordingSupport({...options,width:8192}),/画幅/);
    assert.match(await recordingSupport({...options,format:'mp4'}),/透明/);
    assert.match(await recordingSupport({...options,format:'webm',transparent:false,width:3}),/偶数/);
    assert.match(await recordingSupport({...options,format:'webm',transparent:false}),/不支持/);
});
