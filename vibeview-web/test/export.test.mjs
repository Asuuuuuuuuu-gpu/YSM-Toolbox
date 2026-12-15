import assert from 'node:assert/strict';
import test from 'node:test';
import {strToU8,zipSync,unzipSync} from 'fflate';
import {openFile,readFiles} from '../src/raw.ts';
import {downloadName,packageSource,exportModel} from '../src/exportModel.ts';

test('nested ZIP exports only the selected model tree and keeps extra resources intact',async()=>{
    const skin=new Uint8Array([17,0,255,10]);
    const files={
        'sibling/notes.txt':strToU8('outside'),
        '包/测试/ysm.json':strToU8(JSON.stringify({files:{player:{}}})),
        '包/测试/资源/图片.png':skin,
        '包/测试/empty':new Uint8Array(),
    };
    const {source}=await openFile(new File([zipSync(files)],'archive.zip'));
    assert.equal(source.name,'测试');
    const progress=[];
    const body=await packageSource(source,new Blob([skin]),new AbortController().signal,(n,total)=>progress.push([n,total]));
    const data=unzipSync(new Uint8Array(await body.arrayBuffer()));
    assert.deepEqual(Object.keys(data),['model/ysm.json','model/资源/图片.png','model/empty','preview.png']);
    assert.deepEqual(data['model/资源/图片.png'],skin);
    assert.deepEqual(progress,[[1,3],[2,3],[3,3]]);
});

test('cancellation and invalid source paths stop packaging',async()=>{
    const abort=new AbortController();
    const files=new Map([['ysm.json',new Blob(['{}'])],['another',new Blob(['data'])]]);
    await assert.rejects(packageSource({files},undefined,abort.signal,()=>abort.abort()),{name:'AbortError'});
    files.set('../outside',new Blob());
    await assert.rejects(packageSource({files},undefined,new AbortController().signal,()=>{}),/路径无效/);
});

test('the two source bundle versions share .ysm and preserve Unicode filenames',()=>{
    assert.equal(downloadName('示例模型.mxc','ysm-v1'),'示例模型.ysm');
    assert.equal(downloadName('示例模型','ysm-v2'),'示例模型.ysm');
    assert.equal(downloadName('CON.ysm','mxc'),'_CON.mxc');
    assert.equal(downloadName(' .ysm ','mxc'),'');
});

test('v3 downloads distinguish the summary terminator and version from MXC and truncated data',async t=>{
    assert.equal(downloadName('示例模型.mxc','ysm-v3'),'示例模型.ysm');
    const prefix=strToU8('\uFEFFYSGP\n<format> 32\n');
    let response;
    t.mock.method(globalThis,'fetch',async url=>{
        assert.equal(url,'/api/export/ysm-v3');
        return new Response(response);
    });
    const send=()=>exportModel(new Blob(),'ysm-v3',new AbortController().signal);
    response=new Blob([prefix,new Uint8Array([0,3,0,0,0]),new Uint8Array(80)]);
    assert.equal((await send()).file.size,response.size);
    const historical=strToU8('\uFEFFYSGP\r\n\r\n<format> 32\r\n');
    response=new Blob([historical,new Uint8Array([0,3,0,0,0]),new Uint8Array(80)]);
    assert.equal((await send()).file.size,response.size);
    for(const invalid of [
        new Blob([strToU8('\uFEFFYSGP\rX'),new Uint8Array([0,3,0,0,0]),new Uint8Array(80)]),
        new Blob([strToU8('\uFEFFYSGP2\n\n')]),
        new Blob([prefix,new Uint8Array([0,3,0,0,0])]),
        new Blob([prefix,new Uint8Array([0,2,0,0,0]),new Uint8Array(80)]),
        new Blob([prefix]),
    ]){
        response=invalid;
        await assert.rejects(send(),/文件头无效|版本无效/);
    }
});

test('pre-manifest folders and ZIPs share the offline reader and keep the original source paths',async t=>{
    const reader=globalThis.FileReader;
    globalThis.FileReader=class {readAsDataURL(blob){this.result='data:'+blob.name;this.onload()}};
    t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader});
    const geometry=strToU8('{"minecraft:geometry":[{"bones":[{"name":"root"}]}]}');
    const animation=strToU8('{"animations":{"idle":{"loop":true}}}');
    const info='{"name":"旧版","authors":["作者"],"extra_animation_names":["挥手","点头"]}';
    const files={
        'readme.txt':strToU8('outside'),
        '包/旧模型/main.json':geometry,'包/旧模型/arm.json':geometry,
        '包/旧模型/info.json':strToU8(info),'包/旧模型/extra.animation.json':animation,
        '包/旧模型/main.animation.json':animation,'包/旧模型/tac.animation.json':animation,
        '包/旧模型/other.animation.json':strToU8('skipped'),
        '包/旧模型/b.png':strToU8('b'),'包/旧模型/other/a.png':strToU8('skipped'),'包/旧模型/A.PNG':strToU8('a'),
        '包/旧模型/arrow.json':geometry,'包/旧模型/arrow.png':strToU8('arrow'),'包/旧模型/arrow.animation.json':animation,
    };
    const parse=t.mock.method(globalThis,'fetch',async()=>assert.fail('unexpected service request'));
    const folder=new Map(Object.entries(files).map(([name,data])=>[name,new File([data],name)]));
    for(const model of [await readFiles(folder),await openFile(new File([zipSync(files)],'old.zip'))]){
        assert.equal(model.name,'旧版');
        assert.deepEqual(model.authors,['作者']);
        assert.deepEqual(model.wheel.entries,[{key:'extra0',text:'挥手'},{key:'extra1',text:'点头'}]);
        const [player,arrow]=model.targets;
        assert.deepEqual(Object.keys(player.geometry),['main','arm']);
        assert.deepEqual(Object.keys(player.textures),['A','b']);
        assert.equal(model.defaultTexture,'A');
        assert.deepEqual(Object.keys(player.animations),['main/idle','extra/idle','tac/idle']);
        assert.deepEqual(Object.keys(arrow.animations),['main/idle']);
        assert.deepEqual(Object.keys(arrow.textures),['default']);
        assert.equal(model.source.name,'旧模型');
        assert.deepEqual([...model.source.files.keys()].sort(),Object.keys(files).slice(1).map(k=>k.slice('包/旧模型/'.length)).sort());
        assert.equal(await model.source.files.get('info.json').text(),info);
    }
    assert.equal(parse.mock.callCount(),0);
});

test('partial or ambiguous model roots are rejected before packing',async()=>{
    const layout=(...names)=>new Map(names.map(name=>[name,new File(['{}'],name)]));
    await assert.rejects(readFiles(layout('foo/main.json','bar/arm.json')),/arm.json/);
    await assert.rejects(readFiles(layout('a/ysm.json','b/model/ysm.json')),/一个模型/);
    await assert.rejects(readFiles(layout('a/ysm.json','b/main.json','b/arm.json')),/一个模型/);
    await assert.rejects(readFiles(layout('a/main.json','a/arm.json','b/main.json','b/arm.json')),/一个模型/);
    await assert.rejects(readFiles(layout('main.json','arm.json','arrow.png')),/arrow\.json/);
    await assert.rejects(readFiles(layout('main.json','arm.json','arrow.json')),/arrow\.png/);
});

test('a root-level ZIP without a model name uses its filename for preview and download',async()=>{
    const archive=new File([zipSync({'ysm.json':strToU8('{"files":{"player":{}}}')})],'empty.zip');
    const model=await openFile(archive);
    assert.equal(model.name,'empty');
    assert.equal(downloadName(model.source.name,'ysm-v2'),'empty.ysm');
});
