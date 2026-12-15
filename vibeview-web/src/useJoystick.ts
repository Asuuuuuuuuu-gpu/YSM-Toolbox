import {useRef,type PointerEvent} from 'react';
import {stickAxes} from './joystick';
import type {ControlEvent,Stick} from './travel';

interface Drag {
    id:number; x:number; y:number; range:number;
    axes:Stick; frame?:number;
}

export function useJoystick(dispatch:(event:ControlEvent)=>void){
    const drag=useRef<Drag|null>(null);
    function stop(){
        const owner=drag.current;
        if(!owner)return;
        drag.current=null;
        if(owner.frame!==undefined)cancelAnimationFrame(owner.frame);
        dispatch({type:'control',stick:[0,0]});
    }
    function release(e:PointerEvent){
        if(e.pointerId===drag.current?.id)stop();
    }
    function move(e:PointerEvent){
        const owner=drag.current;
        if(!owner || e.pointerId!==owner.id)return;
        owner.axes=stickAxes(e.clientX-owner.x,e.clientY-owner.y,owner.range);
        // Coalesce high-frequency touch samples before running the model scripts.
        if(owner.frame===undefined)owner.frame=requestAnimationFrame(()=>{
            owner.frame=undefined;
            dispatch({type:'control',stick:owner.axes});
        });
    }
    function start(e:PointerEvent<HTMLDivElement>){
        if(drag.current || e.button!==0)return;
        e.preventDefault();
        const node=e.currentTarget;
        node.setPointerCapture(e.pointerId);
        const box=node.getBoundingClientRect();
        drag.current={id:e.pointerId,x:box.x+box.width/2,y:box.y+box.height/2,range:box.width*.32,axes:[0,0]};
        move(e);
    }
    return {stop,handlers:{onPointerDown:start,onPointerMove:move,onPointerUp:release,
        onPointerCancel:release,onLostPointerCapture:release}};
}
