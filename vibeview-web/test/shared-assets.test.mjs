import test from 'node:test';
import assert from 'node:assert/strict';
import {sharedAssets} from '../../desktop/shared-assets.mjs';

const runtime='ysm-compiler-live.js',writer='ysm-compiler-file.js';
const load=name=>'import("./'+name+'")';
function files(split=true){
    const values={
        'physicsWorker-a.js':load(runtime),
        'unpackWorker-a.js':'unpack','gifWorker-a.js':'gif','recordGifWorker-a.js':'record',
        'ysm-solver-a.js':'solver','ysm-codec-a.js':'codec','ysm-programs-a.js':'programs','ysm-sound-a.js':'sound',
        'mxcWriter-web.js':load(split?writer:runtime),'mxcWriter-worker.js':load(split?writer:runtime),
        [runtime]:'physics',
    };
    if(split)values[writer]='export';
    return values;
}
const check=(values,desktop)=>sharedAssets(desktop?'android':'production',Object.keys(values),name=>Buffer.from(values[name]),desktop);

test('one shared compiler or two role-specific compilers must match by filename and SHA-256',()=>{
    for(const split of [false,true]){
        const assets=files(split),desktop=check(assets);
        assert.equal(desktop.size,split?10:9);
        const android={...assets,'mxcWriter-android.js':assets['mxcWriter-web.js']};
        delete android['mxcWriter-web.js'];
        assert.deepEqual(check(android,desktop),desktop);
        for(const file of desktop.keys()){
            assert.throws(()=>check({...assets,[file]:assets[file]+'!'},desktop),/与桌面不一致/);
            const missing={...assets};
            delete missing[file];
            assert.throws(()=>check(missing,desktop),/缺少/);
        }
        assert.throws(()=>check(files(!split),desktop),/与桌面不一致|多出/);
    }
});

test('orphan, duplicate, missing, inconsistent and renamed components are not silently accepted',()=>{
    const assets=files(),desktop=check(assets);
    for(const extra of ['ysm-compiler-unused.js','ysm-solver-b.js','gifWorker-b.js'])
        assert.throws(()=>check({...assets,[extra]:'extra'}),/多余|重复/);
    const variants={'mxcWriter-web.js':load(runtime)};
    assert.throws(()=>check({...assets,...variants}),/引用不一致/);
    assert.throws(()=>check({...assets,'physicsWorker-a.js':'no imports'}),/引用缺失/);
    assert.throws(()=>check({...assets,'mxcWriter-web.js':load(writer)+load(runtime)}),/引用缺失或重复/);
    const renamed={...assets,'ysm-compiler-other.js':assets[writer]};
    delete renamed[writer];
    for(const name of ['mxcWriter-web.js','mxcWriter-worker.js'])renamed[name]=load('ysm-compiler-other.js');
    assert.throws(()=>check(renamed,desktop),/与桌面不一致/);
});
