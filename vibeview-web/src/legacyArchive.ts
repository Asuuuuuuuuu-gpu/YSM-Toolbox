// Read the v1/v2 source containers written by LegacyExport.java. Never write
// archive paths to disk. MD5 here is a format requirement, not authentication.
import {md5} from '@noble/hashes/legacy.js';
import {edition} from './platform.ts';
import {archivePath,maxBytes,maxMembers,memberFile,modelFormat} from './archive.ts';

const stride=4*1024*1024;
const badData=()=>new Error('YSM 文件不完整或内容已损坏，请检查原文件。');
const utf8=new TextDecoder('utf-8',{fatal:true});
type Bytes=Uint8Array<ArrayBuffer>;

// Equivalent to new Random(ByteBuffer.wrap(md5(payload)).getLong(8)).nextBytes(key).
async function memberKey(payload:Bytes,signal?:AbortSignal):Promise<Bytes>{
    const hash=md5.create();
    for(let at=0;at<payload.length;at+=stride){
        if(at)await new Promise<void>(resolve=>setTimeout(resolve,0));
        signal?.throwIfAborted();
        hash.update(payload.subarray(at,at+stride));
    }
    const digest=hash.digest();
    const factor=0x5deece66dn;
    let state=new DataView(digest.buffer,digest.byteOffset).getBigUint64(8)^factor;
    const key=new Uint8Array(16);
    const view=new DataView(key.buffer);
    for(let at=0;at<16;at+=4){
        state=BigInt.asUintN(48,state*factor+11n);
        view.setUint32(at,Number(state>>16n),true);
    }
    return key;
}

async function decrypt(data:Bytes,key:Bytes,iv:Bytes){
    if(!globalThis.crypto?.subtle)throw Error('读取 YSM 需要 HTTPS、localhost 或新版系统 WebView。');
    if(key.length!==16 || !data.length || data.length%16)throw badData();
    try{
        const handle=await crypto.subtle.importKey('raw',key,'AES-CBC',false,['decrypt']);
        return new Uint8Array(await crypto.subtle.decrypt({name:'AES-CBC',iv},handle,data));
    }catch{throw badData()}
}

function memberPath(bytes:Bytes,version:number){
    let name:string;
    try{
        const text=utf8.decode(bytes);
        name=version===1?text:utf8.decode(Uint8Array.from(atob(text),c=>c.charCodeAt(0)));
    }catch{throw Error('YSM 内文件名编码无效。')}
    return archivePath(name,'YSM');
}

async function expand(payload:Bytes,path:string,remaining:number,lastModified:number,signal?:AbortSignal){
    if(typeof DecompressionStream==='undefined')throw Error('此浏览器无法解压 YSM，请更新浏览器或系统 WebView。');
    // The format does not store an uncompressed size. Bound actual output.
    const reader=new Blob([payload]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
    const chunks:BlobPart[]=[];
    let size=0;
    try{
        for(;;){
            const chunk=await reader.read().catch(()=>{throw badData()});
            if(signal?.aborted){
                await reader.cancel();
                signal.throwIfAborted();
            }
            if(chunk.done)break;
            size+=chunk.value.byteLength;
            if(size>remaining){
                await reader.cancel();
                throw Error('YSM 展开超过 256 MiB。');
            }
            chunks.push(chunk.value);
        }
    }finally{reader.releaseLock()}
    return memberFile(path,chunks,lastModified);
}

export async function readLegacyArchive(file:File,signal?:AbortSignal){
    signal?.throwIfAborted();
    if(file.size>maxBytes)throw Error('YSM 超过 256 MiB。');
    // The host has already converted any desktop grant into a real File.
    const head=new Uint8Array(await file.slice(0,24).arrayBuffer());
    const format=modelFormat(head);
    if(format==='mxc')throw Error(edition+'暂不支持 MXC，请用 Windows 完整版打开。');
    if(format==='ysm-v3')throw Error(edition+'暂不支持 YSM v3，请用 Windows 完整版打开。');
    if(head.length!==24 || !format)throw badData();
    const version=format==='ysm-v1'?1:2;
    // Check the whole archive before decoding. The second pass reuses the same
    // window on small files. Only a single large AES member needs a larger read.
    let cursor=24,start=24;
    let window:Bytes=new Uint8Array();
    async function take(n:number):Promise<Bytes>{
        if(n>file.size-cursor)throw badData();
        if(cursor<start || cursor+n>start+window.length){
            start=cursor;
            const end=Math.min(file.size,start+Math.max(stride,n));
            window=new Uint8Array(await file.slice(start,end).arrayBuffer());
            signal?.throwIfAborted();
            if(window.length!==end-start)throw badData();
        }
        const at=cursor-start;
        cursor+=n;
        return window.subarray(at,at+n);
    }
    async function u32(){
        const field=await take(4);
        return new DataView(field.buffer,field.byteOffset,4).getUint32(0);
    }
    const checksum=md5.create();
    while(cursor<file.size)checksum.update(await take(Math.min(stride,file.size-cursor)));
    if(cursor===24 || !checksum.digest().every((v,i)=>v===head[i+8]))throw badData();
    cursor=24;
    const files=new Map<string,File>();
    let remaining=maxBytes;
    while(cursor<file.size){
        signal?.throwIfAborted();
        if(files.size>=maxMembers)throw Error('YSM 内文件数量超过 10000。');
        const length=await u32();
        if(!length || length>8192)throw Error('YSM 内文件名长度异常。');
        const path=memberPath(await take(length),version);
        if(files.has(path))throw Error('YSM 中有重名文件 '+path);
        const size=await u32();
        if(!size || size%16 || (version===2 && await u32()!==32))throw badData();
        const field=await take(version===2?32:16);
        const iv=await take(16);
        const payload=await take(size);
        const key=version===1?field:await decrypt(field,await memberKey(payload,signal),iv);
        const member=await expand(await decrypt(payload,key,iv),path,remaining,file.lastModified,signal);
        files.set(path,member);
        remaining-=member.size;
    }
    return {files,version,expandedBytes:maxBytes-remaining};
}
