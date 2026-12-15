import {MiB} from './archive.ts';
import type {ExportProgress,WriteJob} from './legacyWriter.ts';
import type {PackedJob} from './packed/portable.ts';
import type {CheckJob,CompileJob} from './packed/produce.ts';

type Unpacked=Awaited<ReturnType<typeof import('./unpack.ts').unpack>>;

export function decode(file:File,signal?:AbortSignal):Promise<Unpacked>{
    return processArchive(file,file.size,async()=>(await import('./unpack.ts')).unpack(file,signal),signal);
}

export function encode(job:WriteJob,size:number,signal:AbortSignal,progress?:ExportProgress):Promise<File>{
    return processArchive(job,size,async()=>(await import('./legacyWriter.ts')).writeLegacyArchive(job,signal,progress),
        signal,progress);
}

export async function packed(job:PackedJob,signal?:AbortSignal){
    return processArchive(job,job.file.size,async()=>(await import('./packed/portable.ts')).readPacked(job,signal),signal);
}

export function inspectPacked(job:CheckJob,signal:AbortSignal){
    return processArchive(job,0,async()=>(await import('./packed/produce.ts')).inspectPacked(job,signal),signal);
}

export function compilePacked(job:CompileJob,signal:AbortSignal){
    return processArchive(job,0,async()=>(await import('./packed/produce.ts')).compilePacked(job,signal),signal);
}

// Fall back only before any data is submitted. Once the worker starts a
// codec, a validation error must never trigger a second attempt.
async function processArchive<T>(data:File|WriteJob|PackedJob|CheckJob|CompileJob,size:number,inline:()=>Promise<T>,signal?:AbortSignal,
                                progress?:ExportProgress):Promise<T>{
    signal?.throwIfAborted();
    // 7z has a separate WASM decoder. Keep even a small solid archive off the UI thread.
    const seven=data instanceof File && /\.7z$/i.test(data.name);
    if((size<MiB && !seven && !('action' in data)) || typeof Worker==='undefined')return inline();
    let worker:Worker;
    try{worker=new Worker(new URL('./unpackWorker.ts',import.meta.url),{type:'module'})}
    catch{return inline()}
    let started=false;
    let cleanup:()=>void;
    return new Promise<T>((resolve,reject)=>{
        const cancel=()=>reject(signal?.reason);
        signal?.addEventListener('abort',cancel,{once:true});
        worker.onerror=event=>{
            event.preventDefault();
            if(started)reject(Error('模型读写线程异常'));
            else resolve(inline());
        };
        worker.onmessageerror=()=>reject(Error('无法读取处理结果'));
        worker.onmessage=({data:reply})=>{
            if(reply.ready){
                started=true;
                try{worker.postMessage(data)}catch(e){reject(e)}
            }else if(reply.progress){
                try{progress?.(reply.progress.count,reply.progress.total)}catch(e){reject(e)}
            }else if(reply.result)resolve(reply.result);
            else reject(reply.name?new DOMException(reply.error,reply.name):Error(reply.error));
        };
        cleanup=()=>signal?.removeEventListener('abort',cancel);
    }).finally(()=>{cleanup();worker.terminate()});
}
