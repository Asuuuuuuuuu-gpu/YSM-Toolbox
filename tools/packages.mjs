import {join} from 'node:path';
import {readFileSync,statSync} from 'node:fs';
import {createRequire} from 'node:module';
import {fileHash,releases,version,web} from './project.mjs';

export const {unzipSync,zipSync}=createRequire(join(web,'package.json'))('fflate');
export const architectures={x86:'32bit-Compat',x64:'x64',arm64:'arm64'};
export const tag='v'+version;
export function packageDir(batch){
    if(!batch)return releases;
    if(!/^[a-zA-Z0-9][\w.-]{0,50}$/.test(batch) || batch.endsWith('.'))throw Error('无效批次名称');
    return join(releases,batch);
}
export function packageNames(preview){
    const prefix='YSMToolbox-'+tag,suffix=preview?'-Preview':'';
    const apk=prefix+'-Android-Lite'+suffix+'.apk';
    const windows=Object.entries(architectures).map(([arch,name])=>[arch,prefix+suffix+'-Windows-'+name]);
    return {apk,windows,assets:[apk,...windows.flatMap(([,name])=>[name+'-Setup.exe',name+'.zip'])].sort()};
}
export function sums(dir,files){
    return files.map(name=>{
        const path=join(dir,name);
        if(!statSync(path).isFile())throw Error('缺少文件 '+name);
        return fileHash(path)+'  '+name+'\r\n';
    }).join('');
}

// Reject duplicate entries before a ZIP reader can overwrite an earlier value.
export function unpack(path,include=()=>true){
    const seen=new Set();
    return unzipSync(readFileSync(path),{filter:({name})=>{
        if(name.endsWith('/') || !include(name))return false;
        if(seen.has(name))throw Error('压缩包中存在重复文件 '+name);
        seen.add(name);
        return true;
    }});
}
