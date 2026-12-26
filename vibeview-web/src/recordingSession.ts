import {recordClip,recordLive,recordSequence} from './captureSource';
import {createRecordingEncoder,recordingLimits,type EncoderOptions,type RecordingEncoder} from './recordEncoder';
import type {RecordingCard} from './recordingCard';
import type {CaptureOptions} from './capture';
import type {CapturePlan} from './CaptureFraming';
import type {CardAction} from './catalogTake';

export type Detail=Pick<Parameters<typeof recordClip>[0],'target'|'runtime'|'geometry'|'skin'|'view'|'light'|'cull'|'hiddenParts'>&{pose:boolean};
export type Phase='idle'|'arming'|'countdown'|'shooting'|'finishing';
export type RecordJob={cancel:AbortController;early:boolean;stop?:()=>void};
export interface Take {
    key:string;start:number;end:number;loops:number;live:boolean;
    options:EncoderOptions;plan:CapturePlan;lighting:boolean;adjustCamera:boolean;
    detail?:Detail;card?:RecordingCard;
    display:()=>HTMLCanvasElement;
    pointer:{hover:boolean;selected:boolean};
    phase:(phase:Phase)=>void;
    countdown:(n:number)=>void;
    progress:(t:number,encoder:RecordingEncoder)=>void;
}
export function framing(plan:CapturePlan,lighting:boolean,live:boolean){
    const {quality:q,camera,crop,locked}=plan;
    return {camera:locked??(live?undefined:camera),crop,lighting,grid:q.grid&&!q.transparent,
        antialias:q.antialias,background:q.transparent?undefined:q.color,effects:q.effects};
}
function wait(signal:AbortSignal,ms:number){
    return new Promise<void>((resolve,reject)=>{
        signal.throwIfAborted();
        const done=()=>{signal.removeEventListener('abort',abort);resolve()};
        const id=setTimeout(done,ms);
        function abort(){clearTimeout(id);reject(signal.reason)}
        signal.addEventListener('abort',abort,{once:true});
    });
}
function realtime(take:Take,job:RecordJob,output:CaptureOptions,encoder:RecordingEncoder){
    const {options,card,plan,progress,detail}=take;
    const {signal}=job.cancel;
    const maxSeconds=recordingLimits(options).seconds;
    return new Promise<number>((resolve,reject)=>{
        signal.throwIfAborted();
        const onProgress=(t:number)=>progress(t,encoder);
        let session:{stop:()=>number};
        const abort=()=>{session?.stop();reject(signal.reason)};
        const end=()=>{signal.removeEventListener('abort',abort);resolve(session.stop())};
        const fail=(error:Error)=>{signal.removeEventListener('abort',abort);reject(error)};
        signal.addEventListener('abort',abort,{once:true});
        const source={encoder,output,signal,maxSeconds};
        session=card?card.live({...source,quality:plan.quality,pointer:take.pointer,display:take.display(),progress:onProgress,end,fail}):
            recordLive({...source,view:detail!.view,fps:options.fps,onProgress,onFull:end,onError:fail});
        job.stop=end;
        if(job.early)end();
    });
}

export async function runRecording(take:Take,job:RecordJob){
    const {options,phase,plan,detail,card,key,start,end,loops,live,lighting}=take;
    const {signal}=job.cancel;
    const encoder=await createRecordingEncoder(options,signal);
    const {fps,width,height}=options;
    const output={width,height,...framing(plan,lighting,live)};
    if(live&&detail){
        // Opening the HUD unlocks the workspace. Let React commit it before
        // taking the first sample, including any explicit camera adjustment.
        phase('countdown');
        if(!plan.locked&&take.adjustCamera)detail.view.applyCaptureCamera(plan.camera);
        await wait(signal,32);
    }
    if(plan.quality.countdown){
        phase('countdown');
        for(let i=plan.quality.countdown;i>0;i--){take.countdown(i);await wait(signal,1000)}
    }
    signal.throwIfAborted();
    phase('shooting');
    const timing={start,end,loops,fps,signal,encoder,shouldStop:()=>job.early,onProgress:(t:number)=>take.progress(t,encoder)};
    let seconds:number;
    if(live)seconds=await realtime(take,job,output,encoder);
    else if(card){
        const sample=card.single(key as CardAction,fps);
        seconds=await recordSequence({...timing,draw:async(time,loop)=>{
            await sample(time,loop,signal);
            return card.render(output,plan.quality);
        },complete:(time,loop)=>sample(time,loop,signal)});
    }else seconds=await recordClip({...detail!,...timing,key,output});
    signal.throwIfAborted();
    phase('finishing');
    const result=await encoder.finish(seconds);
    if(signal.aborted){result.dispose();signal.throwIfAborted()}
    return {result,limited:encoder.full||seconds>=recordingLimits(options).seconds};
}
