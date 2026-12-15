import {copyInputs} from './molangHost.ts';
import {loopTime} from './clock.ts';
import {evaluateNumber} from './expression.ts';
import type {Dynamics} from './dynamics.ts';
import type {Clip,ControllerState,Frame,Tracks,Value} from './types';

type State = ReadonlyMap<string,number>;
export type Role = 'before'|'main'|'overlay'|'after';
// Identity is stable across samples and changes on re-entry, even when
// two states reference the same animation. All clocks are in seconds.
export interface Track {
    slot:string;
    // Built-in jumps start sampling at takeoff, during the pose crossfade.
    takeoff?:number;
    request?:string;
    index:number;
    entered:number;
    blend:number;
    points?:ControllerState['blendPoints'];
    mode:'loop'|'once'|'hold';
}
export interface Layer {
    track?:Track;
    landing?:boolean;
    applied?:boolean;
    finished?:boolean;
    weight?:number;
    endingAt?:number;
    released?:boolean;
    key:string;
    clip:Clip;
    role:Role;
    controller?:string;
    condition?:Value;
    startedAt?:number;
    oneShot?:boolean;
}

// Each player owns its sound effects, even inside a shared controller.
export function layerSoundScope(layer:Layer){
    return layer.track?JSON.stringify([layer.track.slot,layer.track.index,layer.track.entered,layer.key,layer.track.request]):layer.key;
}

function parallelSlots(role:'before'|'after') {
    const prefix=role==='before'?'pre_parallel':'parallel';
    return Array.from({length:8},(_,index)=>({
        name:`player.${prefix}_${index}`, action:`main/${prefix}${index}`, role,
    }));
}
export const slots=[...parallelSlots('before'),{name:'player.main',action:'',role:'main' as const},...parallelSlots('after')];

export function selectLayers(animations:Record<string,Clip>,action:string,simulate:boolean):Layer[] {
    const result:Layer[]=[];
    for(const {action:parallel,role} of slots){
        if(!simulate && role!=='main')continue;
        const key=parallel||action;
        if(Object.hasOwn(animations,key))result.push({key,clip:animations[key],role});
    }
    return result;
}

export function entryDelay(track:Track) {
    return track.takeoff===undefined?track.blend:0;
}

export function layerElapsed(layer:Layer,mainTime:number,parallelTime:number) {
    if(layer.track){
        const elapsed=Math.max(0,parallelTime-layer.track.entered-entryDelay(layer.track));
        // Snap the last recovery sample once, including its timeline events.
        if(layer.landing && elapsed+1e-8>=layer.clip.duration)return layer.clip.duration;
        return elapsed;
    }
    return layer.role==='main'?mainTime:Math.max(0,parallelTime-(layer.startedAt??0));
}

export function localTime(layer:Layer,elapsed:number) {
    const {duration,loop}=layer.clip;
    if(!duration)return elapsed;
    if(layer.track)return layer.track.mode==='loop'?loopTime(elapsed,duration):Math.min(duration,elapsed);
    if(!layer.controller && layer.role==='main')return elapsed;
    return layer.oneShot || (layer.controller && !loop)?Math.min(duration,elapsed):loopTime(elapsed,duration);
}

export function applies(layer:Layer,elapsed:number,state:State) {
    if(layer.applied!==undefined)return layer.applied;
    return layer.condition===undefined || !!evaluateNumber(layer.condition,layer.controller?0:localTime(layer,elapsed),state);
}

export function visible(layer:Layer,elapsed:number,state:State) {
    const {loop,hold,duration}=layer.clip;
    if(layer.endingAt!==undefined)return false;
    if(layer.controller && !loop && !hold && duration>0 && elapsed>duration)return false;
    return applies(layer,elapsed,state);
}

export function sampleLayers(layers:Layer[],time:number,parallelTime:number,state:State) {
    return layers.flatMap(layer=>{
        const elapsed=layerElapsed(layer,time,parallelTime);
        if(!visible(layer,elapsed,state))return [];
        const local=localTime(layer,elapsed);
        const weight=layer.weight??(layer.clip.blendWeight==null?1:evaluateNumber(layer.clip.blendWeight,local,state));
        return weight===undefined?[]:[{...layer,time:local,weight:Math.max(0,weight)}];
    });
}

// Read an absent sample as the pose entering this layer. A defined zero is a real sample.
function sample(frames:Frame[],axis:number,time:number,state:State,weight:number,
    neutral:number,fallback:number) {
    function value(frame:Frame,post:boolean) {
        const values=post && frame.post.length ? frame.post : frame.pre.length ? frame.pre : frame.post;
        const raw=values[axis]??(values.length===1?values[0]:undefined);
        const n=evaluateNumber(raw,time,state);
        return n===undefined?undefined:neutral+(n-neutral)*weight;
    }
    let lo=0,hi=frames.length;
    while(lo<hi){const mid=(lo+hi)>>>1;if(frames[mid].time<=time)lo=mid+1;else hi=mid}
    const i=Math.max(0,lo-1),a=frames[i],b=frames[lo];
    if(time<a.time)return value(a,false);
    const left=value(a,true);
    if(!b || b.time<=a.time || time===a.time)return left;
    const right=value(b,false);
    if(left===undefined && right===undefined)return undefined;
    const start=left??fallback,end=right??fallback,t=(time-a.time)/(b.time-a.time);
    if(!a.smooth && !b.smooth)return start+(end-start)*t;
    const prev=value(frames[Math.max(0,i-1)],true)??fallback;
    const next=value(frames[Math.min(frames.length-1,lo+1)],false)??fallback;
    return .5*(2*start+(-prev+end)*t+(2*prev-5*start+4*end-next)*t*t+(-prev+3*start-3*end+next)*t*t*t);
}

export interface BonePose {rotation:number[];position:number[];scale:number[]}
const filterTracks=new WeakMap<Clip,Frame[][]>();

function responseTracks(clip:Clip) {
    const cached=filterTracks.get(clip);
    if(cached)return cached;
    const tracks:Frame[][]=[];
    const filter=(value:Value)=>typeof value==='string' && /(?:ysm\.(first|second)_order\s*\(|\bfn\.)/i.test(value);
    for(const bone of Object.values(clip.bones)){
        for(const frames of Object.values(bone)){
            if(frames.some(frame=>frame.pre.some(filter) || frame.post.some(filter)))tracks.push(frames);
        }
    }
    filterTracks.set(clip,tracks);
    return tracks;
}

// Evaluate just the active keyframes against the same named filters as the timeline.
// Subsequent viewport draws consume the snapshot without advancing the simulation.
export function sampleResponses(layers:Layer[],time:number,parallelTime:number,values:State,dynamics:Dynamics) {
    if(!layers.some(layer=>responseTracks(layer.clip).length))return;
    const inputs=Object.assign(copyInputs(values),{sampling:dynamics});
    for(const layer of sampleLayers(layers,time,parallelTime,inputs)){
        if(!layer.weight)continue;
        for(const frames of responseTracks(layer.clip)){
            for(let axis=0;axis<3;axis++)sample(frames,axis,layer.time,inputs,1,0,0);
        }
    }
}

const channels=['rotation','position','scale'] as const;
export function mixTracks(pose:BonePose,tracks:Tracks,time:number,state:State,weight:number,role:Role,
    coveredAxes=0,mainChannels?:Set<keyof Tracks>) {
    if(weight===0)return coveredAxes;
    for(let index=0;index<channels.length;index++){
        const channel=channels[index];
        const frames=tracks[channel];
        if(!frames?.length)continue;
        const out=pose[channel],neutral=channel==='scale'?1:0;
        for(let axis=0;axis<3;axis++){
            const bit=1<<(index*3+axis);
            const accumulate=(coveredAxes&bit)!==0 || (role==='after' && channel==='rotation');
            const value=sample(frames,axis,time,state,weight,neutral,accumulate?neutral:out[axis]);
            if(value===undefined)continue;
            if(!accumulate)out[axis]=value;
            else if(channel==='scale')out[axis]*=value;
            else out[axis]+=value;
            coveredAxes|=bit;
            if(role==='main')mainChannels?.add(channel);
        }
    }
    return coveredAxes;
}

export function mixBoneSamples(pose:BonePose,samples:ReturnType<typeof sampleLayers>,state:State,
    name:string,alias?:string,mainChannels?:Set<keyof Tracks>) {
    let controller:string|undefined;
    let coveredAxes=0;
    for(const layer of samples){
        if(!layer.controller || layer.controller!==controller)coveredAxes=0;
        controller=layer.controller;
        const tracks=layer.clip.bones[name]??(alias?layer.clip.bones[alias]:undefined);
        if(!tracks)continue;
        // YSM's additive rotation flag belongs only to the built-in parallel
        // predicate. A Bedrock controller combines its own animations first,
        // then replaces the preceding pose on the channels it actually writes.
        const role=layer.role==='after' && layer.controller?'overlay':layer.role;
        coveredAxes=mixTracks(pose,tracks,layer.time,state,layer.weight,role,coveredAxes,mainChannels);
    }
}
