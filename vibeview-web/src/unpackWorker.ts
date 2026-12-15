import {unpack} from './unpack.ts';
import {writeLegacyArchive,type WriteJob} from './legacyWriter.ts';
import type {PackedJob} from './packed/portable.ts';
import type {CheckJob,CompileJob} from './packed/produce.ts';

async function processJob(data:File|WriteJob|PackedJob|CheckJob|CompileJob){
    if(data instanceof File)return unpack(data);
    if(!('action' in data))return writeLegacyArchive(data,undefined,
        (count,total)=>self.postMessage({progress:{count,total}}));
    if(data.action==='read')return (await import('./packed/portable.ts')).readPacked(data);
    const formats=await import('./packed/produce.ts');
    return data.action==='inspect'?formats.inspectPacked(data):formats.compilePacked(data);
}

// File/Blob contents are shared across the structured-clone boundary.
// Only send validated, immutable members back, never the working buffers.
self.onmessage=async({data}:MessageEvent<File|WriteJob|PackedJob|CheckJob|CompileJob>)=>{
    try{
        const result=await processJob(data);
        self.postMessage({result});
    }
    catch(error){
        self.postMessage({error:error instanceof Error?error.message:'模型解包失败',
            name:error instanceof DOMException?error.name:undefined});
    }
};
self.postMessage({ready:true});
