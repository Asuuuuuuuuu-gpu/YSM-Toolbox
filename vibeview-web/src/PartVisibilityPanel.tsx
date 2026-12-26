import {memo,useMemo,useState} from 'react';
import {boneLabel,buildBoneTree,togglePartVisibility,visibilityIndex} from './boneVisibility';
import {Icon} from './icons';
import type {Bone} from './types';
import './partVisibility.css';

interface Props {
    bones:readonly Bone[];
    hidden:ReadonlySet<string>;
    onChange:(next:ReadonlySet<string>)=>void;
}

function defaultCollapsed(tree:ReturnType<typeof buildBoneTree>){
    const set=new Set<string>();
    for(const {name,depth} of tree.hierarchy){
        if(depth>=2 && (tree.children.get(name)?.length??0)>0)set.add(name);
    }
    return set;
}

export const PartVisibilityPanel=memo(function PartVisibilityPanel({bones,hidden,onChange}:Props){
    const tree=useMemo(()=>{
        try{return buildBoneTree(bones)}
        catch{return undefined}
    },[bones]);
    const allNames=useMemo(()=>tree?tree.hierarchy.map(item=>item.name):[],[tree]);
    const branchNames=useMemo(
        ()=>tree?tree.hierarchy.filter(item=>(tree.children.get(item.name)?.length??0)>0).map(item=>item.name):[],
        [tree],
    );
    const [open,setOpen]=useState(false);
    const [filter,setFilter]=useState('');
    const [includeChildren,setIncludeChildren]=useState(true);
    const [collapsed,setCollapsed]=useState<Set<string>>(()=>tree?defaultCollapsed(tree):new Set());
    const visibility=useMemo(()=>tree&&hidden.size?visibilityIndex(tree,hidden):undefined,[tree,hidden]);

    const hiddenCount=useMemo(()=>{
        if(!visibility)return 0;
        let count=0;
        for(const [name,status] of visibility){
            if(includeChildren?status.show:hidden.has(name))count++;
        }
        return count;
    },[visibility,includeChildren,hidden]);

    const query=filter.trim().toLowerCase();
    const rows=useMemo(()=>{
        if(!tree)return [];
        if(query){
            const included=new Set<string>();
            for(const {name} of tree.hierarchy){
                const label=boneLabel(name).toLowerCase();
                if(label.includes(query)||name.toLowerCase().includes(query)){
                    let current:string|undefined=name;
                    while(current!==undefined && !included.has(current)){
                        included.add(current);
                        current=tree.parents.get(current)?.name;
                    }
                }
            }
            return tree.hierarchy.filter(item=>included.has(item.name));
        }
        let foldDepth=Infinity;
        return tree.hierarchy.filter(item=>{
            if(item.depth>foldDepth)return false;
            foldDepth=collapsed.has(item.name)?item.depth:Infinity;
            return true;
        });
    },[tree,query,collapsed]);

    if(!tree)return null;

    function toggleFold(name:string){
        setCollapsed(prev=>{
            const copy=new Set(prev);
            if(!copy.delete(name))copy.add(name);
            return copy;
        });
    }

    const total=allNames.length;
    return <details className="tool-details part-visibility" onToggle={e=>setOpen(e.currentTarget.open)}>
        <summary>组显隐{hiddenCount>0?` · 已隐藏 ${hiddenCount} / ${total}`:''}</summary>
        {open&&<>
            <div className="part-search">
                <Icon name="search"/>
                <input type="search" aria-label="搜索组名" placeholder="搜索组名"
                    value={filter} onChange={e=>setFilter(e.target.value)}/>
            </div>
            <div className="part-controls">
                <label className="check" title="切换显示状态或仅显时连同全部子组一起操作">
                    <input type="checkbox" checked={includeChildren} onChange={e=>setIncludeChildren(e.target.checked)}/>连同子组
                </label>
                <div className="part-actions">
                    <button type="button" disabled={!branchNames.length||!!query}
                        onClick={()=>setCollapsed(new Set())}>全部展开</button>
                    <button type="button" disabled={!branchNames.length||!!query}
                        onClick={()=>setCollapsed(new Set(branchNames))}>全部折叠</button>
                    <button type="button" disabled={!hidden.size}
                        onClick={()=>onChange(new Set())}>全部显示</button>
                </div>
            </div>
            <div className="part-tree" aria-label="组显隐列表">
                {rows.map(({name,depth})=>{
                    const label=boneLabel(name);
                    const hasChildren=(tree.children.get(name)?.length??0)>0;
                    const folded=!query && collapsed.has(name);
                    const status=visibility?.get(name);
                    const state=(includeChildren?status?.state:status?.raw)??'visible';
                    const show=includeChildren?status?.show:hidden.has(name);
                    const suffix=hasChildren && includeChildren?' 和子组':'';
                    const eyeLabel=(show?'显示':'隐藏')+'组 '+label+suffix;
                    const onlyLabel='仅显示 '+label+suffix;
                    return <div className="part-row" key={name} data-key={name} data-state={state}
                        style={{paddingLeft:Math.min(depth,7)*10}}>
                        {hasChildren?<button type="button" className="part-toggle" disabled={!!query}
                            title={folded?'展开':'折叠'} aria-label={'展开或折叠 '+label} aria-expanded={!folded}
                            onClick={()=>toggleFold(name)}><Icon name="chevron"/></button>:
                            <span className="part-spacer" aria-hidden="true"/>}
                        <span className="part-name" title={label}>{label}</span>
                        <button type="button" className="part-only" aria-label={onlyLabel} title={onlyLabel}
                            onClick={()=>onChange(togglePartVisibility(
                                hidden,tree.children,allNames,name,includeChildren,true,tree.hasCubes))}>仅显</button>
                        <button type="button" className="part-eye" aria-label={eyeLabel} title={eyeLabel}
                            data-state={state} aria-pressed={state==='partial'?'mixed':state==='visible'}
                            onClick={()=>onChange(togglePartVisibility(
                                hidden,tree.children,allNames,name,includeChildren,false,tree.hasCubes))}>
                            <Icon name={state==='hidden'?'eyeOff':'eye'}/>
                            {state==='partial'&&<i className="part-partial-dot" aria-hidden="true"/>}
                        </button>
                    </div>;
                })}
                {!rows.length&&<p className="stats">没有匹配的组名</p>}
            </div>
        </>}
    </details>;
});
