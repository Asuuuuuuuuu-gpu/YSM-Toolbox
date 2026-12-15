import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultSettings,savePreferences,loadPreferences,modelPath,preferences,replacePreset,scanDesktop,materialize} from '../src/desktop.ts';
import {unzipSync} from 'fflate';
import {packageSource} from '../src/exportModel.ts';
import {openFile} from '../src/raw.ts';
import {readLegacyArchive} from '../src/legacyArchive.ts';

const grant={id:'test',path:'D:\\模型',name:'模型',type:'choose.folder'};
test('both readers validate grant sizes before reading and use the real bytes for a header',async t=>{
    const header=Buffer.from('\ufeffYSGP2\n\n');
    const requests=[];
    t.mock.method(globalThis,'fetch',async(url,{body})=>{
        requests.push(url);
        if(url.endsWith('scan'))return new Response('["sample.ysm",10,123]\n["huge.ysm",268435457,456]');
        if(url.endsWith('read'))return new Response(header);
        assert.deepEqual(Buffer.from(await body.arrayBuffer()),header);
        return Response.json({targets:[{id:'player'}],soundCount:0});
    });
    const {files}=await scanDesktop(grant,new AbortController().signal,()=>{});
    for(const read of [openFile,readLegacyArchive])await assert.rejects(read(files.get('模型/huge.ysm')),/256 MiB/);
    await assert.rejects(readLegacyArchive(files.get('模型/sample.ysm')),/MXC/);
    await openFile(files.get('模型/sample.ysm'));
    assert.deepEqual(requests,['/api/desktop/scan','/api/desktop/read','/api/desktop/read','/api/normalize']);
});
test('desktop scanner handles UTF-8 across chunks, warnings, zero-length files and lazy content',async t=>{
    const log=[];
    const text='["甲/原图.png",3,789]\n{"warning":"skip"}\n["乙.txt",0,5]';
    const bytes=new TextEncoder().encode(text);
    t.mock.method(globalThis,'fetch',async(path,{headers})=>{
        log.push(path);
        assert.equal(headers['X-YSM-Grant'],grant.id);
        if(path.endsWith('scan'))return new Response(new ReadableStream({start(c){
            for(let i=0;i<bytes.length;i+=2)c.enqueue(bytes.slice(i,i+2));
            c.close();
        }}));
        const rel=decodeURIComponent(headers['X-YSM-Path']);
        assert.equal(headers['X-YSM-Stamp'],rel==='乙.txt'?'0-5':'3-789');
        return new Response(rel==='乙.txt'?null:Uint8Array.of(1,2,3));
    });
    const {files,warnings}=await scanDesktop(grant,new AbortController().signal,()=>{});
    assert.equal(warnings,1);assert.equal(files.size,2);
    assert.equal(log.length,1);
    const file=files.get('模型/甲/原图.png');
    assert.equal(file.name,'原图.png');assert.equal(file.size,3);assert.equal(file.lastModified,789);
    assert.equal((await materialize(file)).type,'image/png');
    const pack=unzipSync(new Uint8Array(await (await packageSource({files})).arrayBuffer()));
    assert.deepEqual([...pack['model/模型/甲/原图.png']],[1,2,3]);
    assert.equal(pack['model/模型/乙.txt'].length,0);
    assert.equal(log.length,4);
});
test('canceling a desktop scan aborts without publishing partial entries',async t=>{
    const c=new AbortController();
    t.mock.method(globalThis,'fetch',async()=>{
        c.abort();return new Response('["foo",1,1]');
    });
    await assert.rejects(scanDesktop(grant,c.signal,()=>{}),{name:'AbortError'});
});
test('the 5 by 2 gallery upgrades legacy defaults and retains a newly selected eight',async t=>{
    assert.equal(defaultSettings.pageSize,10);
    assert.equal(preferences(undefined).pageSize,10);
    assert.equal(preferences({pageSize:8}).pageSize,10);
    for(const pageSize of [4,10,12,16,24])assert.equal(preferences({pageSize}).pageSize,pageSize);
    const saved=new Map();
    const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
        getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)
    }});
    t.after(()=>{
        if(before)Object.defineProperty(globalThis,'localStorage',before);
        else delete globalThis.localStorage;
    });
    await savePreferences({...defaultSettings,pageSize:8});
    assert.equal((await loadPreferences()).pageSize,8);
});

test('preferences validate input, keep custom numeric zero and isolate per-model paths',()=>{
    const key=modelPath('模型/甲/书.ysm',grant);
    assert.equal(key,modelPath('书.ysm',{...grant,type:'choose.model',path:'D:\\模型\\甲\\书.ysm'}));
    assert.notEqual(key,modelPath('模型/乙/书.ysm',grant));
    const defaults=preferences({pageSize:26,theme:'?',order:'invalid',recent:['a',null],presets:{[key]:{'query.life_time':75,'v.size':0,'roaming.test':1,'v.inf':Infinity}}});
    assert.equal(defaults.pageSize,10);assert.equal(defaults.theme,'day');
    assert.equal(defaults.order,'path');assert.deepEqual(defaults.recent,['a']);
    assert.deepEqual(defaults.presets[key],{'v.size':0,'roaming.test':1});
    assert.deepEqual(replacePreset(defaults.presets,key),{});
    const many=Object.fromEntries(Array.from({length:80},(_,i)=>['item'+i,{}]));
    const result=replacePreset(many,key,{'v.size':1.4});
    assert.equal(Object.keys(result).length,80);assert.equal(result[key]['v.size'],1.4);
    assert(!Object.hasOwn(result,'item79'));
});

test('preset paths for models inside the same archive are distinct and consistent across both pickers',()=>{
    const choice={...grant,type:'choose.model',name:'fox.zip',path:grant.path+'\\fox.zip'};
    const a=modelPath('fox.zip/a',choice);
    assert.equal(a,modelPath('模型/fox.zip/a',grant));
    assert.notEqual(a,modelPath('fox.zip/b',choice));
    assert.notEqual(a,modelPath('fox.zip',choice));
});
