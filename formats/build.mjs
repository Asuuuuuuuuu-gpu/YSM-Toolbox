// Build the offline browser codec. Generated sources, tools and binaries stay
// out of git. The hash implementation is taken from the original pinned commit.
import {existsSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {buildAudio} from './audio/build.mjs';
import {upstreamRepo} from '../tools/upstream.mjs';
import {capture,fileHash,mkdir,options,root,run,temp,text} from '../tools/project.mjs';

const optionsIn=options(['emscripten'],['offline']);
const path=optionsIn.emscripten || (process.env.EMSDK && join(process.env.EMSDK,'upstream/emscripten'));
if(!path)throw Error('请用 --emscripten 指向 Emscripten 4.0.19 的目录');
const sdk=realpathSync(path);
if(!/^4\.0\.19(?:-git)?$/.test(text(join(sdk,'emscripten-version.txt')).trim()))throw Error('需要 Emscripten 4.0.19');
const zstd=join(root,'native-cache','zstd');
if(!existsSync(zstd) && !optionsIn.offline)
    run('git',['clone','--depth','1','--single-branch','--branch','v1.5.7','https://github.com/facebook/zstd.git',zstd]);
const commit='f8745da6ff1ad1e7bab384bd1f9d742439278e99';
if(capture('git',['-C',zstd,'rev-parse','HEAD']).trim()!==commit)throw Error('请检查 Zstandard v1.5.7 源码');
const work=temp('formats'),out=mkdir(join(import.meta.dirname,'build'));
const rev='d8bddc21b93975880e69f4407dcd791d0f55ae3a';
const upstream=upstreamRepo('YesSteveModel-Native',rev,optionsIn.offline);
const sources='modules/legacy/src/v3/codec/modified_city_hash.';
for(const ext of ['cc','h']){
    const content=capture('git',['-C',upstream,'show',rev+':'+sources+ext]);
    writeFileSync(join(work,'modified_city_hash.'+ext),content);
}
writeFileSync(join(work,'buffer.h'),'#pragma once\n#include <span>\nnamespace ysm { using BufferViewR=std::span<const std::uint8_t>; }\n');
writeFileSync(join(work,'buffer_managed.h'),'');
const python=process.env.EMSDK_PYTHON || 'python';
const flags=['-O3','-flto','-DNDEBUG'];
const object=join(out,'zstd.o');
if(!existsSync(object)){
    const single=join(zstd,'build/single_file_libs');
    run(python,['combine.py','-r','../../lib','-x','legacy/zstd_legacy.h','-o',join(work,'zstd.c'),'zstd-in.c'],{cwd:single});
    run(python,[join(sdk,'emcc.py'),...flags,'-c',join(work,'zstd.c'),'-o',object]);
}
const result=join(out,'codec.mjs');
run(python,[join(sdk,'em++.py'),...flags,'-std=c++23','-I'+work,'-I'+join(zstd,'lib'),
    join(import.meta.dirname,'codec.cpp'),join(work,'modified_city_hash.cc'),object,'--no-entry',
    '-sSINGLE_FILE','-sMODULARIZE','-sEXPORT_ES6','-sENVIRONMENT=web,worker','-sFILESYSTEM=0','-sEXPORTED_RUNTIME_METHODS=HEAPU8',
    '-sALLOW_MEMORY_GROWTH','-sMAXIMUM_MEMORY=536870912','-sABORTING_MALLOC=0','-sEXPORTED_FUNCTIONS=_malloc,_free',
    '-o',result]);
console.log('格式模块',readFileSync(result).length,'bytes',fileHash(result));
buildAudio({sdk,python,upstream,rev,out,offline:optionsIn.offline});
