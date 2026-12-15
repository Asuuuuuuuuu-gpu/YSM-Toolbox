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
