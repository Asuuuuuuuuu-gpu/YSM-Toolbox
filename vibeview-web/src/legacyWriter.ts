import {md5} from '@noble/hashes/legacy.js';
import {maxBytes,MiB,validateSource} from './archive.ts';
import {memberKey,readLegacyArchive} from './legacyArchive.ts';

type Bytes=Uint8Array<ArrayBuffer>;
const encoder=new TextEncoder();
const chunk=4*MiB;
export interface WriteJob {version:1|2;files:Map<string,File>}
export type ExportProgress=(count:number,total:number)=>void;

function u32(value:number){
    const bytes=new Uint8Array(4);
    new DataView(bytes.buffer).setUint32(0,value);
    return bytes;
}

async function encrypt(key:Bytes,iv:Bytes,bytes:Bytes){
    const handle=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['encrypt']);
    return new Uint8Array(await crypto.subtle.encrypt({name:'AES-CBC',iv},handle,bytes));
}

function encodePath(path:string,version:number){
    const bytes=encoder.encode(path);
    if(bytes.length>8192)throw Error('YSM 内文件名过长');
    const name=version===1?bytes:encoder.encode(btoa(String.fromCharCode(...bytes)));
    if(name.length>8192)throw Error('YSM 内文件名过长');
    return name;
}

// Read the completed archive through the same bounded reader used on import.
// Compare every byte, including resources that are not referenced by ysm.json.
async function verify(file:File,job:WriteJob,signal?:AbortSignal){
    const restored=await readLegacyArchive(file,signal);
    if(restored.version!==job.version || restored.files.size!==job.files.size)throw Error('YSM 资源数量或版本不匹配');
    for(const [path,original] of job.files){
        const copy=restored.files.get(path);
        if(!copy || copy.size!==original.size)throw Error('YSM 回读长度不匹配 '+path);
        for(let i=0;i<original.size;i+=chunk){
            signal?.throwIfAborted();
            const [a,b]=await Promise.all([original,copy].map(f=>f.slice(i,i+chunk).arrayBuffer()));
            const expected=new Uint8Array(a),actual=new Uint8Array(b);
            if(expected.length!==actual.length)throw Error('源文件发生变化 '+path);
            for(let k=0;k<expected.length;k++)if(expected[k]!==actual[k])throw Error('YSM 回读内容不匹配 '+path);
        }
        restored.files.delete(path);
    }
}

export async function writeLegacyArchive(job:WriteJob,signal?:AbortSignal,progress?:ExportProgress){
    signal?.throwIfAborted();
    const {version,files}=job;
    if(version!==1 && version!==2)throw Error('不支持的 YSM 版本');
    validateSource(files);
    if(!files.has('ysm.json') && !(files.has('main.json') && files.has('arm.json')))throw Error('缺少模型清单');
    const body:Blob[]=[],checksum=md5.create();
    let size=24;
    for(const path of [...files.keys()].sort()){
        signal?.throwIfAborted();
        const name=encodePath(path,version);
        const deflated=files.get(path)!.stream().pipeThrough(new CompressionStream('deflate'),{signal});
        const packed=await new Response(deflated).arrayBuffer();
        signal?.throwIfAborted();
        const key=crypto.getRandomValues(new Uint8Array(16)),iv=crypto.getRandomValues(new Uint8Array(16));
        const data=await encrypt(key,iv,new Uint8Array(packed));
        const field=version===1?[key]:[u32(32),await encrypt(await memberKey(data,signal),iv,key)];
        const parts=[u32(name.length),name,u32(data.length),...field,iv,data];
        for(const part of parts){
            size+=part.length;
            if(size>maxBytes)throw Error('打包后的 YSM 超过 256 MiB');
            checksum.update(part);
        }
        body.push(new Blob(parts));
        progress?.(body.length,files.size);
    }
    signal?.throwIfAborted();
    const header=new Uint8Array(24);
    header.set(encoder.encode('YSGP')); header.set(u32(version),4); header.set(checksum.digest(),8);
    const file=new File([header,...body],'model.ysm',{type:'application/octet-stream'});
    await verify(file,job,signal);
    signal?.throwIfAborted();
    return file;
}
