import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {compare,readHeader,compareHeaders,comparePreviews} from '../tools/compare-v3.mjs';

const field=createHash('sha256').update('asset').digest('hex');
const header=(id='c'.repeat(32))=>Buffer.concat([
    Buffer.from('\ufeffYSGP\r\n<hash> '+id+'\r\n---- [ Source SHA-256 ] ----\r\n    <model-main> '+field+'\r\n    <texture> 同名 '+field+'\r\n---- [ Codec Version ] ----\r\n<format> 32\r\n<crypto> 3\r\n'),
    Buffer.from([0,3,0,0,0,0x81,0x42])
]);
test('v3 comparison distinguishes identical source assets from identical folder identifiers',()=>{
    const data=readHeader(header());
    assert.equal(data.format,32);
    assert.equal(data.assets.length,2);
    const src=new Map([['字.png',Buffer.from('asset')],['a.json',Buffer.from('source')]]);
    const result=compare(src,data);
    assert.equal(result.match,false);
    assert.equal(result.matched,2);
    assert.deepEqual(result.missing,[]);
    const again=compare(new Map([...src].reverse()),readHeader(header(result.folderId)));
    assert.equal(again.match,true);
    src.delete('字.png');
    assert.deepEqual(compare(src,data).missing,['<model-main>','<texture> 同名']);
});
test('v3 comparison rejects MXC, damaged headers and unknown crypto versions',()=>{
    assert.throws(()=>readHeader(Buffer.from('\ufeffYSGP2\n\n')));
    assert.throws(()=>readHeader(header().subarray(0,80)));
    const data=header();
    data[data.indexOf(0)+1]=4;
    assert.throws(()=>readHeader(data));
});

test('reference normalizes UTF-8 source paths, excludes _debug and counts duplicate asset references',()=>{
    const base=readHeader(header());
    const asset=Buffer.from('asset');
    const forward=compare(new Map([['字/a.png',asset]]),base);
    const windows=compare(new Map([['.\\字\\a.png',asset],['_debug/a',Buffer.from('test')]]),base);
    assert.deepEqual(forward,windows);
    const copy={...base,headerId:'d'.repeat(32),assets:[...base.assets].reverse()};
    assert.deepEqual(compareHeaders(base,copy),{sameVersion:true,sameModelId:false,sameResourceRoles:true,sameResources:true,originalOnly:[],candidateOnly:[]});
    copy.assets.pop();
    assert.equal(compareHeaders(base,copy).sameResources,false);
    assert.equal(compareHeaders(base,copy).originalOnly.length,1);
    assert.equal(compareHeaders(base,{...base,assets:[]}).sameResources,null);
});
test('preview comparison detects differences even with identical target, bone and animation counts',()=>{
    const data={name:'模型',targets:[{id:'player',geometry:{main:[{name:'body',pivot:[0,0,0]}]},animations:{idle:{duration:1}}}]};
    const other=structuredClone(data);
    assert.equal(comparePreviews(data,other).samePreview,true);
    other.targets[0].geometry.main[0].pivot[1]=1;
    other.targets[0].animations.idle.duration=2;
    other.wheel={};
    assert.deepEqual(comparePreviews(data,other).differences,['wheel','player.geometry','player.animations']);
    const bad=Buffer.from(header());
    bad[bad.indexOf('<crypto> 3')+9]=52;
    assert.throws(()=>readHeader(bad));
});
test('minor numerical variance stays visible while structural, function-order or larger deviations remain flagged',()=>{
    const a={targets:[{id:'a',geometry:[1],controllers:{b:{}}}],functions:{F:'v.a=1',Bar:'v.a=2'},originVersion:'2.7.0'};
    const b={targets:[{id:'a',geometry:[1.0000002],controllers:{b:{}}}],functions:{f:'v.a=1',bar:'v.a=2'},originVersion:'3.0.0'};
    const result=comparePreviews(a,b);
    assert.equal(result.samePreview,false);
    assert.deepEqual(result.remaining,['originVersion']);
    assert.equal(result.numericOnly['a.geometry'].count,1);
    assert.equal(result.functionNameCaseOnly,true);
    b.functions={bar:'v.a=2',f:'v.a=1'};
    b.targets[0].geometry[0]=2;
    assert.deepEqual(comparePreviews(a,b).remaining,['functions','originVersion','a.geometry']);
});
test('v3 asset comparison detects wrong assignments even when the hash list matches',()=>{
    const game=readHeader(header());
    const local=structuredClone(game);
    local.assets[0].role='<model-arm>';
    const result=compareHeaders(game,local);
    assert.equal(result.sameResources,true);
    assert.equal(result.sameResourceRoles,false);
});
