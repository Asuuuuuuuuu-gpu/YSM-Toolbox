import type {Stick} from './travel.ts';

// Both axes use the same radial dead zone. Ignore a resting finger's small
// movements, then remap the remaining travel continuously up to full speed.
export function stickAxes(dx:number,dy:number,range:number):Stick{
    const radius=Math.hypot(dx,dy);
    const dead=range*.13;
    if(!(range>0) || !Number.isFinite(radius) || radius<=dead)return [0,0];
    const scale=Math.min(1,(radius-dead)/(range-dead))/radius;
    return [dx*scale,-dy*scale];
}
