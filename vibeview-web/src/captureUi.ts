import type {CaptureRect} from './capture';

export const ratios={'free':'自由','16:9':'16∶9','9:16':'9∶16','1:1':'1∶1'};
export const resolutions=[720,1080,1440];
export const frameRates=[24,30,60];
export const countdowns=[0,3,5,10];
export type Ratio=keyof typeof ratios;
export const defaultCapture={
    ratio:'free' as Ratio,resolution:1080,antialias:true,transparent:true,color:'#e1e4e8',grid:false,effects:false,
    art:true,names:true,fps:30,countdown:0,
};
export type CaptureSettings=typeof defaultCapture;

export function readCapture(raw?:Partial<CaptureSettings>):CaptureSettings{
    const next={...defaultCapture};
    if(!raw)return next;
    if(typeof raw.ratio==='string'&&Object.hasOwn(ratios,raw.ratio))next.ratio=raw.ratio;
    if(raw.resolution&&resolutions.includes(raw.resolution))next.resolution=raw.resolution;
    if(raw.fps&&frameRates.includes(raw.fps))next.fps=raw.fps;
    if(raw.countdown&&countdowns.includes(raw.countdown))next.countdown=raw.countdown;
    if(typeof raw.color==='string'&&/^#[a-fA-F0-9]{6}$/.test(raw.color))next.color=raw.color;
    for(const key of ['antialias','transparent','grid','effects','art','names'] as const)
        if(typeof raw[key]==='boolean')next[key]=raw[key];
    return next;
}

export const fullFrame:CaptureRect={x:0,y:0,width:1,height:1};
type Size={width:number;height:number};
export type Corner='nw'|'ne'|'sw'|'se';
const clamp=(value:number,min:number,max:number)=>Math.min(max,Math.max(min,value));
export function aspect(ratio:Ratio){
    return ratio==='16:9'?16/9:ratio==='9:16'?9/16:ratio==='1:1'?1:0;
}
export function outputSize(source:Size,crop:CaptureRect,resolution:number,card=false){
    const ratio=card?52/90:source.width*crop.width/(source.height*crop.height);
    const height=card||ratio>=1?resolution:Math.round(resolution/ratio);
    return {width:Math.max(1,Math.round(card||ratio>=1?resolution*ratio:resolution)),height};
}
// All persisted coordinates are relative to the uncropped frame. Only pointer
// deltas use the on-screen box, so rotation and display scaling need no offsets.
export function moveCrop(crop:CaptureRect,dx:number,dy:number):CaptureRect{
    return {...crop,x:clamp(crop.x+dx,0,1-crop.width),y:clamp(crop.y+dy,0,1-crop.height)};
}
export function resizeCrop(source:Size,crop:CaptureRect,corner:Corner,dx:number,dy:number,ratio:number):CaptureRect{
    const left=corner.endsWith('w'),top=corner.startsWith('n');
    const ax=left?crop.x+crop.width:crop.x,ay=top?crop.y+crop.height:crop.y;
    const maxW=left?ax:1-ax,maxH=top?ay:1-ay;
    let width=crop.width+(left?-dx:dx),height=crop.height+(top?-dy:dy);
    const minW=1/source.width,minH=1/source.height;
    if(ratio){
        const slope=ratio*source.height/source.width;
        // Follow the axis with the larger change, keeping the other corner fixed.
        if(Math.abs(dy)*slope>Math.abs(dx))width=height*slope;
        width=clamp(width,Math.max(minW,minH*slope),Math.min(maxW,maxH*slope));
        height=width/slope;
    }else{
        width=clamp(width,minW,maxW);
        height=clamp(height,minH,maxH);
    }
    return {x:left?ax-width:ax,y:top?ay-height:ay,width,height};
}

export function captureName(model:string,card:boolean){
    const stem=Array.from(model.replace(/[\\/:*?"<>|\x00-\x1f\x7f-\x9f]/g,'_').trim()).slice(0,72).join('');
    return (stem||'模型')+(card?'-选模卡片':'-截图')+'.png';
}
