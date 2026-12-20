import {useLayoutEffect,useRef,type RefObject} from 'react';
import type {HeadAngles} from './look';
import type {Viewport} from './scene';

export function usePointerLook(view:RefObject<Viewport|null>,enabled:boolean,contextKey:string){
    const target=useRef<HeadAngles>(undefined);
    useLayoutEffect(()=>{
        const viewport=view.current;
        if(!enabled || !viewport)return;
        const canvas=viewport.renderer.domElement;
        const events=new AbortController();
        const options={signal:events.signal};
        let touch:PointerEvent|undefined,timer:number|undefined;
        const reset=()=>{
            touch=undefined;
            target.current=undefined;
            window.clearTimeout(timer);
        };
        // Dragging a body or orbiting the camera does not steer the head.
        canvas.addEventListener('pointermove',e=>{
            if(e.pointerType==='touch'){
                if(touch && Math.hypot(e.clientX-touch.clientX,e.clientY-touch.clientY)>8)touch=undefined;
            }else if(!e.buttons){
                window.clearTimeout(timer);
                target.current=viewport.pointerLook(e.clientX,e.clientY);
            }
        },options);
        canvas.addEventListener('pointerleave',e=>{if(e.pointerType!=='touch')reset()},options);
        // Tap-to-look on phones does not steal the drag or pinch gestures.
        canvas.addEventListener('pointerdown',e=>{
            touch=e.isPrimary && e.pointerType==='touch'?e:undefined;
        },{...options,capture:true});
        canvas.addEventListener('pointerup',e=>{
            if(e.pointerId!==touch?.pointerId)return;
            reset();
            target.current=viewport.pointerLook(e.clientX,e.clientY);
            timer=window.setTimeout(reset,900);
        },options);
        canvas.addEventListener('pointercancel',reset,options);
        window.addEventListener('blur',reset,options);
        document.addEventListener('visibilitychange',reset,options);
        return ()=>{events.abort();reset()};
    },[view,enabled,contextKey]);
    return target;
}
