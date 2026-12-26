import test from 'node:test';
import assert from 'node:assert/strict';
import {androidVersionCode} from '../../android/version.mjs';
import {version,baseVersion,revision,web,text} from '../../tools/project.mjs';
import {join} from 'node:path';

test('one base version drives the web package, lockfile and Windows version tuple',()=>{
    const lock=JSON.parse(text(join(web,'package-lock.json')));
    assert.equal(lock.version,baseVersion);
    assert.equal(lock.packages[''].version,baseVersion);
    if(!revision)assert.equal(version,baseVersion);
    assert.equal(androidVersionCode('0.2.0'),200500);
    assert.equal(androidVersionCode('0.2.1'),201500);
    assert.equal(androidVersionCode('0.2.2'),202500);
    assert(androidVersionCode(version)>201500,'must exceed the 0.2.1 release');
    assert(text(join(web,'../desktop/使用说明.txt')).startsWith('YSM工具箱 v'+version+' · Windows x64'));
});

test('Android preview codes advance across legacy revisions and subsequent patches',()=>{
    const versions=['0.1.8','0.1.9r2','0.1.9rc3','0.1.10rc1','0.1.10rc499','0.1.10','0.1.10r1',
        '0.1.10r499','0.1.11','0.1.12','0.2.0rc1','0.2.0rc2','0.2.0','0.2.0r1','0.2.1rc1','0.2.1','0.2.1r1',
        '0.2.2rc1','0.2.2','0.2.2r1','1.0.0'];
    const codes=versions.map(v=>androidVersionCode(v));
    assert.deepEqual(codes.slice(0,3),[1008,1011,1012]);
    assert(codes.every((n,i)=>!i||n>codes[i-1]));
    assert.equal(androidVersionCode('0.1.9'),1009);
    assert(androidVersionCode('0.2.0')>androidVersionCode('0.1.9'));
});
test('batch code overrides and automatic fields cannot overflow into another version',()=>{
    assert.equal(androidVersionCode('0.1.9rc3','1013'),1013);
    for(const code of ['0','-1','3.1','1e4','','2147483648'])assert.throws(()=>androidVersionCode('0.2.0',code));
    for(const version of ['1.1.1rc0','1.1.1r500','1.2.100','1.100.0','215.0.0','bad'])
        assert.throws(()=>androidVersionCode(version));
});
