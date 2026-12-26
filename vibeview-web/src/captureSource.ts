import {Viewport} from './scene.ts';
import {clipSampler,liveClock,recordSequence,type Sequence} from './captureTimeline.ts';
import type {CaptureOptions,CaptureStream} from './capture.ts';
import type {Runtime} from './runtime.ts';
import type {Target} from './types.ts';
export {recordSequence,sequenceTiming} from './captureTimeline.ts';

interface ClipInput {
    view:Viewport;target:Target;geometry:string;skin:string;
    key:string;runtime?:Runtime;light?:number;cull?:boolean;
    hiddenParts?:ReadonlySet<string>;
    fps:number;signal:AbortSignal;
}

// Offscreen animation uses a separate scene, materials and independent
// scheduler. It never mutates the clocks or the live viewport's skeleton.
export async function createClipPreview(input:ClipInput){
    const {target,geometry,skin,key,fps,signal}=input;
    signal.throwIfAborted();
    const camera=input.view.captureCamera();
    const bones=target.geometry[geometry];
    if(!bones?.length)throw Error('当前模型没有可录制的几何');
    const stage=new Viewport();
    let stream:CaptureStream|undefined,closed=false;
    const dispose=()=>{
        if(closed)return;
        closed=true;
        signal.removeEventListener('abort',dispose);
        stream?.dispose();
        stage.dispose();
        stage.renderer.forceContextLoss();
    };
    signal.addEventListener('abort',dispose,{once:true});
    try{
        await stage.texture(target.textures[skin]??'');
        signal.throwIfAborted();
        stage.setGeometry(bones,input.cull??target.forceCulling);
        await stage.setEffects(target,geometry,skin);
        signal.throwIfAborted();
        stage.fit();
        if(input.hiddenParts?.size)stage.setHiddenParts(input.hiddenParts);
        let sample=clipSampler(target,key,fps,input.runtime);
        let last=-1,cycle=0;
        const seek=(time:number,loop=0)=>{
            signal.throwIfAborted();
            if(closed)throw Error('录制预览已关闭');
            if(loop!==cycle||time<last)sample=clipSampler(target,key,fps,input.runtime);
            last=time;cycle=loop;
            return sample(time);
        };
        return {
            draw(time:number,output:CaptureOptions,loop=0){
                const frame=seek(time,loop);
                stage.applyEffects(frame.tints,input.light);
                stage.setEffectFrame(frame.effectFrame);
                stage.poseFrame(frame.pose);
                stage.prepareCapture();
                stream??=stage.captureStream();
                return stream.render({...output,camera:output.camera??camera});
            },
            complete(end:number,loop:number){seek(end,loop)},
            dispose,
        };
    }catch(error){dispose();throw error}
}

export async function recordClip(input:ClipInput & Omit<Sequence,'draw'|'complete'> & {output:CaptureOptions}){
    const studio=await createClipPreview(input);
    try{
        return await recordSequence({...input,draw:(time,loop)=>studio.draw(time,input.output,loop),complete:studio.complete});
    }finally{studio.dispose()}
}

interface LiveInput {
    view:Viewport;fps:number;output:CaptureOptions;signal:AbortSignal;
    encoder:{readonly full:boolean;readonly error?:Error;offer:(paint:()=>HTMLCanvasElement,time:number)=>boolean};
    onProgress?:(seconds:number)=>void;onFull?:()=>void;onError:(error:Error)=>void;maxSeconds?:number;
}

// Receive only completed presentations. The clock below only measures elapsed
// time; it never advances runtime, replays a sound or asks the solver to step.
export function recordLive(input:LiveInput){
    const {view,fps,encoder,output,signal,maxSeconds=Infinity}=input;
    signal.throwIfAborted();
    if(!(maxSeconds>0))throw Error('录制时长无效');
    const clock=liveClock(fps,performance.now());
    const stream=view.captureStream();
    let unsubscribe:(()=>void)|undefined;
    let length:number|undefined,scheduled:number|undefined,lastNotice=-Infinity;
    const stopped=()=>length!==undefined;
    function stop(){
        if(length===undefined){
            length=Math.min(maxSeconds,Math.max(1/fps,clock.elapsed(performance.now())));
            unsubscribe?.();
            if(scheduled!==undefined)cancelAnimationFrame(scheduled);
            document.removeEventListener('visibilitychange',visibility);
            signal.removeEventListener('abort',stop);
            stream.dispose();
        }
        return length;
    }
    function fail(error:unknown){
        if(stopped())return;
        stop();
        input.onError(error instanceof Error?error:Error(String(error)));
    }
    function check(time:number){
        if(encoder.error)throw encoder.error;
        if(encoder.full||time>=maxSeconds){
            stop();
            input.onFull?.();
            return false;
        }
        return true;
    }
    function present(){
        if(stopped())return;
        try{
            const time=clock.next(performance.now());
            if(time!==undefined&&check(time))encoder.offer(()=>stream.render(output),time);
        }catch(error){fail(error)}
    }
    // An entirely static pose may have no presentations at all. Still report
    // duration, encoder failures and time limits, without requesting a draw.
    function progress(){
        if(stopped())return;
        try{
            const time=clock.elapsed(performance.now());
            if(!check(time))return;
            if(time-lastNotice>=.1){
                lastNotice=time;
                input.onProgress?.(time);
            }
            if(!stopped())scheduled=requestAnimationFrame(progress);
        }catch(error){fail(error)}
    }
    function visibility(){clock.visibility(document.hidden,performance.now())}
    try{
        // Do this synchronously so the start button captures the displayed
        // frame even when a newer simulation sample is already pending.
        clock.next(performance.now());
        if(!encoder.offer(()=>stream.render(output),0))throw encoder.error??Error('未能接收录制首帧');
        unsubscribe=view.onPresented(present,()=>fail(Error('录制期间模型已关闭或改变')));
        document.addEventListener('visibilitychange',visibility);
        signal.addEventListener('abort',stop,{once:true});
        visibility();
        scheduled=requestAnimationFrame(progress);
        return {stop};
    }catch(error){stop();throw error}
}
