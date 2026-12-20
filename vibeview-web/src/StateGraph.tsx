import {memo,useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import type {AnimationController} from './types';

interface Props {
    definition:AnimationController;
    name:string;
    active?:string;
    locked?:string;
    selected:string;
    select:(name:string)=>void;
    close:()=>void;
    children:ReactNode;
}
type Node={key:string;x:number;y:number};
type View={x:number;y:number;zoom:number};
const width=158,height=54;
const clamp=(n:number)=>Math.max(.25,Math.min(3,n));

function layout({initialState,states}:AnimationController){
    const nodes=new Map<string,Node>(),edges:{from:Node;to:Node;order:number}[]=[];
    const rows:number[]=[],queue:{key:string;column:number}[]=[];
    const add=(key:string,column:number)=>{
        if(nodes.has(key) || !Object.hasOwn(states,key))return;
        const row=rows[column]??0;
        rows[column]=row+1;
        nodes.set(key,{key,x:column*242,y:row*104});
        queue.push({key,column});
    };
    add(initialState,0);
    let index=0;
    function walk(){
        for(;index<queue.length;index++){
            const {key,column}=queue[index];
            states[key].transitions.forEach(({target},i)=>{
                add(target,column+1);
                const to=nodes.get(target);
                if(to)edges.push({from:nodes.get(key)!,to,order:i+1});
            });
        }
    }
    walk();
    // Disconnected states are still valid manual destinations.
    for(const key of Object.keys(states))if(!nodes.has(key)){add(key,0);walk()}
    return {nodes,edges,w:Math.max(0,rows.length-1)*242+width,h:rows.reduce((n,v)=>Math.max(n,v),1)*104-104+height};
}
function route(a:Node,b:Node,index:number){
    const x=a.x+width/2,y=a.y+height/2,u=b.x+width/2,v=b.y+height/2;
    const lane=20+(index%5)*5;
    if(a===b)return 'M'+(x-26)+' '+a.y+'c-8 -42 60 -42 52 -1';
    if(a.x===b.x){
        const side=b.y>a.y?1:-1,edge=x+side*width/2;
        return 'M'+edge+' '+y+'C'+(edge+side*lane)+' '+y+' '+(edge+side*lane)+' '+v+' '+edge+' '+v;
    }
    if(a.y===b.y && (a.x>b.x || Math.abs(a.x-b.x)>242)){
        const base=a.y+height;
        return 'M'+x+' '+base+'Q'+x+' '+(base+lane)+' '+(x-16)+' '+(base+lane)+
            'H'+(u+16)+'Q'+u+' '+(base+lane)+' '+u+' '+base;
    }
    const sign=u>x?1:-1,start=x+sign*width/2,end=u-sign*width/2;
    return 'M'+start+' '+y+'C'+(start+sign*lane)+' '+y+' '+(end-sign*lane)+' '+v+' '+end+' '+v;
}
const Diagram=memo(function Diagram({definition,active,locked,selected,select}:Omit<Props,'name'|'children'|'close'>){
    const {nodes,edges,w,h}=useMemo(()=>layout(definition),[definition]);
    const svg=useRef<SVGSVGElement>(null);
    const marker=useId().replace(/[^a-z0-9]/gi,'');
    const [view,setView]=useState<View>({x:32,y:40,zoom:1});
    const drag=useRef<{id:number;x:number;y:number;start:View}>(undefined);
    const moved=useRef(false);
    function center(key:string,fit=false){
        const p=nodes.get(key),box=svg.current;
        if(!p || !box || !box.clientWidth || !box.clientHeight)return;
        const cw=box.clientWidth,ch=box.clientHeight;
        setView(old=>{
            const zoom=fit?Math.max(.75,Math.min(1,(cw-40)/w,(ch-64)/h)):old.zoom;
            const x=cw>w*zoom+20?w/2:p.x+width/2,y=ch>h*zoom+40?h/2:p.y+height/2;
            return {x:cw/2-x*zoom,y:ch/2-y*zoom,zoom};
        });
    }
    function zoom(factor:number,x=svg.current!.clientWidth/2,y=svg.current!.clientHeight/2){
        setView(old=>{
            const z=clamp(old.zoom*factor);
            return {x:x+(old.x-x)*z/old.zoom,y:y+(old.y-y)*z/old.zoom,zoom:z};
        });
    }
    // The dialog is still closed when its children first mount. Measure
    // after showModal and again on rotation, not on each playback tick.
    const current=useRef(active);
    current.current=active;
    useLayoutEffect(()=>{
        const observer=new ResizeObserver(()=>center(current.current??definition.initialState,true));
        observer.observe(svg.current!);
        return ()=>observer.disconnect();
    },[definition]);
    useEffect(()=>{
        const root=svg.current!;
        function wheel(event:WheelEvent){
            event.preventDefault();
            const rect=root.getBoundingClientRect();
            zoom(event.deltaY>0?.85:1/.85,event.clientX-rect.left,event.clientY-rect.top);
        }
        root.addEventListener('wheel',wheel,{passive:false});
        return ()=>root.removeEventListener('wheel',wheel);
    },[]);
    return <div className="graph-canvas">
        <div className="debug-buttons">
            <button type="button" aria-label="缩小状态图" onClick={()=>zoom(.8)}>−</button>
            <output>{Math.round(100*view.zoom)}%</output>
            <button type="button" aria-label="放大状态图" onClick={()=>zoom(1.25)}>＋</button>
            <button type="button" onClick={()=>{select(definition.initialState);center(definition.initialState)}}>初始</button>
            <button type="button" disabled={!active} onClick={()=>{select(active!);center(active!)}}>定位当前</button>
        </div>
        <svg ref={svg} role="group" aria-label="状态节点与有向连线"
            onPointerDown={e=>{
                if(e.button!==0 || drag.current)return;
                moved.current=false;
                drag.current={id:e.pointerId,x:e.clientX,y:e.clientY,start:view};
            }}
            onPointerMove={e=>{
                const d=drag.current;
                if(!d || d.id!==e.pointerId || !(e.buttons&1))return;
                const dx=e.clientX-d.x,dy=e.clientY-d.y;
                if(!moved.current && Math.hypot(dx,dy)<4)return;
                if(!moved.current)e.currentTarget.setPointerCapture(d.id);
                moved.current=true;
                setView({...d.start,x:d.start.x+dx,y:d.start.y+dy});
            }}
            onPointerUp={()=>{drag.current=undefined}}
            onPointerCancel={()=>{drag.current=undefined}}
            onPointerLeave={e=>{if(!e.currentTarget.hasPointerCapture(e.pointerId))drag.current=undefined}}>
            <defs>{[false,true].map(on=><marker id={marker+Number(on)} key={String(on)}
                markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto" viewBox="0 0 7 6">
                <path d="M0 0L7 3L0 6Z" fill={on?'var(--signal)':'var(--muted)'}/></marker>)}</defs>
            <g transform={'translate('+view.x+' '+view.y+') scale('+view.zoom+')'}>
                {edges.map(({from,to,order},i)=>{
                    const on=from.key===selected;
                    return <path key={i} fill="none" d={route(from,to,order)} markerEnd={'url(#'+marker+Number(on)+')'}
                        stroke={on?'var(--signal)':'var(--muted)'} strokeWidth={on?2:1} opacity={on?1:.6}>
                        <title>{from.key} → {to.key} · 第 {order} 项</title></path>;
                })}
                {[...nodes.values()].map(({key,x,y})=><g key={key} role="button" tabIndex={0} aria-label={key}
                    className="state-node" aria-pressed={key===selected} data-current={key===active}
                    transform={'translate('+x+' '+y+')'} onClick={()=>{if(!moved.current)select(key)}}
                    onKeyDown={e=>{if(e.key==='Enter' || e.key===' '){e.preventDefault();select(key)}}}>
                    <title>{key}</title>
                    <rect width={width} height={height}/>
                    <text x="10" y="21" textLength={key.length>10?134:undefined} lengthAdjust="spacingAndGlyphs">
                        {key.length>18?key.slice(0,17)+'…':key}</text>
                    <text x="10" y="41">{[key===definition.initialState?'初始':'',key===active?'当前':'',key===locked?'锁定':'',
                        definition.states[key].transitions.length+' 条出边'].filter(Boolean).join(' · ')}</text>
                </g>)}
            </g>
        </svg>
    </div>;
});

export function StateGraph({name,close,children,...diagram}:Props){
    const dialog=useRef<HTMLDialogElement>(null);
    useLayoutEffect(()=>{
        const box=dialog.current!;
        box.showModal();
        return ()=>box.close();
    },[]);
    return <dialog ref={dialog} className="state-graph" aria-label="控制器状态图" onCancel={close}>
        <div className="debug-caption"><b>{name}</b><button type="button" onClick={close}>关闭状态图</button></div>
        <div className="graph-body">
            <Diagram {...diagram}/>
            <div className="graph-info">{children}</div>
        </div>
    </dialog>;
}
