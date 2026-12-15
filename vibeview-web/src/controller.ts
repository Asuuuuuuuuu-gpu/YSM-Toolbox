import {clearEffects,emitEffect,type Feedback} from './feedback.ts';
import {copyInputs,overlay,type Variables} from './molangHost.ts';
import {evaluateNumber,library} from './expression.ts';
import {slots,type Layer,type Role} from './layers.ts';
import {runInstructions,type Dynamics} from './timeline.ts';
import type {ControllerState,Target} from './types';

export interface Cursor {
    name:string;
    state:string;
    data:ControllerState;
    startedAt:number;
    child?:Cursor;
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
}

export function leaf(cursor:Cursor):Cursor {
    while(cursor.child)cursor=cursor.child;
    return cursor;
}

interface Slot {name:string;action:string;role:Role}
const discoveries=new WeakMap<Target,{ordered:Slot[];aliases:Map<string,string>}>();

export function discover(target:Target) {
    const cached=discoveries.get(target);
    if(cached)return cached;
    const aliases=new Map<string,string>();
    for(const key of Object.keys(target.animations))aliases.set(key.slice(key.indexOf('/')+1),key);
    const category=target.kind??'player';
    const declared=Object.keys(target.controllers??{});
    if(target.functions)for(const event of library(target.functions).handlers.keys()){
        if(event.startsWith(category+'_ctrl_'))declared.push(event.replace(category+'_ctrl_',category+'.'));
    }
    const names=declared.filter(name=>name.startsWith(category+'.') && name.split('.').length===2).sort();
    const ordered:Slot[]=[];
    function register(role:Role,...groups:string[]) {
        for(const group of groups){
            const base=category+'.'+group;
            const parallel=group.endsWith('parallel');
            const multiple=group.startsWith('pre_') || group.startsWith('post_') || parallel || group==='armor';
            const matches=names.filter(name=>(!parallel && name===base) || (multiple && name.startsWith(base+'_')));
            const known=slots.map(slot=>({...slot,name:slot.name.replace('player.',category+'.')})).filter(slot=>slot.name===base || (parallel && slot.name.startsWith(base+'_')));
            const builtins=group==='armor'?['feet','legs','chest','head'].map(s=>'player.armor_'+s):
                ['hold_mainhand','hold_offhand','vehicle','passenger','swing','use','move','ride'].includes(group)?[base]:[];
            const keys=new Set([...matches,...known.map(slot=>slot.name),...builtins]);
            for(const name of group==='armor'?[...new Set([...builtins,...keys])]:[...keys].sort()){
                const action=known.find(slot=>slot.name===name)?.action??'';
                ordered.push({name,role,action});
            }
        }
    }
    if(category==='vehicle'||category==='projectile'){
        if(category==='vehicle')register('before','pre_parallel');
        register('before','pre_main');
        register('main','main');
        if(category==='vehicle')register('overlay','move','ride');
        register('overlay','post_main');
        register('after','parallel');
        const result={ordered,aliases};
        discoveries.set(target,result);
        return result;
    }
    register('before','pre_parallel','vehicle','pre_main');
    register('main','main');
    register('overlay','post_main','pre_hold','hold_offhand','hold_mainhand','post_hold',
        'pre_swing','swing','post_swing','pre_use','use','post_use','passenger');
    for(const name of ['player.cap','player.gui_hover','player.gui_focus'])
        ordered.push({name,role:'overlay',action:''});
    register('after','parallel');
    register('overlay','armor');
    const result={ordered,aliases};
    discoveries.set(target,result);
    return result;
}

export function references(target:Target,cursor:Cursor,role:Layer['role']) {
    const result:Layer[]=[];
    for(const {name,condition} of cursor.data.animations){
        const key=discover(target).aliases.get(name)??name;
        if(Object.hasOwn(target.animations,key)){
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
    const values=scriptValues(context);
    // No animation context is installed while choosing a state.
    return cursor.data.transitions.find(({condition})=>condition===undefined || evaluateNumber(condition,0,values))?.target;
}

function exit(cursor:Cursor,context:Context) {
    if(cursor.child)exit(cursor.child,context);
    runInstructions(cursor.data.onExit,0,context.variables,context.inputs,context.overrides,context.dynamics);
}

export function advance(name:string,previous:Cursor|undefined,context:Context,depth=1):Cursor|undefined {
    const definition=context.target.controllers?.[name];
    if(!definition)return;
    let cursor=previous;
    const visited=new Set<string>();
    completion(cursor,context);
    let destination=cursor?nextState(cursor,context):definition.initialState;
    while(destination && !visited.has(destination) && Object.hasOwn(definition.states,destination)){
        visited.add(destination);
        if(cursor){
            clearEffects(context.feedback);
            exit(cursor,context);
        }
        const data=definition.states[destination];
        cursor={name,state:destination,data,startedAt:context.clock};
        runInstructions(data.onEntry,0,context.variables,context.inputs,context.overrides,context.dynamics);
        for(const sound of data.soundEffects??[])emitEffect(context.feedback,sound);
        if(data.animations.length && destination!=='ysm-builtin' && !destination.startsWith('ysm-entry-'))break;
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
