import {sha256} from '../tools/project.mjs';

const single=['physicsWorker','unpackWorker','gifWorker','recordGifWorker',
    'ysm-solver','ysm-codec','ysm-programs','ysm-sound'];

// Vite builds workers separately. The physics worker can need expandPhysics
// while both MXC writers only need the compiler. Older builds shared one file.
export function sharedAssets(mode,files,read,desktop){
    const names=prefix=>files.filter(file=>file.startsWith(prefix+'-')).sort();
    const selected=new Map();
    function fail(reason){throw Error(mode+' '+reason)}
    for(const module of single){
        const chunks=names(module);
        if(chunks.length!==1||!chunks[0].endsWith('.js'))
            fail('缺少或重复打包 '+module+'，请先运行 node tools/build-shared.mjs');
        selected.set(chunks[0],sha256(read(chunks[0])));
    }
    function compilerFor(module){
        const refs=new Set();
        for(const file of names(module)){
            const imports=read(file).toString().matchAll(/\bimport\s*\(\s*["']\.\/(ysm-compiler-[\w-]+\.js)["']\s*\)/g);
            const targets=[...imports].map(m=>m[1]);
            if(targets.length!==1)fail(file+' 的物理编译器引用缺失或重复');
            refs.add(targets[0]);
        }
        if(refs.size!==1)fail(module+' 缺少物理编译器或引用不一致');
        return [...refs][0];
    }
    const expected=new Set([compilerFor('physicsWorker'),compilerFor('mxcWriter')]);
    const compilers=names('ysm-compiler');
    if(compilers.length!==expected.size||compilers.some(name=>!expected.has(name)))
        fail('缺少或多余的 ysm-compiler 文件，请检查物理和 MXC 导出的引用');
    for(const name of compilers)selected.set(name,sha256(read(name)));
    if(desktop){
        for(const [name,hash] of desktop)if(selected.get(name)!==hash)fail('共用组件与桌面不一致 '+name);
        for(const name of selected.keys())if(!desktop.has(name))fail('比桌面多出共用组件 '+name);
    }
    return selected;
}
