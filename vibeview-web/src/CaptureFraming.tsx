import {useEffect,useRef,useState,type PointerEvent} from 'react';
import {captureCrop,checkCaptureSize,moveCapture,type CaptureCamera,type CaptureFrame,type CaptureRect} from './capture';
import {aspect,fullFrame,moveCrop,outputSize,ratios,resizeCrop,resolutions,type CaptureSettings,type Corner,type Ratio} from './captureUi';
import {drawCapture,type CardLayers} from './captureSave';
import {CaptureQuality} from './CaptureOptions';
import {guardDragMenu} from './dragMenu';
import {Icon} from './icons';

export type CapturePlan={
    quality:CaptureSettings;
    crop:CaptureRect;
    camera:CaptureCamera;
    locked?:CaptureCamera;
    // Keep the user's last explicit selection as the reference while either
    // output field changes. Intermediate ratios must not compound the crop.
    custom?:{width:number;height:number;bounds:CaptureRect};
};
type Props={frame:CaptureFrame;plan:CapturePlan;change:(patch:Partial<CapturePlan>)=>void;card?:CardLayers};
function ratioBox(frame:CaptureFrame,ratio:Ratio){
    return captureCrop(frame.width,frame.height,aspect(ratio)||frame.width/frame.height,1);
}
export function initialPlan(frame:CaptureFrame,quality:CaptureSettings,card:boolean):CapturePlan{
    return {quality,camera:frame.camera,crop:card?fullFrame:ratioBox(frame,quality.ratio)};
}
export function plannedSize(frame:CaptureFrame,plan:CapturePlan,card:boolean){
    const {custom}=plan;
    return custom?{width:custom.width,height:custom.height}:outputSize(frame,plan.crop,plan.quality.resolution,card);
}
export function sizeIssue({width,height}:{width:number;height:number}){
    try{checkCaptureSize(width,height);return ''}
    catch(e){return (e as Error).message}
}
function planRatio({quality,custom}:CapturePlan){
    return custom&&!sizeIssue(custom)?custom.width/custom.height:aspect(quality.ratio);
}
function selectCrop(plan:CapturePlan,crop:CaptureRect){
    return {crop,custom:plan.custom&&{...plan.custom,bounds:crop}};
}
type DragTool='orbit'|'pan'|'move'|Corner;
type Drag={id:number;x:number;y:number;camera:CaptureCamera;crop:CaptureRect;tool:DragTool};

// Replace the canvas only after a successful render. No animation or simulation
// is sampled here, even when the user inspects a frozen shot from another angle.
function FramingImage({frame,camera,quality,card,crop,small=false}:{
    frame:CaptureFrame;camera:CaptureCamera;quality:CaptureSettings;card?:CardLayers;crop?:CaptureRect;small?:boolean;
}){
    const host=useRef<HTMLDivElement>(null);
    const [error,setError]=useState('');
    useEffect(()=>{
        const el=host.current!;
        const id=requestAnimationFrame(()=>{
            const ratio=card?52/90:frame.width*(crop?.width??1)/(frame.height*(crop?.height??1));
            const edge=small?270:720;
            const width=Math.max(1,Math.round(Math.min(edge,edge*ratio))),height=Math.max(1,Math.round(Math.min(edge,edge/ratio)));
            try{
                const image=drawCapture(frame,{width,height,camera,crop},quality,card);
                el.replaceChildren(image);
                setError('');
            }catch(e){setError((e as Error).message)}
        });
        return ()=>cancelAnimationFrame(id);
    },[frame,camera,quality,card,crop,small]);
    return <>
        <div ref={host} className="capture-image" aria-label={small?'锁定镜头预览':'取景预览'}/>
        {error&&<span role="alert">{error}</span>}
    </>;
}

const tools={move:'选区',orbit:'旋转',pan:'平移'} as const;
export function CaptureStage({frame,plan,change,card}:Props){
    const {camera,locked,crop,quality}=plan;
    const [tool,select]=useState<keyof typeof tools>('move');
    const drag=useRef<Drag>(undefined);
    const clearMenu=useRef<(()=>void)|undefined>(undefined);
    useEffect(()=>{
        const cancel=()=>{drag.current=undefined};
        window.addEventListener('blur',cancel);
        return ()=>{window.removeEventListener('blur',cancel);clearMenu.current?.()};
    },[]);
    const ratio=card?52/90:frame.width/frame.height;
    function start(e:PointerEvent<HTMLDivElement>){
        if(!e.isPrimary||card||e.button<0||e.button>2)return;
        e.preventDefault();
        if(e.button===2)clearMenu.current=guardDragMenu(e.pointerId);
        const handle=(e.target as HTMLElement).dataset.corner as Corner|undefined;
        const action=e.button===2?'pan':e.button===1?'orbit':handle||tool;
        e.currentTarget.setPointerCapture(e.pointerId);
        drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,tool:action,camera,crop};
    }
    function end(e:PointerEvent<HTMLDivElement>){
        if(drag.current?.id===e.pointerId)drag.current=undefined;
    }
    function move(e:PointerEvent<HTMLDivElement>){
        const gesture=drag.current;
        if(gesture?.id!==e.pointerId)return;
        const {width,height}=e.currentTarget.getBoundingClientRect();
        const dx=e.clientX-gesture.x,dy=e.clientY-gesture.y;
        const {tool,camera,crop}=gesture;
        if(tool==='orbit'||tool==='pan')change({camera:moveCapture(camera,{kind:tool,dx:dx/height,dy:dy/height})});
        else if(!locked)change(selectCrop(plan,tool==='move'?moveCrop(crop,dx/width,dy/height):
            resizeCrop(frame,crop,tool,dx/width,dy/height,planRatio(plan))));
    }
    function zoom(factor:number){change({camera:moveCapture(camera,{kind:'zoom',factor})})}
    const corners:Corner[]=['nw','ne','sw','se'];
    return <div className="capture-stage">
        <div className="capture-mat">
            <div className="capture-frame" style={{aspectRatio:String(ratio),width:'min(100cqw, '+100*ratio+'cqh)'}}
                data-tool={card?'card':tool} onContextMenu={e=>e.preventDefault()} onPointerDown={start} onPointerMove={move}
                onAuxClick={e=>{if(!card&&(e.button===1||e.button===2))e.preventDefault()}}
                onPointerUp={end} onPointerCancel={end} onLostPointerCapture={end}
                onWheel={e=>{if(!card)zoom(Math.exp(Math.max(-1,Math.min(1,e.deltaY*.001))))}}>
                <FramingImage frame={frame} camera={camera} quality={quality} card={card}/>
                {!card&&!locked&&<div className="capture-box" style={{
                    left:crop.x*100+'%',top:crop.y*100+'%',width:crop.width*100+'%',height:crop.height*100+'%',
                }}>
                    {tool==='move'&&corners.map(corner=><span key={corner} data-corner={corner}/>)}
                </div>}
            </div>
            {locked&&<div className="capture-inset" style={{aspectRatio:String(ratio*crop.width/crop.height),
                width:'min(32cqw, '+34*ratio*crop.width/crop.height+'cqh)'}}>
                <FramingImage frame={frame} camera={locked} quality={quality} crop={crop} small/>
                <small>已锁定</small>
            </div>}
        </div>
        {!card&&<div className="capture-tools">
            <div>
                {(Object.keys(tools) as (keyof typeof tools)[]).map(key=><button key={key} aria-pressed={key===tool}
                    onClick={()=>select(key)} disabled={!!locked&&key==='move'}>{tools[key]}</button>)}
            </div>
            <div>
                <button aria-label="缩小" onClick={()=>zoom(1.2)}>−</button>
                <button aria-label="放大" onClick={()=>zoom(1/1.2)}>＋</button>
                {(['X','Y','Z'] as const).map(axis=><button key={axis} title={'对齐 '+axis+' 轴'}
                    aria-label={'对齐 '+axis+' 轴'} onClick={()=>change({camera:moveCapture(camera,{kind:'axis',axis})})}>{axis}</button>)}
                <button title="还原初始镜头" aria-label="还原初始镜头" onClick={()=>change({camera:frame.camera})}><Icon name="refresh"/></button>
            </div>
            <button aria-pressed={!!locked} onClick={()=>{
                if(!locked&&tool==='move')select('orbit');
                change({locked:locked?undefined:camera});
            }}>{locked?'跟随视角':'锁定镜头'}</button>
        </div>}
    </div>;
}

function RegionNumber({label,value,min,max,change}:{label:string;value:number;min:number;max:number;change:(n:number)=>void}){
    const [draft,setDraft]=useState<string>();
    return <label>{label}<input type="number" aria-label={'选区'+label} value={draft??Math.round(value)} min={min} max={max}
        onChange={e=>setDraft(e.target.value)} onBlur={()=>{
            if(draft&&Number.isFinite(+draft))change(Math.min(max,Math.max(min,Math.round(+draft))));
            setDraft(undefined);
        }} onKeyDown={e=>{if(e.key==='Enter')e.currentTarget.blur()}}/></label>;
}
export function CaptureFields({frame,plan,change,card}:Props){
    const {quality,custom,crop,locked}=plan;
    const {width:w,height:h}=frame;
    const output=plannedSize(frame,plan,!!card);
    function setRatio(ratio:Ratio){
        change({quality:{...quality,ratio},custom:undefined,crop:ratio==='free'?crop:ratioBox(frame,ratio)});
    }
    function resize(width:number,height:number){
        const bounds=custom?.bounds??crop;
        const next={width,height,bounds};
        const box=card||sizeIssue(next)?crop:captureCrop(w,h,width,height,bounds);
        change({custom:next,crop:box});
    }
    const coordinate=(key:keyof CaptureRect,n:number)=>{
        const dx=key==='x'?n/w-crop.x:key==='width'?n/w-crop.width:0;
        const dy=key==='y'?n/h-crop.y:key==='height'?n/h-crop.height:0;
        change(selectCrop(plan,key==='x'||key==='y'?moveCrop(crop,dx,dy):resizeCrop(frame,crop,'se',dx,dy,planRatio(plan))));
    };
    return <>
        {card?<strong>选模卡片 · 52∶90</strong>:<fieldset disabled={!!locked} className="capture-region">
            <div className="capture-line">
                <strong>取景范围</strong>
                <button onClick={()=>change({crop:fullFrame,custom:undefined,quality:{...quality,ratio:'free'}})}>整个视口</button>
            </div>
            <label>画幅<select aria-label="画幅" value={custom?'custom':quality.ratio} onChange={e=>setRatio(e.target.value as Ratio)}>
                {custom&&<option value="custom" disabled>跟随输出尺寸</option>}
                {Object.entries(ratios).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select></label>
            <div className="capture-pair">
                <RegionNumber label="左" value={crop.x*w} min={0} max={w} change={n=>coordinate('x',n)}/>
                <RegionNumber label="上" value={crop.y*h} min={0} max={h} change={n=>coordinate('y',n)}/>
                <RegionNumber label="宽" value={crop.width*w} min={1} max={w} change={n=>coordinate('width',n)}/>
                <RegionNumber label="高" value={crop.height*h} min={1} max={h} change={n=>coordinate('height',n)}/>
            </div>
        </fieldset>}
        <label>输出尺寸<select aria-label="输出尺寸" value={custom?'custom':quality.resolution}
            onChange={e=>e.target.value==='custom'?change({custom:{...output,bounds:crop}}):change({custom:undefined,
                quality:{...quality,resolution:+e.target.value,ratio:custom?'free':quality.ratio}})}>
            {resolutions.map(n=>{
                const {width,height}=outputSize(frame,crop,n,!!card);
                return <option key={n} value={n}>{n}p · {width} × {height}</option>;
            })}
            <option value="custom">自定义</option>
        </select></label>
        {custom&&<div className="capture-pair">
            <label>宽<input type="number" aria-label="输出宽度" min={1} value={output.width||''}
                onChange={e=>{const n=+e.target.value;resize(n,card?Math.round(n*90/52):output.height)}}/></label>
            <label>高<input type="number" aria-label="输出高度" min={1} value={output.height||''}
                onChange={e=>{const n=+e.target.value;resize(card?Math.round(n*52/90):output.width,n)}}/></label>
        </div>}
        <CaptureQuality settings={quality} card={!!card} change={patch=>change({quality:{...quality,...patch}})}/>
    </>;
}
