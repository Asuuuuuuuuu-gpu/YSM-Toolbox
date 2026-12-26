import {copyInputs,overlay,type Inputs,type Variables} from './molangHost.ts';
import {loopTime,timeTolerance} from './clock.ts';
import {clearEffects,emitEffect,type Feedback} from './feedback.ts';
import type {Dynamics} from './dynamics.ts';
import {execute,inspectExpression,inspectProgram} from './expression.ts';
import {recoverSegments,segments} from './molangParser.ts';
import type {Clip,ModelFunctions,Value} from './types';
export {advanceDynamics,type Dynamics} from './dynamics.ts';

const caches=Array.from({length:3},()=>new WeakMap<readonly Value[],string[]>());
export function instructionSources(programs:readonly Value[],historical?:boolean):readonly string[]{
    const cache=caches[historical===undefined?0:historical?1:2];
    const cached=cache.get(programs);
    if(cached)return cached;
    const lines=programs.filter(p=>typeof p==='string');
    const result=[...segments(historical===false?recoverSegments(lines):lines,historical)];
    cache.set(programs,result);
    return result;
}

export function instructionSymbols(programs:readonly Value[],files?:ModelFunctions,historical?:boolean){
    const names=new Set<string>(),issues=new Set<string>();
    for(const value of programs)if(typeof value==='object')issues.add(value.bytecode);
    for(const source of segments(programs.filter(p=>typeof p==='string'),historical)){
        const program=inspectProgram(source);
        const info=inspectExpression(source,files);
        info.names.forEach(n=>names.add(n));
        program.issues.forEach(issue=>issues.add(issue));
        if(!info.supported && !program.issues.length)issues.add(source);
    }
    return {names:[...names].sort(),unsupported:issues.size};
}

export function runInstructions(programs:readonly Value[],time:number,variables:Variables,
    inputs:Inputs,overrides?:ReadonlyMap<string,number>,dynamics?:Dynamics,allowActions=true,effectAt?:number){
    const historical=inputs.host?.historicalInstructions;
    const scripts=instructionSources(programs,historical);
    if(!scripts.length)return;
    const values=Object.assign(overlay(copyInputs(inputs),variables,overrides),
        {sampling:dynamics??new Map(),writes:variables,overrides,allowActions,effectAt});
    for(const source of scripts){
        // A broken historical instruction has no writes at all. Unknown
        // host functions are distinct from syntax errors in the program.
        if(historical && inspectProgram(source).malformed)continue;
        execute(source,time,values,true);
    }
}

function after(frames:readonly {time:number}[],time:number){
    let low=0, high=frames.length;
    while(low<high){
        const middle=Math.floor((low+high)/2);
        if(frames[middle].time<=time)low=middle+1;
        else high=middle;
    }
    return low;
}

// Sound cursors reset without executing unplayed effects from the old cycle.
// Instructions intentionally flush the old cycle instead.
export function clipSounds(clip:Clip,from:number|null,to:number,loop:boolean,out:Feedback|undefined,scope?:string){
    const {soundEffects:frames,duration}=clip;
    if(!out || out.seek || !frames?.length || !Number.isFinite(to) || to<0 || (from!==null && from>=to))return;
    const finite=duration>0 && Number.isFinite(duration);
    const eps=timeTolerance(to,finite?duration:Infinity);
    const time=finite?(loop?loopTime(to,duration):Math.min(to,duration)):to;
    const start=from!==null && finite && loop?loopTime(from,duration):from;
    const wrapped=finite && loop && from!==null && to-time>from-start!+eps;
    if(wrapped)clearEffects(out,scope);
    const first=wrapped || start===null?0:after(frames,start+eps);
    const end=after(frames,time+eps);
    for(let i=first;i<end && out.sounds.length<64;i++)emitEffect(out,frames[i].effect,scope);
}

export function timelineEvents(clip:Clip,from:number|null,to:number,loop:boolean){
    const events:{at:number; time:number; programs:Value[]}[]=[];
    const {timeline,duration}=clip;
    if(!timeline?.length || !Number.isFinite(to) || to<0 ||
        (from!==null && (!Number.isFinite(from) || from>=to)))return events;
    const hasEnd=Number.isFinite(duration) && duration>0;
    const epsilon=timeTolerance(to,hasEnd?duration:Infinity);
    const collect=(offset:number,start:number|null,time:number,boundary?:number)=>{
        const first=start===null?0:after(timeline,start+epsilon);
        const end=boundary===undefined?after(timeline,time+epsilon):timeline.length;
        for(let index=first;index<end;index++){
            const frame=timeline[index];
            const at=boundary!==undefined && frame.time>=duration?boundary:offset+frame.time;
            events.push({at:Math.min(at,to),time,programs:frame.programs});
        }
    };
    if(!loop || !hasEnd || !Number.isFinite(to/duration)){
        if(hasEnd && from!==null && from+epsilon>=duration)return events;
        const finish=hasEnd && to+epsilon>=duration;
        if(finish)collect(0,from,duration,duration);
        else collect(0,from,to);
        return events;
    }
    const start=from===null?null:loopTime(from,duration);
    const time=loopTime(to,duration);
    const firstCycle=from===null?0:Math.round((from-start!)/duration);
    const lastCycle=Math.round((to-time)/duration);
    const wrapped=lastCycle>firstCycle;
    // Compute both sides of a boundary with the same multiplication. Their
    // timestamps must be identical so the stable sort keeps end before start.
    if(wrapped)collect(firstCycle*duration,start,duration,(firstCycle+1)*duration);
    collect(lastCycle*duration,wrapped?null:start,time);
    return events;
}
