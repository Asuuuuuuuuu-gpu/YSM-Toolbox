import test from 'node:test';
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {assertName,manifestEntries} from '../../desktop/package.mjs';
import {packageDir,packageNames,tag} from '../../tools/packages.mjs';
import {inside,releases,root} from '../../tools/project.mjs';
import {checkWebContent,licenseFiles,notices} from '../../tools/web.mjs';

test('preview and release names cannot overlap or contradict a Windows architecture',()=>{
    const names=new Set();
    for(const preview of [true,false]){
        const {windows,assets,apk}=packageNames(preview);
        assert.equal(assets.length,5);
        assert(assets.includes(apk));
        assert.deepEqual(windows.map(([arch])=>arch),['x64','arm64']);
        assert.throws(()=>assertName('Toolbox','x86'));
        for(const [arch,name] of windows){
            assertName(name,arch);
            assert(assets.includes(name+'.zip') && assets.includes(name+'-Setup.exe'));
            assert.throws(()=>assertName(name,arch==='x64'?'arm64':'x64'));
        }
        for(const name of assets){
            assert.equal(name.includes('Preview'),preview);
            names.add(name);
        }
    }
    assert.equal(names.size,10);
    assert.equal(packageDir(tag),join(releases,tag));
    for(const bad of ['../outside','..','C:\\dir','batch.','one/two'])assert.throws(()=>packageDir(bad));
    assert(!inside(releases,releases+'-other'));
    assert(!inside(releases,releases));
    assert(inside(releases,packageDir(tag)));
});

test('installer manifest rejects duplicate paths, user art, unsafe names and incomplete full builds',()=>{
    const line=name=>'a'.repeat(64)+'  '+name+'\r\n';
    const lite=line('YSMToolbox.exe')+line('web/index.html');
    const full=lite+line('lib/vibeview-core.jar')+line('native/ysm.dll')+line('runtime/bin/java.exe');
    assert.throws(()=>manifestEntries(full,'x86'),/架构/);
    assert.equal(manifestEntries(full+line('web/portraits/使用说明.txt'),'arm64').size,6);
    assert.throws(()=>manifestEntries(lite,'x64'),/清单缺少/);
    for(const path of ['web/INDEX.html','web/portraits/me.png','../x','/x','a/../b','a\\b','NUL.txt','x/COM1',
        'x ','bad.','web//other','D:/x','${file}','Uninstall.exe','SHA256SUMS.txt'])
        assert.throws(()=>manifestEntries(full+line(path),'x64'),/清单路径|个人立绘/,path);
});

test('every output includes the shared reader and application licenses',()=>{
    const keys=licenseFiles().map(([name])=>name);
    const bundled=notices();
    assert(keys.includes('@noble/hashes'));
    for(const key of ['JoltPhysics','YesSteveModel','YesSteveModel-Native','JOML','Emscripten','TeaVM',
        'CityHash','Zstandard','libogg','libopus','libopus-NOTICE','libvorbis','SpeexDSP','Abseil'])
        assert(keys.includes(key),key);
    for(const name of keys)assert(bundled.includes(name+'\n\n'));
    assert.match(bundled,/Apache License/);
});

test('packaged assets reject local paths and private keys without leaking them in errors',()=>{
    for(const value of [
        'C:/Users/example/src/unused.cc',
        'C:\\Users\\example\\file',
        JSON.stringify('C:\\Users\\example\\file'),
        '/home/example/project/entry',
        '/Users/example/project/entry',
        root+'/formats/build/codec.cpp',
        'X:\\workspace\\.build-tools\\deps\\input',
        '-----BEGIN '+'RSA PRIVATE KEY-----'
    ])assert.throws(()=>checkWebContent('assets/check.js',value),{message:'文件含本机路径或密钥标记 assets/check.js'});
    checkWebContent('index.html','<a href="https://example.org/users/test/profile">Test</a>');
    checkWebContent('assets/check.js','const location="./assets/icon.svg"');
});
