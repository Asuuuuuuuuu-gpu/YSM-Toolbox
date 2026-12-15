// Pure container codecs. No WebView bridge, UI state or native-service calls.
import {strFromU8,unzipSync} from 'fflate';
import {archivePath,maxBytes,maxMembers,memberFile} from './archive.ts';
import {readLegacyArchive} from './legacyArchive.ts';

// fflate only calls this for names without the ZIP UTF-8 flag. Older Chinese
// Windows archivers use GBK. Decode before splitting paths (0x5c can be a
// trailing byte in GBK), then apply the same safety and duplicate checks.
const utf8=new TextDecoder('utf-8',{fatal:true});
let chinese:TextDecoder|undefined;
function zipFilename(bytes:Uint8Array){
    try{return utf8.decode(bytes)}catch{
        try{
            chinese??=new TextDecoder('gb18030',{fatal:true});
            return chinese.decode(bytes);
        }catch{return strFromU8(bytes,true)}
    }
}

/** Read one archive in memory. Never unpack arbitrary paths on the local disk. */
export async function unpack(file:File,signal?:AbortSignal){
    const seven=/\.7z$/i.test(file.name);
    if(!seven && !/\.zip$/i.test(file.name))return readLegacyArchive(file,signal);
    const kind=seven?'7Z':'ZIP';
    if(file.size>maxBytes)throw Error(kind+' 超过 256 MiB');
    signal?.throwIfAborted();
    const bytesIn=await file.arrayBuffer();
    signal?.throwIfAborted();
    const files=new Map<string,File>();
    const seen=new Set<string>();
    let bytes=0;
    function check(key:string,size:number){
        const name=archivePath(key,kind);
        if(seen.has(name))throw Error(kind+' 中有重名文件 '+name);
        if(seen.size>=maxMembers)throw Error(kind+' 文件数量超过 10000');
        bytes+=size;
        if(bytes>maxBytes)throw Error(kind+' 展开超过 256 MiB');
        seen.add(name);
        return name;
    }
    if(seven){
        const {decompress}=await import('sevenz-rust');
        signal?.throwIfAborted();
        // The WASM bridge consumes exceptions thrown by a member callback.
        // Retain the first failure and reject the whole archive after decoding.
        let failure:Error|undefined;
        try{
            decompress(new Uint8Array(bytesIn),'',(key:string,content:Uint8Array<ArrayBuffer>)=>{
                if(failure || /[\\/]$/.test(key))return;
                try{
                    const path=check(key,content.length);
                    files.set(path,memberFile(path,[content],file.lastModified));
                }catch(error){failure=error instanceof Error?error:Error('7Z 成员读取失败')}
            });
        }catch{throw failure??Error('无法读取 7Z，请检查压缩包是否加密、损坏或超出内存限制')}
        if(failure)throw failure;
    }else{
        const paths=new Map<string,string>();
        const archive=unzipSync(new Uint8Array(bytesIn),{filenameDecoder:zipFilename,filter:f=>{
            if(/[\\/]$/.test(f.name))return false;
            paths.set(f.name,check(f.name,f.originalSize));
            return true;
        }});
        for(const [key,content] of Object.entries(archive)){
            const path=paths.get(key)!;
            files.set(path,memberFile(path,[content as Uint8Array<ArrayBuffer>],file.lastModified));
        }
    }
    return {files,version:0,expandedBytes:bytes};
}
