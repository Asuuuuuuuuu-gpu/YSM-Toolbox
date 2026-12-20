import {existsSync,lstatSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileHash,filesIn,root,sha256,text,version} from './project.mjs';

// The stamp stays in the build tree. Only relative names and file contents
// take part in the digest, independent of the checkout path, timestamps or Git.
const stamp='.ysm-build.json';
function digest(dir,paths){
    return sha256(JSON.stringify(paths.sort().map(name=>{
        const path=join(dir,name);
        if(!lstatSync(path).isFile())throw Error('无效前端文件 '+name);
        return [name,fileHash(path)];
    })));
}
export function webSourceFiles(base=root){
    const paths=['tools/project.mjs','tools/web-build.mjs','vibeview-core/src/main/resources/ysm-animations.json',
        ...['index.html','package.json','package-lock.json','tsconfig.json','vite.config.ts','tools/sevenz.mjs',
            'public/portraits/使用说明.txt','node_modules/sevenz-rust/sevenz_rust_bg.js',
            'node_modules/sevenz-rust/sevenz_rust_bg.wasm'].map(file=>'vibeview-web/'+file),
        ...filesIn(join(base,'vibeview-web/src')).map(name=>'vibeview-web/src/'+name)];
    // Desktop development builds may use the local service without these modules.
    for(const file of ['formats/build/codec.mjs','formats/build/programs.mjs','formats/build/sound.mjs',
        'physics/build/browser/compiler.mjs','physics/build/browser/solver.mjs']){
        if(existsSync(join(base,file)))paths.push(file);
    }
    return paths;
}
export const webSourceDigest=(base=root)=>digest(base,webSourceFiles(base));
function output(dir,platform){
    const names=['index.html'];
    for(const name of readdirSync(join(dir,'assets'))){
        if(!/^[\w-]+\.(css|svg|js)$/.test(name))throw Error('意外前端资源 '+name);
        names.push('assets/'+name);
    }
    const files=new Map(names.map(name=>[name,join(dir,name)]));
    if(platform==='local')names.push('portraits/使用说明.txt');
    return {files,hash:digest(dir,names)};
}
export function writeWebBuild(dir,platform,source){
    const {hash}=output(dir,platform);
    writeFileSync(join(dir,stamp),JSON.stringify({version,platform,source,output:hash})+'\n');
}
export function verifyWebBuild(dir,platform,base=root){
    const command='npm.cmd --prefix vibeview-web run build'+(platform==='local'?'':':'+platform);
    try{
        const path=join(dir,stamp);
        if(!existsSync(path)||!lstatSync(path).isFile())throw Error('缺少前端构建记录');
        const info=JSON.parse(text(path));
        if(info?.version!==version)throw Error('前端版本不匹配，当前需要 '+version);
        if(info.platform!==platform)throw Error('前端平台不匹配，当前需要 '+platform);
        if(info.source!==webSourceDigest(base))throw Error('前端源码或构建依赖已变化');
        const {files,hash}=output(dir,platform);
        if(info.output!==hash)throw Error('前端输出文件已变化');
        return files;
    }catch(error){
        throw Error(error.message+'。请重新运行 '+command,{cause:error});
    }
}
