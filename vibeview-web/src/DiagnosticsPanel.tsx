import {useMemo,useState} from 'react';
import {diagnostics} from './diagnostics';
import {animationBindings} from './animationCheck';
import type {Runtime} from './runtime';
import type {Target} from './types';

function BindingPanel({target,state}:{target:Target;state:Runtime}){
    const [open,setOpen]=useState(false);
    const [query,setQuery]=useState('');
    const [active,setActive]=useState(false);
    const [onlyMissing,setOnlyMissing]=useState(true);
    const [limit,setLimit]=useState(12);
    const rows=useMemo(()=>open?animationBindings(target).filter(r=>r.matched.length||r.missing.length):[],[target,open]);
    const keys=new Set(state.layers.map(layer=>layer.key));
    const needle=query.trim().toLowerCase();
    const match=(name:string)=>name.toLowerCase().includes(needle);
    const filtered=rows.filter(r=>(!active||keys.has(r.key))&&(!onlyMissing||r.missing.length)
        &&(!needle||match(r.key)||r.missing.some(match)||r.matched.some(match)));
    const missing=rows.filter(r=>r.missing.length).length;
    return <details className="diagnostics" onToggle={e=>setOpen(e.currentTarget.open)}>
        <summary>骨骼绑定</summary>
        {open&&<>
            <p className="stats">{rows.length} 个动作含骨骼轨道，{missing} 个有未匹配项。游戏按完整名称区分大小写，共用动画可能包含其他模型的骨骼。</p>
            <input type="search" aria-label="搜索动作或骨骼" placeholder="搜索动作或骨骼" value={query}
                onChange={e=>{setQuery(e.target.value);setLimit(12)}}/>
            <label className="check"><input type="checkbox" checked={onlyMissing}
                onChange={e=>{setOnlyMissing(e.target.checked);setLimit(12)}}/>只看未完全匹配的动作</label>
            <label className="check"><input type="checkbox" checked={active}
                onChange={e=>{setActive(e.target.checked);setLimit(12)}}/>只看当前动作层</label>
            {!filtered.length&&<p className="stats">{missing===0&&onlyMissing?'所有已检查轨道均已匹配':'没有符合筛选条件的动作'}</p>}
            {filtered.slice(0,limit).map(({key,geometry,matched,missing,describe})=>
                <article key={key}>
                    <strong>{key}</strong>
                    <small>{geometry} · 匹配 {matched.length} / {matched.length+missing.length}</small>
                    {missing.length>0&&<code>未匹配 · {missing.map(describe).join('、')}</code>}
                    {matched.length>0&&<details><summary>已匹配 · {matched.length}</summary><code>{matched.join('、')}</code></details>}
                </article>)}
            {filtered.length>limit&&<button type="button" onClick={()=>setLimit(limit+12)}>显示更多 · 剩余 {filtered.length-limit}</button>}
        </>}
    </details>;
}

export function DiagnosticsPanel({target,state}:{target:Target;state:Runtime}){
    const [open,setOpen]=useState(false);
    const [query,setQuery]=useState('');
    const [active,setActive]=useState(false);
    const [limit,setLimit]=useState(20);
    const index=useMemo(()=>open?diagnostics(target):null,[target,open]);
    const {recent,tints}=state.feedback;
    const owners=new Set(state.layers.flatMap(l=>[l.key,l.controller]));
    for(const cursor of state.controllers.values())for(let c:typeof cursor|undefined=cursor;c;c=c.child)owners.add(c.name);
    const match=(...parts:string[])=>!query || parts.join(' ').toLowerCase().includes(query.toLowerCase());
    const items=index?.items.filter(item=>(!active || owners.has(item.owner) || item.owner==='functions')
        && !(item.kind==='input' && state.overrides.has(item.message)) && match(item.path,item.message,item.source))??[];
    const entries=recent.filter(e=>match(e.message,e.source,index?.paths.get(e.source)?.join(' ')??''));
    return <><BindingPanel target={target} state={state}/>
    <details className="diagnostics" onToggle={event=>setOpen(event.currentTarget.open)}>
        <summary>Molang 诊断 {recent.length>0 && '· '+recent.length}</summary>
        {index&&<>
            <input type="search" aria-label="搜索诊断" value={query} placeholder="动作、骨骼、表达式…" onChange={e=>{setQuery(e.target.value);setLimit(20)}}/>
            <p className="stats">已检查 {index.checked} 处表达式。普通变量未赋值时为未定义，漫游变量默认为 0。</p>
            {!!tints.size&&<details><summary>骨骼效果 · {tints.size}</summary>{Array.from(tints,([name,t])=>{
                const color='#'+t.color.toString(16).padStart(6,'0');
                return <p key={name}><i style={{background:color}}/>{name} {color} · α {t.alpha} · 光 {t.glow}</p>;
            })}</details>}
            {entries.length>0&&<details open><summary>运行记录 · 最近 {entries.length} 条</summary>
                {entries.map((e,i)=><article key={i}>
                    <small>{e.clock.toFixed(2)}s · {e.kind==='error'?'运行异常':'调试输出'} × {e.count}</small>
                    <strong>{e.message}</strong><small>{index.paths.get(e.source)?.join(' / ')}</small>
                    <code>{e.source.slice(0,500)}</code>
                </article>)}
            </details>}
            <label className="check"><input type="checkbox" checked={active} onChange={e=>setActive(e.target.checked)}/>当前动作、控制器与模型函数</label>
            <p>待检查 · {items.length}</p>
            {items.slice(0,limit).map((item,i)=><article key={i}>
                <small>{item.path}</small><strong>{item.kind==='input'?'可手动赋值 · ':''}{item.message}</strong>
                <code>{item.source.slice(0,500)}</code>
            </article>)}
            {items.length>limit&&<button onClick={()=>setLimit(limit+20)}>再显示 20 条</button>}
        </>}
    </details></>;
}
