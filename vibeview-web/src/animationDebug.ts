import {cursorId,discover,type Slot,type Controllers} from './controller.ts';
import {library} from './expression.ts';
import type {Layer} from './layers.ts';
import type {Target} from './types';
import {customSlot,readCustom,type CustomLayer} from './layerSettings.ts';
export {customSlot,readCustom,replaceCustom,type CustomLayer} from './layerSettings.ts';

export interface Adjustment {mute?:boolean;solo?:boolean;weight?:number}
export interface DebugState {
    custom:CustomLayer[];
    mix:ReadonlyMap<string,Adjustment>;
    locks:ReadonlyMap<string,string>;
}
export interface StateRequest {
    type:'state';
    slot:string;
    name:string;
    mode:'once'|'lock'|'auto';
    state?:string;
}
export type DebugEvent=StateRequest|{type:'layers';custom:CustomLayer[]}|{type:'mix';id?:string;patch?:Adjustment};
export interface AdjustmentStep {
    previous?:DebugState;
    request?:StateRequest;
}
export const layerId=(layer:Layer)=>JSON.stringify([layer.track!.slot,layer.track!.index,layer.key]);

export function startDebug(entries?:CustomLayer[]):DebugState|undefined {
    const custom=readCustom(entries);
    if(custom.length)return {custom,locks:new Map(),mix:new Map()};
}
export function canRequest(target:Target,controllers:Controllers,request:StateRequest){
    const {slot,name,state,mode}=request;
    let cursor=controllers.get(slot);
    while(cursor && cursor.name!==name)cursor=cursor.child;
    return !!cursor && (mode==='auto' || (!!state && Object.hasOwn(target.controllers?.[name]?.states??{},state)));
}
export function adjust(previous:DebugState|undefined,event:DebugEvent):DebugState|undefined {
    let {custom,mix,locks}=previous??{custom:[],mix:new Map<string,Adjustment>(),locks:new Map<string,string>()};
    if(event.type==='layers'){
        custom=readCustom(event.custom);
        const keep=new Set(custom.map(customSlot));
        const retain=([key]:[string,unknown])=>{
            const [slot]=JSON.parse(key);
            return !slot.startsWith('debug/') || keep.has(slot);
        };
        mix=new Map([...mix].filter(retain));
        locks=new Map([...locks].filter(retain));
    }else if(event.type==='mix'){
        const value=new Map(mix);
        if(event.id && event.patch){
            const next={...mix.get(event.id),...event.patch};
            if(event.patch.solo)next.mute=false;
            if(event.patch.mute)next.solo=false;
            if(next.weight===1 || !Number.isFinite(next.weight))delete next.weight;
            else next.weight=Math.max(0,Math.min(2,next.weight!));
            if(next.mute || next.solo || next.weight!==undefined)value.set(event.id,next);
            else value.delete(event.id);
        }else value.clear();
        mix=value;
    }else{
        const value=new Map(locks),key=cursorId(event.slot,event.name);
        if(event.mode==='lock')value.set(key,event.state!);
        else value.delete(key);
        locks=value;
    }
    if(custom.length || mix.size || locks.size)return {custom,mix,locks};
}
export function gain(debug:DebugState|undefined,layer:Layer,solo:boolean){
    if(!debug?.mix.size)return;
    const mix=debug.mix.get(layerId(layer));
    return mix?.mute || (solo && !mix?.solo)?0:mix?.weight;
}

const sources=new WeakMap<Target,string[]>();
export function debugSources(target:Target){
    let names=sources.get(target);
    if(names)return names;
    const keys=new Set(Object.keys(target.controllers??{}));
    if(target.functions)for(const event of library(target.functions).handlers.keys()){
        const at=event.indexOf('_ctrl_');
        if(at>0)keys.add(event.slice(0,at)+'.'+event.slice(at+6));
    }
    names=[...keys].sort();
    sources.set(target,names);
    return names;
}
export function missingSource(target:Target,entry:CustomLayer){
    if(entry.kind==='clip')return !Object.hasOwn(target.animations,entry.name);
    return !debugSources(target).includes(entry.name);
}

export function runsInManual(slot:Slot,solo:boolean){
    return slot.role==='main' || (!solo && /\.(?:pre_)?parallel_/.test(slot.name));
}
interface Plan {
    ordered:Slot[];
    skipped:Map<string,string>;
    // Before a controller runs its transition can still depend on earlier
    // writes. Guard its possible references without executing it speculatively.
    claims:Map<string,string>;
}
const plans=new WeakMap<CustomLayer[],WeakMap<Target,Map<string,Plan>>>();
export function planLayers(target:Target,custom:CustomLayer[],manual:boolean,solo:boolean):Plan{
    let models=plans.get(custom);
    if(!models)plans.set(custom,models=new WeakMap());
    let variants=models.get(target);
    if(!variants)models.set(target,variants=new Map());
    const mode=manual?(solo?'solo':'manual'):'game',cached=variants.get(mode);
    if(cached)return cached;
    const {ordered,aliases}=discover(target);
    const base=manual?ordered.filter(s=>runsInManual(s,solo)):ordered;
    const skipped=new Map<string,string>(),claims=new Map<string,string>(),reserved=new Set<string>();
    const before:Slot[]=[],after:Slot[]=[];
    const references=new Map<string,Set<string>>();
    function reserve(name:string,owner=name,depth=1){
        if(reserved.has(name) || depth>5)return;
        reserved.add(name);
        const definition=target.controllers?.[name];
        if(!definition)return;
        const keys=references.get(owner)??new Set<string>();
        references.set(owner,keys);
        for(const [state,data] of Object.entries(definition.states)){
            for(const ref of data.animations)keys.add(aliases.get(ref.name)??ref.name);
            if(state.startsWith('ysm-entry-'))reserve(name+'.'+state.slice(10),owner,depth+1);
        }
    }
    for(const slot of base)if(!manual || slot.role!=='main')reserve(slot.name);
    for(const entry of custom){
        const name=customSlot(entry);
        if(missingSource(target,entry)){skipped.set(name,'引用失效');continue}
        if(entry.kind==='controller'){
            if(reserved.has(entry.name)){skipped.set(name,'控制器已由模型或上级调度');continue}
            reserve(entry.name);
        }
        (entry.side==='before'?before:after).push({name,role:entry.side,action:entry.name,custom:entry});
    }
    const at=base.findIndex(s=>s.role==='main');
    const slots=[...base.slice(0,at),...before,...base.slice(at),...after];
    const later=new Map<string,string>();
    for(let i=slots.length-1;i>=0;i--){
        const slot=slots[i],entry=slot.custom;
        if(entry?.kind==='clip'){
            const owner=later.get(entry.name);
            if(owner)claims.set(slot.name,owner);
            continue;
        }
        if(manual && slot.role==='main')continue;
        const owner=entry?.name??slot.name;
        for(const key of references.get(owner)??[])later.set(key,owner);
        if(!entry && slot.action)later.set(Object.hasOwn(target.animations,slot.action)?slot.action:
            aliases.get(slot.action.slice(slot.action.indexOf('/')+1))??slot.action,owner);
    }
    const result={ordered:slots,skipped,claims};
    variants.set(mode,result);
    return result;
}
