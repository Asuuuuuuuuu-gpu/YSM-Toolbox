import {inspectProgram} from './expression.ts';
import {cameraChannels,visualCalls,type VisualState} from './effectActions.ts';
import {defaultGame} from './gameplay.ts';
import {emptySimulation,stepSimulation} from './scheduler.ts';
import {feedback} from './feedback.ts';
import {centerLook,writeLook} from './look.ts';
import {environment} from './playback.ts';
import {sampleEffects,type SoloEffect} from './effectSampler.ts';
import type {ScriptContext} from './controller';
import {timeTolerance} from './clock.ts';
import {historicalInstructions,type Expr} from './molangParser.ts';
import {instructionSources} from './timeline.ts';
import type {Runtime} from './runtime';
import type {Target} from './types';

interface Trigger {action:string;at:number}
interface Option {
    label:string;
    preview:SoloEffect | {source:Trigger;name:string;command?:string;later?:number[]};
    trigger?:Trigger;
}
const channelTitles=['径向模糊','色差','暗角','速度线','去色','反色','染色','闪光'];
const labels={star:'星芒',fresnel:'边缘光',matcap:'材质球',dissolve:'溶解',distortion:'折射',contour:'轮廓',geometry:'几何',screen:'屏幕'};

// Only inspect literal arguments. Building the inspector must never execute
// an animation script, including expressions in conditions or function calls.
function literal(arg:Expr):number|undefined{
    if(arg.kind==='literal')return typeof arg.value==='number'?arg.value:NaN;
    if(arg.kind==='unary'&&(arg.op==='-'||arg.op==='+')){
        const value=literal(arg.operand);
        if(value!==undefined)return arg.op==='-'?-value:value;
    }
}

// Unknown values must remain selectable. Only discard calls which cannot
// produce a visible write, before deduplicating by command and target.
function canShow(command:string,args:(number|undefined)[]){
    const positive=(n:number|undefined)=>n===undefined||n>0&&Number.isFinite(Math.fround(n));
    if(!positive(args[0]))return false; // duration for pulses, strength otherwise
    if(command==='ysm.camera_pulse')return positive(args[1]);
    if(command!=='ysm.bone_bloom')return true; // black tint is a valid camera filter
    const rgb=args.slice(1);
    return rgb.every(n=>n===0||positive(n)) && (rgb.length<3||rgb.some(positive));
}

// Keep the preferred action even when its first key is conditional. A
// literal, unconditional first write already resolves without any probe.
function alreadyListed(option:Option|undefined,trigger:Trigger){
    if(!option?.trigger)return false;
    const p=option.preview;
    if('source' in p&&p.source.action===trigger.action&&trigger.at>(p.later?.at(-1)??p.source.at))
        (p.later??=[]).push(trigger.at);
    return true;
}

export function effectChoices(target:Target,preferred?:string){
    const entries=new Map<string,Option>();
    for(const e of target.effects?.effects??[]){
        if(e.kind==='screen'&&target.id!=='player')continue;
        entries.set(e.name,{label:e.name+' · '+labels[e.kind],
            preview:{name:e.name,duration:e.active===undefined?1:0,args:[0,0,0,0]}});
    }
    const direct=new Map<string,Option>();
    const keys=Object.keys(target.animations);
    const historical=historicalInstructions(target.originVersion);
    if(preferred&&keys.includes(preferred))keys.unshift(...keys.splice(keys.indexOf(preferred),1));
    for(const action of keys)for(const event of target.animations[action].timeline??[]){
        // In 3.x a condition can span several entries in the JSON array.
        for(const source of instructionSources(event.programs,historical)){
            if(!source.toLowerCase().includes('ysm'))continue;
            const {body,malformed}=inspectProgram(source);
            if(historical&&malformed)continue;
            const topLevel=new Set(body.kind==='block'?body.steps:[body]);
            for(const call of visualCalls(body)){
                const [key,...rest]=call.args;
                if(key?.kind!=='literal'||typeof key.value!=='string')continue;
                const name=key.value,numbers=rest.map(literal);
                if(!canShow(call.name,numbers))continue;
                const duration=numbers[0]===undefined?undefined:Math.min(600,numbers[0]);
                const dynamic=!topLevel.has(call)||numbers.includes(undefined);
                const trigger={action,at:event.time};
                if(call.name==='ysm.fx_pulse'){
                    const option=entries.get(name);
                    if(!option||alreadyListed(option,trigger))continue;
                    option.trigger=trigger;
                    option.preview=dynamic?{name,source:trigger}:{name,duration:duration!,args:[1,2,3,4].map(i=>numbers[i]??0)};
                }else{
                    const camera=call.name.startsWith('ysm.camera');
                    const index=cameraChannels.findIndex(c=>c===name);
                    if(camera&&(target.id!=='player'||index<0))continue;
                    const command=call.name;
                    if(command==='ysm.bone_distortion'&&!target.effects?.effects.some(e=>e.kind==='distortion'&&e.bones.includes(name)))continue;
                    if(command==='ysm.bone_bloom'&&!target.geometry?.main?.some(b=>b.name===name))continue;
                    const id=JSON.stringify([command,name]);
                    const pulse=command==='ysm.camera_pulse';
                    if(alreadyListed(direct.get(id),trigger))continue;
                    const label=camera?'镜头 · '+channelTitles[index]:name+(command==='ysm.bone_bloom'?' · 泛光':' · 折射');
                    direct.set(id,{label,trigger,preview:dynamic?{name,command,source:trigger}:
                        {name,command,duration:pulse?duration!:0,args:numbers as number[]}});
                }
            }
        }
    }
    return [...entries.values(),...direct.values()];
}

// Only probe on an explicit request. Advance one private MAIN player from
// key to key, preserving earlier writes without replaying the prefix or
// accidentally picking a namesake from a parallel animation.
export function resolvePreview(state:Runtime,preview:Option['preview']):SoloEffect|undefined{
    if(!('source' in preview))return preview;
    const {name,command,source:{action,at}}=preview;
    const {target,overrides,equipment}=state;
    if(!target||!Object.hasOwn(target.animations,action)||!Number.isFinite(at)||at<0)return;
    const game={...defaultGame,world:state.game.world};
    const log=feedback();
    const context:ScriptContext={inputs:new Map(),variables:new Map(),dynamics:new Map(),overrides,feedback:log};
    let previous=emptySimulation();
    const advance=(clock:number)=>{
        context.inputs=environment('idle',new Map(),equipment);
        context.inputs.set('query.life_time',clock);
        writeLook(context.inputs,overrides,centerLook,false);
        previous=stepSimulation({context,clock,previous,target,action,equipment,game,manual:{loop:false,solo:true}});
        sampleEffects(target,context,clock,clock);
        return log.visual&&requested(log.visual,name,command,clock);
    };
    if(at>0)advance(0);
    let resolved=advance(at);
    for(const next of preview.later??[]){
        if(resolved)break;
        resolved=advance(next);
    }
    return resolved;
}

function requested(visual:VisualState,name:string,command:string|undefined,at:number):SoloEffect|undefined{
    if(!command||command==='ysm.camera_pulse'){
        const pulse=visual.pulses.find(p=>Math.abs(p.start-at)<=timeTolerance(at,p.duration)&&
            (command?p.camera?.channel===name:p.effect?.name===name));
        if(!pulse)return;
        const {duration,camera}=pulse;
        return {name,command,duration,args:camera?[duration,camera.intensity,...camera.color??[]]:pulse.args!};
    }
    if(command==='ysm.camera_fx'){
        const camera=visual.continuous.get(cameraChannels.find(channel=>channel===name)!);
        if(camera)return {name,command,duration:0,args:[camera.intensity,...camera.color??[]]};
        return;
    }
    const bone=visual.bones.get(name);
    if(command==='ysm.bone_bloom'&&bone?.bloom?.some(n=>n>0))return {name,command,duration:0,args:[1,...bone.bloom]};
    if(command==='ysm.bone_distortion'&&bone?.distortion)
        return {name,command,duration:0,args:[bone.distortion]};
}
