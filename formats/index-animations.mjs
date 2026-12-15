// Regenerate just the animation fingerprints. No builtin model files or images
// are used. Reuse YSM's validated index schema, including its profile hash.
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {core,sha256} from '../tools/project.mjs';
import {unzipSync} from '../tools/packages.mjs';

const path='assets/ysm/builtin-index.json';
const target=join(core,'src/main/resources/ysm-animations.json');
const check=process.argv.includes('--check');
const explicit=process.argv.slice(2).find(s=>s!=='--check');
const input=explicit||join(core,'libs','ysm-3.0-snap2.jar');
const entry=unzipSync(readFileSync(input),{filter:e=>e.name===path})[path];
// The redistributable parser has no assets directory. A clean checkout can
// validate the versioned index offline without shipping the built-in models.
if(!entry&&check&&!explicit){
    const content=readFileSync(target,'utf8').replaceAll('\r','');
    if(sha256(content)!=='386b5cfdc366575ea3ba59fb85a8992ecd6c9ef919db28a5e8671dda265d3d30')
        throw Error('内置动画索引校验失败，请用完整的参考模组重新核对');
    console.log('已验证随源码提供的内置动画索引');
    process.exit(0);
}
if(!entry)throw Error('请指定原模组 JAR，精简运行库中没有内置动画索引。');
const {formatVersion,models,defaultAnimations,dedupProfileHash}=JSON.parse(new TextDecoder().decode(entry));
const model=models.find(m=>m.path==='default');
if(formatVersion!==1 || !model || !defaultAnimations.length || !dedupProfileHash)
    throw Error('未知的内置动画索引格式');
const json=[
    '{','  "formatVersion": 1,','  "models": ['+JSON.stringify(model)+'],',
    '  "defaultAnimations": [',defaultAnimations.map(x=>'    '+JSON.stringify(x)).join(',\n'),
    '  ],','  "dedupProfileHash": '+JSON.stringify(dedupProfileHash),'}',''
].join('\n');
if(check){
    if(readFileSync(target,'utf8').replaceAll('\r','')!==json)throw Error('内置动画索引与参考模组不同');
}else writeFileSync(target,json);
console.log(defaultAnimations.length+' entries · '+dedupProfileHash);
