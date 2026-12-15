import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,unzipSync} from 'fflate';
import {readPack,packText,packCover} from '../src/modelPack.ts';
import {packFilename,writePack} from '../src/packWriter.ts';
import {single,readEntry,scanLibrary,refreshLibrary,reconcile,pageOf} from '../src/library.ts';
import {refreshedEntries,refreshedModel} from '../src/sources.ts';
import {pixel} from '../tools/preview.mjs';

const signal=new AbortController().signal;
const data=(name='原模型')=>JSON.stringify({metadata:{name},files:{player:{}}});
const manifest='{\n// 包名\n"name":"Pack", "description":"base", "lang":{"zh_cn":{"name":"测试包"},"en_us":{"name":"English"}}}';
const map=files=>new Map(Object.entries(files).map(([path,bytes])=>[path,new File([bytes],path.split('/').at(-1),{lastModified:42})]));
const zip=files=>zipSync(Object.fromEntries(Object.entries(files).map(([path,body])=>[path,Buffer.from(body)])));
const archive=files=>single(new File([zip(files)],'分发.zip'));
const open=files=>readEntry(archive(files));

test('each ordinary directory is one folder, including singletons, while a source is a model',async()=>{
    const files=map({'库/系列/角色/测试/ysm.json':data(),'库/新模型/ysm.json':data(),
        '库/新模型/animations/backup.zip':'backup','库/空白/说明.txt':'not a model','库/旧版/arm.json':'{}','库/旧版/main.json':'{}'});
    const {entries}=await scanLibrary(files,'库',signal);
    assert.equal(entries.length,3);
    const group=entries.find(e=>e.kind==='文件夹');
    assert.equal(group.label,'系列');
    assert.deepEqual(entries.map(e=>e.kind).sort(),['目录','旧版目录','文件夹'].sort());
    const {pack,entries:[sub]}=await readEntry(group);
    assert.equal(pack.name,'系列');
    assert.equal(pack.cover,undefined);
    assert.equal(sub.label,'角色');
    const {entries:[model]}=await readEntry(sub);
    assert.equal(model.path,'库/系列/角色/测试');
    assert.equal((await readEntry(model)).name,'原模型');
    assert.deepEqual((await refreshLibrary(files,'库/系列/角色',signal)).entries.map(e=>e.path),[model.path]);
});

test('localized JSONC, per-field and en_us fallbacks, folder name and invalid cover recovery',async()=>{
    const pack=await readPack(map({'ysm-pack.json':manifest,'ysm-pack.png':pixel}),'目录');
    assert.equal(pack.name,'测试包');
    assert.equal(pack.description,'base');
    assert.deepEqual(packText(pack.manifest,'zh-CN'),{name:'测试包',description:'base'});
    assert.equal(packText(pack.manifest,'ja_jp').name,'English');
    assert.equal(pack.cover.size,pixel.length);
    const bad=await readPack(map({'ysm-pack.json':'{bad','ysm-pack.png':'not png'}),'原目录');
    assert.equal(bad.name,'原目录');
    assert.match(bad.warning,/ysm-pack.json.*PNG/);
    assert.equal(bad.cover,undefined);
    const image=Buffer.from(pixel);image.writeUInt32BE(40000000,16);
    await assert.rejects(packCover(new File([image],'large.png')),/尺寸/);
});

test('both pack markers work alone and preserve a list even for one model in a wrapper',async()=>{
    const a=await open({'包/ysm-pack.png':pixel,'包/甲/ysm.json':data()});
    assert.equal(a.pack.name,'包');
    assert.equal(a.entries[0].path,'分发.zip/包/甲');
    assert.equal((await readEntry(a.entries[0])).name,'原模型');
    const b=await open({'ysm-pack.json':manifest,'甲/ysm.json':data()});
    assert.equal(b.pack.name,'测试包');
    assert.equal(b.entries.length,1);
    assert.equal((await open({'甲/ysm.json':data()})).name,'原模型');
    assert.equal((await open({'甲/ysm.json':data(),'乙/ysm.json':data()})).entries.length,2);
    await assert.rejects(open({'甲.zip':zip({'ysm.json':data()})}),/未找到/);
});

test('raw, 7Z, ZIP, YSM and subfolders stay distinct. Refresh finds nested members without the old tab',async()=>{
    const input=(title='旧',other=true)=>map({'库/外层.zip':zip({'ysm-pack.json':manifest,'甲/ysm.json':data(),
        '甲/animations/animation.zip':'not a model','乙.ysm':'opaque','丙.7z':'opaque','一组/内.zip':zip({
            'A/ysm.json':data(title),...(other?{'B/ysm.json':data()}:{}),
        })})});
    const all=await refreshLibrary(input(),'库/外层.zip',signal);
    assert.deepEqual(all.entries.map(e=>e.kind).sort(),['目录','YSM','7Z','文件夹'].sort());
    const group=await readEntry(all.entries.find(e=>e.children));
    const [child]=group.entries;
    assert.equal(child.path,'库/外层.zip/一组/内.zip');
    const {entries}=await readEntry(child);
    assert.equal(entries[0].container,'库/外层.zip');
    assert.equal((await readEntry(entries[0])).name,'旧');
    const refreshed=await refreshedEntries(input('新',false),child.path,signal);
    assert.equal(refreshed.length,1);
    assert.equal((await refreshedModel(refreshed,entries[0].path,signal)).title,'新');
});

test('unmarked ZIPs of multiple archives are collections, including ordinary subdirectories',async()=>{
    const model=zip({'ysm.json':data()});
    const result=await open({'第一组/甲.zip':model,'乙.zip':model});
    assert.equal(result.pack,undefined);
    assert.deepEqual(result.entries.map(e=>e.label),['第一组','乙.zip']);
    const {entries:[inner]}=await readEntry(result.entries[0]);
    assert.equal((await readEntry(inner)).name,'原模型');
    assert.equal((await readEntry(result.entries[1])).name,'原模型');
});

test('a damaged nested archive does not prevent the healthy models loading. Do not recurse arbitrarily',async()=>{
    const {entries}=await open({'ysm-pack.json':'{}','坏.zip':zip({'../ysm.json':data()}),
        '多层.zip':zip({'ysm-pack.json':'{}','内.zip':zip({'ysm-pack.json':'{}','备份.zip':zip({'ysm.json':data()})})}),
        '正常/ysm.json':data()});
    const by=name=>readEntry(entries.find(e=>e.label===name));
    await assert.rejects(by('坏.zip'),/路径无效/);
    const {entries:[inner]}=await by('多层.zip');
    assert.equal((await readEntry(inner)).entries.length,0);
    assert.equal((await by('正常')).name,'原模型');
});

test('roundtrip pack copies only selected sources and preserves opaque archives and nested folders',async()=>{
    const files=map({'库/同伴/ysm-pack.json':manifest,'库/同伴/ysm-pack.png':pixel,'库/同伴/角色/ysm.json':data('同伴'),
        '库/同伴/备忘.txt':'private','库/甲.ysm':'sealed','库/乙.zip':zip({'ysm.json':data('乙')}),
        '库/不选.7z':'unselected','库/用户备注.txt':'private','库/目录/模型/ysm.json':data('子模型')});
    const {entries}=await scanLibrary(files,'库',signal);
    await readEntry(entries.find(e=>e.kind==='模型包'));
    assert.equal(pageOf(entries,'测试包',1).items[0].path,'库/同伴');
    const meta={name:'作品',description:'demo',lang:{zh_cn:{name:'作品集'}}};
    const out=await writePack(entries.filter(e=>e.kind!=='7Z'),meta,new File([pixel],'cover.png'),signal);
    const packed=unzipSync(new Uint8Array(await out.arrayBuffer()));
    assert.deepEqual(Object.keys(packed).sort(),['ysm-pack.json','ysm-pack.png','甲.ysm','乙.zip','同伴/ysm-pack.json',
        '同伴/ysm-pack.png','同伴/角色/ysm.json','目录/模型/ysm.json'].sort());
    assert.deepEqual(JSON.parse(Buffer.from(packed['ysm-pack.json'])),meta);
    for(const key of ['甲.ysm','乙.zip','同伴/角色/ysm.json'])
        assert.deepEqual(packed[key],new Uint8Array(await files.get('库/'+key).arrayBuffer()));
    const result=await readEntry(single(new File([out],'结果.zip')));
    assert.equal(result.pack.name,'作品集');
    assert.equal(result.entries.length,4);
    assert.equal((await readEntry(result.entries.find(e=>e.children&&e.label==='同伴'))).pack.name,'测试包');
    assert.equal((await readEntry(result.entries.find(e=>e.kind==='ZIP'))).name,'乙');
});

test('changes inside a folder invalidate it and pack writes respect duplicate, filename and cancellation rules',async()=>{
    const gallery=async data=>(await scanLibrary(map({'库/组/角色.ysm':data}),'库',signal)).entries;
    const before=await gallery('old'),after=await gallery('newer');
    assert.equal(reconcile(before,after).updated,1);
    const meta={name:'演示',description:''};
    await assert.rejects(writePack([...before,...before],meta,undefined,signal),/重名/);
    await assert.rejects(writePack([],meta,undefined,signal),/至少/);
    await assert.rejects(writePack(before,meta,undefined,AbortSignal.abort()),{name:'AbortError'});
    assert.equal(packFilename('CON.zip'),'_CON.zip');
    assert.equal(packFilename('A/测试'),'A_测试.zip');
});
