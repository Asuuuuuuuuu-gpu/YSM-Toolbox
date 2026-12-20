import {Zip,ZipPassThrough} from 'fflate';
import {finishGif,gifFrame} from './gif.ts';

// Feed one already-compressed PNG at a time to the store writer for the
// CRC and directory. Reuse the immutable payload Blob for random access.
export function pngArchive(){
    const parts:Blob[]=[];
    let payload:{bytes:Uint8Array;blob:Blob}|undefined;
    const zip=new Zip((error,chunk)=>{
        if(error)throw error;
        if(chunk.length)parts.push(payload?.bytes===chunk?payload.blob:new Blob([chunk.slice()]));
    });
    function put(name:string,bytes:Uint8Array){
        const entry=new ZipPassThrough(name);
        zip.add(entry);
        entry.push(bytes,true);
    }
    return {
        async append(blob:Blob,index:number,signal:AbortSignal){
            const bytes=new Uint8Array(await blob.arrayBuffer());
            signal.throwIfAborted();
            payload={bytes,blob};
            try{put('frame-'+String(index+1).padStart(6,'0')+'.png',bytes)}
            finally{payload=undefined}
        },
        finish(times:number[],duration:number,fps:number,dropped:number){
            put('timing.json',new TextEncoder().encode(JSON.stringify({fps,duration,times,dropped})));
            zip.end();
            return new Blob(parts,{type:'application/zip'});
        },
        close(){zip.terminate();parts.length=0}
    };
}

export function pngFrame(canvas:HTMLCanvasElement){
    return new Promise<Blob>((resolve,reject)=>canvas.toBlob(blob=>{
        if(blob?.size && blob.type==='image/png')resolve(blob);
        else reject(Error('PNG 编码失败，请减小画幅后重试'));
    },'image/png'));
}

async function startWorker(signal:AbortSignal){
    if(typeof Worker==='undefined')return;
    let worker:Worker;
    try{worker=new Worker(new URL('./recordGifWorker.ts',import.meta.url),{type:'module'})}
    catch{return}
    return new Promise<Worker|undefined>(resolve=>{
        const fail=()=>done(false);
        const timer=setTimeout(fail,4000);
        function done(ready:boolean){
            clearTimeout(timer);
            signal.removeEventListener('abort',fail);
            worker.onerror=worker.onmessageerror=worker.onmessage=null;
            if(!ready)worker.terminate();
            resolve(ready?worker:undefined);
        }
        signal.addEventListener('abort',fail,{once:true});
        worker.onerror=e=>{e.preventDefault();fail()};
        worker.onmessageerror=fail;
        worker.onmessage=e=>done(e.data==='ready');
    });
}

export async function gifWriter(transparent:boolean,loop:boolean,signal:AbortSignal){
    const worker=await startWorker(signal);
    let rejectPending:((error:Error)=>void)|undefined;
    return {
        async write(canvas:HTMLCanvasElement,first:boolean){
            const ctx=canvas.getContext('2d',{willReadFrequently:true});
            if(!ctx)throw Error('无法读取 GIF 画面');
            const image=ctx.getImageData(0,0,canvas.width,canvas.height);
            if(!worker){
                await new Promise(resolve=>setTimeout(resolve,0));
                signal.throwIfAborted();
                return gifFrame(image,0,transparent,first,loop);
            }
            return new Promise<Blob>((resolve,reject)=>{
                rejectPending=reject;
                worker.onmessage=({data})=>data instanceof Blob?resolve(data):reject(Error(String(data)));
                worker.onerror=worker.onmessageerror=()=>reject(Error('GIF 编码中断，请重试'));
                worker.postMessage({image,first,transparent,loop},[image.data.buffer]);
            }).finally(()=>{rejectPending=undefined});
        },
        close(){
            worker?.terminate();
            rejectPending?.(signal.reason??Error('GIF 编码已停止'));
        }
    };
}

// Frame durations are only known after accepting the next timestamp.
// Patch the graphics-control delay without decompressing the image again.
export async function timedGif(frames:Blob[],times:number[],duration:number,loop:boolean){
    const head=new Uint8Array(await frames[0].slice(0,13).arrayBuffer());
    const prefix=13+(6<<(head[10]&7));
    const intro=frames[0].slice(0,prefix);
    let prior=0;
    for(let i=0;i<frames.length;i++){
        const offset=i?4:prefix+(loop?19:0)+4;
        const frame=frames[i];
        const end=Math.max(prior+1,Math.round(100*(times[i+1]??duration)));
        const ticks=end-prior;
        frames[i]=new Blob([frame.slice(0,offset),new Uint8Array([ticks,ticks>>8]),frame.slice(offset+2)]);
        prior=end;
    }
    return {
        file:finishGif(frames),
        preview:(index:number)=>finishGif(index?[intro,frames[index]]:[frames[0]])
    };
}
