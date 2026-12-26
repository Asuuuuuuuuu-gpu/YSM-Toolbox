import type {Clip,ControllerState,Tracks,Value} from '../types';

type Key={time:number;easing:number;pre:(Value|null)[];post?:(Value|null)[]};
type AnimationData={
    name:string;duration:number;loop:number;blendWeight?:Value|null;
    bones:{name:string;position:Key[];rotation:Key[];scale:Key[]}[];
    timeline:{time:number;programs:Value[]}[];
    soundEffects:{time:number;effect:string}[];
};

const byTime=(a:{time:number},b:{time:number})=>a.time-b.time;
const valid=({time}:{time:number})=>Number.isFinite(time)&&time>=0;

export function clip(data:AnimationData):Clip{
    const bones:Clip['bones']=Object.create(null);
    let last=0;
    for(const bone of data.bones){
        const tracks:Tracks={};
        for(const name of ['rotation','position','scale'] as const){
            if(!bone[name].length)continue;
            tracks[name]=bone[name].map(frame=>{
                const time=frame.time/20;
                if(!Number.isFinite(time))throw Error('模型关键帧时间异常 · '+data.name);
                last=Math.max(last,time);
                return {time,pre:frame.pre.map(n=>n??0),post:frame.post?.map(n=>n??0)??[],smooth:frame.easing===2};
            });
        }
        bones[bone.name]=tracks;
    }
    return {
        // Preserve an exact tick boundary across bones, commands and sounds.
        // Rounding a second time would put tick 16 just after a seek to 0.8 s.
        duration:data.duration>=0&&data.duration<3.4028234663852886e38?data.duration/20:last,
        loop:data.loop===1,hold:data.loop===3,blendWeight:data.blendWeight??undefined,bones,
        timeline:data.timeline.filter(v=>valid(v)&&v.programs.length).map(v=>({...v,time:v.time/20})).sort(byTime),
        soundEffects:data.soundEffects.filter(v=>valid(v)&&v.effect.trim()).map(v=>({...v,time:v.time/20})).sort(byTime),
    };
}

export function blendCurve(points:number|[number,number][]):Pick<ControllerState,'blendTransition'|'blendPoints'>{
    if(typeof points==='number')return Number.isFinite(points)?{blendTransition:Math.max(0,points)}:{};
    const curve=points.map(([time,value])=>({time,value})).filter(p=>valid(p)&&Number.isFinite(p.value)).sort(byTime);
    return curve.length>1?{blendTransition:curve.at(-1)!.time,blendPoints:curve}:{};
}
