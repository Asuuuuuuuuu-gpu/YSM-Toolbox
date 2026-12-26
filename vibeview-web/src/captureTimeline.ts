import {defaultGame} from './gameplay.ts';
import {feedback} from './feedback.ts';
import {sampleEffects} from './effectSampler.ts';
import type {EffectFrame} from './effectFrame';
import {emptyEquipment} from './molangHost.ts';
import {environment} from './playback.ts';
import {emptySimulation,stepSimulation} from './scheduler.ts';
import {centerLook,writeLook} from './look.ts';
import type {ScriptContext} from './controller.ts';
import type {Target} from './types.ts';
import type {Runtime} from './runtime.ts';

export const maxSeekSteps=240;

export interface Sequence {
    start:number;end:number;loops:number;fps:number;
    signal:AbortSignal;shouldStop?:()=>boolean;onProgress?:(seconds:number)=>void;
    encoder:{
        readonly full:boolean;
        readonly error?:Error;
        write(canvas:HTMLCanvasElement,time:number):Promise<void>;
    };
    draw:(time:number,loop:number)=>HTMLCanvasElement|Promise<HTMLCanvasElement>;
    complete?:(end:number,loop:number)=>void|Promise<void>;
}

export function sequenceTiming({start,end,loops,fps}:Pick<Sequence,'start'|'end'|'loops'|'fps'>){
    if(!Number.isFinite(start)||start<0||!Number.isFinite(end)||end<=start
        ||!Number.isInteger(loops)||loops<1||loops>10000||!Number.isInteger(fps)||fps<1||fps>60)
        throw Error('请检查起止时间、循环次数和录制帧率');
    const span=end-start,seconds=span*loops;
    const count=Math.max(1,Math.ceil(seconds*fps-1e-9));
    if(!Number.isSafeInteger(count))throw Error('录制时长超出范围');
    return {span,seconds,count};
}

// Use integer indices on one output clock. A partial last interval ends at
// the requested time. The exact endpoint runs its scripts but adds no frame.
export async function recordSequence(options:Sequence){
    const {start,end,fps,loops,signal,encoder,draw,complete,shouldStop,onProgress}=options;
    const {span,seconds,count}=sequenceTiming(options);
    let written=0,loop=0;
    const elapsed=()=>Math.min(seconds,written/fps);
    while(written<count){
        signal.throwIfAborted();
        if(encoder.error)throw encoder.error;
        if(written && (shouldStop?.()||encoder.full))break;
        const stamp=written/fps;
        const local=start+Math.max(0,stamp-loop*span);
        const frame=await draw(local,loop);
        if(signal.aborted){frame.width=0;signal.throwIfAborted()}
        await encoder.write(frame,stamp);
        written++;
        signal.throwIfAborted();
        if(encoder.error)throw encoder.error;
        const time=elapsed();
        while(loop<loops && (loop+1)*span<=time+1e-10){
            if(complete)await complete(end,loop);
            signal.throwIfAborted();
            loop++;
        }
        onProgress?.(time);
    }
    signal.throwIfAborted();
    return elapsed();
}

// Every take owns its scheduler, variables, random inputs, feedback and
// checkpoint. Preserve the author's explicit overrides, world and equipment,
// without driving the live player, sound manager, controllers or Jolt world.
export function clipSampler(target:Target,key:string,fps:number,source?:Runtime){
    if(!Object.hasOwn(target.animations,key))throw Error('请选择可录制的动作');
    if(!Number.isInteger(fps)||fps<1||fps>60)throw Error('录制帧率无效');
    const equipment=source?.equipment??emptyEquipment;
    const overrides=new Map(source?.overrides);
    const game=source?{...defaultGame,world:source.game.world}:defaultGame;
    const log=feedback();
    const context:ScriptContext={inputs:new Map(),variables:new Map(),dynamics:new Map(),overrides,feedback:log};
    let frame=emptySimulation();
    let effectFrame:EffectFrame|undefined;
    const step=(clock:number)=>{
        context.inputs=environment('idle',new Map(),equipment);
        context.inputs.set('query.life_time',clock);
        writeLook(context.inputs,overrides,centerLook,false);
        frame=stepSimulation({context,clock,previous:frame,target,action:key,equipment,game,
            manual:{loop:false,solo:true}});
        effectFrame=sampleEffects(target,context,clock,clock);
    };
    // Warm up a trimmed take before emitting its first frame. Direct seeks
    // on very long clips still process all intervening timeline instructions.
    return (time:number)=>{
        if(!Number.isFinite(time)||time<0||time<frame.clock)throw Error('单动画采样时间无效');
        if(!frame.initialized)step(0);
        const gap=(time-frame.clock)*fps;
        const prior=frame.clock;
        if(gap<=maxSeekSteps)for(let i=1;i<gap-1e-9;i++)step(prior+i/fps);
        if(time>frame.clock)step(time);
        return {pose:frame.pose,tints:log.tints,variables:context.variables,layers:frame.layers,
            effectFrame:source?.effectsOff?undefined:effectFrame};
    };
}

// A slow frame crosses multiple deadlines. Deliver the latest displayed pose
// once and keep fractional phase, rather than replaying missed time steps.
export function liveClock(fps:number,now:number){
    if(!Number.isInteger(fps)||fps<1||fps>60)throw Error('录制帧率无效');
    let origin=now,hidden:number|undefined,deadline=0;
    const elapsed=(stamp:number)=>Math.max(0,((hidden??stamp)-origin)/1000);
    return {
        elapsed,
        visibility(hide:boolean,stamp:number){
            if(hide)hidden??=stamp;
            else if(hidden!==undefined){
                origin+=Math.max(0,stamp-hidden);
                hidden=undefined;
            }
        },
        next(stamp:number){
            if(hidden!==undefined)return;
            const time=elapsed(stamp);
            const index=Math.floor((time+.0005)*fps);
            if(index<deadline)return;
            deadline=index+1;
            return time;
        },
    };
}
