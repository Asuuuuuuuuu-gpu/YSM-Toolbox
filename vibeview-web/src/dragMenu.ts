// Depending on the OS, contextmenu can arrive on press or after pointerup
// and implicit capture loss, on the control underneath the release point.
export function guardDragMenu(pointerId:number){
    const controller=new AbortController();
    const options={capture:true,signal:controller.signal};
    let release:{x:number;y:number}|undefined;
    let timer:number|undefined;
    const stop=()=>{
        controller.abort();
        window.clearTimeout(timer);
    };
    window.addEventListener('contextmenu',event=>{
        if(event.button!==2 || (event instanceof PointerEvent && event.pointerId>0 && event.pointerId!==pointerId))return;
        if(release && (Math.abs(event.clientX-release.x)>1 || Math.abs(event.clientY-release.y)>1))return;
        event.preventDefault();
        if(release)stop();
    },options);
    window.addEventListener('pointerup',event=>{
        if(event.pointerId!==pointerId)return;
        release={x:event.clientX,y:event.clientY};
        timer=window.setTimeout(stop,250);
    },options);
    window.addEventListener('lostpointercapture',event=>{
        if(event.pointerId===pointerId&&!release)stop();
    },options);
    window.addEventListener('pointercancel',event=>{if(event.pointerId===pointerId)stop()},options);
    window.addEventListener('pointerdown',stop,options);
    window.addEventListener('blur',stop,{signal:controller.signal});
    return stop;
}
