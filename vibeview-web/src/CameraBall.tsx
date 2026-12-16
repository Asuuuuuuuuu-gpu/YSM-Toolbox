import {memo,useEffect,useRef,useState,type RefObject} from 'react';
import {Quaternion} from 'three';
import type {Viewport} from './scene';
import {axisPoints} from './cameraAxes';

const arrows:Record<string,[number,number]>={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};

// The three buttons and the drag surface are siblings so keyboard navigation
// and touch hits remain independent, even when an axis points at the viewer.
export const CameraBall=memo(function CameraBall({view}:{view:RefObject<Viewport|null>}){
    const [orientation,setOrientation]=useState(()=>new Quaternion());
    const drag=useRef<{id:number;x:number;y:number;scale:number;moved:boolean}>(undefined);
    const dragged=useRef(false);
    useEffect(()=>{
        const viewport=view.current;
        if(!viewport)return;
        const {controls,camera}=viewport;
        const last=new Quaternion(0,0,0,0);
        const sync=()=>{
            if(1-Math.abs(last.dot(camera.quaternion))<1e-11)return;
            last.copy(camera.quaternion);
            setOrientation(last.clone().invert());
        };
        sync();
        controls.addEventListener('change',sync);
        return ()=>controls.removeEventListener('change',sync);
    },[view]);
    const points=axisPoints(orientation);
    return <div className="camera-ball" role="group" aria-label="视角控制"
        onKeyDown={event=>{
            const step=arrows[event.key];
            if(!step && event.key!=='Home')return;
            event.preventDefault();
            event.stopPropagation();
            if(step)view.current?.orbit(step[0]*Math.PI/12,step[1]*Math.PI/12);
            else view.current?.fit();
        }}
        onPointerDown={event=>{
            if(drag.current || !event.isPrimary || event.button!==0)return;
            const button=(event.target as Element).closest('button');
            if(!button)return;
            button.setPointerCapture(event.pointerId);
            dragged.current=false;
            drag.current={id:event.pointerId,x:event.clientX,y:event.clientY,scale:Math.PI/event.currentTarget.clientWidth,moved:false};
        }}
        onPointerMove={event=>{
            const start=drag.current;
            if(!start || event.pointerId!==start.id)return;
            const dx=event.clientX-start.x,dy=event.clientY-start.y;
            if(!start.moved && dx*dx+dy*dy<16)return;
            dragged.current=start.moved=true;
            view.current?.orbit(dx*start.scale,dy*start.scale);
            start.x=event.clientX;
            start.y=event.clientY;
        }}
        onLostPointerCapture={event=>{if(drag.current?.id===event.pointerId)drag.current=undefined}}
        onClickCapture={event=>{if(event.detail && dragged.current)event.stopPropagation()}}>
        <button type="button" className="axis-orbit" aria-label="旋转视角"
            title="拖动旋转 · 双击或按 Home 恢复取景"
            onDoubleClick={()=>{if(!dragged.current)view.current?.fit()}}
            onClick={event=>{if(!event.detail)view.current?.fit()}}>
            <svg viewBox="-50 -50 100 100" aria-hidden="true">
                <circle className="axis-ring" r="36"/>
                {points.map(({axis,x,y})=><g key={axis} className={'axis-'+axis}>
                    <line x2={x} y2={y} stroke="currentColor" strokeWidth="2"/>
                    <circle cx={x} cy={y} r="3" fill="currentColor"/>
                </g>)}
                <circle r="3.2" fill="currentColor"/>
            </svg>
        </button>
        {points.map(({axis,x,y,side})=><button key={axis} type="button"
            className={'axis-point axis-'+axis} style={{left:(50+x)+'%',top:(50+y)+'%'}}
            title={'对齐 '+axis+' 轴 · 再次点击翻转'} aria-label={'对齐 '+axis+' 轴'}
            aria-pressed={!!side} onClick={()=>view.current?.alignAxis(axis)}>
            {side<0?'−':''}{axis}
        </button>)}
    </div>;
});
