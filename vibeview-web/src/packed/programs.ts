import {decodePrograms,roamingFields} from '../../../formats/build/programs.mjs';
import type {Value} from '../types';
import {parseOutput} from './compile.ts';
import {base64} from './images.ts';
import {Message} from './proto.ts';
import {visitEffectPrograms} from './effectSchema.ts';
import {readPhysics} from './mxcPhysics.ts';

type Use='read'|'instruction'|'function';
type Visitor=(use:Use,program:Uint8Array)=>void;

// Both the preview and the exporter visit the compiled program records. This
// includes wheel actions and controller branches, even if they have not played.
function visit(model:Message,strings:Message,settings:Message,fn:Visitor,main:boolean){
    const one=(row:Message,key:number,use:Use='read')=>{
        if(row.has(key)&&row.bytes(key).length)fn(use,row.bytes(key));
    };
    for(const [group,file] of model.entries(2)){
        if(main&&group==='fp_arm')continue;
        for(const clip of file.many(1)){
            if(clip.has(4))one(clip.msg(4),2);
            for(const bone of clip.many(5)){
                for(const k of [2,3,4])for(const frame of bone.many(k))
                    for(const side of [3,4])for(const val of frame.many(side))one(val,2);
            }
            for(const frame of clip.many(6))for(const p of frame.all(1))fn('instruction',p);
        }
    }
    for(const [,file] of model.entries(3)){
        for(const controller of file.many(1))for(const state of controller.many(3)){
            for(const k of [2,3])for(const cond of state.many(k))one(cond,2);
            for(const k of [4,5])for(const p of state.all(k))fn('instruction',p);
        }
    }
    for(const button of settings.many(2))for(const form of button.many(4)){
        one(form,4);one(form,9,'instruction');
        for(const label of form.many(8))one(label,2,'instruction');
    }
    for(const f of strings.many(1))one(f,2,'function');
    if(main&&model.has(4))for(const source of new Message(readPhysics(model)).many(5))one(source,1);
    if(model.has(5))visitEffectPrograms(model,p=>fn('read',p));
}

export function roaming(model:Message,strings:Message,settings:Message){
    const fields=new Set<string>(),jobs=new Set<string>();
    function flush(){
        if(jobs.size){
            const rows=roamingFields(JSON.stringify([...jobs]));
            for(const field of parseOutput<{data:string[]}>(rows,'持久变量').data)fields.add(field);
            jobs.clear();
        }
    }
    visit(model,strings,settings,(_,bytes)=>{
        jobs.add(base64(bytes));
        if(jobs.size===512)flush();
    },true);
    flush();
    // 128 is the multiplayer synchronization budget, not the model limit.
    if([...fields].some(name=>!/^[a-z_][a-z0-9_]{0,31}$/.test(name)))
        throw Error('模型持久变量名无效');
    return [...fields].sort();
}

export function decodeTable(model:Message,strings:Message,settings:Message){
    const table=new Map<string,Value>();
    const jobs=new Map<string,[Use,string]>();
    function flush(){
        if(!jobs.size)return;
        const values=parseOutput<{data:Value[]}>(decodePrograms(JSON.stringify([...jobs.values()])),'MXC Molang').data;
        if(values.length!==jobs.size)throw Error('MXC 程序数量不符');
        let index=0;
        for(const key of jobs.keys())table.set(key,values[index++]);
        jobs.clear();
    }
    visit(model,strings,settings,(use,bytes)=>{
        const encoded=base64(bytes),key=use+encoded;
        if(!table.has(key))jobs.set(key,[use,encoded]);
        if(jobs.size===512)flush();
    },false);
    flush();
    return (bytes:Uint8Array,use:Use='read',fallback:Value=0)=>{
        if(!bytes.length)return fallback;
        const val=table.get(use+base64(bytes));
        if(val===undefined)throw Error('MXC 表达式缺失');
        return typeof val==='string'&&!val.trim()?fallback:val;
    };
}
export type Decoder=ReturnType<typeof decodeTable>;
