import {Euler,Quaternion} from 'three';
import {blendProgress} from './controller.ts';
import {layerElapsed,localTime,mixTracks,type BonePose,type Layer,type Track} from './layers.ts';
import type {Bone,Target,Tracks} from './types';

const radians=Math.PI/180;
const channels=['rotation','position','scale'] as const;
export const releaseSeconds=3/20;
const axes=7;

const rest=[0,0,0];
const skeletons=new WeakMap<Target,Map<string,Bone>>();
const trackEntries=new WeakMap<Record<string,Tracks>,[string,Tracks][]>();
function entries(bones:Record<string,Tracks>){
    let list=trackEntries.get(bones);
    if(!list)trackEntries.set(bones,list=Object.entries(bones));
    return list;
}
export function skeleton(target:Target){
    const cached=skeletons.get(target);
    if(cached)return cached;
    const bones=new Map<string,Bone>();
    for(const list of Object.values(target.geometry??{}))for(const bone of list)bones.set(bone.name,bone);
    for(const bone of target.geometry?.main??[])bones.set(bone.name,bone);
    skeletons.set(target,bones);
    return bones;
}

interface Values extends BonePose {
    mask:number;
    // Keep the additive parallel rotation out of a lower slot's next source.
    beforeAdd?:number[];
}
function neutral():Values{
    return {mask:0,rotation:[0,0,0],position:[0,0,0],scale:[1,1,1]};
}
const bind=neutral();
type Bones=Map<string,Values>;
interface Release {time:number;value:number[]}
export interface PoseFrame {
    clock:number;
    bones:Bones;
    sources:Map<Track,Bones>;
    samples:Map<Track,Bones>;
    releases:Map<string,(Release|undefined)[]>;
}
export function emptyPose(clock=0):PoseFrame {
    return {clock,bones:new Map(),sources:new Map(),samples:new Map(),releases:new Map()};
}

// The last airborne sample may predate the entire exit blend (a long frame
// or a seek). Don't use its folded limbs as the source of a second blend or
// release. Leave unrelated channels and the Molang history untouched.
export function landedPose(previous:PoseFrame,jump:Track):PoseFrame {
    const samples=previous.samples.get(jump);
    if(!samples)return previous;
    const bones=new Map(previous.bones);
    for(const [name,{mask}] of samples){
        const old=bones.get(name);
        if(!old)continue;
        const value={...old,mask:old.mask&~mask};
        if(!value.mask){bones.delete(name);continue}
        if(mask&axes)value.beforeAdd=undefined;
        for(let i=0;i<channels.length;i++){
            const key=channels[i],bits=(mask>>(3*i))&axes;
            if(bits)value[key]=old[key].map((x,axis)=>bits&(1<<axis)?bind[key][axis]:x);
        }
        bones.set(name,value);
    }
    return {...previous,bones};
}

const euler=new Euler(0,0,0,'ZYX'),qa=new Quaternion(),qb=new Quaternion();
export function interpolate(start:number[],end:number[],progress:number,initial?:number[]){
    if(progress===0)return start.slice();
    if(progress===1)return end.slice();
    if(!initial)return start.map((n,i)=>n+(end[i]-n)*progress);
    // Same ZYX quaternion nlerp as YSM MathUtil.lerpRotationValues. Convert
    // back to model degrees without changing the bone's bind rotation.
    const [x=0,y=0,z=0]=initial;
    qa.setFromEuler(euler.set(x-start[0]*radians,y-start[1]*radians,z+start[2]*radians));
    qb.setFromEuler(euler.set(x-end[0]*radians,y-end[1]*radians,z+end[2]*radians));
    const b=qa.dot(qb)<0?-progress:progress,a=1-progress;
    qa.set(qa.x*a+qb.x*b,qa.y*a+qb.y*b,qa.z*a+qb.z*b,qa.w*a+qb.w*b).normalize();
    euler.setFromQuaternion(qa,'ZYX');
    return [(x-euler.x)/radians,(y-euler.y)/radians,(euler.z-z)/radians];
}

function boneAt(bones:Bones,name:string){
    let result=bones.get(name);
    if(!result)bones.set(name,result=neutral());
    return result;
}

// Every controller commits its own weighted animation queue before the next
// slot observes the model. Only the small active set keeps release history.
export class PoseMixer {
    readonly frame:PoseFrame;
    private readonly previous:PoseFrame;
    private readonly skeleton:Map<string,Bone>;
    private readonly unresolved=new Map<string,number>();
    private readonly retain:boolean;

    constructor(target:Target,previous:PoseFrame,clock:number,retain=false){
        this.retain=retain;
        this.frame=emptyPose(clock);
        this.previous=previous;
        this.skeleton=skeleton(target);
    }

    private initial(name:string,rotation:boolean){
        return rotation?this.skeleton.get(name)?.rotation??rest:undefined;
    }

    add(layers:Layer[],state:ReadonlyMap<string,number>,reuse=false,cacheFrom=this.previous.samples){
        if(!layers.length)return;
        const {frame,previous}=this,clock=frame.clock;
        const first=layers[0],track=first.track!;
        const remaining=track.blend-(clock-track.entered);
        const beginning=remaining>0 && track.blend>0;
        const progress=beginning?blendProgress(track.blend,remaining,track.points):1;
        const sources=previous.sources.get(track)??previous.bones;
        if(beginning)frame.sources.set(track,sources);
        // A lone full-weight layer is already the complete queue. Keep its
        // cached samples immutable when combining it with later slots.
        const single=layers.length===1 && first.endingAt===undefined && (first.weight??1)===1 && first.gain===undefined;
        let queue:Bones=new Map();
        const ending=layers.some(l=>l.endingAt!==undefined)?new Map<string,number[]>():undefined;
        for(const layer of layers){
            const player=layer.track!;
            const elapsed=layerElapsed(layer,0,clock);
            const time=localTime(layer,elapsed);
            const ended=layer.endingAt!==undefined;
            const weight=(layer.weight??1)*(layer.gain??1);
            const cache=this.retain || player.mode==='once' || !layer.controller;
            const prior=cacheFrom.get(player);
            if(layer.applied===false){
                if(prior)frame.samples.set(player,prior);
                continue;
            }
            let samples:Bones;
            if(ended || reuse){
                if(!prior)continue;
                samples=prior;
            }else{
                samples=new Map();
                for(const [name,tracks] of entries(layer.clip.bones)){
                    // AnimationPlayer binds by exact pooled name. An absent
                    // accessory such as "neck" must never animate "AllHead".
                    if(this.skeleton.size && !this.skeleton.has(name))continue;
                    const pose=neutral();
                    pose.mask=mixTracks(pose,tracks,time,state,1,'overlay');
                    // A live track whose variable was cleared should expose
                    // its input immediately, including on a paused frame.
                    for(let i=0;i<3;i++){
                        const mask=axes<<(3*i);
                        if(tracks[channels[i]]?.length && !(pose.mask&mask))
                            this.unresolved.set(name,(this.unresolved.get(name)??0)|mask);
                    }
                    if(pose.mask)samples.set(name,pose);
                }
            }
            if(cache)frame.samples.set(player,samples);
            if(layer.gain===0)continue;
            if(single){queue=samples;continue}
            for(const [name,pose] of samples){
                const target=boneAt(queue,name);
                // A scale track disables the ending transition on this bone.
                const tail=ended?(pose.mask&(axes<<6)?Number(clock>layer.endingAt!):
                    Math.min(1,(clock-layer.endingAt!)/releaseSeconds)):0;
                const w=layer.controller?weight*(1-tail):weight;
                let tails=ending?.get(name);
                if(ending && !tails)ending.set(name,tails=[1,1,1]);
                for(let i=0;i<3;i++){
                    const key=channels[i],scale=i===2;
                    if(!(pose.mask&(axes<<(i*3))))continue;
                    if(tails)tails[i]=Math.min(tails[i],tail);
                    for(let axis=0;axis<3;axis++){
                        const bit=1<<(i*3+axis);
                        if(!(pose.mask&bit))continue;
                        target.mask|=bit;
                        const n=pose[key][axis];
                        if(scale)target[key][axis]*=1+(n-1)*w;
                        else target[key][axis]+=n*w;
                    }
                }
            }
        }
        for(const [name,input] of queue){
            const output=boneAt(frame.bones,name),from=sources.get(name)??bind;
            const tails=ending?.get(name);
            for(let i=0;i<3;i++){
                const key=channels[i],bits=input.mask&(axes<<(3*i));
                if(!bits)continue;
                const rotation=i===0,initial=this.initial(name,rotation);
                const additive=rotation && first.role==='after' && !first.controller && !beginning && first.endingAt===undefined;
                let value=input[key];
                if(beginning){
                    const src=rotation && from.beforeAdd?from.beforeAdd:from[key];
                    value=interpolate(src,value,progress,initial);
                }
                if(tails && tails[i]>0)value=interpolate(value,output[key],tails[i],initial);
                if(additive)output.beforeAdd??=output.rotation.slice();
                else if(rotation)output.beforeAdd=undefined;
                for(let axis=0;axis<3;axis++){
                    if(!(bits&(1<<(3*i+axis))))continue;
                    if(additive)output[key][axis]+=value[axis];
                    else output[key][axis]=value[axis];
                }
                output.mask|=bits;
            }
        }
    }

    finish(release=true){
        const {frame,previous}=this;
        if(!release)return frame;
        for(const [name,old] of previous.bones){
            const active=(frame.bones.get(name)?.mask??0)|(this.unresolved.get(name)??0);
            if(!(old.mask&~active))continue;
            for(let i=0;i<3;i++){
                const bits=axes<<(3*i),key=channels[i];
                if(!(old.mask&bits) || (active&bits))continue;
                const release=previous.releases.get(name)?.[i]??{time:previous.clock,value:old[key]};
                const progress=(frame.clock-release.time)/releaseSeconds;
                if(progress<0 || progress>=1)continue;
                const output=boneAt(frame.bones,name);
                output[key]=interpolate(release.value,bind[key],progress,this.initial(name,i===0));
                output.mask|=old.mask&bits;
                let pending=frame.releases.get(name);
                if(!pending)frame.releases.set(name,pending=[]);
                pending[i]=release;
            }
        }
        return frame;
    }
}
