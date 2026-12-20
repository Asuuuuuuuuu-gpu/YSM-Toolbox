// Exercise the WebMessagePort half of Android saving with a constrained JS
// heap. No device, picker or content provider is simulated beyond the port.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {saveDocument} from '../src/androidSave.ts';
import {gifFrame} from '../src/gif.ts';

const MiB=1024*1024;
const size=96*MiB;
const first=gifFrame({width:1,height:1,data:new Uint8ClampedArray([30,40,50,255])},50,false,true,false);
// A GIF comment can contain any number of 255-byte sub-blocks. Pad a
// valid tiny GIF to just below the encoder limit, with a partial last write.
const prefix=Buffer.concat([Buffer.from(await first.arrayBuffer()),Buffer.from([33,254])]);
const end=Buffer.from([0,59]);
const block=Buffer.alloc(256*1024,42);
for(let i=0;i<block.length;i+=256)block[i]=255;
const count=Math.floor((size-prefix.length-end.length)/block.length);
const tail=block.subarray(0,Math.floor((size-prefix.length-end.length-count*block.length)/256)*256);
const expected=createHash('sha256').update(prefix);
for(let i=0;i<count;i++)expected.update(block);
expected.update(tail).update(end);
const blob=new Blob([prefix,...Array(count).fill(new Blob([block])),tail,end],{type:'image/gif'});
assert(blob.size<size&&blob.size>size-256);
const actual=createHash('sha256');
let id='',received=0,writes=0,busy=false,peak=0;
const port={
    postMessage(message){
        assert(!busy,'上一块尚未确认时发出了下一次写入');
        busy=true;
        const [seq,command,arg,name]=message.split(':');
        if(command==='create'){
            assert.equal(Number(arg),blob.size);
            assert.equal(name,'大文件-选模.gif');
            id=seq;
        }else{
            assert.equal(seq,id);
            assert.equal(command,'write');
            const bytes=Buffer.from(arg,'base64');
            assert.equal(bytes.length,Math.min(blob.size-received,96*1024));
            actual.update(bytes);
            received+=bytes.length;
            writes++;
            peak=Math.max(peak,process.memoryUsage().heapUsed);
        }
        setImmediate(()=>{
            busy=false;
            port.onmessage({data:id+':'+(received===blob.size?'done':received?'next':'ready')});
        });
    },
};
assert(await saveDocument(blob,'大文件-选模.gif',new AbortController().signal,port));
assert.equal(received,blob.size);
assert.equal(writes,Math.ceil(blob.size/(96*1024)));
assert.equal(actual.digest('hex'),expected.digest('hex'));
assert.equal(port.onmessage,null);
console.log('GIF bytes',received,'acknowledged chunks',writes,'peak sampled JS heap MiB',(peak/MiB).toFixed(1),'contents verified');

// The same large blob survives cancellation at 48 MiB, a failed write and
// a full retry. Only an acknowledged piece may be followed by a new write.
for(const mode of ['abort','error','retry']){
    const life=new AbortController();
    let bytes=0,stopped=false;
    const transport={
        postMessage(message){
            const [seq,command,arg]=message.split(':');
            if(command==='cancel'){stopped=true;return}
            const reply=state=>setImmediate(()=>transport.onmessage?.({data:seq+':'+state}));
            if(command==='create')return reply('ready');
            assert.equal(command,'write');
            assert(!stopped);
            const chunk=Buffer.from(arg,'base64');
            assert.equal(chunk.length,Math.min(blob.size-bytes,96*1024));
            bytes+=chunk.length;
            if(bytes>=48*MiB){
                if(mode==='abort')return setImmediate(()=>life.abort());
                if(mode==='error')return reply('error');
            }
            reply(bytes===blob.size?'done':'next');
        },
    };
    const saving=saveDocument(blob,'长录制.gif',life.signal,transport);
    if(mode==='abort')await assert.rejects(saving,{name:'AbortError'});
    else if(mode==='error')await assert.rejects(saving,/保存失败/);
    else assert(await saving);
    assert.equal(bytes,mode==='retry'?blob.size:48*MiB);
    assert.equal(stopped,mode!=='retry');
    assert.equal(transport.onmessage,null);
    console.log(mode,bytes);
}
