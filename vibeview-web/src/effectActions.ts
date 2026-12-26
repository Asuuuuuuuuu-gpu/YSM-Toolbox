import type {CameraChannel,CameraValue,EffectBone,EffectInstance} from './effectFrame';
import type {EffectDefinition} from './effectTypes';
import type {Datum,Host} from './molangHost';
import type {Expr} from './molangParser';

export const visualActions=new Map<string,[number,number]>([
    ['ysm.fx_pulse',[2,6]],['ysm.bone_bloom',[2,5]],['ysm.bone_distortion',[2,2]],
    ['ysm.camera_fx',[2,5]],['ysm.camera_pulse',[3,6]],
]);
export const cameraChannels:readonly CameraChannel[]=[
    'radial_blur','chromatic_aberration','vignette','focus_lines','desaturate','invert','tint','flash',
];
// Used by both the panel and the automatic clock. Never execute scripts
// during discovery, and ignore command-like text in comments or labels.
export function* visualCalls(node:Expr):Generator<Extract<Expr,{kind:'call'}>>{
    switch(node.kind){
        case 'call':
            if(visualActions.has(node.name))yield node;
            break;
        case 'block':for(const step of node.steps)yield* visualCalls(step);break;
        case 'branch':yield* visualCalls(node.yes);yield* visualCalls(node.no);break;
        case 'loop':yield* visualCalls(node.body);break;
        case 'control':if(node.value)yield* visualCalls(node.value);break;
        case 'binary':yield* visualCalls(node.left);yield* visualCalls(node.right);break;
        case 'write':yield* visualCalls(node.value);break;
    }
}
export interface Running {start:number;instance:EffectInstance}
export interface CameraWrite extends CameraValue {channel:CameraChannel;sequence:number}
interface Request {
    start:number;
    duration:number;
    camera?:CameraWrite;
    effect?:EffectDefinition;
    args?:number[];
    instance?:EffectInstance;
}
export interface VisualState {
    bones:Map<string,EffectBone>;
    continuous:Map<CameraChannel,CameraWrite>;
    sequence:number;
    active:Map<string,Running>;
    pulses:Request[];
    pending:Request[];
}

// A timeline checkpoint must survive later writes and repeated backward seeks.
// Requests and sampled instances are replaced, never mutated after publication.
export function visualState(previous?:VisualState):VisualState{
    return {bones:new Map(previous?.bones),continuous:new Map(previous?.continuous),sequence:previous?.sequence??0,
        active:new Map(previous?.active),pulses:previous?.pulses.slice()??[],pending:previous?.pending.slice()??[]};
}
type Argument=Datum|undefined;
const numeric=(arg:Argument)=>typeof arg==='number' && Number.isFinite(Math.fround(arg))?arg:NaN;
const valid=(n:number)=>Number.isFinite(n) && n>=0;

export function visualAction(host:Host,method:string,args:Argument[],at?:number){
    const {feedback,target}=host;
    const [name]=args;
    if(!feedback || typeof name!=='string')return;
    const start=at??host.effectTime??0;
    const number=(i:number,fallback=0)=>i<args.length?numeric(args[i]):fallback;
    const rgb=(i:number)=>[number(i,1),number(i+1,1),number(i+2,1)];
    const value=number(1);
    if(!valid(value))return;
    if(method==='ysm.bone_bloom'||method==='ysm.bone_distortion'){
        if(!host.bones.has(name))return;
        let update:EffectBone;
        if(method==='ysm.bone_bloom'){
            const color=rgb(2);
            if(!color.every(valid))return;
            const bloom=color.map(v=>v*value);
            if(!bloom.every(Number.isFinite))return;
            update={bloom};
        }else{
            if(!target?.effects?.effects.some(e=>e.kind==='distortion'&&e.bones.includes(name)))return;
            update={distortion:value};
        }
        const state=feedback.visual??=visualState();
        state.bones.set(name,{...state.bones.get(name),...update});
        return;
    }
    const duration=Math.min(600,value);
    if(method==='ysm.fx_pulse'){
        const effect=target?.effects?.effects.find(e=>e.name===name);
        if(!effect || !duration || (effect.kind==='screen'&&host.targetId!=='player'))return;
        const state=feedback.visual??=visualState();
        if(state.pending.length<32)state.pending.push({start,duration,effect,args:[2,3,4,5].map(i=>number(i)||0)});
        return;
    }
    const channel=cameraChannels.find(c=>c===name);
    const pulse=method==='ysm.camera_pulse';
    const intensity=pulse?number(2):value;
    if(host.targetId!=='player'||!channel||!valid(intensity)||(pulse&&(!duration||!intensity)))return;
    const state=feedback.visual??=visualState();
    if(!intensity){state.continuous.delete(channel);return}
    const camera:CameraWrite={channel,intensity,sequence:++state.sequence};
    if(channel==='tint')camera.color=rgb(pulse?3:2).map(c=>Number.isFinite(c)?Math.min(1,Math.max(0,c)):1);
    if(!pulse)state.continuous.set(channel,camera);
    else if(state.pending.length<32)state.pending.push({start,duration,camera});
}
