import {resolveExtra,writeForm} from './wheel.ts';
import {drive,input,integrate,preset,stationary,travelOffset,type ControlEvent,type Driver} from './travel.ts';
import {effects} from './world.ts';
import {feedback,type Feedback} from './feedback.ts';
import {copyInputs,overlay,sameValues,type Inputs,type Datum,emptyEquipment,type Equipment} from './molangHost.ts';
import {classify,defaultGame,type GameInput,type Surroundings} from './gameplay.ts';
import {hasPlaybackScripts} from './expression.ts';
import type {ScriptContext} from './controller.ts';
import {loopTime} from './clock.ts';
import {entryDelay,layerElapsed,sampleResponses,selectLayers,type Layer} from './layers.ts';
import {modelToWorld,motionInputs,move,rest,type Motion,type Point} from './physics.ts';
import {environment,initialPlayback,playback,type Playback,type PlaybackEvent} from './playback.ts';
import {bindMolangHost,emptySimulation,stepSimulation,type Simulation} from './scheduler.ts';
import {advanceDynamics,clipSounds,runInstructions,timelineEvents,type Dynamics} from './timeline.ts';
import type {Target,Value} from './types';

type Values=ReadonlyMap<string,number>;
interface Checkpoint extends Simulation {
    feedback:Feedback;
    position:readonly number[];
    velocity:Point;
    distance:number;
    variables:ReadonlyMap<string,Datum>;
    dynamics:Dynamics;
}
export interface Runtime extends Checkpoint {
    target?:Target;
    motion?:Motion;
    travel:ReturnType<typeof travelOffset>;
    session:Playback;
    equipment:Equipment;
    game:GameInput;
    driver:Driver;
    overrides:Values;
    values:Inputs;
    mainTime:number;
    checkpoint:Checkpoint;
    duration:number;
}
type RuntimeEvent=ControlEvent|PlaybackEvent|{type:'extra';key?:string}|{type:'config';program:Value;value?:number} | {type:'equipment';equipment:Equipment} | {type:'target';target:Target} | {type:'edit';name:string;value:number|null}
    | {type:'preset';values:Readonly<Record<string,number>>} | {type:'world';world:Surroundings} | {type:'hurt'}
    | {type:'physics'} | {type:'motion';delta:number;goal?:Point} | {type:'reload';target:Target};

const initialCheckpoint:Checkpoint={...emptySimulation(),feedback:feedback(),position:[0,0,0],velocity:[0,0,0],distance:0,variables:new Map(),dynamics:new Map()};
export const initialRuntime:Runtime={
    ...initialCheckpoint,session:initialPlayback,equipment:emptyEquipment,game:defaultGame,driver:stationary,overrides:new Map(),values:new Map(),
    mainTime:0,duration:0,checkpoint:initialCheckpoint,travel:{tether:rest,offset:rest.position},
};

function publish(state:Runtime,{variables,inputs,dynamics,feedback}:ScriptContext):Runtime {
    const values=overlay(copyInputs(inputs),variables,state.overrides);
    const {session,layers}=state;
    if(session.mode==='manual')sampleResponses(layers,session.time,session.age,values,dynamics);
    values.delete('query.life_time');
    const unchanged=sameValues(variables,state.variables);
    return {...state,feedback:feedback!,dynamics,variables:unchanged?state.variables:variables,
        values:unchanged && state.values.host?.world===values.host?.world && state.values.host?.equipment===values.host?.equipment
            && state.values.host?.previous===values.host?.previous && sameValues(values,state.values)?state.values:values};
}

function simulate(state:Runtime,session:Playback,context:ScriptContext,seeking:boolean,movement:ReturnType<typeof drive>,equipment:Equipment){
    const target=state.target!;
    const starting=state.session.mode!=='simulation';
    const previous=starting?emptySimulation():seeking?state.checkpoint:state;
    const clock=session.age+session.parallelOffset;
    const {inputs}=context;
    const origin=starting?initialCheckpoint:seeking?state.checkpoint:state;
    const dt=seeking?0:Math.max(0,clock-previous.clock);
    const potions=effects(state.game.world);
    const factor=Math.max(0,1+.2*(potions.get('minecraft:speed')??0)-.15*(potions.get('minecraft:slowness')??0));
    const {position,velocity,distance}=state.motion
        ?{position:modelToWorld(state.motion.position,state.overrides.get('query.body_y_rotation')),
            velocity:modelToWorld(state.motion.delta.map(v=>v/state.motion!.seconds),state.overrides.get('query.body_y_rotation')),distance:0}
        :integrate(movement,seeking?state.position:origin.position,seeking?state.distance:origin.distance,dt,inputs,state.overrides,
            (movement.driver.medium==='ground' || movement.driver.medium==='crawl') && !session.scene.startsWith('ladder_')?factor:1);
    const selection=classify(inputs,state.overrides,session.scene,state.game,equipment,session.age,!!state.motion);
    let action=selection?'main/'+selection:'';
    const {world}=state.game;
    if(target.kind==='projectile' || target.kind==='vehicle'){
        inputs.set('ysm.is_player',0).set('query.is_on_fire',+!!world.fire)
            .set('ysm.in_ground',+!!world.inGround).set('ysm.is_spectral_arrow',+((target.matches?.[0]??target.id)==='minecraft:spectral_arrow'));
        const water=state.overrides.get('query.is_in_water')??inputs.get('query.is_in_water');
        const fire=state.overrides.get('query.is_on_fire')??inputs.get('query.is_on_fire');
        const inGround=state.overrides.get('ysm.in_ground')??inputs.get('ysm.in_ground');
        action='main/'+(water?'water':target.kind==='projectile'?fire?'fire':inGround?'ground':'air':
            (state.overrides.get('query.is_on_ground')??inputs.get('query.is_on_ground'))?'ground':'fly');
    }
    for(const [key,value] of state.overrides)if(/^(query|ctrl|ysm)\./.test(key))inputs.set(key,value);
    inputs.set('ctrl.playing_extra_animation',Number(!!state.game.extra));
    const player=!state.motion && target.id==='player';
    const travel=player?travelOffset(starting?initialRuntime.travel:state.travel,movement,velocity,
        inputs.get('query.body_y_rotation')??0,dt):initialRuntime.travel;
    const frame=stepSimulation({context,clock,previous,target,action,seek:seeking,equipment,game:state.game,
        takeoff:movement.driver.jumped,landed:movement.landed});
    if(state.game.extra){
        const active=frame.layers.some(l=>l.track?.slot==='player.cap' && l.endingAt===undefined);
        if(!active){
            state={...state,game:{...state.game,extra:undefined}};
            inputs.set('ctrl.playing_extra_animation',0);
        }
    }
    const main=frame.layers.filter(l=>l.role==='main' && (l.controller || l.endingAt===undefined));
    const first=main[0],track=first?.track;
    const mainSlot=(target.kind??'player')+'.main';
    const changed=starting || frame.controllers.get(mainSlot)!==previous.controllers.get(mainSlot) ||
        track!==previous.layers.find(l=>l.role==='main')?.track;
    const mainTime=first?layerElapsed(first,0,clock):0;
    const duration=main.reduce((length,layer)=>Math.max(length,layer.clip.duration),0);
    const loop=main.some(layer=>layer.track?.mode==='loop');
    const time=!duration?mainTime:loop?loopTime(mainTime,duration):Math.min(mainTime,duration);
    const transitionLeft=track?Math.max(0,track.blend-(clock-track.entered)):0;
    const canPlay=!!(state.motion || state.driver.manual || movement.jump || travel.tether!==rest || (player && velocity.some(Boolean))
        || (target.physics && !target.physics.error) || frame.layers.length || frame.controllers.size
        || hasPlaybackScripts(target.functions));
    session={...session,action:first?.key??(frame.controllers.has(mainSlot)?'':action),loop,time,transitionLeft,
        playing:canPlay && (starting || session.playing)};
    const checkpoint=changed && !seeking
        ?{...frame,position,velocity,distance,feedback:context.feedback!,variables:context.variables,dynamics:context.dynamics}:state.checkpoint;
    return publish({...state,...frame,travel,position,velocity,distance,session,mainTime,duration,checkpoint},context);
}

function manual(state:Runtime,session:Playback,context:ScriptContext,fresh:boolean,seeking:boolean){
    const {variables,inputs,dynamics,overrides}=context;
    if(context.feedback)context.feedback.scope=session.action;
    bindMolangHost({context,target:state.target!,previous:state,clock:session.age,game:state.game,equipment:state.equipment});
    const layers:Layer[]=fresh?selectLayers(state.target!.animations,session.action,false):state.layers;
    const mainTime=seeking?session.time:session.age;
    const clip=layers[0]?.clip;
    advanceDynamics(dynamics,session.age);
    if(clip){
        const from=fresh?null:seeking?0:state.mainTime;
        if(!seeking)clipSounds(clip,from,mainTime,session.loop,context.feedback);
        else if(context.feedback && !context.feedback.seek)context.feedback.sounds.push(...state.checkpoint.feedback.sounds);
        for(const event of timelineEvents(clip,from,mainTime,session.loop))
            runInstructions(event.programs,event.time,variables,inputs,overrides,dynamics);
    }
    const checkpoint=fresh?{...initialCheckpoint,layers,feedback:context.feedback!,variables,dynamics}:state.checkpoint;
    return publish({...state,...emptySimulation(),session,layers,mainTime,duration:clip?.duration??0,checkpoint},context);
}

// Keep deliberate preview choices, but never carry a script, controller,
// physics state or held key from the old file into a new one.
function reload(state:Runtime,target:Target):Runtime {
    if(state.target?.id!==target.id)return runtime(state,{type:'target',target});
    const {session,driver}=state;
    let next=runtime({...state,target},{type:'reset'});
    if(state.motion)return runtime(next,{type:'physics'});
    if(session.mode==='simulation'){
        next=runtime(next,{type:'simulate',scene:driver.manual?'idle':session.scene,available:true});
        if(driver.manual){
            next=runtime(next,{type:'control',medium:driver.medium});
            if(driver.sprint)next=runtime(next,{type:'control',sprint:true});
        }
        return session.playing?next:runtime(next,{type:'pause'});
    }
    const clip=target.animations[session.action];
    if(session.mode!=='manual' || !clip)return next;
    next=runtime(next,{type:'manual',action:session.action,clip});
    next=runtime(next,{type:'loop',loop:session.loop});
    const limit=clip.duration || Math.max(clip.timeline?.at(-1)?.time??0,clip.soundEffects?.at(-1)?.time??0);
    if(session.time && limit)next=runtime(next,{type:'seek',time:Math.min(session.time,limit)});
    return session.playing?runtime(next,{type:'toggle',duration:clip.duration}):next;
}
export function runtime(state:Runtime,event:RuntimeEvent):Runtime {
    if(event.type==='reload')return reload(state,event.target);
    if(event.type==='target' || event.type==='reset'){
        const target=event.type==='target'?event.target:state.target;
        const overrides=event.type==='target'?new Map<string,number>():state.overrides;
        return {...initialRuntime,target,overrides,values:overrides,game:event.type==='target'?defaultGame:{...defaultGame,world:state.game.world},equipment:event.type==='target'?emptyEquipment:state.equipment,session:playback(state.session,{type:'reset'})};
    }
    if(!state.target)return state;
    if(event.type==='physics'){
        const fresh=runtime(state,{type:'reset'});
        return runtime({...fresh,motion:rest},{type:'simulate',scene:'idle',available:true});
    }
    if(event.type==='motion'){
        if(!state.motion || !state.session.playing || !(event.delta>0))return state;
        const delta=Math.min(.1,event.delta);
        const moved={...state,motion:move(state.motion,event.goal,delta)};
        return runtime(moved,{type:'tick',delta,duration:state.duration,realTime:true});
    }
    if(state.motion && (event.type==='manual' || (event.type==='simulate' && state.session.mode==='simulation'))){
        state=runtime(state,{type:'reset'});
    }
    if(event.type==='equipment'){
        const {equipment}=event;
        state={...state,equipment,game:{...state.game,handAt:state.session.age,
            swingId:state.game.swingId+Number(equipment.action==='swing')}};
    }
    if(event.type==='world')state={...state,game:{...state.game,world:event.world}};
    if(event.type==='hurt')state={...state,game:{...state.game,hitAt:state.session.age,hitId:state.game.hitId+1}};
    if(event.type==='preset'){
        // Restoring a model preset replaces only custom numeric overrides.
        // Environment and controller overrides stay independent of the wheel.
        const overrides=new Map(state.overrides);
        for(const name of overrides.keys())if(/^(v|roaming)\./.test(name))overrides.delete(name);
        for(const [name,value] of Object.entries(event.values)){
            if(/^(v|roaming)\.[a-z_0-9]+$/.test(name) && Number.isFinite(value))overrides.set(name,value);
        }
        state={...state,overrides};
    }
    if(event.type==='edit'){
        const overrides=new Map(state.overrides);
        if(event.value===null)overrides.delete(event.name);
        else if(Number.isFinite(event.value))overrides.set(event.name,event.value);
        state={...state,overrides};
    }
    if(event.type==='extra' || event.type==='config'){
        if(state.target?.id!=='player'||state.motion||state.session.mode!=='simulation')return state;
        if(event.type==='config')state=writeForm(state,event.program,event.value);
        else {
            const key=event.key?resolveExtra(state.target,event.key):undefined;
            if(event.key && !key)return state;
            const serial=(state.game.extraSerial??0)+1;
            state={...state,game:{...state.game,extra:key?{key,serial}:undefined,extraSerial:serial},
                session:key?{...state.session,playing:true}:state.session};
        }
    }
    const previous=state.session;
    if(event.type==='control'){
        if(state.motion || previous.mode!=='simulation' || state.target?.id!=='player')return state;
        const driver=input(state.driver,event,state.clock,effects(state.game.world).get('minecraft:jump_boost'));
        if(driver===state.driver)return state;
        state={...state,driver};
    }
    if(event.type==='simulate')state={...state,driver:preset(event.scene,previous.mode==='simulation'?state.clock:0,
        effects(state.game.world).get('minecraft:jump_boost'))};
    if(event.type==='tick' && !previous.playing)return state;
    let session=event.type==='extra'||event.type==='config'||event.type==='preset'?previous:event.type==='control' && 'reset' in event?{...previous,scene:'idle' as const}:event.type==='control'||event.type==='edit'||event.type==='equipment'||event.type==='world'||event.type==='hurt'?previous:playback(previous,
        event.type==='tick' && previous.mode==='simulation'?{...event,duration:0}:event);
    if(event.type==='pause' || event.type==='speed')return {...state,session};
    if(event.type==='loop')return {...state,session,mainTime:session.time};
    const restart=event.type==='toggle' && session.playing && session.time===0 && previous.time>0;
    if(event.type==='toggle' && !restart)return {...state,session};
    if(event.type==='manual' && session.mode==='static')return runtime(state,{type:'reset'});
    const starting=event.type==='simulate' && previous.mode!=='simulation';
    const seeking=event.type==='seek' || restart;
    const source=seeking?state.checkpoint:starting || event.type==='manual'?initialRuntime:state;
    if(state.equipment.action==='swing' && session.age-state.game.handAt>=.3)
        state={...state,equipment:{...state.equipment,action:'hold'}};
    if(seeking && session.mode==='simulation'){
        // Scrub the built-in jump's height and pose together, without
        // advancing lifetime, horizontal distance or the spring on a seek.
        const track=source.layers.find(l=>l.role==='main')?.track;
        const clock=source.clock+(track?entryDelay(track):0)+session.time;
        session={...session,parallelOffset:clock-session.age};
        if(track?.takeoff!==undefined){
            state={...state,driver:{...state.driver,jumped:track.takeoff}};
            session={...session,scene:'jump'};
        }
    }
    const movement=drive(state.driver,session.scene,session.age+session.parallelOffset,!!effects(state.game.world).get('minecraft:slow_falling'));
    if(session.mode==='simulation'){
        state={...state,driver:movement.driver};
        session={...session,scene:movement.scene};
        if((event.type==='control'||event.type==='simulate') && (movement.jump || movement.driver.manual)
            && previous.playing===false && !state.layers.length && !state.controllers.size)session.playing=true;
    }
    // A temporary pair of wings is visible to both item lookups and YSM queries.
    // An explicit chest slot (including a deliberately empty one) always wins.
    const equipment=session.scene==='elytra_fly' && state.target?.id==='player' && !state.equipment.items.chest
        ?{...state.equipment,items:{...state.equipment.items,chest:{id:'minecraft:elytra',tags:'',kind:''}}}
        :state.equipment;
    const inputs=environment(session.mode==='simulation'?session.scene:null,state.motion?motionInputs(state.motion,state.overrides.get('query.body_y_rotation')):new Map(),equipment);
    inputs.set('query.life_time',session.age);
    const log=feedback(source.feedback);
    if(seeking && !restart)log.seek=true;
    for(const [a,b] of [['ysm.head_yaw','query.head_x_rotation'],['ysm.head_pitch','query.head_y_rotation']]){
        if(state.overrides.has(a))inputs.set(b,state.overrides.get(a)!);
        if(state.overrides.has(b))inputs.set(a,state.overrides.get(b)!);
    }
    const context={inputs,feedback:log,variables:new Map(source.variables),dynamics:new Map(source.dynamics),overrides:state.overrides};
    if(session.mode==='simulation')return simulate(state,session,context,seeking,movement,equipment);
    if(session.mode==='manual')return manual(state,session,context,event.type==='manual',seeking);
    return publish({...state,session},context);
}
