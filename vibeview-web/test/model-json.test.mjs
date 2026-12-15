import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {modelJson} from '../src/modelJson.ts';
import {readFiles,openFile} from '../src/raw.ts';
import {readEntry,single} from '../src/library.ts';
import {unpack} from '../src/unpack.ts';
import {writeLegacyArchive} from '../src/legacyWriter.ts';

test('model comments retain line offsets, strings, escaped quotes and embedded Molang',()=>{
    const fields={homepage:'https://example.org/a//b',note:'" // /* # */ \\',path:'a\\b\\',
        script:"v.x = 1; // embedded script",name:'/*中文*/'};
    const body=JSON.stringify(fields);
    const text='// header\r\n{/* one\r\ntwo */'+body.slice(1,-1)+'//end\r} // eof';
    const {source,data}=modelJson(text,'ysm.json');
    assert.deepEqual(data,fields);
    assert.equal(source.length,text.length);
    assert.deepEqual(source.match(/[\r\n]/g),text.match(/[\r\n]/g));
    assert.equal(source.indexOf('homepage'),text.indexOf('homepage'));
    assert.equal(modelJson(body,'model.json').source,body);
});

test('invalid JSON and unterminated comments still fail with the offending filename',()=>{
    for(const text of ['{"n":1/**/2}','{"n":1, // missing\n}', '{"url":"https://broken}', '{} /* unfinished']){
        assert.throws(()=>modelJson(text,'broken.json'),{name:'SyntaxError',message:/broken\.json/});
    }
});

test('duplicate wheel keys warn without changing the file or merging unrelated objects',async()=>{
    const text=String.raw`{
        "metadata":{"authors":[{"name":"a"},{"name":"b"}],"name":"{\"quoted\"}"},
        "properties":{"extra_animation":{"extra7":"first", /* repeated */ "extra\u0037":"#button"}},
        "files":{"player":{}}
    }`;
    const model=await readFiles(new Map([['ysm.json',new File([text],'ysm.json')]]));
    assert.deepEqual(model.wheel.entries,[{key:'extra7',text:'#button'}]);
    assert.equal(model.warnings.length,1);
    assert.match(model.warnings[0],/ysm\.json.*「extra7」.*最后/);
    assert.equal(await model.source.files.get('ysm.json').text(),text);
});

test('source folders and sealed v1/v2 retain original commented JSON bytes',async()=>{
    const json='{\n "files": { // model\n "player": {"animation":"a.json","physics":"p.json"} }}';
    const files=new Map([
        ['ysm.json',new File([json],'ysm.json')],
        ['a.json',new File(['{"animations":{"idle":{/*loop*/"loop":true}}}'],'a.json')],
        ['p.json',new File(['{/*physics*/"chains":[]}'],'p.json')]
    ]);
    const folder=await readFiles(files,'sample');
    assert.equal(await folder.source.files.get('ysm.json').text(),json);
    for(const version of [1,2]){
        const file=await writeLegacyArchive({version,files});
        assert.equal(await (await unpack(file)).files.get('ysm.json').text(),json);
        const bundle=await openFile(file);
        assert(!('source' in bundle));
        assert.equal(bundle.targets[0].animations['main/idle'].loop,true);
        assert.deepEqual(JSON.parse(bundle.targets[0].physics.json),{chains:[]});
    }
});

// Substitute same-length ASCII placeholders in the local and central headers.
// The resulting names intentionally lack the UTF-8 flag, as in older Windows ZIPs.
function unmarkedZip(entries,replacements){
    const bytes=Buffer.from(zipSync(Object.fromEntries(Object.entries(entries).map(([k,v])=>[k,strToU8(v)]))));
    for(const [token,raw] of Object.entries(replacements)){
        assert.equal(token.length,raw.length);
        let count=0;
        for(let i=bytes.indexOf(token);i>=0;i=bytes.indexOf(token,i+raw.length)){
            bytes.set(raw,i);
            count++;
        }
        assert(count>0 && count%2===0);
    }
    return new File([bytes],'models.zip');
}

test('multi-model ZIPs decode GBK paths including 0x5c trail bytes and prefer valid unflagged UTF-8',async t=>{
    const reader=globalThis.FileReader;
    globalThis.FileReader=class {readAsDataURL(blob){this.result='data:'+blob.name;this.onload()}};
    t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader});
    const manifest='{"files":{// URL follows\n"player":{"texture":["skins/贴图.png"]}}}';
    const file=unmarkedZip({
        'GBK1/ysm.json':manifest,'GBK1/skins/GBK2.png':'texture','GBK1/XY.txt':'other',
        'UTF888/ysm.json':manifest,'UTF888/skins/TEX888.png':'texture'
    },{GBK1:Buffer.from('b2e2cad4','hex'),GBK2:Buffer.from('ccf9cdbc','hex'),
        XY:Buffer.from([0x81,0x5c]),UTF888:Buffer.from('模型'),TEX888:Buffer.from('贴图')});
    const {entries}=await readEntry(single(file));
    assert.deepEqual(entries.map(e=>e.label).sort(),['测试','模型'].sort());
    for(const entry of entries){
        const result=await readEntry(entry);
        assert.equal(result.defaultTexture,'贴图');
        assert.equal(result.targets[0].textures['贴图'],'data:贴图.png');
        assert.equal(result.source.files.has('乗.txt'),entry.label==='测试');
    }
});

test('path validation and duplicate detection run after filename decoding',async()=>{
    const names={GBK1:Buffer.from('b2e2cad4','hex')};
    await assert.rejects(unpack(unmarkedZip({'GBK1/ysm.json':'{}','测试/ysm.json':'{}'},names)),/重名/);
    await assert.rejects(unpack(unmarkedZip({'GBK1/../ysm.json':'{}'},names)),/路径无效/);
});
