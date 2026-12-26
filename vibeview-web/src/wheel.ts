import {execute,evaluateNumber,inspectExpression,inspectProgram} from './expression.ts';
import {copyInputs,randomStream} from './molangHost.ts';
import {feedback} from './feedback.ts';
import {discover} from './controller.ts';
import {firstPersonClip} from './modelDefaults.ts';
import {modelLabel as label} from './modelLabel.ts';
import type {Runtime} from './runtime';
import type {Target,Value,Wheel,WheelEntry,WheelForm} from './types';

type Raw=Record<string,unknown>;
const object=(o:unknown):Raw=>o && typeof o==='object' && !Array.isArray(o)?o as Raw:{};
const list=(o:unknown):Raw[]=>Array.isArray(o)?o.filter(v=>v && typeof v==='object'):[];
const str=(o:unknown)=>typeof o==='string'?o:'';
function number(o:unknown,fallback:number){return typeof o==='number'&&Number.isFinite(o)?o:fallback}
function entries(src:unknown):WheelEntry[]{
    return Object.entries(object(src)).map(([key,text])=>({key,text:str(text)}));
}
export const defaultEntries=Array.from({length:8},(_,i)=>({key:'extra'+i,text:''}));
export function readWheel(data:Raw):Wheel{
    const root=entries(data.extra_animation);
    return {
        entries:root.length?root:defaultEntries,
        groups:list(data.extra_animation_classify).map(group=>({id:str(group.id),entries:entries(group.extra_animation)})),
        buttons:list(data.extra_animation_buttons).map(button=>({
            id:str(button.id),name:str(button.name),sound:str(button.sound),
            forms:list(button.config_forms).map(form=>{
                const read=str(form.value).trim();
                return {type:str(form.type),title:str(form.title),description:str(form.description),
                    read:read||0,write:read?read+'=t.value':undefined,min:number(form.min,0),max:number(form.max,100),step:number(form.step,1),
                    labels:Object.entries(object(form.labels)).map(([name,action])=>({name,action:str(action)}))};
            })
        }))
    };
}
export function resolveExtra(target:Target,key:string){
    if(Object.hasOwn(target.animations,key) && !firstPersonClip(target,key))return key;
    return discover(target).aliases.get(key);
}

export {label};
export function wheelPage(wheel:Wheel,path:string[],requested:number){
    const group=path.length?wheel.groups.find(g=>g.id===path.at(-1)):undefined;
    const rows=group?.entries??(wheel.entries.length?wheel.entries:defaultEntries);
    const pages=Math.max(1,Math.ceil(rows.length/8));
    const page=Math.max(0,Math.min(pages-1,requested));
    const items=rows.slice(page*8,page*8+8).map(({key,text},i)=>{
        const config=text.startsWith('#')?wheel.buttons.find(button=>button.id===text.slice(1)):undefined;
        const name=label(config?.name || text) || String(i+page*8);
        const back=key==='#return';
        const folder=!back && key.startsWith('#')?wheel.groups.find(g=>g.id===key.slice(1)):undefined;
        return {name,key,config,back,folder};
    });
    return {items,page,pages};
}
export function formVariable(form:WheelForm){
    if(typeof form.read!=='string')return;
    const body=inspectProgram(form.read).body;
    if(body.kind==='read' && !body.name.startsWith('t.'))return body.name;
}
// Conventional radios use an index. Size presets often write actual numbers
// instead. Infer those only from unconditional assignments, without executing
// a choice or its other writes just to paint the UI.
const radioValues=new WeakMap<WheelForm,number[]|null>();
function literalChoices(form:WheelForm){
    const name=formVariable(form);
    if(!name || !form.labels.length)return null;
    const values:number[]=[];
    for(const label of form.labels){
        if(typeof label.action!=='string')return null;
        const expr=inspectProgram(label.action).body;
        const steps=expr.kind==='block'?expr.steps:[expr];
        if(!steps.every(step=>step.kind==='write'))return null;
        const assignment=steps.filter(step=>!step.field && step.name===name).at(-1);
        if(assignment?.kind!=='write')return null;
        const v=assignment.value;
        const n=v.kind==='literal'?v.value:v.kind==='unary'&&v.op==='-'&&v.operand.kind==='literal'&&typeof v.operand.value==='number'?-v.operand.value:undefined;
        if(typeof n!=='number' || !Number.isFinite(n) || values.includes(n))return null;
        values.push(n);
    }
    return values;
}
export function radioIndex(form:WheelForm,value?:number){
    if(value===undefined||typeof form.read!=='string')return -1;
    if(!radioValues.has(form))radioValues.set(form,literalChoices(form));
    const values=radioValues.get(form);
    if(values)return values.findIndex(v=>Math.abs(value-v)<=1e-6*Math.max(1,Math.abs(v)));
    const index=Math.round(value);
    return index>=0 && index<form.labels.length?index:0;
}

export function wheelSymbols(wheel?:Wheel,functions?:Target['functions']){
    const names=new Set<string>();
    for(const button of wheel?.buttons??[])for(const form of button.forms){
        for(const expr of [form.read,form.write,...form.labels.map(l=>l.action)]){
            if(expr!==undefined)for(const name of inspectExpression(expr,functions).names)names.add(name);
        }
    }
    return [...names].sort();
}

export function limits(form:WheelForm){
    const min=Number(form.min.toPrecision(7)),max=Math.max(min,Number(form.max.toPrecision(7)));
    const step=form.step>0?Number(form.step.toPrecision(7)):1;
    return {min,max,step};
}
export function snap(form:WheelForm,n:number){
    const {min,max,step}=limits(form);
    return Number(Math.max(min,Math.min(max,min+Math.round((n-min)/step)*step)).toPrecision(10));
}
export function readForm(form:WheelForm,state:Runtime){
    return evaluateNumber(form.read,state.session.time,state.values);
}

// Evaluate the same bounded instruction language as the model. Only publish
// deliberate writes. Merely inspecting a slider cannot initialize a variable.
export function writeForm(state:Runtime,source:Value,value?:number){
    if(typeof source!=='string' || !inspectExpression(source,state.target?.functions).supported)return state;
    const original=copyInputs(state.values);
    const log=feedback(state.feedback);
    if(original.host)original.host={...original.host,feedback:log,effectTime:state.clock,random:randomStream(state.session.age)};
    const variables=new Map(state.variables);
    const touched=new Set<string>();
    const values=Object.assign(original,{writes:variables,touched,objects:variables,formValue:value});
    execute(source,state.session.time,values,true);
    const overrides=new Map(state.overrides);
    for(const name of touched){
        const result=variables.get(name);
        if(typeof result==='number' && Number.isFinite(result)){
            overrides.set(name,result);
            if(state.variables.has(name))variables.set(name,state.variables.get(name)!);
            else variables.delete(name);
        }else overrides.delete(name);
    }
    return {...state,overrides,variables,feedback:log};
}
