import assert from 'node:assert/strict';
import test from 'node:test';
import {indexFolder,indexAsync,single,pageOf,pageSize,previewKey,readEntry,readFor,reconcile,evict} from '../src/library.ts';

const fileMap=items=>new Map(Object.entries(items).map(([path,body])=>[path,new File([body],path.split('/').pop())]));
const manifest=JSON.stringify({metadata:{name:'同名',authors:[{name:'作者'}]},files:{player:{}}});

test('recursive index splits model sources while keeping main and arm geometry with their owner',async()=>{
    const files=fileMap({
        '模型库/a/ysm.json':manifest,
        '模型库/a/models/main.json':'{}',
        '模型库/a/models/arm.json':'{}',
        '模型库/a/nested/ysm.json':manifest,
        '模型库/a/nested/asset.txt':'child',
        '模型库/a/other.ysm':'invalid',
        '模型库/b/main.json':'{}',
        '模型库/b/arm.json':'{}',
        '模型库/archive.ZIP':'',
        '模型库/packed.MXC':'',
        '模型库/junk.txt':'',
    });
    const entries=indexFolder(files);
    assert.equal(entries.length,6);
    assert.deepEqual(entries.map(entry=>entry.kind).sort(),['目录','目录','旧版目录','ZIP','MXC','YSM'].sort());
    const [parent,child]=await Promise.all(entries.filter(item=>item.kind==='目录').map(readEntry));
    assert.deepEqual([...parent.source.files.keys()],['ysm.json','models/main.json','models/arm.json']);
    assert.deepEqual([...child.source.files.keys()],['ysm.json','asset.txt']);
    assert.deepEqual(parent.authors,['作者']);
    assert.equal(parent.name,child.name);
    assert.notEqual(parent.source.name,child.source.name);
});

test('pagination has numeric ordering, bounded pages, case insensitive paths and a usable empty state',()=>{
    const files=fileMap(Object.fromEntries(Array.from({length:pageSize+2},(_,i)=>['库/Group/'+(pageSize+2-i)+'.ysm',''])));
    const all=indexFolder(files);
    const first=pageOf(all,'',1);
    assert.equal(first.items.length,10);
    assert.equal(first.pages,2);
    assert.deepEqual(pageOf(all,'',1,NaN),first);
    assert.equal(pageOf(all.slice(0,10),'',1).pages,1);
    assert.equal(first.items[0].label,'1.ysm');
    const last=pageOf(all,'group',100);
    assert.equal(last.page,2);
    assert.deepEqual(last.items.map(e=>e.label),['11.ysm','12.ysm']);
    assert.equal(pageOf(all,'2.ysm',2).page,1);
    assert.deepEqual(pageOf(all,'no results',2),{total:0,page:1,pages:1,items:[]});
    assert.deepEqual(indexFolder(new Map()),[]);
});

test('preview action resolves custom clips and idle fallback without inventing hover and focus',()=>{
    const target={animations:{'main/idle':{},'extra/hello':{},'main/hover':{}}};
    assert.equal(previewKey(target,'hello',true),'extra/hello');
    assert.equal(previewKey(target,'bad-preview',true),'main/idle');
    assert.equal(previewKey(target,'hover'),'main/hover');
    assert.equal(previewKey(target,'focus'),'');
    assert.equal(previewKey(target,'hover_fadeout'),'');
});
test('rescan is order independent, notices a non-newest resource changing, and releases removed entries',async()=>{
    const file=(name,mtime,data='x')=>new File([data],name,{lastModified:mtime});
    const members=[['库/A/ysm.json',file('ysm.json',100,manifest)],['库/A/x',file('x',30)],
        ['库/B/ysm.json',file('ysm.json',100,manifest)],['库/B/y',file('y',50)],['库/C.mxc',file('C.mxc',80)]];
    const before=indexFolder(new Map(members));
    const after=await indexAsync(new Map([members[3],members[2],members[0],['库/A/x',file('x',35)],['库/D.ysm',file('D.ysm',105)]]),new AbortController().signal);
    const result=reconcile(before,after);
    assert.deepEqual([result.added,result.updated,result.removed],[1,1,1]);
    assert.notEqual(before[0],result.entries[0]);
    assert.equal(before[1],result.entries[1]);
    assert.equal(pageOf(result.entries,'',1,2,'newest').items[0].path,'库/D.ysm');
    assert.equal(pageOf(result.entries,'',2,2,'reverse').items[0].path,'库/A');
    assert.equal(pageOf(result.entries,'',1,2,'size').items[0].path,'库/A');
});
test('a large asynchronous scan can be canceled during indexing',async()=>{
    const cancel=new AbortController();
    const files=new Map(Array.from({length:18000},(_,i)=>['库/'+i+'.zip',{size:10,name:i+'.zip',lastModified:i}]));
    const result=indexAsync(files,cancel.signal);
    cancel.abort();
    await assert.rejects(result,{name:'AbortError'});
});
test('reads coalesce, failures retry, and an evicted pending result cannot replace a new scan',async()=>{
    evict();
    const pending=[];
    const entry={bytes:7,load:()=>new Promise((resolve,reject)=>pending.push({resolve,reject}))};
    const first=readEntry(entry);
    assert.equal(readEntry(entry),first);
    evict([entry]);
    const second=readEntry(entry);
    assert.notEqual(first,second);
    pending[0].resolve({targets:[{}]});
    await first;
    assert.equal(readEntry(entry),second);
    pending[1].reject(Error('read failed'));
    await assert.rejects(second,/read failed/);
    const third=readEntry(entry);
    const fresh={name:'new',targets:[{}]};
    pending[2].resolve(fresh);
    assert.equal(await third,fresh);
    assert.equal(await readEntry(entry),fresh);
    assert.equal(pending.length,3);
    evict();
});
test('page turns free both obsolete slots even when providers finish late, without poisoning a reopened card',async()=>{
    evict();
    const signals=[],finish=[];
    const stale=Array.from({length:2},()=>({bytes:7,load:signal=>new Promise(resolve=>{
        signals.push(signal);finish.push(resolve);
    })}));
    const life=new AbortController();
    const closed=stale.map(entry=>assert.rejects(readFor(entry,life.signal),{name:'AbortError'}));
    let starts=0;
    const next={bytes:7,load:async()=>({targets:[{}],read:++starts})};
    const fifth=readEntry(next);
    assert.equal(starts,0);
    life.abort();
    assert.deepEqual(signals.map(s=>s.aborted),[true,true]);
    await Promise.all(closed);
    assert.equal(starts,1);
    assert.equal((await fifth).read,1);
    const reopened=readEntry(stale[0]);
    assert.equal(signals.length,3);
    for(const resolve of finish.slice(0,2))resolve({targets:[{}],name:'已离开'});
    await new Promise(resolve=>setImmediate(resolve));
    assert.equal(readEntry(stale[0]),reopened);
    finish[2]({targets:[{}],name:'新页面'});
    assert.equal((await reopened).name,'新页面');
    evict();
});
test('a card can leave without interrupting another card, a detail tab or a batch read',async()=>{
    evict();
    for(const detail of [true,false]){
        const a=new AbortController(),b=new AbortController();
        let finish,signal,loads=0;
        const entry={bytes:7,load:s=>new Promise(resolve=>{loads++;signal=s;finish=resolve})};
        const left=assert.rejects(readFor(entry,a.signal),{name:'AbortError'});
        const second=assert.rejects(readFor(entry,b.signal),{name:'AbortError'});
        const open=detail?readEntry(entry):undefined;
        a.abort();await left;
        assert.equal(signal.aborted,false);
        b.abort();await second;
        assert.equal(signal.aborted,!detail);
        assert.equal(loads,1);
        const model={targets:[{}]};
        finish(model);
        if(open){
            assert.equal(await open,model);
            assert.equal(await readEntry(entry),model);
        }
        await assert.rejects(readFor(entry,a.signal),{name:'AbortError'});
        assert.equal(loads,1);
    }
    evict();
});
test('LRU retains one default page of small models and bypasses oversized bundles',async()=>{
    evict();
    let count=0;
    const entries=Array.from({length:pageSize+2},(_,i)=>({bytes:i===pageSize+1?70*1024*1024:6,load:async()=>({targets:[{}],n:++count})}));
    for(const e of entries.slice(0,pageSize))await readEntry(e);
    assert.equal((await readEntry(entries[0])).n,1);
    await readEntry(entries[pageSize]);
    assert.equal((await readEntry(entries[1])).n,pageSize+2);
    const large=entries[pageSize+1];
    await readEntry(large);await readEntry(large);
    assert.equal(count,pageSize+4);
    assert.equal((await readEntry(entries[0])).n,1);
    evict();
});

import {zipSync,strToU8} from 'fflate';
function archive(records){
    const input=Object.fromEntries(Object.entries(records).map(([key,content])=>[key,strToU8(content)]));
    return single(new File([zipSync(input)],'合集.ZIP',{lastModified:321}),'库/合集.ZIP');
}

test('a ZIP with multiple models opens a sorted collection and exports one isolated source at a time',async()=>{
    const item=archive({'a/ysm.json':manifest,'a/x':'123','a/models/main.json':'{}','a/models/arm.json':'{}',
        'b/ysm.json':manifest,'b/q':'1234','c.mxc':'123','d.ysm':'123','ignored.zip':'123'});
    const {entries}=await readEntry(item);
    assert.deepEqual(entries.map(e=>e.path),['库/合集.ZIP/a','库/合集.ZIP/b','库/合集.ZIP/c.mxc','库/合集.ZIP/d.ysm']);
    const [first,second]=await Promise.all(entries.slice(0,2).map(readEntry));
    assert.equal(first.source.name,'a');assert.equal(second.source.name,'b');
    assert.deepEqual([...first.source.files.keys()],['ysm.json','x','models/main.json','models/arm.json']);
    assert.deepEqual([...second.source.files.keys()],['ysm.json','q']);
    assert.ok(entries.every(e=>e.modified===321));
});

test('older desktop engines route sealed files inside ZIP to their local importer',async t=>{
    const stream=globalThis.DecompressionStream;
    t.after(()=>{globalThis.DecompressionStream=stream});
    globalThis.DecompressionStream=undefined;
    const requests=[];
    t.mock.method(globalThis,'fetch',async(url,{body})=>{
        requests.push([url,await body.text()]);
        return Response.json({version:1,targets:[{id:'player'}]});
    });
    const source=await readEntry(archive({'./ysm.json':manifest,'readme':'ok'}));
    assert.equal(source.source.name,'合集');
    const header='\ufeffYSGP\n';
    const sealed=await readEntry(archive({'sub/sealed.ysm':header+'local'}));
    assert.equal(sealed.name,'sealed.ysm');assert.equal(sealed.source,undefined);
    const {entries}=await readEntry(archive({'one/abc.ysm':header+'A','two/abc.ysm':header+'B'}));
    assert.equal(entries.length,2);
    assert.equal(requests.length,1);
    assert.deepEqual(entries.map(e=>e.label),['one','two']);
    const group=await readEntry(entries[1]);
    assert.equal(group.entries[0].path,'库/合集.ZIP/two/abc.ysm');
    assert.equal(requests.length,1);
    await readEntry(group.entries[0]);
    // Blob.text() strips the byte-order mark.
    assert.deepEqual(requests,[['/api/normalize','YSGP\nlocal'],['/api/normalize','YSGP\nB']]);
});

test('ZIP rejects ambiguous, escaping or empty layouts before model compilation',async()=>{
    for(const path of ['../side/ysm.json','d/../ysm.json','C:/ysm.json','/ysm.json','..\\ysm.json']){
        await assert.rejects(readEntry(archive({[path]:manifest})),/路径无效/);
    }
    await assert.rejects(readEntry(archive({'a/ysm.json':manifest,'a\\ysm.json':manifest})),/重名/);
    await assert.rejects(readEntry(archive({'inner.zip':'n/a'})),/未找到/);
});
