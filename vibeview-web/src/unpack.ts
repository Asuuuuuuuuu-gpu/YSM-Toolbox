// Pure container codecs. No WebView bridge, UI state or native-service calls.
import {unzipSync} from 'fflate';
import {archivePath,maxBytes,maxMembers,memberFile} from './archive.ts';
import {readLegacyArchive} from './legacyArchive.ts';

/** Read one archive in memory. Never unpack arbitrary paths on the local disk. */
export async function unpack(file:File,signal?:AbortSignal){
    if(!/\.zip$/i.test(file.name))return readLegacyArchive(file,signal);
    if(file.size>maxBytes)throw Error('ZIP 超过 256 MiB');
    signal?.throwIfAborted();
    const bytesIn=await file.arrayBuffer();
    signal?.throwIfAborted();
    const paths=new Map<string,string>();
    const seen=new Set<string>();
    let bytes=0;
    const archive=unzipSync(new Uint8Array(bytesIn),{filter:f=>{
        if(/[\\/]$/.test(f.name))return false;
        const name=archivePath(f.name,'ZIP');
        if(seen.has(name))throw Error('ZIP 中有重名文件 '+name);
        if(seen.size>=maxMembers)throw Error('ZIP 文件数量超过 10000');
        bytes+=f.originalSize;
        if(bytes>maxBytes)throw Error('ZIP 展开超过 256 MiB');
        seen.add(name);
        paths.set(f.name,name);
        return true;
    }});
    const files=new Map<string,File>();
    for(const [key,content] of Object.entries(archive)){
        const path=paths.get(key)!;
        files.set(path,memberFile(path,[content as Uint8Array<ArrayBuffer>],file.lastModified));
    }
    return {files,version:0,expandedBytes:bytes};
}
