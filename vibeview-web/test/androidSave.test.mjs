import test from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {saveDocument} from '../src/androidSave.ts';

function picker(t,handle){
    const {port1,port2}=new MessageChannel();
    t.after(()=>{port1.close();port2.close()});
    port1.onmessage=({data})=>{
        const [id,action,...args]=data.split(':');
        handle(action,args,state=>port1.postMessage(id+':'+state));
    };
    return port2;
}

test('Android saves binary chunks sequentially, including a partial final block',{timeout:5000},async t=>{
    const original=randomBytes(2*96*1024+137),received=[];
    const port=picker(t,(action,args,reply)=>{
        if(action==='create'){
            assert.deepEqual(args,[String(original.length),'测试.ysm']);
            return reply('ready');
        }
        assert.equal(action,'write');
        received.push(Buffer.from(args[0],'base64'));
        reply(received.length===3?'done':'next');
    });
    assert(await saveDocument(new Blob([original]),'测试.ysm',new AbortController().signal,port));
    assert.deepEqual(received.map(x=>x.length),[96*1024,96*1024,137]);
    assert.deepEqual(Buffer.concat(received),original);
});

for(const [name,bytes] of [
    ['选模测试-默认展示.gif',Buffer.from('GIF89a')],
    ['录制测试.webm',Buffer.from('1a45dfa39f4286810142f7810142f28104','hex')],
    ['录制测试.mp4',Buffer.from('000000206674797069736f6d00000200','hex')],
    ['截图.png',Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNgYGBgAAAABQABpfZFQAAAAABJRU5ErkJggg==','base64')],
])test('Android sends the suggested filename and original bytes for '+name,{timeout:5000},async t=>{
    const port=picker(t,(action,args,reply)=>{
        if(action==='create'){
            assert.deepEqual(args,[String(bytes.length),name]);
            return reply('ready');
        }
        assert.equal(action,'write');
        assert.deepEqual(Buffer.from(args[0],'base64'),bytes);
        reply('done');
    });
    assert(await saveDocument(new Blob([bytes]),name,new AbortController().signal,port));
});

test('Android cancellation and failed writes release the next save',{timeout:5000},async t=>{
    let step=0;
    const port=picker(t,(action,args,reply)=>{
        if(action==='create')return reply(++step===1?'cancel':'ready');
        if(action==='write')return reply(['','','error','next','done'][step]);
    });
    const save=()=>saveDocument(new Blob(['bytes']),'batch.zip',new AbortController().signal,port);
    assert.equal(await save(),false);
    await assert.rejects(save(),/保存失败/);
    await assert.rejects(save(),/写入长度/);
    assert.equal(await save(),true);
});

test('Android refuses unsafe names and aborts an outstanding picker',{timeout:5000},async t=>{
    const controller=new AbortController(),blob=new Blob(['bytes']);
    let complete;
    const cancelled=new Promise(resolve=>{complete=resolve});
    const port=picker(t,(action)=>{
        if(action==='create')controller.abort();
        else if(action==='cancel')complete();
        else assert.fail(action);
    });
    for(const name of ['../x.ysm','data.txt','a|b.zip','a\nb.ysm']){
        await assert.rejects(saveDocument(blob,name,controller.signal,port),/无法保存/);
    }
    const first=saveDocument(blob,'current.ysm',controller.signal,port);
    await assert.rejects(saveDocument(blob,'busy.ysm',controller.signal,port),/先完成/);
    await assert.rejects(first,{name:'AbortError'});
    await cancelled;
});

for(const failure of ['abort','incomplete','error']){
    test('Android reports partial files and retries the original Blob after '+failure,{timeout:5000},async t=>{
        const original=randomBytes(96*1024+53);
        const blob=new Blob([original]),controller=new AbortController();
        let attempt=0,blocks=0,cancels=0;
        const received=[];
        const port=picker(t,(action,args,reply)=>{
            if(action==='create'){attempt++;blocks=0;return reply('ready')}
            if(action==='cancel'){cancels++;return reply('incomplete')}
            assert.equal(action,'write');
            blocks++;
            if(attempt===1&&blocks===2){
                if(failure==='abort')return controller.abort();
                return reply(failure);
            }
            if(attempt===2)received.push(Buffer.from(args[0],'base64'));
            reply(blocks===1?'next':'done');
        });
        await assert.rejects(saveDocument(blob,'clip.webm',controller.signal,port),
            {name:'Error',message:failure==='abort'?/中断.*不完整文件/:/保存失败.*不完整文件/});
        assert.equal(await saveDocument(blob,'clip.webm',new AbortController().signal,port),true);
        assert.equal(cancels,1);
        assert.deepEqual(Buffer.concat(received),original);
    });
}

test('Android warns even if cancelled immediately on ready',{timeout:5000},async()=>{
    const controller=new AbortController(),sent=[];
    const port={postMessage(data){
        const [id,action]=data.split(':');
        sent.push(action);
        if(action==='create'){
            port.onmessage({data:id+':ready'});
            controller.abort();
        }
    }};
    await assert.rejects(saveDocument(new Blob(['data']),'a.zip',controller.signal,port),/中断.*不完整文件/);
    assert.deepEqual(sent,['create','cancel']);
});
