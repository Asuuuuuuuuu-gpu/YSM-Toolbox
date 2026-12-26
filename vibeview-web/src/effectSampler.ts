import {scriptValues,type ScriptContext} from './controller.ts';
import {cameraChannels,visualCalls,visualState,type CameraWrite,type VisualState} from './effectActions.ts';
import {presetFields} from './effectParameters.ts';
import {evaluateNumber,inspectProgram} from './expression.ts';
import {timeTolerance} from './clock.ts';
import {activationTime} from './effectClock.ts';
import {copyInputs,randomStream} from './molangHost.ts';
import type {EffectDefinition,EffectParameter} from './effectTypes';
import type {EffectFrame,EffectInstance} from './effectFrame';
import type {Target,Value} from './types';

const availability=new WeakMap<Target,boolean>();
export function hasVisuals(target?:Target){
    if(!target)return false;
    const cached=availability.get(target);
    if(cached!==undefined)return cached;
    const command=(v:Value)=>typeof v==='string'&&/\bysm\s*\.\s*(?:camera_(?:fx|pulse)|bone_(?:bloom|distortion)|fx_pulse)\s*\(/i.test(v)
        &&!visualCalls(inspectProgram(v).body).next().done;
    const enabled=!!target.effects?.effects.length || !!Object.keys(target.emissive??{}).length ||
        Object.values(target.animations??{}).some(c=>c.timeline?.some(f=>f.programs.some(command))) ||
        Object.values(target.functions??{}).some(command) ||
        Object.values(target.controllers??{}).some(c=>Object.values(c.states).some(s=>s.onEntry?.some(command)||s.onExit?.some(command)));
    availability.set(target,enabled);
    return enabled;
}

export interface SoloEffect {name:string;duration:number;args:readonly number[];command?:string}
const zeroArgs=[0,0,0,0];
function component(value:number|undefined,p:EffectParameter,i:number,spec?:ReturnType<typeof presetFields>[number]){
    const v=value===undefined||!Number.isFinite(Math.fround(value))?p.default[i]:value;
    if(p.type==='BOOL')return +!!v;
    if(p.type==='INT')return Math.min(2147483647,Math.max(-2147483648,Math.trunc(v)));
    if(!spec)return v;
    if(p.name==='rotation'||p.name==='direction')return v%360;
    return Math.max(spec[2]??-Infinity,Math.min(spec[3]??Infinity,v));
}

function cameraFrame(state:VisualState,time:number):EffectFrame['camera']{
    const strongest=new Map(state.continuous);
    for(const {camera,start,duration} of state.pulses){
        if(!camera)continue;
        const old=strongest.get(camera.channel);
        const intensity=camera.intensity*(1-Math.max(0,time-start)/duration)**2;
        if(!old||intensity>old.intensity||(intensity===old.intensity&&camera.sequence>old.sequence))
            strongest.set(camera.channel,{...camera,intensity});
    }
    const camera:Partial<Record<CameraWrite['channel'],{intensity:number;color?:readonly number[]}>>={};
    for(const channel of cameraChannels){
        const write=strongest.get(channel);
        if(write)camera[channel]=write.color?{intensity:write.intensity,color:write.color}:{intensity:write.intensity};
    }
    return camera;
}

// A seek can cross multiple writes to the same variable. Latch a condition
// edge or a pulse's startup values before a later keyframe changes them.
// Do not replay VM actions, dynamics or random draws on the live player.
export function latchVisualKey(target:Target,context:ScriptContext,clock:number,at:number,local:number){
    if(!target.effects?.effects.length||!context.feedback||at>=clock-timeTolerance(clock,1))return;
    if(!target.effects.effects.some(e=>typeof e.active==='string'||e.parameters.some(p=>p.startup)))return;
    const inputs=copyInputs(context.inputs);
    if(inputs.host)inputs.host={...inputs.host,random:randomStream(at)};
    inputs.set('query.life_time',Math.max(0,(inputs.get('query.life_time')??clock)-clock+at));
    evaluateEffects(target,{...context,inputs,variables:new Map(context.variables),dynamics:new Map()},at,local,undefined,undefined,true);
}

// Sample once after the model scripts. Never advance instances on renderer
// paints or by sound playback. Checkpoints carry their own visual timeline.
export function sampleEffects(target:Target,context:ScriptContext,time:number,local:number,
    origin?:readonly number[],solo?:SoloEffect):EffectFrame|undefined{
    return evaluateEffects(target,context,time,local,origin,solo,false);
}

function evaluateEffects(target:Target,context:ScriptContext,time:number,local:number,
    origin:readonly number[]|undefined,solo:SoloEffect|undefined,latching:boolean):EffectFrame|undefined{
    const log=context.feedback;
    if(!log || (!log.visual&&!hasVisuals(target)))return;
    const definitions=target.effects?.effects??[];
    if(!definitions.length&&!log.visual)return {time,instances:[],bones:new Map(),camera:{}};
    const state=log.visual??=visualState();
    const values=Object.assign(scriptValues(context),{allowActions:false,parameter:'effect' as const,instance:undefined as EffectInstance|undefined});
    function instance(effect:EffectDefinition,start:number,duration:number,args:readonly number[],old?:EffectInstance){
        const age=Math.max(0,time-start);
        const params:Record<string,readonly number[]>=Object.create(null);
        const current:EffectInstance={name:effect.name,age,duration,progress:duration?Math.min(1,age/duration):0,
            args,origin:old?.origin??origin,params};
        const fields=presetFields(effect.kind,effect.kind==='contour'?effect.style:undefined);
        const phase=(key:'startup'|'dynamic',clock:number)=>{
            for(const [i,p] of effect.parameters.entries()){
                const program=p[key];
                if(key==='dynamic'&&!program)continue;
                const spec=fields[i]?.[0]===p.name?fields[i]:fields.find(field=>field[0]===p.name);
                params[p.name]=p.default.map((_,n)=>component(program?evaluateNumber(program[n],clock,values):undefined,p,n,spec));
            }
        };
        if(old)Object.assign(params,old.params);
        else {
            values.instance={...current,age:0,progress:0};
            const life=values.get('query.life_time');
            if(age)values.set('query.life_time',(life??time)-age);
            phase('startup',Math.max(0,local-age));
            if(age)life===undefined?values.delete('query.life_time'):values.set('query.life_time',life);
        }
        values.instance=current;
        if(!latching)phase('dynamic',local);
        values.instance=undefined;
        return current;
    }
    const visible=(e:EffectDefinition)=>e.kind!=='screen'||target.id==='player';
    for(const e of definitions){
        if(latching&&typeof e.active!=='string')continue;
        // A bone distortion write scales the authored flow map. Previewing
        // that command alone still needs the matching distortion pass.
        const active=!solo?e.active!==undefined&&!!evaluateNumber(e.active,local,values):
            solo.command==='ysm.bone_distortion'?e.kind==='distortion'&&e.bones.includes(solo.name):
            !solo.command&&e.name===solo.name&&(!solo.duration||time<solo.duration);
        if(!active||!visible(e)){state.active.delete(e.name);continue}
        let old=state.active.get(e.name);
        const edge=!solo&&typeof e.active==='string'?
            activationTime(e.active,time,local,values.get('query.life_time')??time,old&&old.start+old.instance.age):undefined;
        if(edge!==undefined)old=undefined;
        const start=edge??old?.start??time;
        if(latching&&old)continue;
        state.active.set(e.name,{start,instance:instance(e,start,solo?.duration??0,solo?.args??zeroArgs,old?.instance)});
    }
    if(latching){
        state.pending=state.pending.map(p=>p.effect&&!p.instance&&p.start===time&&p.effect.parameters.some(v=>v.startup)
            ?{...p,instance:instance(p.effect,p.start,p.duration,p.args!)}:p);
        return;
    }

    // Camera and authored effects share the same 16 slots. Discard pulses
    // crossed completely by a scrub before accepting new ones at the cursor.
    const alive=(p:VisualState['pulses'][number])=>time-p.start+timeTolerance(time,p.duration)<p.duration;
    state.pulses=state.pulses.filter(alive);
    const survivors=state.pulses.length;
    for(const request of state.pending){
        if(state.pulses.length===16)break;
        if(!alive(request))continue;
        const {effect,start,duration,args}=request;
        state.pulses.push(effect?{...request,instance:instance(effect,start,duration,args!,request.instance)}:request);
    }
    state.pending=[];
    for(let i=0;i<survivors;i++){
        const pulse=state.pulses[i];
        if(pulse.effect)state.pulses[i]={...pulse,
            instance:instance(pulse.effect,pulse.start,pulse.duration,pulse.args!,pulse.instance)};
    }

    const instances:EffectInstance[]=[];
    let screens=0;
    for(const e of definitions){
        const push=(item:EffectInstance)=>{
            if(e.kind!=='screen'||screens++<4)instances.push(item);
        };
        const active=state.active.get(e.name);
        if(active)push(active.instance);
        for(const pulse of state.pulses)if(pulse.effect===e&&pulse.instance)push(pulse.instance);
    }
    return {time,instances,bones:new Map(state.bones),camera:cameraFrame(state,time)};
}
