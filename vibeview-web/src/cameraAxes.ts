import {MOUSE,Vector3,type Quaternion} from 'three';

export const axes=['X','Y','Z'] as const;
export type Axis=typeof axes[number];
const unit={X:new Vector3(1,0,0),Y:new Vector3(0,1,0),Z:new Vector3(0,0,1)};

// OrbitControls swaps PAN and ROTATE once at pointerdown for these modifiers.
// Compensate there, leaving the original keyboard and touch events intact.
export function mouseActions(event:Pick<MouseEvent,'shiftKey'|'ctrlKey'|'metaKey'>){
    const swap=event.shiftKey || event.ctrlKey || event.metaKey;
    return {LEFT:swap?MOUSE.ROTATE:MOUSE.PAN,MIDDLE:MOUSE.DOLLY,RIGHT:swap?MOUSE.PAN:MOUSE.ROTATE};
}

const aligned=1-1e-9;
export function axisPosition(axis:Axis,position:Vector3,target:Vector3){
    const offset=position.clone().sub(target),distance=offset.length();
    const sign=offset.dot(unit[axis])>distance*aligned?-1:1;
    // At a pole OrbitControls uses the azimuth for screen up. Use a
    // deterministic meridian from both sides, retaining the orbit radius.
    return target.clone().addScaledVector(unit[axis],sign*distance);
}

export function axisPoints(view:Quaternion){
    const points=axes.map(axis=>{
        const {x,y,z}=unit[axis].clone().applyQuaternion(view);
        return {axis,x:x*36,y:-y*36,side:z>aligned?1:z<-aligned?-1:0};
    });
    // Two positive axes can project to exactly the same point. Separate
    // their hit targets in screen space without changing the camera.
    for(let i=0;i<points.length;i++)for(let j=0;j<i;j++){
        const a=points[i],b=points[j],dx=a.x-b.x,dy=a.y-b.y;
        const d=Math.hypot(dx,dy);
        if(d>=28)continue;
        const x=(a.x+b.x)/2,y=(a.y+b.y)/2;
        const length=Math.hypot(x,y)||1;
        const sign=dx*y-dy*x<0?-1:1;
        a.x=x+sign*14*y/length;a.y=y-sign*14*x/length;
        b.x=x-sign*14*y/length;b.y=y+sign*14*x/length;
    }
    return points;
}
