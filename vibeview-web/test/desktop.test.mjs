import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultSettings,savePreferences,loadPreferences,modelPath,preferences,replacePreset} from '../src/desktop.ts';
import {modelLocation} from '../src/modelLocation.ts';

test('folder actions only reveal physical paths within the selected source',()=>{
    const root={folder:true,name:'模型库'};
    const dir={path:'模型库/分组/模型',kind:'目录'};
    assert.deepEqual(modelLocation(root,dir),{path:dir.path,relative:'分组/模型',folders:['分组','模型']});
    assert.equal(modelLocation(root,{path:root.name,kind:'旧版目录'}).relative,'');
    const zip='模型库/分组/合集.zip';
    const nested=modelLocation(root,{path:zip+'/包/包.7z/模型',kind:'目录',container:zip});
    assert.deepEqual(nested,{path:zip,relative:'分组/合集.zip',folders:['分组']});
    assert.deepEqual(modelLocation({folder:false,name:'模型.mxc'},{kind:'MXC',path:'模型.mxc'}).folders,[]);
    for(const path of ['别的目录/模型','模型库/../模型','模型库/目录\\文件','模型库//模型'])
        assert.throws(()=>modelLocation(root,{...dir,path}));
    assert.equal(preferences({}).vanillaLighting,false);
    assert.equal(preferences({vanillaLighting:true}).vanillaLighting,true);
    assert.equal(preferences({vanillaLighting:'false'}).vanillaLighting,false);
});
import {scanGrant,materialize} from '../src/nativeFile.ts';
import {unzipSync,zipSync} from 'fflate';
import {archive,member} from './archive-fixture.mjs';
import {single,indexFolder,readEntry,evict} from '../src/library.ts';
import {packageSource} from '../src/exportModel.ts';
import {openFile} from '../src/raw.ts';
import {readLegacyArchive} from '../src/legacyArchive.ts';

const grant={id:'test',path:'D:\\模型',name:'模型',type:'choose.folder'};
for(const v of [1,2]){
    test('desktop v'+v+' shares modern packages, sound banks and physics through every entry point',async t=>{
        const manifest={metadata:{name:'模型'},files:{player:{model:'model.json',animation:'a.json',physics:'physics.json'}}};
        const data=archive(v,member(v,'ysm.json',JSON.stringify(manifest)),
            member(v,'model.json',JSON.stringify({'minecraft:geometry':[{bones:[{name:'root'}]}]})),
            member(v,'a.json',JSON.stringify({animations:{idle:{bones:{Z:{position:1},A:{rotation:2}}}}})),
            member(v,'physics.json','{"chains":[{}],"colliders":[]}'),member(v,'sounds/提示.ogg','OggS'));
        const requests=[];
        t.mock.method(globalThis,'fetch',async path=>{
            requests.push(path);
            if(path.endsWith('scan'))return new Response(JSON.stringify(['a.ysm',data.length,123]));
            if(path.endsWith('read'))return new Response(data);
            throw Error('Unexpected service request '+path);
        });
        const {signal}=new AbortController();
        const {files}=await scanGrant(grant,signal,()=>{});
        const direct=new File([data],'a.ysm');
        const nested=new File([zipSync({'sub/a.ysm':data})],'one.zip');
        for(const entry of [single(direct),...indexFolder(files),single(nested)]){
            const result=await readEntry(entry);
            assert.equal(result.format,'YSM v'+v);
            assert.equal(result.name,'模型');
            assert(!('source' in result));
            const [player]=result.targets;
            assert.equal(player.originVersion,'3.0.0');
            assert.deepEqual(Object.keys(player.animations['main/idle'].bones),['A','Z']);
            assert.equal(player.physics.chains,1);
            assert.equal(result.audio.count,1);
            assert.equal(await (await result.audio.load(signal))['提示'].text(),'OggS');
            evict([entry]);
        }
        assert.deepEqual(requests,['/api/desktop/scan','/api/desktop/read']);
    });

    test('desktop v'+v+' validates pre-manifest trees and opens them offline and read-only',async t=>{
        const requests=t.mock.method(globalThis,'fetch',async()=>assert.fail('unexpected service request'));
        const geometry='{"minecraft:geometry":[{"bones":[{"name":"root"}]}]}';
        const old=[member(v,'main.json',geometry),member(v,'arm.json',geometry),member(v,'info.json','{"name":"旧模型"}')];
        const modern=member(v,'ysm.json','{}');
        const open=bytes=>openFile(new File([bytes],'file.ysm'));
        const corrupt=archive(v,...old);
        corrupt[8]^=1;
        for(const data of [corrupt,archive(v,...old,modern),archive(v,...old,old[1]),
            archive(v,...old,member(v,'../escape','')),archive(v,modern),Buffer.from('bad')])
            await assert.rejects(open(data));
        const result=await open(archive(v,...old));
        assert(!('source' in result));
        assert.equal(result.name,'旧模型');
        assert.equal(result.targets[0].geometry.arm[0].name,'root');
        assert.equal(result.format,'YSM v'+v);
        assert.equal(requests.mock.callCount(),0);
    });
}

test('closing a tab aborts an active decoder without canceling its replacement',async()=>{
    const signals=[];
    const item={bytes:1,load:signal=>new Promise((resolve,reject)=>{
        signals.push(signal);
        if(signals.length>1)resolve({targets:[{}]});
        signal.addEventListener('abort',()=>reject(signal.reason),{once:true});
    })};
    const canceled=assert.rejects(readEntry(item),{name:'AbortError'});
    evict([item]);
    const fresh=readEntry(item);
    await canceled;
    assert.equal(await fresh,await readEntry(item));
    assert.deepEqual(signals.map(s=>s.aborted),[true,false]);
    evict();
});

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
    const {files}=await scanGrant(grant,new AbortController().signal,()=>{});
    for(const read of [openFile,readLegacyArchive])await assert.rejects(read(files.get('模型/huge.ysm')),/256 MiB/);
    await assert.rejects(readLegacyArchive(await materialize(files.get('模型/sample.ysm'))),/MXC/);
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
    const {files,warnings}=await scanGrant(grant,new AbortController().signal,()=>{});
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
    await assert.rejects(scanGrant(grant,c.signal,()=>{}),{name:'AbortError'});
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
