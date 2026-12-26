import type {Datum,Host} from './molangHost';
import {visualState,type VisualState} from './effectActions.ts';

export interface Tint {color:number;alpha:number;glow:number}
export interface Notice {clock:number;source:string;message:string;kind:'error'|'output';count:number}
export type SoundCommand={op:'play'|'stop'|'clear';scope:string;id:string;name:string;mode:number;volume:number;pitch:number};
export function soundCommand(method:string,args:(Datum|undefined)[],scope:string):SoundCommand|undefined{
    const op=method==='ysm.play_sound'?'play':method==='ysm.stop_sound'?'stop':'clear';
    const key=args[0],name=typeof args[1]==='string'?args[1]:'';
    const id=typeof key==='string'?'s'+key:typeof key==='number' && Number.isFinite(key) && Math.trunc(key)>=0?'n'+Math.trunc(key):'';
    if(op!=='clear' && !id)return;
    const mode=op==='play'?Math.trunc(Number(args[2]??0)):(args[op==='stop'?1:0]?2:0);
    if(!Number.isFinite(mode) || mode<0 || mode>7 || (op==='play' && !name.trim()))return;
    const bound=(v:unknown)=>Math.min(1000,Math.max(.001,Number(v??1)||0));
    return {op,scope:(mode&2)?'global':scope,id,name,mode,volume:bound(args[3]),pitch:bound(args[4])};
}
export interface Feedback {
    visual?:VisualState;
    sounds:SoundCommand[];
    scope:string;
    seek?:boolean;
    tints:Map<string,Tint>;
    recent:Notice[];
}
// Each declarative effect has its own voice, including effects at the same tick.
export function emitEffect(out:Feedback|undefined,name:string,scope=out?.scope){
    if(!out || !scope || out.seek || out.sounds.length>=64)return;
    const command=soundCommand('ysm.play_sound',[0,name],scope);
    if(command)out.sounds.push(command);
}
export function clearEffects(out:Feedback|undefined,scope=out?.scope){
    if(!out || !scope || out.seek)return;
    // Drop sounds already stopped by another transition in this step.
    for(let i=out.sounds.length-1;i>=0;i--)if(out.sounds[i].scope===scope)out.sounds.splice(i,1);
    if(out.sounds.length<64)out.sounds.push(soundCommand('ysm.stop_all_sounds',[],scope)!);
}
export function feedback(previous?:Feedback):Feedback {
    return {sounds:[],scope:"global",tints:new Map(previous?.tints),recent:previous?.recent.slice()??[],
        visual:previous?.visual&&visualState(previous.visual)};
}
export function notify(log:Feedback|undefined,clock:number,source:string,message:string,kind:Notice['kind']='error'){
    if(!log)return;
    message=message.slice(0,500);
    const entries=log.recent;
    const at=entries.findIndex(e=>e.message===message && e.source===source && e.kind===kind);
    const count=at<0?1:entries.splice(at,1)[0].count+1;
    entries.unshift({clock,source,message,kind,count});
    if(entries.length>64)entries.length=64;
}
export const tintCalls=new Map([['ysm.bone_color',4],['ysm.bone_transparency',2],['ysm.bone_glow',2]]);
const white:Tint={color:0xffffff,alpha:255,glow:-1};
export function tintBone(host:Host,method:string,args:(Datum|undefined)[]){
    const [name]=args;
    if(!host.feedback || typeof name!=='string' || !host.bones.has(name))return;
    const byte=(index:number,min=0,max=255)=>Math.max(min,Math.min(max,Math.round(Number(args[index])||0)));
    const tints=host.feedback.tints;
    const tint={...(tints.get(name)??white)};
    if(method==='ysm.bone_color')tint.color=byte(1)*65536+byte(2)*256+byte(3);
    if(method==='ysm.bone_transparency')tint.alpha=byte(1);
    if(method==='ysm.bone_glow')tint.glow=byte(1,-1,15);
    if(tint.alpha===255 && tint.color===0xffffff && tint.glow===-1)tints.delete(name);
    else tints.set(name,tint);
}
