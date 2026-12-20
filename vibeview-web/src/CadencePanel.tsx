import {useEffect,useMemo,useState,type RefObject} from 'react';
import {observeCadence} from './cadence';
import type {Runtime} from './runtime';
import type {JoltStatus} from './jolt';
import type {Viewport} from './scene';
import type {Bone} from './types';

export type ObserveFrame=(delta:number,frame:Runtime,viewport:Viewport)=>void;
type Reading=ReturnType<ReturnType<typeof observeCadence>['sample']>;
const number=(v?:number)=>v===undefined||!Number.isFinite(v)?'—':String(+v.toFixed(3));
const rate=(v?:number)=>v===undefined?'—':v.toFixed(1)+' / 秒';
interface Props {
    state:Runtime;
    bones?:Bone[];
    jolt:JoltStatus;
    running:boolean;
    observe:RefObject<ObserveFrame|undefined>;
}

// This inspector is read-only. It neither evaluates Molang expressions nor
// touches animation/physics state, and it has no observer while collapsed.
export function CadencePanel({state,bones,jolt,running,observe}:Props){
    const [open,setOpen]=useState(false);
    const [variable,track]=useState(''),[bone,select]=useState('');
    const [reading,report]=useState<Reading>();
    const [names,list]=useState<string[]>([]);
    const options=useMemo(()=>names.map(k=><option key={k} value={k}/>),[names]);
    const joints=useMemo(()=>open?bones?.filter(b=>b.name).map((b,i)=><option key={i} value={b.name}/>):null,[bones,open]);
    function refresh(){
        list([...state.values.keys()].sort());
    }
    useEffect(()=>{
        if(!open||!running){report(undefined);return}
        const meter=observeCadence();
        const reset=()=>{meter.reset();report(undefined)};
        observe.current=(dt,frame,viewport)=>{
            const snapshot=meter.sample(dt,viewport.drawCount,viewport.physicsResults,frame.values.get(variable));
            if(snapshot)report(snapshot);
        };
        reset();
        document.addEventListener('visibilitychange',reset);
        return ()=>{
            document.removeEventListener('visibilitychange',reset);
            observe.current=undefined;
        };
    },[open,running,observe,variable,state.session.speed]);
    const rotation=state.pose.bones.get(bone)?.rotation;
    const first=open?[...state.dynamics.values()].filter(entry=>entry.first).length:0;
    return <details className="diagnostics cadence" onToggle={e=>{
        setOpen(e.currentTarget.open);
        if(e.currentTarget.open)refresh();
    }}>
        <summary>预览性能</summary>
        {open&&<>
            <p className="stats">{running?reading?'最近一秒':'正在采样…':'播放时采样，每秒更新一次'}</p>
            <dl>
                <div><dt>动画更新</dt><dd data-stat="updates">{rate(reading?.updates)}</dd></div>
                <div><dt>画面绘制</dt><dd data-stat="draws">{rate(reading?.draws)}</dd></div>
                <div><dt>平均绘制间隔</dt><dd>{reading?.frameMs===undefined?'—':reading.frameMs.toFixed(1)+' ms'}</dd></div>
                <div><dt>Jolt 返回</dt><dd data-stat="physics">{jolt.world?rate(reading?.results):'未启用'}</dd></div>
                <div><dt>一阶 / 二阶响应</dt><dd>{first} / {state.dynamics.size-first}</dd></div>
            </dl>
            <label>跟踪变量<input type="search" list="cadence-inputs" value={variable} onFocus={refresh}
                placeholder="输入或选择变量名" onChange={e=>track(e.target.value.trim().toLowerCase())}/></label>
            <datalist id="cadence-inputs">{options}</datalist>
            {variable&&<dl>
                <div><dt>当前值</dt><dd>{number(state.values.get(variable))}</dd></div>
                <div><dt>观测到的变化</dt><dd data-stat="changes">{rate(reading?.changes)}</dd></div>
            </dl>}
            <label>跟踪骨骼<input type="search" list="cadence-bones" value={bone} placeholder="输入或选择原始组名"
                onChange={e=>select(e.target.value)}/></label>
            <datalist id="cadence-bones">{joints}</datalist>
            {bone&&<p>动画旋转增量 XYZ · {rotation?rotation.map(v=>number(v)+'°').join(' / '):'当前无匹配轨道'}</p>}
            {jolt.world&&jolt.bone&&<p>Jolt 最大偏转 · {jolt.bone} {number(jolt.angle)}°</p>}
            <p className="stats">按实际经过的时间统计。每次动画更新只读一次变量，值相同的连续写入计为零次变化。</p>
        </>}
    </details>;
}
