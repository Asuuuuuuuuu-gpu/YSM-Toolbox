import assert from 'node:assert/strict';
import test from 'node:test';
import {modelFormat} from '../src/archive.ts';
import {initialTarget,geometryKey,skinKey,previewAssets} from '../src/modelDefaults.ts';
import {workQueue} from '../src/library.ts';

test('platforms distinguish the local Java service from WebView and picker support',async t=>{
    t.after(()=>{delete globalThis.__TOOLBOX_PLATFORM__});
    for(const platform of ['local','pages','android','win32']){
        globalThis.__TOOLBOX_PLATFORM__=platform;
        const p=await import('../src/platform.ts?'+platform);
        const local=platform==='local';
        assert.equal(p.platform,platform);
        assert.equal(p.standalone,!local);
        assert.equal(p.hasModelService,local);
        assert.equal(p.canExport,local);
        assert.equal(p.hasJolt,local);
        assert.equal(p.modelAccept.includes('.mxc'),local);
        assert.equal(p.canPickFolder,platform!=='android');
        assert.equal(p.multiSelect,platform!=='android');
        assert.equal(p.desktopLink,platform==='pages'?'../':undefined);
        assert.equal(p.edition,local?'':platform==='win32'?'32位兼容版':'轻量版');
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
