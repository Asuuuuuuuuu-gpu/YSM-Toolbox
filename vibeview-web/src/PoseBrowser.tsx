import {useEffect,useMemo,useRef,useState,type RefObject} from 'react';
import {visibilityIndex} from './boneVisibility';
import {boneLabel,type PoseEditor} from './poseEditor';
import {rigLabels} from './poseRig';
import {jointName} from './PoseAdvanced';
import {Icon} from './icons';

type Props={editor:PoseEditor;searchBox:RefObject<HTMLInputElement|null>;editCollapsed:boolean};
export function PoseBrowser({editor:e,searchBox,editCollapsed}:Props){
    const [filter,setFilter]=useState('');
    const [all,browseAll]=useState(false);
    const [partTree,setPartTree]=useState(true);
    const [skeletonTree,setSkeletonTree]=useState(false);
    const [collapsed,setCollapsed]=useState(new Set<string>());
    const selected=e.selected?.joint;
    const {rig,rigMode}=e;
    const query=filter.trim().toLowerCase();
    const hierarchy=query||all?e.hierarchy:e.visibleHierarchy;
    const children=query||all?e.children:e.visibleChildren;
    const hidden=e.hidden.model;
    const visibility=useMemo(()=>hidden.size?visibilityIndex(e,hidden):undefined,[e,hidden]);
    const list=useRef<HTMLDivElement>(null);
    const recent=useRef<string|undefined>(undefined);
    const lastSelected=useRef(e.selected);
    const added=e.visibleHierarchy.filter(({name})=>e.added.has(name)).length;
    const labels=useMemo(()=>new Map(e.hierarchy.map(({name})=>{
        const role=rig.roles.get(name);
        return [name,role?rigLabels[role]+' · '+boneLabel(name):boneLabel(name)];
    })),[e,rig]);
    const names=useMemo(()=>{
        let depth=Infinity;
        return hierarchy.filter(item=>{
            if(query)return labels.get(item.name)!.toLowerCase().includes(query);
            if(item.depth>depth)return false;
            depth=collapsed.has(item.name)?item.depth:Infinity;
            return true;
        });
    },[hierarchy,query,collapsed,labels]);
    useEffect(()=>{
        const changed=e.selected!==lastSelected.current;
        lastSelected.current=e.selected;
        if(changed)recent.current=undefined;
        const target=!all&&!query&&recent.current&&e.skeletonVisible(recent.current)?recent.current:selected;
        if(target===undefined)return;
        if(!all&&!query)recent.current=undefined;
        if(changed&&query&&!labels.get(target)!.toLowerCase().includes(query))setFilter('');
        setCollapsed(old=>{
            const copy=new Set(old);
            for(const parent of e.ancestors(target).slice(1))copy.delete(parent);
            return copy.size===old.size?old:copy;
        });
        // A selection in the scene must reach a row even in a folded group.
        // Never scroll the whole inspector to the bottom of the tree.
        const id=requestAnimationFrame(()=>{
            const row=Array.from(list.current?.querySelectorAll<HTMLElement>('[data-key]')??[]).find(item=>item.dataset.key===target);
            if(!row||!list.current)return;
            const area=list.current.getBoundingClientRect(),item=row.getBoundingClientRect();
            if(item.top<area.top+item.height||item.bottom>area.bottom-item.height){
                const before=Math.max(0,Math.floor((list.current.clientHeight/item.height-1)/2));
                list.current.scrollTop+=item.top-area.top-list.current.clientTop-before*item.height;
            }
        });
        return ()=>cancelAnimationFrame(id);
    },[e,e.selected,e.visibleHierarchy,e.ik,e.locked.size,rigMode,all,!query,editCollapsed]);
    function toggle(name:string){
        const copy=new Set(collapsed);
        if(!copy.delete(name))copy.add(name);
        setCollapsed(copy);
    }
    function scope(value:boolean){
        browseAll(value);setFilter('');setCollapsed(new Set());
        if(list.current)list.current.scrollTop=0;
    }
    return <section className="pose-browser" aria-label="骨骼管理">
        <div className="pose-options pose-modes" role="group" aria-label="骨架预设">
            {([['basic','基础人体'],['extended','扩展骨架'],['full','完整骨架']] as const).map(([key,name])=>
                <button type="button" key={key} aria-label={name} aria-pressed={rigMode===key}
                    disabled={!rig.human&&key!=='full'} onClick={()=>{scope(false);e.setRigMode(key)}}>
                    {name}
                </button>)}
        </div>
        <div className="pose-scope">
            <button type="button" aria-pressed={!all&&!query} onClick={()=>scope(false)}>当前显示</button>
            <button type="button" aria-pressed={all||!!query} onClick={()=>scope(true)}>所有骨骼</button>
            <span title={'显示 '+e.visibleHierarchy.length+' / '+e.nodes.size+'，加选 '+added}>
                {query?names.length+' 个匹配':added>0?'加选 '+added:e.visibleHierarchy.length+' / '+e.nodes.size}
            </span>
            <button type="button" className="pose-text" title="清除额外显示和隐藏的骨骼，保留模型部件显隐"
                onClick={()=>{e.resetSkeleton();scope(false)}}>恢复预设</button>
        </div>
        {selected!==undefined&&<div className="pose-isolate">
            <button type="button" onClick={()=>e.visibility('model',selected,partTree,true)}>仅显选中部件</button>
            <button type="button" onClick={()=>e.visibility('skeleton',selected,skeletonTree,true)}>仅显选中骨架</button>
        </div>}
        <div className="pose-search">
            <Icon name="search"/>
            <input ref={searchBox} type="search" aria-label="搜索骨骼" placeholder="搜索全部关节或骨骼原名"
                value={filter} onChange={ev=>{setFilter(ev.target.value);if(list.current)list.current.scrollTop=0}}/>
            <button type="button" className="pose-text" title="还原手动隐藏的部件和骨骼" onClick={()=>e.showAll()}>全部显示</button>
        </div>
        <div className="pose-columns">
            <div className="pose-cascade">
                <label className="check" title="切换模型部件显隐和仅显时连同子组一起操作">
                    <input type="checkbox" checked={partTree} onChange={ev=>setPartTree(ev.target.checked)}/>部件含子组
                </label>
                <label className="check" title="切换骨架显隐和仅显时连同子组一起操作">
                    <input type="checkbox" checked={skeletonTree} onChange={ev=>setSkeletonTree(ev.target.checked)}/>骨架含子组
                </label>
            </div>
            <span className="pose-col">部件</span><span className="pose-col">骨骼</span>
        </div>
        <div className="pose-tree" ref={list} aria-label="骨骼列表">
            {names.map(({name,depth})=>{
                const label=boneLabel(name);
                const branch=!!children.get(name)?.length;
                const hasRawChildren=!!e.children.get(name)?.length;
                const active=e.skeletonVisible(name);
                return <div className="pose-row" key={name} data-key={name} aria-current={selected===name}
                    style={{paddingLeft:query?0:Math.min(depth,7)*8}}>
                    {branch&&!query?<button type="button" title={collapsed.has(name)?'展开':'折叠'}
                        aria-label={'展开或折叠 '+label} aria-expanded={!collapsed.has(name)}
                        onClick={()=>toggle(name)}><Icon name="chevron"/></button>:<span/>}
                    <button type="button" title={labels.get(name)} aria-label={'选择 '+label} onClick={()=>{recent.current=undefined;e.choose(name)}}>
                        {active&&e.added.has(name)&&<span className="pose-extra" title="手动加选">＋</span>}
                        {e.locked.has(name)&&<span title="角度已锁定"><Icon name="lock"/></span>}
                        {rigMode==='basic'&&!all&&!query?jointName(e,name):rigMode==='basic'?labels.get(name):label}
                    </button>
                    {(['model','skeleton'] as const).map(channel=>{
                        const model=channel==='model';
                        if(model){
                            const status=visibility?.get(name);
                            const state=(partTree?status?.state:status?.raw)??'visible';
                            const show=partTree?status?.show:hidden.has(name);
                            const title=(show?'显示':'隐藏')+'模型 '+label+(partTree&&hasRawChildren?' 和子组':'');
                            return <button type="button" key={channel} aria-label={title} title={title} data-channel={channel}
                                data-state={state} aria-pressed={state==='partial'?'mixed':state==='visible'}
                                onClick={()=>e.visibility('model',name,partTree)}>
                                <Icon name={state==='hidden'?'eyeOff':'eye'}/>
                                {state==='partial'&&<i className="pose-partial-dot" aria-hidden="true"/>}
                            </button>;
                        }
                        const title=(active?'隐藏':'显示')+'骨架 '+label+(skeletonTree&&hasRawChildren?' 和子组':'');
                        return <button type="button" key={channel} aria-label={title} title={title} data-channel={channel}
                            aria-pressed={active} onClick={()=>{
                                if(!active)recent.current=name;
                                e.visibility('skeleton',name,skeletonTree);
                            }}>
                            <Icon name={active?'bone':'boneOff'}/>
                        </button>;
                    })}
                </div>;
            })}
            {!names.length&&<p className="stats">{query?'没有匹配的骨骼':'当前没有显示骨骼，可在「所有骨骼」中添加。'}</p>}
        </div>
    </section>;
}
