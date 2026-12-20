import {catalogActions,catalogLabel,CatalogPreview} from './catalog.ts';
import {maxSeekSteps} from './captureTimeline.ts';
import {initialTarget} from './modelDefaults.ts';
import type {Bundle} from './types';

const labels={base:'默认展示',hover:'悬停',fade:'移出',focus:'选中'} as const;
export type CardAction=keyof typeof labels;
export const maxSeconds=30;

export function cardSource(bundle:Bundle){
    const target=initialTarget(bundle);
    const actions=catalogActions(target,bundle.previewAnimation);
    const name=bundle.catalog?.displayName?.trim()||bundle.name?.trim()||'模型';
    const label=catalogLabel(name);
    const choices=(Object.keys(labels) as CardAction[]).filter(id=>id==='base'||actions[id]).map(id=>{
        const key=actions[id];
        const length=target.animations[key]?.duration;
        const duration=length>0 && Number.isSafeInteger(Math.round(length*100))?length:undefined;
        const seconds=duration?Math.max(.01,Math.round(duration*100)/100):3;
        return {id,key,label:labels[id],seconds,duration};
    });
    return {target,actions,label,choices,disableRotation:bundle.catalog?.disableRotation};
}
export type CardSource=ReturnType<typeof cardSource>;

export function cardSampler(source:CardSource,id:CardAction){
    const preview=new CatalogPreview(source.target,source.actions,source.disableRotation);
    // A leave is a falling edge. Prime that input without recording the hover frame.
    if(id==='fade')preview.sample(0,true,false);
    return (delta:number)=>preview.sample(delta,id==='hover',id==='focus',id==='fade');
}

// Match the detail sampler's warm-up limit. A distant seek advances the
// authored timeline directly instead of replaying hours of invisible frames.
export function cardSeek(source:CardSource,id:CardAction,fps:number){
    if(!Number.isInteger(fps)||fps<1||fps>60)throw Error('录制帧率无效');
    let sample=cardSampler(source,id),frame=sample(0),last=0,cycle=0;
    return async(time:number,loop:number,signal:AbortSignal)=>{
        signal.throwIfAborted();
        if(!Number.isFinite(time)||time<0)throw Error('选模采样时间无效');
        if(time<last||loop!==cycle){
            sample=cardSampler(source,id);frame=sample(0);last=0;cycle=loop;
        }
        const gap=(time-last)*fps;
        if(gap<=maxSeekSteps){
            const start=last;
            let deadline=performance.now()+6;
            for(let i=1;i<gap-1e-9;i++){
                const next=start+i/fps;
                frame=sample(next-last);last=next;
                if(i%32===0||performance.now()>=deadline){
                    await new Promise(resolve=>setTimeout(resolve,0));
                    signal.throwIfAborted();
                    deadline=performance.now()+6;
                }
            }
        }
        if(time>last)frame=sample(time-last);
        last=time;
        return frame;
    };
}

// GIF delays are integer centiseconds. Round frame boundaries rather than
// accumulating a rounded delay. Sample on the author's unrounded clock.
export function cardTiming(seconds:number,fps:number){
    if(!Number.isFinite(seconds)||seconds<=0||!Number.isSafeInteger(Math.round(seconds*100))||![12,20,24,30].includes(fps))
        throw Error('请检查录制时长和帧率');
    const ticks=Math.max(1,Math.round(seconds*100));
    const count=Math.max(1,Math.round(seconds*fps));
    const boundary=(index:number)=>Math.round(ticks*index/count);
    return {count,seconds,step:seconds/count,delay:(index:number)=>10*(boundary(index+1)-boundary(index))};
}

// Used for both preview and encoding. A custom take may span several action
// cycles. Restart the complete GUI state (including the fade edge) or freeze
// the composed pose, so parallel layers cannot drift after the action ends.
export function cardSequence(source:CardSource,id:CardAction,timing:ReturnType<typeof cardTiming>,loop:boolean){
    const duration=source.choices.find(choice=>choice.id===id)?.duration;
    let sample=cardSampler(source,id);
    // A track enters at its first sample. Even a one-frame take that only
    // paints the endpoint needs the initial pose and time-zero instructions.
    let frame=sample(0);
    let last=0,cycle=0;
    return (index:number)=>{
        let at=loop?index*timing.step:timing.count===1?timing.seconds:timing.seconds*(index/(timing.count-1));
        if(duration && loop){
            const turn=Math.floor(at/duration+1e-10);
            if(turn!==cycle){
                sample=cardSampler(source,id);
                frame=sample(0);last=0;cycle=turn;
            }
            at=Math.max(0,at-turn*duration);
        }else if(duration)at=Math.min(at,duration);
        if(at>last)frame=sample(at-last);
        last=at;
        return frame;
    };
}

export function cardFileName(model:string,action:CardAction){
    const stem=Array.from(model.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').trim()).slice(0,72).join('');
    return (stem||'模型')+'-'+labels[action]+'.gif';
}
