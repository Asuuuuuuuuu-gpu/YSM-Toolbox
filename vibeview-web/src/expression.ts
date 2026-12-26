import {notify,soundCommand,tintBone,tintCalls} from './feedback.ts';
import {visualAction,visualActions} from './effectActions.ts';
import type {EffectInstance} from './effectFrame';
import {isEntity,lookupSubject,subjectValue,worldCalls,worldQuery} from './world.ts';
import type {Relation} from './gameplay';
import {sampleDynamics,type Dynamics} from './dynamics.ts';
import {boneQuery,itemCalls,itemQuery,sameValues,type Inputs,type Datum,type Variables} from './molangHost.ts';
import {parseProgram,type Expr,type Program} from './molangParser.ts';
import {perlinNoise} from './perlin.ts';
import type {Clip,ModelFunctions,Value} from './types';

export interface Commands {
    trace?:string[];
    animation?:string;
    mode?:'loop'|'once'|'hold';
    blend?:number;
    reload?:boolean;
    restart?:boolean;
    reset?:boolean;
}
type State=Inputs & {
    allowActions?:boolean;
    // Invalid parameters recover at their own boundary (solver error or
    // effect default). Legacy pose tracks still substitute zero in math.
    parameter?:'physics'|'effect';
    effectAt?:number;
    instance?:EffectInstance;
    sampling?:Dynamics;
    responses?:Readonly<Dynamics>;
    writes?:Variables;
    touched?:Set<string>;
    formValue?:number;
    reads?:Map<string,string>;
    overrides?:ReadonlyMap<string,number>;
};
type Result=Datum|undefined;
const radians=Math.PI/180;
const math:Record<string,(...n:number[])=>number>={
    sin:x=>Math.sin(x*radians),cos:x=>Math.cos(x*radians),tan:x=>Math.tan(x*radians),
    abs:Math.abs,sqrt:Math.sqrt,min:Math.min,max:Math.max,floor:Math.floor,ceil:Math.ceil,
    round:Math.round,pow:Math.pow,clamp:(x,min,max)=>Math.min(max,Math.max(min,x)),
    lerp:(a,b,t)=>a+(b-a)*t,mod:(x,y)=>x%y,exp:Math.exp,
    // YSM's AdditionalMathBuiltins returns radians for inverse trig.
    trunc:Math.trunc,ln:Math.log,asin:Math.asin,acos:Math.acos,atan:Math.atan,atan2:Math.atan2,
    lerprotate:(a,b,t)=>a+((((b-a)%360+540)%360)-180)*t,
    hermite_blend:x=>{const n=Math.ceil(x);return n*n*(3-2*n)},
    hermite:x=>math.hermite_blend(x),
    min_angle:x=>((x%360+540)%360)-180
};
const randomCalls=new Set(['random','random_integer','randomi','die_roll','die_roll_integer','roll','rolli']);
const constants=new Map(Object.entries({
    'ctrl.loop':10,'ctrl.play_once':11,'ctrl.hold_on_last_frame':12,
    'ctrl.state_continue':2,'ctrl.state_stop':3,'ctrl.state_pause':4,'ctrl.state_bypass':5
}));
const commands=new Set(['ctrl.indicate_reload','ctrl.reset','ctrl.set_animation','ctrl.set_beginning_transition_length']);
const boneCalls=new Set(['ysm.bone_rot','ysm.bone_pos','ysm.bone_scale','ysm.bone_pivot_abs']);
function supported(name:string,args:Expr[]){
    const n=args.length;
    if(name==='ysm.play_sound')return n>=2 && n<=5;
    if(name==='ysm.stop_sound')return n===1||n===2;
    if(name==='ysm.stop_all_sounds')return n<=1;
    if(tintCalls.has(name))return n===tintCalls.get(name);
    const visual=visualActions.get(name);
    if(visual)return n>=visual[0]&&n<=visual[1];
    if(name==='ysm.fx_arg')return n===1;
    if(name==='query.debug_output')return n>=1;
    if(name==='query.debug_output_append')return n===1;
    const limits=worldCalls.get(name);
    if(limits)return n>=limits[0] && n<=limits[1];
    if(name.startsWith('math.'))return Object.hasOwn(math,name.slice(5)) || randomCalls.has(name.slice(5));
    if(itemCalls.has(name))return n>=2 && (!name.startsWith('ctrl.') || n<=3);
    if(boneCalls.has(name) || name==='query.position' || name==='query.position_delta' ||
        name==='ctrl.set_beginning_transition_length')return n===1;
    if(name==='ctrl.set_animation')return n===1 || n===2;
    if(name==='ysm.first_order'||name==='ysm.second_order'||name==='ysm.perlin_noise')return n>=2;
    return n===0;
}
const cache=new Map<string,Program>();
function compile(source:string){
    const found=cache.get(source);
    if(found)return found;
    const program=parseProgram(source,supported);
    if(cache.size>=8192)cache.clear();
    cache.set(source,program);
    return program;
}

interface Library {
    functions:Map<string,Value>;
    handlers:Map<string,Value[]>;
}
const libraries=new WeakMap<ModelFunctions,Library>();
export function library(files:ModelFunctions):Library{
    const cached=libraries.get(files);
    if(cached)return cached;
    const result:Library={functions:new Map(),handlers:new Map()};
    for(const [file,body] of Object.entries(files)){
        const name=file.toLowerCase(),at=name.indexOf('@');
        if(at!==0)result.functions.set(at<0?name:name.slice(0,at),body);
        if(at<0)continue;
        const event=name.slice(at+1);
        const handlers=result.handlers.get(event)??[];
        handlers.push(body);
        result.handlers.set(event,handlers);
    }
    libraries.set(files,result);
    return result;
}

function numeric(v:Result){
    if(typeof v==='number')return v;
    return v instanceof Map || isEntity(v) || v?.length?1:0;
}
function equal(a:Result,b:Result){
    if(isEntity(a) && isEntity(b))return a.id===b.id && a.entity===b.entity;
    if(typeof a==='string' && typeof b==='string')return a===b;
    if(a instanceof Map && b instanceof Map)return sameValues(a,b);
    if(Array.isArray(a) && Array.isArray(b))return a.length===b.length && a.every((v,i)=>v===b[i]);
    if(typeof a!=='number' && typeof b!=='number' && (typeof a==='object' || typeof b==='object'))return false;
    return numeric(a)===numeric(b);
}
function random(operation:string,numbers:number[],v:State){
    const die=operation.startsWith('die_') || operation.startsWith('roll');
    const integer=operation.endsWith('integer') || operation.endsWith('i');
    const rounds=die?Math.min(1024,integer?Math.round(numbers[0]):Math.trunc(numbers[0])):1;
    let low=numbers[+die],high=numbers[+die+1];
    if(integer){low=Math.trunc(low);high=Math.trunc(high)}
    if(low>high)[low,high]=[high,low];
    if(low===high)return die && integer?0:low*Math.max(0,rounds);
    const draw=v.host?.random??Math.random;
    let total=0;
    for(let i=0;i<rounds;i++){
        const offset=draw()*(high-low);
        total+=low+(integer?Math.floor(offset):offset);
    }
    return total;
}

// Only an explicit simulation step can commit writes. Rendering a saved
// pose (or inspecting a value in the GUI) gets a read-only snapshot.
interface Execution {
    output?:string[];
    time:number;
    values:State;
    commands?:Commands;
    budget:number;
    responseInput:boolean;
    scratch?:Map<string,Result>;
}
interface Frame {
    source:string;
    subject?:Relation;
    exec:Execution;
    args:readonly Result[];
    locals?:Map<string,Result>;
    depth:number;
    script:boolean;
}
const exhausted=Symbol(),unsupported=Symbol();
const stop=Symbol(),next=Symbol();
class Returned {
    value:Result;
    constructor(value:Result){this.value=value}
}
function invoke(body:Expr,frame:Frame):Result{
    try{return run(body,frame)}
    catch(signal){
        if(signal instanceof Returned)return signal.value;
        throw signal;
    }
}
function report(frame:Frame,message:string,kind:'error'|'output'='error'){
    const {values,time}=frame.exec;
    if(values.writes)notify(values.host?.feedback,values.get('query.life_time')??time,frame.source,message,kind);
}
function call(node:Extract<Expr,{kind:'call'}>,frame:Frame):Result{
    const {name,args,key}=node;
    const {values,time,commands:action}=frame.exec;
    // A disabled Bedrock player still advances the program and its variables.
    // ACTION builtins and even their argument expressions are skipped.
    if(values.allowActions===false && (commands.has(name) || tintCalls.has(name) || visualActions.has(name) ||
        name==='ysm.play_sound' || name==='ysm.stop_sound' || name==='ysm.stop_all_sounds' ||
        (name.startsWith('query.debug_output') && name!=='query.debug_output_enabled')))return;
    if(frame.subject && !args.length){
        const value=subjectValue(frame.subject,name);
        if(value!==undefined)return value;
        if(name.startsWith('query.') && !/^query\.(?:life_time|anim_time|delta_time|time_stamp|time_of_day|moon_phase|actor_count|any_animation_finished|all_animations_finished)$/.test(name))return;
    }
    if(name==='ysm.fx_age')return values.instance?.age??0;
    if(name==='ysm.fx_duration')return values.instance?.duration??0;
    if(name==='ysm.fx_progress')return values.instance?.progress??0;
    if(name==='ysm.fx_arg'){
        const index=Math.trunc(numeric(run(args[0],frame)));
        return values.instance?.args[index]??0;
    }
    if(visualActions.has(name)){
        if(values.writes&&values.host?.feedback)visualAction(values.host,name,args.map(a=>run(a,frame)),values.effectAt);
        return;
    }
    if(key && values.has(key))return values.get(key);
    if(name==='query.anim_time')return time;
    if(name==='query.life_time')return values.get(name)??time;
    if(name.startsWith('fn.')){
        const files=values.host?.functions;
        const source=files && library(files).functions.get(name.slice(3));
        if(typeof source==='number')return source;
        if(typeof source!=='string'){
            report(frame,source?'无法读取函数 '+name:'缺少函数 '+name);
            return;
        }
        // The rejected 33rd call must not run even its argument expressions.
        if(frame.depth>=32){report(frame,'函数调用超过 32 层 · '+name);throw exhausted}
        const params=args.map(arg=>run(arg,frame));
        return invoke(compile(source).body,{source,exec:frame.exec,args:params,depth:frame.depth+1,script:true,subject:frame.subject});
    }
    if(name==='ysm.play_sound'||name==='ysm.stop_sound'||name==='ysm.stop_all_sounds'){
        const out=values.host?.feedback;
        if(values.writes && out && !out.seek && out.sounds.length<64){
            const command=soundCommand(name,args.map(a=>run(a,frame)),out.scope);
            if(command)out.sounds.push(command);
        }
        return;
    }
    if(tintCalls.has(name)){
        if(values.writes && values.host?.feedback)tintBone(values.host,name,args.map(a=>run(a,frame)));
        return;
    }
    if(name.startsWith('query.debug_output')){
        if(name==='query.debug_output_enabled')return +!!values.host?.feedback;
        if(!values.writes || !values.host?.feedback)return;
        const stack=frame.exec.output??=[];
        const text=args.map(arg=>String(run(arg,frame)??'')).join('').slice(0,500);
        if(name==='query.debug_output')report(frame,text,'output');
        if(name==='query.debug_output_begin' && stack.length<32)stack.push('');
        if(name==='query.debug_output_append' && stack.length)stack[stack.length-1]=(stack.at(-1)+text).slice(0,500);
        if(name==='query.debug_output_end' && stack.length)report(frame,stack.pop()!,'output');
        return;
    }
    if(constants.has(name))return constants.get(name);
    if(commands.has(name)){
        if(!action)return;
        const trace=action.trace && action.trace.length<64?action.trace:undefined;
        if(name==='ctrl.reset'){trace?.push(name);action.reset=true;action.animation=undefined;action.reload=true}
        else if(name==='ctrl.indicate_reload'){trace?.push(name);action.reload=true}
        else if(name==='ctrl.set_animation'){
            const clip=run(args[0],frame);
            const mode=args[1]?Math.trunc(numeric(run(args[1],frame))):0;
            trace?.push(name+'('+JSON.stringify(typeof clip==='string'?clip.slice(0,256):'')+(args[1]?', '+mode:'')+')');
            if(typeof clip==='string' && clip){
                action.animation=clip;
                action.restart=action.reload;
                action.reload=false;
                action.mode=mode===10?'loop':mode===11?'once':mode===12?'hold':undefined;
            }
        }else{
            const length=numeric(run(args[0],frame));
            trace?.push(name+'('+length+')');
            if(length>=0)action.blend=length;
        }
        return;
    }
    if(name==='query.position'||name==='query.position_delta'){
        const index=run(args[0],frame);
        if(index!==undefined)return values.get(name+'('+Math.trunc(numeric(index))+')');
        return;
    }
    if(itemCalls.has(name)){
        const filters=args.map(a=>run(a,frame));
        if(name.startsWith('ctrl.'))filters.length=2;
        if(filters.every(v=>typeof v==='string'))return itemQuery(values,name,filters);
        return;
    }
    if(name==='ysm.first_order' || name==='ysm.second_order'){
        const id=run(args[0],frame);
        if(typeof id!=='string')return;
        if(!values.sampling)return values.responses?.get(id)?.value;
        const params:number[]=[];
        const outside=frame.exec.responseInput;
        try{
            for(let i=1;i<args.length;i++){
                frame.exec.responseInput=i===1;
                const value=run(args[i],frame);
                if(value===undefined)return;
                params.push(numeric(value));
            }
        }finally{frame.exec.responseInput=outside}
        return sampleDynamics(values.sampling,id,name==='ysm.first_order',values.get('query.life_time')??time,params);
    }
    if(worldCalls.has(name))return worldQuery(values,name,args.map(arg=>run(arg,frame)),frame.subject);
    if(name==='ysm.perlin_noise' || name.startsWith('math.')){
        const params:number[]=[];
        for(const arg of args){
            const value=run(arg,frame);
            if(value===undefined && !frame.script && name!=='ysm.perlin_noise')return;
            params.push(numeric(value));
        }
        if(name==='ysm.perlin_noise')return perlinNoise(params[0],params[1],params[2],params[3]);
        const operation=name.slice(5);
        const n=randomCalls.has(operation)?random(operation,params,values):math[operation](...params);
        if(values.parameter&&!Number.isFinite(n))throw exhausted;
        return Number.isFinite(n)?n:0;
    }
    return values.get(name);
}

function binary(node:Extract<Expr,{kind:'binary'}>,frame:Frame):Result{
    const a=run(node.left,frame),op=node.op;
    if(op==='->'){
        // Only the query subject changes. Lexical control, variables, args
        // and the action window stay with the original caller.
        const subject=lookupSubject(frame.exec.values,a);
        if(!subject)return;
        const previous=frame.subject;
        frame.subject=subject;
        try{return run(node.right,frame)}finally{frame.subject=previous}
    }
    if(op==='??')return a??run(node.right,frame);
    if(op==='&&')return +(!!numeric(a) && !!numeric(run(node.right,frame)));
    if(op==='||')return +(!!numeric(a) || !!numeric(run(node.right,frame)));
    const b=run(node.right,frame);
    const x=numeric(a),y=numeric(b);
    switch(op){
        case '==':return +equal(a,b);
        case '!=':return +!equal(a,b);
        case '>=':return +(x>=y);
        case '>':return +(x>y);
        case '<=':return +(x<=y);
        case '<':return +(x<y);
    }
    // Keep an unset channel neutral (notably v.size on scale tracks).
    // In instruction programs, missing numeric operands project to zero.
    if(!frame.script && (a===undefined || b===undefined)){
        if(frame.exec.responseInput && a!==undefined && (op==='+' || op==='-'))return x;
        return;
    }
    switch(op){
        case '+':return x+y;
        case '-':return x-y;
        case '*':return x*y;
        case '/':
            if(!y&&frame.exec.values.parameter&&
                !(parseInt(frame.exec.values.host?.target?.originVersion??'3',10)<3))throw exhausted;
            return y?x/y:0;
        case '%':return y?x%y:0;
    }
}

function read(name:string,frame:Frame):Result{
    if(name.startsWith('t.')){
        if(frame.locals?.has(name))return frame.locals.get(name);
        return name==='t.args'?frame.args:undefined;
    }
    const {values,scratch}=frame.exec;
    if(scratch?.has(name))return scratch.get(name);
    // YSM registers roaming fields as zero-initialized numeric slots.
    // Ordinary unassigned variables must remain absent for ?? and pose input.
    if(name.startsWith('roaming.'))return values.get(name)??0;
    return values.get(name)??values.objects?.get(name);
}

// Capture the value already returned by the interpreter. Evaluating the
// same expression again would advance random inputs and repeat user writes.
function observed(reads:Map<string,string>,name:string,value:Result){
    if(reads.size<32 && !reads.has(name))reads.set(name,value===undefined?'未定义':
        typeof value==='object'?'对象':String(value).slice(0,120));
    return value;
}

function write(node:Extract<Expr,{kind:'write'}>,frame:Frame):Result{
    const {name,field}=node;
    const {values}=frame.exec;
    const local=name.startsWith('t.');
    if(!local && !values.writes && !frame.depth)return;
    // Field assignment snapshots the receiver before the RHS. Publishing
    // a fresh map also protects old frames and seek checkpoints.
    const receiver=field?read(name,frame):undefined;
    const result=run(node.value,frame);
    if(isEntity(result) && name.startsWith('roaming.'))return;
    if(typeof result==='number' && !Number.isFinite(result))throw exhausted;
    let value=result;
    if(field){
        if(typeof receiver==='string' || Array.isArray(receiver) || typeof result==='object')return;
        const fields=new Map(receiver instanceof Map?receiver:undefined);
        if(result===undefined)fields.delete(field);
        else fields.set(field,result);
        value=fields;
    }
    if(local)(frame.locals??=new Map()).set(name,value);
    else if(!values.writes)(frame.exec.scratch??=new Map()).set(name,value);
    else {
        values.touched?.add(name);
        if(value===undefined)values.writes.delete(name);
        else values.writes.set(name,value);
        if(!values.overrides?.has(name)){
            const active=values as Map<string,number>;
            if(typeof value==='number')active.set(name,value);
            else active.delete(name);
        }
    }
    return result;
}

function run(node:Expr,frame:Frame):Result{
    if(--frame.exec.budget<0)throw exhausted;
    const {values}=frame.exec;
    switch(node.kind){
        case 'unsupported':report(frame,'暂不支持此调用或参数 · '+node.name);throw unsupported;
        case 'literal':return node.value;
        case 'read':return values.reads?observed(values.reads,node.name,read(node.name,frame)):read(node.name,frame);
        case 'write':return write(node,frame);
        case 'call':return values.reads && !node.name.startsWith('math.')?
            observed(values.reads,node.key??node.name,call(node,frame)):call(node,frame);
        case 'index':{
            const target=run(node.target,frame);
            const index=Math.trunc(numeric(run(node.index,frame)));
            return Array.isArray(target)?target[index]:undefined;
        }
        case 'member':{
            if(node.key && values.has(node.key))return values.get(node.key);
            if(node.target.kind==='call' && boneCalls.has(node.target.name)){
                const bone=run(node.target.args[0],frame);
                if(typeof bone==='string')return boneQuery(values.host,node.target.name,bone,'xyz'.indexOf(node.field));
            }else{
                const object=run(node.target,frame);
                if(object instanceof Map)return object.get(node.field);
                if(node.field==='length' && Array.isArray(object))return object.length;
            }
            return;
        }
        case 'unary':{
            const value=run(node.operand,frame);
            if(node.op==='!')return +!numeric(value);
            if(!frame.script && value===undefined)return;
            return node.op==='-'?-numeric(value):numeric(value);
        }
        case 'binary':return binary(node,frame);
        case 'branch':return run(numeric(run(node.test,frame))?node.yes:node.no,frame);
        case 'block':{
            let last:Result;
            for(const step of node.steps){
                try{last=run(step,frame)}
                catch(e){if(e!==unsupported)throw e;last=undefined}
            }
            return last;
        }
        case 'control':
            if(node.op==='return')throw new Returned(node.value?run(node.value,frame):undefined);
            throw node.op==='break'?stop:next;
        case 'loop':{
            const input=run(node.count,frame);
            const list=Array.isArray(input)?input:[];
            const count=node.local?list.length:Math.min(1024,Math.round(numeric(input)));
            for(let i=0;i<count;i++){
                if(node.local)(frame.locals??=new Map()).set(node.local,list[i]);
                try{run(node.body,frame)}
                catch(signal){
                    if(signal===stop)break;
                    if(signal!==next)throw signal;
                }
            }
            return;
        }
    }
}

export function execute(value:Value|undefined,time:number,values:State,script:boolean,
    args:readonly Result[]=[],commands?:Commands):Result{
    if(typeof value==='number')return Number.isFinite(value)?value:undefined;
    if(typeof value!=='string')return;
    const {body,issues}=compile(value);
    if(values.parameter&&issues.length)return;
    const exec:Execution={values,time,commands,budget:65536,responseInput:false};
    try{
        const result=invoke(body,{source:value,exec,args,locals:values.formValue===undefined?undefined:new Map([['t.value',values.formValue]]),
            depth:0,script:script || body.kind==='block'||values.parameter==='physics'});
        // Missing MAIN slots consume as zero only at the typed boundary.
        // Errors and non-finite numbers remain distinguishable from unset.
        return values.parameter==='physics'?numeric(result):result;
    }
    catch(e){
        if(values.writes && (exec.budget<0 || e instanceof RangeError))
            notify(values.host?.feedback,values.get('query.life_time')??time,value,'执行量或嵌套深度超过限制');
        if(e!==exhausted && e!==unsupported && !(e instanceof RangeError))throw e;
    }
}

export function inspectExpression(value:Value,files?:ModelFunctions):{names:string[];supported:boolean} {
    if(typeof value==='number')return {names:[],supported:Number.isFinite(value)};
    if(typeof value!=='string')return {names:[],supported:false};
    const expression=compile(value);
    let supported=!expression.issues.length;
    if(!expression.calls.length)return {names:expression.names,supported};
    const names=new Set(expression.names),pending=new Set(expression.calls);
    const functions=files && library(files).functions;
    for(const name of pending){
        const source=functions?.get(name);
        if(typeof source!=='string'){
            if(typeof source!=='number')supported=false;
            continue;
        }
        const fn=compile(source);
        if(fn.issues.length)supported=false;
        fn.names.forEach(n=>names.add(n));
        fn.calls.forEach(n=>pending.add(n));
    }
    return {names:[...names],supported};
}
export function hasPlaybackScripts(files?:ModelFunctions){
    if(!files)return false;
    const handlers=library(files).handlers;
    for(const name of handlers.keys())if(name==='player_update' || name.startsWith('player_ctrl_'))return true;
    return false;
}
export function inspectProgram(source:string){return compile(source)}

export function evaluateNumber(value:Value|undefined,time:number,state:State){
    const result=execute(value,time,state,false);
    if(result===undefined){
        // A bare checkbox read projects to its unchecked state. Do not assign
        // the variable: scripts, ?? defaults and unrelated scales stay intact.
        if(typeof value==='string' && state.host?.checkboxVariables){
            const {body}=compile(value);
            if(body.kind==='read' && state.host.checkboxVariables.has(body.name))return 0;
        }
        return;
    }
    const n=numeric(result);
    return Number.isFinite(n)?n:undefined;
}
export function evaluate(value:Value|undefined,time:number,state:State,fallback:number){
    return evaluateNumber(value,time,state)??fallback;
}
export function symbols(clips:Iterable<Clip>,files?:ModelFunctions){
    const names=new Set<string>(),unsupported=new Set<string>();
    function inspect(value:Value){
        if(typeof value==='number')return;
        const expr=inspectExpression(value,files);
        expr.names.forEach(n=>names.add(n));
        if(!expr.supported)unsupported.add(typeof value==='string'?value:value.bytecode);
    }
    for(const clip of clips){
        if(clip.blendWeight!=null)inspect(clip.blendWeight);
        for(const bone of Object.values(clip.bones))for(const frames of Object.values(bone))
            for(const frame of frames){frame.pre.forEach(inspect);frame.post.forEach(inspect)}
    }
    return {names:[...names].sort(),unsupported:unsupported.size};
}
