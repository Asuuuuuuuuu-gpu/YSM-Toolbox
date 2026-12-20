import assert from 'node:assert/strict';
import test from 'node:test';
import {modelFormat} from '../src/archive.ts';
import {initialTarget,geometryKey,skinKey,previewAssets} from '../src/modelDefaults.ts';
import {workQueue} from '../src/library.ts';

test('platforms distinguish the local Java service from WebView and picker support',async t=>{
    t.after(()=>{delete globalThis.__TOOLBOX_PLATFORM__});
    for(const platform of ['local','pages','android']){
        globalThis.__TOOLBOX_PLATFORM__=platform;
        const p=await import('../src/platform.ts?'+platform);
        const local=platform==='local';
        assert.equal(p.platform,platform);
        assert.equal(p.standalone,!local);
        assert.equal(p.hasModelService,local);
        assert.equal(p.canExport,true);
        assert.equal(p.canWriteLegacy(),true);
        assert.equal(p.hasJolt,local);
        assert.equal(p.modelAccept.includes('.mxc'),true);
        assert.equal(p.canCompile,true);
        assert.equal(p.sharedFormats,!local); // local development without the generated modules
        assert.equal(p.useDocumentTree,platform==='android');
        assert.match(p.supportedModels,/文件夹|目录/);
        assert.equal(p.desktopLink,platform==='pages'?'../':undefined);
        assert.equal(p.edition,local?'':platform==='pages'?'网页版':'安卓版');
    }
});

test('standalone web mounts link back to downloads, never to a sibling site',async t=>{
    const location=globalThis.location;
    t.after(()=>{
        if(location===undefined)delete globalThis.location;
        else globalThis.location=location;
        delete globalThis.__TOOLBOX_PLATFORM__;
    });
    globalThis.__TOOLBOX_PLATFORM__='pages';
    for(const path of ['/YSM-Toolbox/viewer/','/YSM-Toolbox/viewer/index.html','/tools/','/']){
        globalThis.location=new URL(path+'?v=1#start','https://example.org');
        const p=await import('../src/platform.ts?mount='+encodeURIComponent(path));
        assert.equal(p.desktopLink,path.includes('/viewer/')?'../':'https://asuuuuuuuuu-gpu.github.io/YSM-Toolbox/#downloads');
    }
});

test('shipping builds use exactly the same decoder and compiler in every host',async t=>{
    const previous=globalThis.Worker;
    globalThis.Worker??=(await import('node:worker_threads')).Worker;
    t.after(()=>{
        if(previous===undefined)delete globalThis.Worker;
        delete globalThis.__TOOLBOX_PLATFORM__;
        delete globalThis.__TOOLBOX_FORMATS__;
        delete globalThis.__TOOLBOX_JOLT__;
    });
    globalThis.__TOOLBOX_FORMATS__=globalThis.__TOOLBOX_JOLT__=true;
    for(const platform of ['local','pages','android']){
        globalThis.__TOOLBOX_PLATFORM__=platform;
        const p=await import('../src/platform.ts?shared='+platform);
        assert.equal(p.sharedFormats,true);
        assert.equal(p.portableJolt,true);
    }
});

test('model header recognition handles subarrays, both legacy versions and BOM summaries',()=>{
    for(const [marker,expected] of [
        ['YSGP\0\0\0\x01','ysm-v1'],['YSGP\0\0\0\x02','ysm-v2'],
        ['\ufeffYSGP\r\n','ysm-v3'],['\ufeffYSGP2.0','ysm-v3'],['\ufeffYSGP2\n\n','mxc'],
        ['YSGP\0\0\0\x03',undefined],['YSGP',undefined],['\ufeffYSG',undefined]
    ])assert.equal(modelFormat(Buffer.from('offset'+marker).subarray(6)),expected);
});

test('cards, thumbnails and viewer select the same geometry and texture',()=>{
    const extra={id:'vehicle',geometry:{body:[1]},textures:{}};
    const player={id:'player',geometry:{arm:[2],main:[3]},textures:{other:'a',skin:'b'}};
    assert.equal(initialTarget({targets:[extra,player]}),player);
    assert.equal(initialTarget({targets:[extra]}),extra);
    assert.equal(geometryKey(player),'main');
    assert.equal(skinKey(player,'skin'),'skin');
    assert.deepEqual(previewAssets(player,'skin'),{bones:[3],texture:'b'});
    assert.deepEqual(previewAssets(player,'constructor'),{bones:[3],texture:'a'});
    assert.deepEqual(previewAssets(extra,'skin'),{bones:[1],texture:''});
});

test('a slow gallery card never blocks the next available preview slot',async()=>{
    const run=workQueue(),order=[];
    let unblock;
    const first=run(()=>new Promise(resolve=>{unblock=resolve}));
    try{
        const more=[2,3,4].map(i=>run(async()=>order.push(i)));
        await Promise.all(more);
        assert.deepEqual(order,[2,3,4]);
    }finally{unblock();await first}
});

test('off-page waiting jobs cancel before either slot opens and do not consume future slots',async()=>{
    const run=workQueue(),started=[],finish=[];
    const jobs=[0,1].map(i=>run(()=>new Promise(resolve=>{started.push(i);finish.push(resolve)})));
    const stale=new AbortController();
    const abandoned=[2,3,4].map(i=>assert.rejects(run(async()=>started.push(i),stale.signal),{name:'AbortError'}));
    const current=run(async()=>started.push(5));
    stale.abort();
    await new Promise(resolve=>setImmediate(resolve));
    assert.deepEqual(started,[0,1]);
    await Promise.race([Promise.all(abandoned),new Promise((_,reject)=>setImmediate(()=>reject(Error('waiting on an occupied slot'))))]);
    finish[0]();
    await current;
    assert.deepEqual(started,[0,1,5]);
    finish[1]();
    await Promise.all(jobs);
});
