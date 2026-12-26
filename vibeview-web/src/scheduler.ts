import {armorPoints} from './presets.ts';
import {customSlot,gain,planLayers,runsInManual,type AdjustmentStep,type DebugState} from './animationDebug.ts';
import {emptyEquipment,randomStream,type Equipment,type Inputs} from './molangHost.ts';
import {timeTolerance} from './clock.ts';
import {latchVisualKey} from './effectSampler.ts';
import {advance,discover,exitController,leaf,references,scriptValues,type Controllers,type Cursor,type Decision,type ScriptContext} from './controller.ts';
import {evaluateNumber,execute,library,type Commands} from './expression.ts';
import {entryDelay,layerElapsed,layerSoundScope,localTime,type Layer,type Track} from './layers.ts';
import {clipMode,gameplayChoice,type Choice,type GameInput} from './gameplay.ts';
import {worldInputs} from './world.ts';
import {historicalInstructions} from './molangParser.ts';
import {mainTransitionSeconds} from './playback.ts';
import {firstPersonClip} from './modelDefaults.ts';
import {emptyPose,landedPose,PoseMixer,releaseSeconds,skeleton,type PoseFrame} from './pose.ts';
import {advanceDynamics,clipSounds,runInstructions,timelineEvents} from './timeline.ts';
import type {Target} from './types';

interface CodedState {
    result?:number;
    trace?:string[];
    blend?:number;
    reload?:boolean;
    key?:string;
    mode?:Track['mode'];
    paused?:boolean;
}
export interface Simulation {
    decision?:Decision;
    skipped?:ReadonlyMap<string,string>;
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
    debug?:DebugState;
    tracing?:string;
    adjusting?:AdjustmentStep;
    detail?:boolean;
    action:string;
    manual?:{loop:boolean;solo?:boolean};
    takeoff?:number;
    landingIn?:number;
    gui?:{base:string;hover:string;focus:string;fade:string;holdFade?:boolean};
    seek?:boolean;
}

export function bindMolangHost({context,target,game,equipment,previous,clock}:HostContext){
    Object.assign(context.inputs,{host:{feedback:context.feedback,targetId:target.id,target,effectTime:clock,world:game?.world,functions:target.functions,
        checkboxVariables:target.checkboxVariables,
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
        // Recording needs the authored endpoint, while the live gallery
        // releases the previous sample as soon as a fade ends.
        case 'player.gui_hover':return {key:gui?.hover??'',mode:gui?.holdFade && gui.hover===gui.fade?'hold':undefined};
        case 'player.gui_focus':return {key:gui?.focus??''};
        default:
            if(fallback)return {key:resolve(fallback)};
            if(!gui && game && equipment)return gameplayChoice(slot,target,aliases,
                equipment,game,context.inputs,prior);
            return {key:''};
    }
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
    const track=layer.track!;
    // The instruction VM reads the sampled local time. A visual pulse starts
    // on the authored keyframe, including any delay and completed cycles.
    const start=track.entered+entryDelay(track);
    const loop=track.mode==='loop';
    const host=(context.inputs as Inputs).host;
    for(const event of timelineEvents(layer.clip,from,to,loop)){
        runInstructions(event.programs,event.time,context.variables,context.inputs,context.overrides,context.dynamics,
            layer.applied!==false,start+event.at);
        if(host?.target?.effects)latchVisualKey(host.target,context,host.effectTime!,start+event.at,localTime(layer,event.at));
    }
}

function events(layer:Layer,from:number|null,to:number,step:Step){
    if(layer.applied && layer.gain!==0 && !step.seek && !step.gui && layer.clip.soundEffects?.length)
        clipSounds(layer.clip,from,to,layer.track!.mode==='loop',step.context.feedback,layerSoundScope(layer));
    instructions(layer,from,to,step.context);
}

// The ground player owns the pose immediately. A short first cycle may
// still have timed instructions or sounds. Keep their original clock and
// sound scope, without sampling bones or starting another cycle.
function landingEvents(last:Layer,step:Step){
    const {clock,previous}=step;
    const {clip,track}=last;
    if(!clip.timeline?.length && !clip.soundEffects?.length)return;
    const from=layerElapsed(last,0,previous.clock);
    if(last.landing && from>=clip.duration)return;
    const contact=clock+(step.landingIn??0)-track!.entered;
    const remaining=clip.duration-contact;
    const finish=last.landing || (remaining>=0 && remaining<=.2);
    const layer:Layer={...last,landing:true,role:'overlay',weight:0};
    layer.gain=gain(step.debug,layer,false);
    const to=finish?layerElapsed(layer,0,clock):contact;
    if(!step.adjusting)events(layer,from,to,step);
    if(finish)return layer;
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
        events(layer,from,elapsed,step);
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
        if(layer.landing)continue;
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
    const grounded=['main/idle','main/walk','main/run','main/sneak','main/sneaking'].includes(step.action);
    const contact=grounded && (step.landingIn??Infinity)<=0?groups.get('player.main')?.[0]:undefined;
    const jump=contact?.track?.takeoff!==undefined?contact:undefined;
    const sourcePose=jump?landedPose(previous.pose,jump.track!):previous.pose;
    let mixer=new PoseMixer(target,sourcePose,clock,step.detail);
    let changed:Map<string,Cursor>|undefined;
    const {debug,adjusting}=step;
    const trace=step.tracing?{name:step.tracing,last:previous.decision?.name===step.tracing?previous.decision:undefined}:undefined;
    if(!adjusting)advanceDynamics(context.dynamics,context.inputs.get('query.life_time')??0);
    const handlers=target.functions?library(target.functions).handlers:undefined;
    const coded=handlers?.size?new Map(previous.coded):undefined;
    if(handlers && !adjusting && !step.seek && !step.manual && target.id==='player'){
        const tick=!previous.initialized || clock>previous.clock;
        if(!previous.initialized)for(const program of handlers.get('player_init')??[])
            execute(program,0,scriptValues(context),true);
        for(const program of handlers.get('player_update')??[])
            execute(program,0,scriptValues(context),true,[+tick]);
    }
    const {ordered,aliases}=discover(target);
    // A selected action owns the main slot. Keep both sets of parallel
    // controllers, unless the user is inspecting a parallel clip itself.
    const solo=!!step.manual && (step.manual.solo || /(?:^|\/)(?:pre_)?parallel[0-7]$/.test(step.action));
    const plan=debug?.custom.length?planLayers(target,debug.custom,!!step.manual,solo):undefined;
    const skipped=plan?new Map(plan.skipped):undefined;
    const isolating=!!debug?.mix.size && [...debug.mix.values()].some(m=>m.solo);
    const added=adjusting && new Set(plan?.ordered.filter(s=>s.custom).map(s=>s.name));
    if(adjusting)for(const item of adjusting.previous?.custom??[]){
        const slot=customSlot(item);
        if(added!.delete(slot))continue;
        if(previous.controllers.has(slot)){
            if(context.feedback)context.feedback.scope=slot;
            exitController(previous.controllers.get(slot)!,context);
            changed??=new Map(previous.controllers);
            changed.delete(slot);
        }
        coded?.delete(slot);
    }
    for(const slot of plan?.ordered??ordered){
        const {name,role,action,custom}=slot;
        const selected=role==='main'?step.manual:undefined;
        if(!custom && step.manual && !runsInManual(slot,solo))continue;
        if(custom?.kind==='clip' && !custom.allowDuplicate){
            const collision=layers.find(l=>l.key===action && l.endingAt===undefined);
            const main=role==='before' && (step.manual || Object.hasOwn(target.animations,step.action)?
                step.action:aliases.get(step.action.slice(step.action.indexOf('/')+1))??step.action);
            const claim=plan?.claims.get(name);
            if(collision || main===action || claim){
                skipped!.set(name,collision?'已播放 · '+(collision.controller??collision.track!.slot):
                    main===action?'已由主动作播放':'避免重复 · '+claim+' 可能调用');
                continue;
            }
        }
        const previousLayers=groups.get(name)??[];
        const old=previous.controllers.get(name);
        const source=custom?.kind==='controller'?action:name;
        const declared=!selected && custom?.kind!=='clip' && Object.hasOwn(target.controllers??{},source);
        const request=adjusting?.request?.slot===name?adjusting.request:undefined;
        // Changes to a paused mix must not call keyframe functions, replay
        // handler commands or evaluate automatic edges on unaffected slots.
        const frozen=adjusting && !added!.has(name) && (!custom || !!old || !!previousLayers.length || coded?.has(name));
        if(frozen && !request && !previousLayers.length)continue;
        if(context.feedback)context.feedback.scope=selected?step.action:name;
        const handler=selected || custom?.kind==='clip'?undefined:handlers?.get(source.replace('.','_ctrl_'))?.[0];
        const plainMain=name==='player.main' && !declared && handler===undefined && !selected;
        if(plainMain && grounded){
            const last=jump??previous.layers.find(l=>l.landing);
            const tail=last && landingEvents(last,step);
            if(tail)layers.push(tail);
        }
        let choice:Choice|undefined=selected?{key:step.action,blend:0,mode:selected.loop?'loop':'hold'}:
            custom?.kind==='clip'?{key:action,mode:clipMode(target.animations[action]),blend:0}:
            custom?{key:''}:
            resolveBuiltin(name,action,step,aliases,previousLayers[0]);
        let builtin=choice.key;
        const takeoff=plainMain && step.action==='main/jump'?step.takeoff:undefined;
        if(handler===undefined && !declared && !builtin && !previousLayers.length)continue;
        context.inputs.delete('query.any_animation_finished');
        context.inputs.delete('query.all_animations_finished');
        const cursor=declared && !(step.seek && role==='main') && (!frozen || request)
            ?advance(source,old,{...context,target,clock,previousLayers,slot:name,locks:debug?.locks,request,trace}):old;
        if(frozen && cursor===old){
            if(previousLayers.length){
                const existing=previousLayers.map(l=>({...l,role,gain:gain(debug,l,false)}));
                layers.push(...existing);
                mixer.add(existing,context.inputs,true);
            }
            continue;
        }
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
                commands={blend:saved?.blend,reload:saved?.reload,trace:step.detail?[]:undefined};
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
                coded!.set(name,{blend:commands.blend,reload:commands.reload,key:builtin,mode:commands.mode,paused,result:state,trace:commands.trace});
            }
        }
        if(current && current.state!=='ysm-builtin'){
            if(!current.state.startsWith('ysm-entry-'))now.push(...references(target,current,role));
        }else if(builtin && Object.hasOwn(target.animations,builtin) && (selected || custom?.kind==='clip' || !firstPersonClip(target,builtin))){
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
            layer.startedAt=layer.track.entered;
            if(debug?.mix.size)layer.gain=gain(debug,layer,false);
            processPlayer(layer,prior,step);
            if(takeoff!==undefined && step.landingIn!==undefined && step.landingIn<mainTransitionSeconds){
                const t=Math.max(0,step.landingIn/mainTransitionSeconds);
                layer.weight=(layer.weight??1)*t*t*(3-2*t);
            }
            if(paused)layer.applied=false;
        }
        // A stopped coded predicate leaves a short tail over the underlying
        // pose. Re-entering while it fades creates a fresh independent player.
        if(!now.length && !(plainMain && jump) && (!declared || current?.state==='ysm-builtin') && !commands?.reset && previousLayers.length){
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
    // Only isolate a player that actually exists on this frame. A change of
    // state can replace it. Reuse the samples, never repeat keyframe scripts.
    if(isolating && layers.some(l=>l.endingAt===undefined && gain(debug,l,true)!==0)){
        const samples=mixer.frame.samples;
        mixer=new PoseMixer(target,sourcePose,clock,true);
        for(const group of groupLayers(layers).values()){
            for(const layer of group)layer.gain=gain(debug,layer,true);
            mixer.add(group,context.inputs,true,samples);
        }
    }
    const stable=layers.length===previous.layers.length && layers.every((l,i)=>{
        const old=previous.layers[i];
        return l.track===old.track && l.landing===old.landing && l.applied===old.applied && l.finished===old.finished
            && l.endingAt===old.endingAt && l.released===old.released && l.weight===old.weight && l.gain===old.gain && l.role===old.role;
    });
    return {initialized:true,coded,skipped,decision:trace?.last,layers:stable?previous.layers:layers,clock,controllers:changed??previous.controllers,
        pose:mixer.finish(!adjusting || !!adjusting.request)};
}
