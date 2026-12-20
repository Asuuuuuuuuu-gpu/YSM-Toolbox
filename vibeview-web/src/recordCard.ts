import {cardSequence,cardTiming,type CardAction,type CardSource} from './catalogTake.ts';
import type {CardFrame} from './catalogCanvas.ts';

export type PaintCard=(frame:CardFrame)=>CanvasRenderingContext2D;

// A WebView may implement Worker but lack ES module support. Wait for the
// encoder before sampling anything. Never repeat a frame after a runtime error.
async function startEncoder(signal:AbortSignal){
    if(typeof Worker==='undefined')return;
    let worker:Worker;
    try{worker=new Worker(new URL('./gifWorker.ts',import.meta.url),{type:'module'})}
    catch{return}
    return new Promise<Worker|undefined>(resolve=>{
        const timer=setTimeout(failed,5000);
        function done(started:boolean){
            clearTimeout(timer);
            signal.removeEventListener('abort',failed);
            worker.onerror=worker.onmessageerror=worker.onmessage=null;
            if(!started)worker.terminate();
            resolve(started?worker:undefined);
        }
        function failed(){done(false)}
        signal.addEventListener('abort',failed,{once:true});
        worker.onerror=event=>{event.preventDefault();failed()};
        worker.onmessageerror=failed;
        worker.onmessage=event=>done(event.data==='ready');
    });
}
export async function recordCard(source:CardSource,action:CardAction,paint:PaintCard,seconds:number,fps:number,
    transparent:boolean,loop:boolean,signal:AbortSignal,stop:()=>boolean,progress:(frames:number)=>void){
    const timing=cardTiming(seconds,fps);
    let sample:ReturnType<typeof cardSequence>|undefined;
    signal.throwIfAborted();
    const encoder=await startEncoder(signal);
    let written=0;
    const finished=()=>written===timing.count || (written>0 && stop());
    function frame(){
        sample??=cardSequence(source,action,timing,loop);
        const ctx=paint(sample(written));
        const image=ctx.getImageData(0,0,ctx.canvas.width,ctx.canvas.height);
        return {image,transparent,loop,delay:timing.delay(written)};
    }
    if(!encoder){
        signal.throwIfAborted();
        const {gifStream}=await import('./gif.ts');
        const stream=gifStream();
        do{
            signal.throwIfAborted();
            written=stream.append(frame());
            progress(written);
            // Let the user cancel or stop even when workers aren't available.
            await new Promise(resolve=>setTimeout(resolve,0));
        }while(!finished());
        signal.throwIfAborted();
        return {file:stream.finish(),frames:written};
    }
    let abort:()=>void;
    // Wait for each acknowledgement before drawing the next frame. The
    // main thread never queues uncompressed screenshots behind the worker.
    return new Promise<{file:Blob;frames:number}>((resolve,reject)=>{
        abort=()=>reject(signal.reason);
        signal.addEventListener('abort',abort,{once:true});
        encoder.onerror=event=>{event.preventDefault();reject(Error('GIF 编码失败，请尝试更小的尺寸'))};
        encoder.onmessageerror=()=>reject(Error('无法读取 GIF 编码结果'));
        const next=()=>{
            try{
                signal.throwIfAborted();
                if(finished()){
                    encoder.postMessage(null);
                    return;
                }
                const data=frame();
                encoder.postMessage(data,[data.image.data.buffer]);
            }catch(error){reject(error)}
        };
        encoder.onmessage=({data})=>{
            if(data instanceof Blob){resolve({file:data,frames:written});return}
            if(typeof data==='string'){reject(Error(data));return}
            if(data!==written+1){reject(Error('GIF 编码进度异常'));return}
            written=data;
            progress(written);
            next();
        };
        next();
    }).finally(()=>{
        signal.removeEventListener('abort',abort);
        encoder.terminate();
    });
}
