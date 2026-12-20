import {clearEffects,emitEffect,type Feedback} from './feedback.ts';
import {copyInputs,overlay,type Variables} from './molangHost.ts';
import {evaluateNumber,library} from './expression.ts';
import {slots,type Layer,type Role} from './layers.ts';
import {firstPersonClip} from './modelDefaults.ts';
import {runInstructions,type Dynamics} from './timeline.ts';
import type {ControllerState,Target} from './types';
import type {CustomLayer,StateRequest} from './animationDebug.ts';

export const cursorId=(slot:string,name:string)=>JSON.stringify([slot,name]);
export interface Decision {
    name:string;
    state:string;
    clock:number;
    tests:{result?:number;reads:Map<string,string>}[];
}

export interface Cursor {
    name:string;
    state:string;
    data:ControllerState;
    startedAt:number;
    child?:Cursor;
    from?:string;
}
export type Controllers=ReadonlyMap<string,Cursor>;
export interface ScriptContext {
    feedback?:Feedback;
    inputs:Map<string,number>;
    overrides:ReadonlyMap<string,number>;
    variables:Variables;
    dynamics:Dynamics;
}
interface Context extends ScriptContext {
    target:Target;
    clock:number;
    previousLayers:Layer[];
    slot?:string;
    locks?:ReadonlyMap<string,string>;
    request?:StateRequest;
    trace?:{name:string;last?:Decision};
}

export function leaf(cursor:Cursor):Cursor {
    while(cursor.child)cursor=cursor.child;
    return cursor;
}

export interface Slot {name:string;action:string;role:Role;custom?:CustomLayer}
const discoveries=new WeakMap<Target,{ordered:Slot[];aliases:Map<string,string>}>();

export function discover(target:Target) {
    const cached=discoveries.get(target);
    if(cached)return cached;
    const aliases=new Map<string,string>();
    for(const key of Object.keys(target.animations)){
        if(!firstPersonClip(target,key))aliases.set(key.slice(key.indexOf('/')+1),key);
    }
    const category=target.kind??'player';
    const declared=Object.keys(target.controllers??{});
    if(target.functions)for(const event of library(target.functions).handlers.keys()){
        if(event.startsWith(category+'_ctrl_'))declared.push(event.replace(category+'_ctrl_',category+'.'));
    }
    const defaults=new Map(slots.map(slot=>[slot.name.replace('player.',category+'.'),slot.action]));
    const names=[...declared,...defaults.keys()].filter(name=>name.startsWith(category+'.') && name.split('.').length===2).sort();
    const ordered:Slot[]=[];
    function register(role:Role,...groups:string[]) {
        for(const group of groups){
            const base=category+'.'+group;
            const parallel=group.endsWith('parallel');
            const multiple=group.startsWith('pre_') || group.startsWith('post_') || parallel || group==='armor';
            const builtins=group==='armor'?['feet','legs','chest','head'].map(s=>'player.armor_'+s):
                ['hold_mainhand','hold_offhand','vehicle','passenger','swing','use','move','ride'].includes(group)?[base]:[];
            const keys=new Set(builtins);
            for(const name of names)if((!parallel && name===base) || (multiple && name.startsWith(base+'_')))keys.add(name);
            for(const name of group==='armor'?keys:[...keys].sort()){
                ordered.push({name,role,action:defaults.get(name)??''});
            }
        }
    }
    if(category!=='projectile')register('before','pre_parallel');
    if(category==='player')register('before','vehicle');
    register('before','pre_main');
    register('main','main');
    if(category==='vehicle')register('overlay','move','ride');
    register('overlay','post_main');
    if(category==='player'){
        register('overlay','pre_hold','hold_offhand','hold_mainhand','post_hold',
            'pre_swing','swing','post_swing','pre_use','use','post_use','passenger');
        for(const name of ['player.cap','player.gui_hover','player.gui_focus'])
            ordered.push({name,role:'overlay',action:''});
    }
    register('after','parallel');
    if(category==='player')register('overlay','armor');
    const result={ordered,aliases};
    discoveries.set(target,result);
    return result;
}

export function references(target:Target,cursor:Cursor,role:Layer['role']) {
    const result:Layer[]=[];
    const {aliases}=discover(target);
    for(const {name,condition} of cursor.data.animations){
        const key=aliases.get(name)??name;
        if(Object.hasOwn(target.animations,key) && !firstPersonClip(target,key)){
            result.push({key,clip:target.animations[key],role,controller:cursor.name,condition,startedAt:cursor.startedAt});
        }
    }
    return result;
}

export function scriptValues(context:ScriptContext){
    const {inputs,variables,overrides,dynamics}=context;
    return Object.assign(overlay(copyInputs(inputs),variables,overrides),{sampling:dynamics,writes:variables,overrides});
}

// Bedrock checks the players *before* advancing them. A player which
// finishes on this sample cannot change state until the next evaluation.
function completion(cursor:Cursor|undefined,context:Context,entered=false){
    const active=entered?[]:context.previousLayers.filter(l=>l.controller===cursor?.name && l.applied);
    const any=!!cursor && (!active.length || active.some(l=>l.finished));
    const all=!!cursor && active.every(l=>l.finished);
    context.inputs.set('query.any_animation_finished',Number(any));
    context.inputs.set('query.all_animations_finished',Number(all));
}
function nextState(cursor:Cursor,context:Context) {
    if(!cursor.data.transitions.length)return;
    const values:ReturnType<typeof scriptValues>&{reads?:Map<string,string>}=scriptValues(context);
    // No animation context is installed while choosing a state.
    let decision:Decision|undefined;
    if(context.trace?.name===cursor.name){
        decision={name:cursor.name,state:cursor.state,clock:context.clock,tests:[]};
        context.trace.last=decision;
    }
    for(const {target,condition} of cursor.data.transitions){
        if(decision)values.reads=new Map();
        const result=condition===undefined?1:evaluateNumber(condition,0,values);
        if(decision)decision.tests.push({result,reads:values.reads!});
        if(result)return target;
    }
}

export function exitController(cursor:Cursor,context:ScriptContext) {
    if(cursor.child)exitController(cursor.child,context);
    runInstructions(cursor.data.onExit,0,context.variables,context.inputs,context.overrides,context.dynamics);
}

export function advance(name:string,previous:Cursor|undefined,context:Context,depth=1):Cursor|undefined {
    const definition=context.target.controllers?.[name];
    if(!definition)return;
    let cursor=previous;
    const visited=new Set<string>();
    completion(cursor,context);
    const request=context.request?.name===name?context.request:undefined;
    const locked=context.locks?.size?context.locks.get(cursorId(context.slot!,name)):undefined;
    // Editing a child must not evaluate its parent's automatic edges first.
    // A locked node can still run its players and its child on every tick.
    let destination=locked?(locked===cursor?.state?undefined:locked):
        request?.mode==='once'?request.state:
        cursor?(context.request && !request?undefined:nextState(cursor,context)):definition.initialState;
    while(destination && !visited.has(destination) && Object.hasOwn(definition.states,destination)){
        visited.add(destination);
        if(cursor){
            clearEffects(context.feedback);
            exitController(cursor,context);
        }
        const data=definition.states[destination];
        cursor={name,state:destination,data,startedAt:context.clock,from:cursor?.state};
        runInstructions(data.onEntry,0,context.variables,context.inputs,context.overrides,context.dynamics);
        for(const sound of data.soundEffects??[])emitEffect(context.feedback,sound);
        if(locked || (data.animations.length && destination!=='ysm-builtin' && !destination.startsWith('ysm-entry-')))break;
        completion(cursor,context,true);
        destination=nextState(cursor,context);
    }
    if(cursor?.state.startsWith('ysm-entry-') && depth<5){
        const childName=name+'.'+cursor.state.slice('ysm-entry-'.length);
        const child=advance(childName,cursor.child,context,depth+1);
        if(child!==cursor.child)return {...cursor,child};
    }
    return cursor;
}

export function blendProgress(duration:number,remaining:number,points?:ControllerState['blendPoints']) {
    if(remaining<=0 || duration<=0)return 1;
    const elapsed=duration-remaining;
    if(!points?.length)return elapsed/duration;
    const index=points.findIndex(point=>point.time>=elapsed);
    if(index<0)return 1;
    if(index===0)return 1-points[0].value;
    const start=points[index-1],end=points[index];
    const fraction=(elapsed-start.time)/(end.time-start.time);
    return 1-(start.value+fraction*(end.value-start.value));
}
