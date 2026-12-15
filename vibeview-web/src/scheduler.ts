import {armorPoints} from './presets.ts';
import {emptyEquipment,randomStream,type Equipment} from './molangHost.ts';
import {timeTolerance} from './clock.ts';
import {advance,discover,leaf,references,scriptValues,type Controllers,type Cursor,type ScriptContext} from './controller.ts';
import {evaluateNumber,execute,library,type Commands} from './expression.ts';
import {entryDelay,layerElapsed,layerSoundScope,localTime,type Layer,type Track} from './layers.ts';
import {clipMode,gameplayChoice,type Choice,type GameInput} from './gameplay.ts';
import {worldInputs} from './world.ts';
import {historicalInstructions} from './molangParser.ts';
import {mainTransitionSeconds} from './playback.ts';
import {emptyPose,PoseMixer,releaseSeconds,skeleton,type PoseFrame} from './pose.ts';
import {advanceDynamics,clipSounds,runInstructions,timelineEvents} from './timeline.ts';
import type {Target} from './types';

interface CodedState {
    blend?:number;
    reload?:boolean;
    key?:string;
    mode?:Track['mode'];
    paused?:boolean;
}
export interface Simulation {
    coded?:ReadonlyMap<string,CodedState>;
    initialized?:boolean;
    clock:number;
    layers:Layer[];
    controllers:Controllers;
    pose:PoseFrame;
}
export function emptySimulation():Simulation{
    return {clock:0,layers:[],controllers:new Map(),pose:emptyPose()};
}

interface HostContext {
    target:Target;
    context:ScriptContext;
    previous:Simulation;
    clock:number;
    equipment?:Equipment;
    game?:GameInput;
}
interface Step extends HostContext {
    action:string;
    manual?:{loop:boolean};
    takeoff?:number;
    landed?:boolean;
    gui?:{base:string;hover:string;focus:string;fade:string};
    seek?:boolean;
}

function bindMolangHost({context,target,game,equipment,previous,clock}:HostContext){
    Object.assign(context.inputs,{host:{feedback:context.feedback,targetId:target.id,world:game?.world,functions:target.functions,
        equipment:equipment??emptyEquipment,bones:skeleton(target),historicalInstructions:historicalInstructions(target.originVersion),
        previous:previous.pose.bones,random:randomStream(clock)}});
}

function resolveBuiltin(slot:string,fallback:string,step:Step,aliases:Map<string,string>,prior?:Layer):Choice{
    const {target,action,gui,game,equipment,context}=step;
    const resolve=(key:string)=>Object.hasOwn(target.animations,key)?key:
        aliases.get(key.slice(key.indexOf('/')+1))??key;
    const file=(name:string,blend=.1):Choice=>{
        const key=resolve('main/'+name);
        return {key,blend,mode:target.animations[key]?clipMode(target.animations[key]):undefined};
    };
    switch(slot){
        case 'vehicle.main':
        case 'projectile.main':return file(action.slice(5));
        case 'vehicle.move':return file(Math.abs(context.inputs.get('query.ground_speed')??0)>1?'forward':'idle');
        case 'vehicle.ride':return file(context.inputs.get('query.has_rider')?'has_ride':'not_ride');
        case 'player.main':
            return {key:resolve(action),mode:action==='main/death'||action==='main/attacked'?'once':'loop',
                request:action==='main/attacked'?String(game?.hitId):undefined};
        case 'player.cap':{
            if(gui)return {key:gui.base};
            const extra=game?.extra;
            if(!extra || !Object.hasOwn(target.animations,extra.key))return {key:''};
            return {key:extra.key,mode:clipMode(target.animations[extra.key]),request:String(extra.serial)};
        }
        case 'player.gui_hover':return {key:gui?.hover??''};
        case 'player.gui_focus':return {key:gui?.focus??''};
        default:
            if(fallback)return {key:resolve(fallback)};
            if(!gui && game && equipment)return gameplayChoice(slot,target,aliases,
                equipment,game,context.inputs,prior);
            return {key:''};
    }
}

// Physical contact takes precedence over animation length for Molang. Allow a
// short first cycle to finish on the ground without delaying another jump or
// taking control away from a custom controller, a ride, a hit or a mode change.
function finishJump(step:Step,last:Layer|undefined){
    if(!last || last.track?.takeoff===undefined || !(step.landed || last.landing))return false;
    if(!['main/idle','main/walk','main/run','main/sneak','main/sneaking'].includes(step.action))return false;
    const end=last.track.entered+last.clip.duration;
    return end-step.clock<=.2 && step.clock-end<releaseSeconds &&
        layerElapsed(last,0,step.previous.clock)<last.clip.duration;
}

function begin(layer:Layer,slot:string,index:number,cursor:Cursor|undefined,step:Step,
    commands:Commands|undefined,choice:Choice|undefined):Track{
    const {clip,controller}=layer;
    const blend=commands?.blend??cursor?.data.blendTransition??choice?.blend??
        (!cursor && slot==='player.main'?mainTransitionSeconds:0);
    const mode=commands?.mode??choice?.mode??(controller || commands?.animation?clipMode(clip):layer.oneShot?'once':'loop');
    return {slot,index,entered:step.clock,blend,points:cursor?.data.blendPoints,mode,request:choice?.request};
}

function instructions(layer:Layer,from:number|null,to:number,context:ScriptContext){
    if(!layer.clip.timeline?.length)return;
    for(const event of timelineEvents(layer.clip,from,to,layer.track!.mode==='loop'))
        runInstructions(event.programs,event.time,context.variables,context.inputs,context.overrides,context.dynamics,layer.applied!==false);
}

function processPlayer(layer:Layer,prior:Layer|undefined,step:Step){
    const {previous,context,clock}=step;
    const {clip,track,condition}=layer;
    const {entered,mode}=track!;
    const start=entered+entryDelay(track!);
    const elapsed=layerElapsed(layer,0,clock);
    const eps=timeTolerance(clock,clip.duration || 1);
    layer.applied=condition===undefined || !!evaluateNumber(condition,0,scriptValues(context));
    layer.finished=prior?.finished??false;
    if(clock+eps>=start && prior?.endingAt===undefined){
        // A normal entry blend delays the timeline. Takeoff overlaps it.
        const from=!prior || previous.clock+eps<start?null:layerElapsed(layer,0,previous.clock);
        if(layer.applied && !step.seek && !step.gui && clip.soundEffects?.length)
            clipSounds(clip,from,elapsed,mode==='loop',context.feedback,layerSoundScope(layer));
        instructions(layer,from,elapsed,context);
        if(clip.duration>0){
            if(mode==='once' && elapsed+eps>=clip.duration){
                layer.finished=true;
                layer.endingAt=clock;
            }else if(elapsed>clip.duration+eps)layer.finished=true;
        }
    }else if(prior?.endingAt!==undefined)layer.endingAt=prior.endingAt;
    if(clip.blendWeight!==undefined)
        layer.weight=Math.max(0,evaluateNumber(clip.blendWeight,localTime(layer,elapsed),scriptValues(context))??0);
    return layer;
}

function groupLayers(layers:Layer[]){
    const groups=new Map<string,Layer[]>();
    for(const layer of layers){
        const name=layer.track!.slot;
        const list=groups.get(name);
        if(list)list.push(layer);
        else groups.set(name,[layer]);
    }
    return groups;
}

// Both catalog and game players follow the same slot order. A later slot
// sees earlier writes on this tick, never the other way around.
export function stepSimulation(step:Step):Simulation{
    const {context,clock,previous,target}=step;
    if(context.feedback){
        context.feedback.sounds.length=0;
        context.feedback.scope='global';
    }
    const age=context.inputs.get('query.life_time')??clock;
    const day=context.overrides.get('query.time_stamp')??(step.game?.world.time??0)+Math.floor(age*20);
    worldInputs(context.inputs,step.game?.world,day,step.seek?0:Math.max(0,clock-previous.clock));
    if(step.equipment)context.inputs.set('ysm.armor_value',armorPoints(step.equipment));
    for(const [name,value] of context.overrides)if(/^(query|ctrl|ysm)\./.test(name))context.inputs.set(name,value);
    bindMolangHost(step);
    const groups=groupLayers(previous.layers),layers:Layer[]=[];
    const mixer=new PoseMixer(target,previous.pose,clock);
    let changed:Map<string,Cursor>|undefined;
    advanceDynamics(context.dynamics,context.inputs.get('query.life_time')??0);
    const handlers=target.functions?library(target.functions).handlers:undefined;
    const coded=handlers?.size?new Map(previous.coded):undefined;
    if(handlers && !step.seek && !step.manual && target.id==='player'){
        const tick=!previous.initialized || clock>previous.clock;
        if(!previous.initialized)for(const program of handlers.get('player_init')??[])
            execute(program,0,scriptValues(context),true);
        for(const program of handlers.get('player_update')??[])
            execute(program,0,scriptValues(context),true,[+tick]);
    }
    const {ordered,aliases}=discover(target);
    // A selected action owns the main slot. Keep both sets of parallel
    // controllers, unless the user is inspecting a parallel clip itself.
    const solo=step.manual && /(?:^|\/)(?:pre_)?parallel[0-7]$/.test(step.action);
    for(const {name,role,action} of ordered){
        const selected=role==='main'?step.manual:undefined;
        if(step.manual && !selected && (solo || !/\.(?:pre_)?parallel_/.test(name)))continue;
        const previousLayers=groups.get(name)??[];
        const old=previous.controllers.get(name);
        const declared=!selected && Object.hasOwn(target.controllers??{},name);
        if(context.feedback)context.feedback.scope=selected?step.action:name;
        const handler=selected?undefined:handlers?.get(name.replace('.','_ctrl_'))?.[0];
        let choice:Choice|undefined=selected?{key:step.action,blend:0,mode:selected.loop?'loop':'hold'}:
            resolveBuiltin(name,action,step,aliases,previousLayers[0]);
        let builtin=choice.key;
        const plainMain=name==='player.main' && !declared && handler===undefined;
        const landing=plainMain && finishJump(step,previousLayers[0]);
        if(landing)builtin=previousLayers[0].key;
        const takeoff=landing?previousLayers[0].track!.takeoff:
            plainMain && step.action==='main/jump'?step.takeoff:undefined;
        if(handler===undefined && !declared && !builtin && !previousLayers.length)continue;
        context.inputs.delete('query.any_animation_finished');
        context.inputs.delete('query.all_animations_finished');
        const cursor=declared && !(step.seek && role==='main')
            ?advance(name,old,{...context,target,clock,previousLayers}):old;
        if(cursor && cursor!==old){
            changed??=new Map(previous.controllers);
            changed.set(name,cursor);
        }
        if(declared && !cursor)continue;
        const current=cursor && leaf(cursor);
        const now:Layer[]=[];
        if(current && current.state!=='ysm-builtin')choice=undefined;
        let commands:Commands|undefined,paused=!!choice?.paused;
        if(handler!==undefined && (!current || current.state==='ysm-builtin')){
            const last=previousLayers[0];
            const saved=previous.coded?.get(name);
            if(step.seek && role==='main'){
                builtin=last?.key??'';
                paused=!!saved?.paused;
            }
            else {
                const finished=+(!!last?.finished || !last);
                context.inputs.set('query.any_animation_finished',finished);
                context.inputs.set('query.all_animations_finished',finished);
                commands={blend:saved?.blend,reload:saved?.reload};
                const time=last?localTime(last,layerElapsed(last,0,previous.clock)):0;
                const result=execute(handler,time,scriptValues(context),true,[],commands);
                const state=typeof result==='number'?Math.trunc(result):0;
                if(state>=2 && state<=4){choice=undefined;paused=false}
                if(state===2 || state===4){
                    const key=commands.animation;
                    builtin=key?aliases.get(key)??key:commands.reset?'':saved?.key??'';
                    if(!key)commands.mode=saved?.mode;
                    paused=state===4;
                }else if(state===3){
                    builtin='';
                    commands.reload=true;
                }else{
                    // BYPASS lets the built-in predicate make the selection.
                    commands.mode=undefined;
                    commands.animation=undefined;
                    if(builtin && commands.reload){commands.restart=true;commands.reload=false}
                }
                if(saved && commands.mode!==saved.mode)commands.restart=true;
                coded!.set(name,{blend:commands.blend,reload:commands.reload,key:builtin,mode:commands.mode,paused});
            }
        }
        if(current && current.state!=='ysm-builtin'){
            if(!current.state.startsWith('ysm-entry-'))now.push(...references(target,current,role));
        }else if(builtin && Object.hasOwn(target.animations,builtin)){
            now.push({role,key:builtin,clip:target.animations[builtin],
                oneShot:name==='player.gui_hover' && builtin===step.gui?.fade});
        }
        for(let index=0;index<now.length;index++){
            const layer=now[index],last=previousLayers[index];
            // A completed one-shot stays finished while the same coded
            // request repeats. An explicit reload or stop permits re-entry.
            const prior=!commands?.restart && old===cursor && last?.key===layer.key
                && (last.track?.takeoff===takeoff || step.seek)
                && !last.released && (last.track?.request===choice?.request || (step.seek && role==='main'))
                ?last:undefined;
            layer.track=prior?.track??begin(layer,name,index,current,step,commands,choice);
            if(selected && prior?.track && choice?.mode && prior.track.mode!==choice.mode){
                // Changing loop mode preserves the visible sample and never
                // replays old cycles or restarts the parallel controllers.
                const time=localTime(prior,layerElapsed(prior,0,previous.clock));
                layer.track={...prior.track,mode:choice.mode,entered:previous.clock-time};
            }
            if(!prior && takeoff!==undefined)layer.track.takeoff=takeoff;
            if(landing)layer.landing=true;
            layer.startedAt=layer.track.entered;
            processPlayer(layer,prior,step);
            if(paused)layer.applied=false;
        }
        // A stopped coded predicate leaves a short tail over the underlying
        // pose. Re-entering while it fades creates a fresh independent player.
        if(!now.length && (!declared || current?.state==='ysm-builtin') && !commands?.reset && previousLayers.length){
            const prior=previousLayers[0];
            if(prior.endingAt===undefined && prior.oneShot)
                instructions(prior,layerElapsed(prior,0,previous.clock),layerElapsed(prior,0,clock),context);
            const endingAt=prior.endingAt??clock;
            if(clock-endingAt<releaseSeconds)now.push({...prior,endingAt,finished:true,released:true});
        }
        if(!now.length)continue;
        layers.push(...now);
        // Sample the active keyframes only once. A user function can both
        // feed a named filter and write next-slot inputs on that same call.
        mixer.add(now,scriptValues(context));
    }
    context.inputs.delete('query.any_animation_finished');
    context.inputs.delete('query.all_animations_finished');
    const stable=layers.length===previous.layers.length && layers.every((l,i)=>{
        const old=previous.layers[i];
        return l.track===old.track && l.landing===old.landing && l.applied===old.applied && l.finished===old.finished
            && l.endingAt===old.endingAt && l.released===old.released && l.weight===old.weight;
    });
    return {initialized:true,coded,layers:stable?previous.layers:layers,clock,controllers:changed??previous.controllers,pose:mixer.finish()};
}
