import {inspectProgram,library} from './expression.ts';
import {historicalInstructions,segments} from './molangParser.ts';
import {classify,defaultGame} from './gameplay.ts';
import {emptyEquipment} from './molangHost.ts';
import {environment} from './playback.ts';
import {worldInputs} from './world.ts';
import type {Target,Value} from './types';

const known=environment('idle',new Map());
classify(known,new Map(),'idle',defaultGame,emptyEquipment,0);
worldInputs(known,{},0,0);
for(const key of ['query.any_animation_finished','query.all_animations_finished','ysm.in_ground','ysm.is_spectral_arrow'])known.set(key,0);

export interface Finding {kind:'error'|'input';message:string;path:string;source:string;owner:string}
interface Index {items:Finding[];paths:Map<string,string[]>;checked:number}
const cache=new WeakMap<Target,Index>();
export function diagnostics(target:Target){
    const cached=cache.get(target);
    if(cached)return cached;
    const catalog=library(target.functions??{}).functions;
    const result:Index={items:[],paths:new Map(),checked:0};
    function scan(value:Value|undefined,owner:string,path:string){
        if(value===undefined || typeof value==='number')return;
        result.checked++;
        if(typeof value!=='string'){
            result.items.push({path,owner,kind:'error',message:'无法解读此字节码 · 格式 '+value.format,source:value.bytecode.slice(0,80)});
            return;
        }
        const paths=result.paths.get(value)??[];
        if(paths.length<8)paths.push(path);
        result.paths.set(value,paths);
        const program=inspectProgram(value);
        const add=(message:string,kind:Finding['kind']='error')=>result.items.push({path,owner,kind,message,source:value});
        for(const issue of program.issues)add(issue==='limit'?'解析限制或引号未闭合':'语法、参数或调用暂不支持 · '+issue);
        for(const name of program.calls)if(!catalog.has(name))add('缺少函数 fn.'+name);
        for(const name of program.names){
            if(!name.includes('(') && /^(query|ctrl|ysm)\./.test(name) && !known.has(name))add(name,'input');
        }
    }
    function scanList(values:Value[],owner:string,path:string){
        let n=0;
        for(const source of segments(values.filter(v=>typeof v==='string'),historicalInstructions(target.originVersion)))
            scan(source,owner,path+' #'+(++n));
        for(const value of values)if(typeof value==='object')scan(value,owner,path+' #'+(++n));
    }
    for(const [key,clip] of Object.entries(target.animations)){
        scan(clip.blendWeight,key,key+' · 混合权重');
        for(const {time,programs} of clip.timeline??[])scanList(programs,key,key+' · 时间轴 '+time+'s');
        for(const [bone,tracks] of Object.entries(clip.bones))for(const [channel,frames] of Object.entries(tracks)){
            for(const frame of frames)for(const side of ['pre','post'] as const){
                frame[side].forEach((v:Value,i:number)=>{
                    if(side==='post' && v===frame.pre[i])return;
                    if(typeof v!=='number')scan(v,key,key+' · '+bone+' · '+channel+'.'+'xyz'[i]+' · '+frame.time+'s '+side);
                });
            }
        }
    }
    for(const [key,controller] of Object.entries(target.controllers??{})){
        for(const [state,data] of Object.entries(controller.states)){
            const path=key+' / '+state;
            scanList(data.onEntry,key,path+' · 进入');
            scanList(data.onExit,key,path+' · 退出');
            for(const {name,condition} of data.animations)scan(condition,key,path+' · '+name);
            for(const {target,condition} of data.transitions)scan(condition,key,path+' → '+target);
        }
    }
    for(const [file,body] of Object.entries(target.functions??{}))scan(body,'functions','functions/'+file+'.molang');
    cache.set(target,result);
    return result;
}
