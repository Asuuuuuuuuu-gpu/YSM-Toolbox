import {useRef,useState} from 'react';
import type {KneeAngles,LimbOptions,PoseEditor} from './poseEditor';

interface Field {
    editor:PoseEditor;name:string;axis:keyof KneeAngles;label:string;
    value:number;locked:boolean;min:number;max:number;
}

const roundedDegrees=(v:number)=>Math.round(v*10)/10;
const outside=(v:number,min:number,max:number)=>roundedDegrees(v)<min||roundedDegrees(v)>max;
export function kneeOutside(knee:KneeAngles,options:LimbOptions){
    return outside(knee.flex,options.min,options.max)||outside(knee.side,-10,10)||outside(knee.turn,-10,10);
}

// A drag or held arrow key is one edit. Keep the numerical input separate
// while typing, so a minus sign or an incomplete decimal is harmless.
function KneeAngle({editor:e,name,axis,label,value,locked,min,max}:Field){
    const [draft,change]=useState<string>();
    const live=useRef(false);
    const pendingBoundary=useRef(false);
    const rounded=roundedDegrees(value);
    const clipped=outside(value,min,max);
    const thumb=Math.max(min,Math.min(max,rounded));
    const notice=clipped?'当前 '+rounded+'° 超出 '+min+'° 至 '+max+'°，调整此项后才会限制角度。':undefined;
    function finish(cancel=false){
        pendingBoundary.current=false;
        if(!live.current)return;
        live.current=false;
        if(cancel)e.cancel();else e.finish();
    }
    function commit(){
        // A thumb already at a limit does not emit an input event when pressed there.
        if(pendingBoundary.current&&!live.current&&clipped)e.setKnee(name,{[axis]:thumb});
        finish();
    }
    return <div className="knee-angle" data-clipped={clipped} title={notice}>
        <span>{label}{clipped&&(rounded<min?' ↓':' ↑')}</span>
        <input type="range" aria-label={label+'滑块'} aria-valuetext={notice??rounded+' 度'} disabled={locked}
            min={min} max={max} step={.1} value={thumb}
            onPointerDown={()=>pendingBoundary.current=clipped}
            onChange={ev=>{live.current=true;e.previewKnee(name,{[axis]:ev.target.valueAsNumber})}}
            onPointerUp={commit} onPointerCancel={()=>finish(true)} onBlur={()=>finish()}
            onKeyDown={ev=>{
                if(ev.key==='Escape')finish(true);
                if(ev.key==='Home'||ev.key==='End')pendingBoundary.current=clipped;
            }} onKeyUp={commit}/>
        <input type="number" aria-label={label} disabled={locked} min={min} max={max} step={.1}
            aria-description={notice}
            value={draft??rounded} onChange={ev=>change(ev.target.value)}
            onKeyDown={ev=>{
                if(ev.key==='Enter'){ev.preventDefault();ev.currentTarget.blur()}
                if(ev.key==='Escape'){ev.preventDefault();change(undefined)}
            }} onBlur={ev=>{
                const v=ev.currentTarget.valueAsNumber;
                if(draft!==undefined&&Number.isFinite(v)&&v!==rounded)e.setKnee(name,{[axis]:Math.max(min,Math.min(max,v))});
                change(undefined);
            }}/>
        <span aria-hidden="true">°</span>
    </div>;
}
export function PoseKnee({editor:e,name}:{editor:PoseEditor;name:string}){
    const knee=e.knee(name),options=e.limb(name);
    if(!knee||!options||!e.limits)return null;
    const side=e.rig.roles.get(name)?.startsWith('left')?'左膝':'右膝';
    const field={editor:e,name,locked:knee.locked};
    const clipped=kneeOutside(knee,options);
    const dragHint=!e.ik&&!knee.locked?'横拖小腿可侧摆，按住 Alt 拖动可转向。':undefined;
    return <section className="knee-controls" aria-label={side+'微调'} title={dragHint} aria-description={dragHint}>
        <div className="pose-header">
            <b>{side}微调</b>
            <span>{knee.locked?'膝盖已锁定':clipped?'保留超限值 · 侧摆/转向 ±10°':'侧摆与转向 ±10°'}</span>
            <button type="button" className="pose-text" disabled={knee.locked} aria-label="膝盖回正"
                title="侧摆与转向归零，保留屈膝角度" onClick={()=>e.setKnee(name,{side:0,turn:0})}>回正</button>
        </div>
        <KneeAngle {...field} axis="flex" label="屈膝" min={options.min} max={options.max} value={knee.flex}/>
        <KneeAngle {...field} axis="side" label="侧摆" min={-10} max={10} value={knee.side}/>
        <KneeAngle {...field} axis="turn" label="转向" min={-10} max={10} value={knee.turn}/>
    </section>;
}
