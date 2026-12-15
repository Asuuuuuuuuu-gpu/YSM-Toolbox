import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomBytes,createHash} from 'node:crypto';
import {modelFormat,maxBytes} from '../src/archive.ts';

globalThis.__TOOLBOX_PLATFORM__='pages';
const {readLegacyArchive}=await import('../src/legacyArchive.ts');
const {writeLegacyArchive}=await import('../src/legacyWriter.ts');
const {openFile}=await import('../src/raw.ts');
const {writeExport}=await import('../src/exportModel.ts');
const manifest=JSON.stringify({metadata:{name:'模型甲'},files:{player:{}}});
const fixture=()=>new Map([
    ['ysm.json',new File([manifest],'ysm.json')],
    ['零字节',new File([],'零字节')],
    ['额外/💠/数据.bin',new File([randomBytes(1923)],'数据.bin')]
]);
for(const version of [1,2]){
    test('standalone v'+version+' output uses no service, keeps every byte, and reopens read-only',async t=>{
        t.mock.method(globalThis,'fetch',()=>assert.fail('No server in Pages'));
        const format='ysm-v'+version,files=fixture(),progress=[];
        await assert.rejects(writeExport({files},{name:'模型.ysm',format,signal:new AbortController().signal}),/仅封装/);
        const pack=async()=>writeExport({files},{name:'模型.ysm',format,sourceOnly:true,signal:new AbortController().signal,
            progress:(n,total)=>progress.push([n,total])});
        const {file}=await pack();
        assert.deepEqual(progress,[[1,3],[2,3],[3,3]]);
        const bytes=Buffer.from(await file.arrayBuffer());
        assert.equal(modelFormat(bytes),format);
        assert.deepEqual(bytes.subarray(8,24),createHash('md5').update(bytes.subarray(24)).digest());
        const reopened=await readLegacyArchive(file);
        assert.equal(reopened.version,version);
        for(const [path,original] of files){
            assert.deepEqual(await reopened.files.get(path).arrayBuffer(),await original.arrayBuffer());
        }
        const bundle=await openFile(file);
        assert.equal(bundle.source,undefined);
        assert.equal(bundle.name,'模型甲');
        assert.notDeepEqual(await (await pack()).file.arrayBuffer(),await file.arrayBuffer());
    });
}

test('duplicate, unsafe, ambiguous source trees and over-limit names never reach a writer',async()=>{
    const write=(files,version=2)=>writeLegacyArchive({files,version});
    for(const path of ['../a','./f','/a','C:/f','a:b','AUX.txt','a.','a /b','A\\b','\x00','YSM.JSON','零字节/a','额外']){
        await assert.rejects(write(fixture().set(path,new File([],'x'))),/路径无效|重名/);
    }
    await assert.rejects(write(fixture().set('字'.repeat(2100),new File([],'x'))),/过长/);
    await assert.rejects(write(fixture().set('large',{size:maxBytes})),/256 MiB/);
    await assert.rejects(write(new Map()),/清单/);
    await assert.rejects(write(fixture(),3),/版本/);
});

test('a cancelled package is not offered for download, including after the last member',async()=>{
    for(const stop of [0,1,3]){
        const control=new AbortController();
        if(!stop)control.abort();
        await assert.rejects(writeLegacyArchive({version:2,files:fixture()},control.signal,
            n=>{if(n===stop)control.abort()}),{name:'AbortError'});
    }
    await assert.rejects(writeExport({files:fixture()},{format:'ysm-v2',name:'foo.ysm',confirmation:'a'.repeat(64),
        signal:new AbortController().signal}),/舍弃/);
    await assert.rejects(writeExport({files:fixture()},{format:'mxc',name:'foo.mxc',
        signal:new AbortController().signal}),/缺少 model/);
    for(const format of ['mxc','ysm-v3']){
        const c=new AbortController();
        await assert.rejects(writeExport({files:fixture()},{format,name:'foo',signal:c.signal,
            progress:n=>{if(n===fixture().size)c.abort()}}),{name:'AbortError'});
    }
});
