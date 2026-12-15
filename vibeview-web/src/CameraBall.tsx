import {useEffect,useId,useRef,useState,type RefObject} from 'react';
import {Quaternion,Vector3} from 'three';
import type {Viewport} from './scene';

const axes=[new Vector3(1,0,0),new Vector3(0,1,0),new Vector3(0,0,1)];
const arrows:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};

// An orthographic representation of the camera's world axes. Great circles
// project to ellipses with minor radius |normal.z|. No second WebGL context.
export function CameraBall({view}:{view:RefObject<Viewport|null>}){
    const gradient=useId();
    const [orientation,setOrientation]=useState(()=>new Quaternion());
    const drag=useRef<{id:number;x:number;y:number}>(undefined);
    useEffect(()=>{
        const viewport=view.current;
        if(!viewport)return;
        const {controls,camera}=viewport;
        const last=new Quaternion(0,0,0,0);
        const sync=()=>{
            if(1-Math.abs(last.dot(camera.quaternion))<1e-9)return;
            last.copy(camera.quaternion);
            setOrientation(last.clone().invert());
        };
        sync();
        controls.addEventListener('change',sync);
        return ()=>controls.removeEventListener('change',sync);
    },[view]);
    const points=axes.map((axis,i)=>{
        const {x,y,z}=axis.clone().applyQuaternion(orientation);
        return {x:x*31,y:-y*31,z,label:'XYZ'[i]};
    }).sort((a,b)=>a.z-b.z);
    return <button type="button" className="camera-ball" aria-label="旋转视角"
        title="拖动或按方向键旋转视角，双击或按 Home 适应视图"
        onDoubleClick={()=>view.current?.fit()}
        onClick={event=>{if(event.detail===0)view.current?.fit()}}
        onKeyDown={event=>{
            const step=arrows[event.key];
            if(!step && event.key!=='Home')return;
            event.preventDefault();
            if(step)view.current?.orbit(step[0]*Math.PI/12,step[1]*Math.PI/12);
            else view.current?.fit();
        }}
        onPointerDown={event=>{
            if(drag.current || event.button!==0)return;
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current={id:event.pointerId,x:event.clientX,y:event.clientY};
        }}
        onPointerMove={event=>{
            const start=drag.current;
            if(!start || event.pointerId!==start.id)return;
            const scale=Math.PI/event.currentTarget.clientWidth;
            view.current?.orbit((event.clientX-start.x)*scale,(event.clientY-start.y)*scale);
            start.x=event.clientX;
            start.y=event.clientY;
        }}
        onLostPointerCapture={event=>{if(drag.current?.id===event.pointerId)drag.current=undefined}}>
        <svg viewBox="-46 -46 92 92" aria-hidden="true">
            <defs><radialGradient id={gradient} cx=".32" cy=".22" r=".83">
                <stop stopColor="var(--panel)"/>
                <stop offset=".76" stopColor="var(--soft)"/>
                <stop offset="1" stopColor="var(--line)"/>
            </radialGradient></defs>
            <circle r="36" fill={`url(#${gradient})`} stroke="var(--muted)" strokeOpacity=".62"/>
            <g stroke="currentColor" opacity=".35" fill="none">
                {points.map(({label,x,y,z})=><ellipse key={label} rx="36" ry={Math.max(.2,36*Math.abs(z))}
                    transform={`rotate(${90+Math.atan2(y,x)*180/Math.PI})`}/>)}
            </g>
            {points.map(({x,y,label})=><circle key={label} cx={-x} cy={-y} r="2.2" fill="currentColor" opacity=".55"/>)}
            {points.map(({x,y,z,label})=><g key={label} className={'axis-'+label}>
                <line x2={x} y2={y} stroke="currentColor" strokeWidth="1.7" strokeDasharray={z<-.05?'3 2':undefined}/>
                <circle cx={x} cy={y} r="8" fill="currentColor"/>
                <text x={x} y={y+4} fill="white" textAnchor="middle">{label}</text>
            </g>)}
        </svg>
    </button>;
}
