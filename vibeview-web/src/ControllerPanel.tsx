import {useCallback,useEffect,useMemo,useState} from 'react';
import {customSlot,debugSources} from './animationDebug';
import {blendProgress,cursorId,type Cursor} from './controller';
import type {DebugProps} from './AnimationPanel';
import {StateGraph} from './StateGraph';
import type {Value} from './types';

function display(v?:Value){
    return v===undefined?'无条件':typeof v==='object'?'字节码 · 格式 '+v.format:String(v);
}
const outcomes:Record<number,string>={2:'继续',3:'停止',4:'暂停',5:'交给内置逻辑'};

export function ControllerPanel({target,state,dispatch}:DebugProps){
    const [focus,setFocus]=useState('');
    const [node,setNode]=useState<{name:string;key:string}>();
    const [graph,showGraph]=useState(false);
    const sources=debugSources(target);
    const active=useMemo(()=>{
        const result=new Map<string,{slot:string;cursor:Cursor}>();
        for(const [slot,root] of state.controllers){
            for(let c:Cursor|undefined=root;c;c=c.child)result.set(c.name,{slot,cursor:c});
        }
        return result;
    },[state.controllers]);
    const main=(target.kind??'player')+'.main';
    const name=sources.includes(focus)?focus:active.has(main)?main:active.keys().next().value??sources[0]??'';
    const select=useCallback((key:string)=>setNode({key,name}),[name]);
    useEffect(()=>()=>dispatch({type:'trace'}),[name,dispatch]);
    if(!name)return <p className="stats">当前目标没有声明控制器。</p>;
    const custom=state.debug?.custom.find(item=>item.kind==='controller' && item.name===name);
    const cursor=active.get(name)?.cursor;
    const slot=active.get(name)?.slot??(custom && !state.skipped?.has(customSlot(custom))?customSlot(custom):name);
    const def=target.controllers?.[name],code=state.coded?.get(slot);
    const selected=node?.name===name && def && Object.hasOwn(def.states,node.key)?node.key:cursor?.state??def?.initialState??'';
    const data=def?.states[selected],locked=state.debug?.locks.get(cursorId(slot,name));
    const track=state.layers.find(l=>l.track?.slot===slot)?.track;
    const remaining=track && cursor && track.entered===cursor.startedAt?track.blend-(state.clock-track.entered):0;
    const child=selected.startsWith('ysm-entry-')?name+'.'+selected.slice(10):'';
    const decision=state.decision?.name===name?state.decision:undefined;
    function action(mode:'once'|'lock'|'auto'){
        dispatch({type:'state',name,slot,mode,state:mode==='auto'?undefined:selected});
        if(mode==='auto')setNode(undefined);
    }
    const summary=<div className="controller-summary">
        {def&&<p>初始 · <code>{def.initialState}</code></p>}
        {cursor&&<p>当前 · <strong>{cursor.state}</strong> {locked?' · 已锁定':''}</p>}
        {track && cursor && remaining>0&&<div className="debug-blend">
            <p>{cursor.from??'进入'} → {cursor.state} · {Math.round(blendProgress(track.blend,remaining,track.points)*100)}%</p>
            <progress max={1} value={Math.max(0,Math.min(1,blendProgress(track.blend,remaining,track.points)))}/>
        </div>}
        {cursor?.child&&<button type="button" onClick={()=>{setFocus(cursor.child!.name);setNode(undefined)}}>
            展开子控制器 · {cursor.child.state}</button>}
        {!cursor && !code&&<p className="debug-tip">当前未运行。可在「自定义」加入控制器，或进入游戏触发。</p>}
        {cursor&&<button type="button" aria-pressed={state.tracing===name}
            onClick={()=>dispatch({type:'trace',name:state.tracing===name?undefined:name})}>跟踪条件</button>}
        {state.tracing===name&&(decision?<div className="condition-trace">
            <p>最近判定 · {decision.state} · {decision.clock.toFixed(2)} s</p>
            <ol>{def?.states[decision.state]?.transitions.map((edge,i)=>{
                const test=decision.tests[i];
                return <li key={i} data-hit={!!test?.result}>→ {edge.target} · {!test?'未执行':
                    test.result===undefined?'未定义':test.result?'命中 · '+test.result:'未命中 · 0'}
                    <code>{display(edge.condition)}</code>
                    {test&&[...test.reads].map(([k,v])=><code key={k}>{k} = {v}</code>)}</li>;
            })}</ol>
        </div>:<p>等待下一次自动判定</p>)}
    </div>;
    const menu=def&&<>
        <label>状态列表
            <select aria-label="状态列表" value={selected} onChange={e=>select(e.target.value)}>
                {Object.keys(def.states).map(key=><option key={key} value={key}>
                    {key}{key===cursor?.state?' · 当前':''}{key===locked?' · 锁定':''}{key===def.initialState?' · 初始':''}
                </option>)}
            </select>
        </label>
        {data?<section className="node-details">
            <code className="layer-key">{selected}</code>
            <div className="debug-buttons">
                <button type="button" disabled={!cursor} onClick={()=>action('once')}>切换一次</button>
                <button type="button" disabled={!cursor} aria-pressed={locked===selected} onClick={()=>action('lock')}>锁定状态</button>
                <button type="button" disabled={!locked || !cursor} onClick={()=>action('auto')}>恢复自动</button>
            </div>
            {!!child&&child!==cursor?.child?.name&&sources.includes(child)&&
                <button type="button" onClick={()=>{setFocus(child);setNode(undefined)}}>查看子控制器 · {child}</button>}
            {data.animations.length>0&&<p>动作 · {data.animations.map(a=>a.name+(a.condition===undefined?'':'（'+display(a.condition)+'）')).join(' + ')}</p>}
            <p>出边 · 顺序判定，首个成立即跳转</p>
            {!data.transitions.length?<p>没有出边</p>:<ol className="debug-edges">{data.transitions.map((edge,i)=>
                <li key={i}>
                    <button type="button" disabled={!Object.hasOwn(def.states,edge.target)} onClick={()=>select(edge.target)}>→ {edge.target}</button>
                    <code>{display(edge.condition)}</code>
                </li>)}</ol>}
            {([['进入',data.onEntry],['退出',data.onExit]] as const).map(([label,values])=>
                !!values.length&&<details key={label}><summary>{label}脚本 · {values.length}</summary>
                    {values.map((v,i)=><code key={i}>{display(v)}</code>)}</details>)}
        </section>:<p className="debug-warning">缺少状态定义</p>}
    </>;
    return <>
        <label>控制器来源
            <select aria-label="控制器来源" value={name} onChange={e=>{setFocus(e.target.value);setNode(undefined)}}>
                {sources.map(k=><option key={k} value={k}>{k}{active.has(k)?' · 运行中':''}</option>)}
            </select>
        </label>
        <code>{name}</code>
        {summary}
        {def&&<button className="graph-open" type="button" onClick={()=>showGraph(true)}>展开状态图</button>}
        {menu}
        {graph && def&&<StateGraph name={name} definition={def} active={cursor?.state} locked={locked} selected={selected}
            select={select} close={()=>showGraph(false)}>{summary}{menu}</StateGraph>}
        {(!def || code)&&<section className="debug-item function-state">
            <b>函数控制器 · 本帧指令</b>
            <code>{name.replace('.','_ctrl_')}</code>
            {code && (!cursor || cursor.state==='ysm-builtin')?<><p>返回 {code.result} · {outcomes[code.result??0]??'内置逻辑'}</p>
                {code.trace?.length?code.trace.map((line,i)=><code key={i}>{line}</code>):<p>未下发新指令</p>}
                <p>选中动作 · {code.key||'无'}{code.paused?'（暂停）':''}</p>
            </>:<p>本帧未执行函数</p>}
        </section>}
    </>;
}
