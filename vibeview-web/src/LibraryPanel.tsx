import {BatchDialog} from './BatchDialog';
import {PackDialog} from './PackDialog';
import {PackArt} from './PackArt';
import type {ModelPack} from './modelPack';
import {canExport,supportedModels} from './platform';
import {Backdrop} from './Backdrop';
import type {Preferences} from './desktop';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {matchesEntry,orders,pageOf,pageSizes,readEntry,workQueue,type Contents,type Entry} from './library';
import {initialTarget,previewAssets} from './modelDefaults';
import {animate} from './clock';
import {CatalogPreview,catalogActions,catalogLabel} from './catalog';
import {Viewport} from './scene';
import {Icon} from './icons';
import {RefreshButton,type RefreshProps} from './RefreshButton';

type Open=(entry:Entry,contents?:Contents)=>void;
type Context={entry:Entry;x:number;y:number;owner:HTMLElement};
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

interface CardProps {
    menu:(value:Context)=>void;
    markReadOnly:(entry:Entry)=>void;readOnly:boolean;
    batch:boolean;checked:boolean;entry:Entry;number:number;open:Open;queue:ReturnType<typeof workQueue>;
    active:boolean;playing:boolean;selected:boolean;select:()=>void;
}

function Card({entry,markReadOnly,readOnly,batch,checked,number,open,queue,active,playing,selected,select,menu}:CardProps){
    const host=useRef<HTMLDivElement>(null);
    const [visible,setVisible]=useState(false);
    const [contents,setContents]=useState<Contents>();
    const bundle=contents && !('entries' in contents)?contents:undefined;
    const group=contents && 'entries' in contents?contents:undefined;
    const pack=group?.pack;
    const [error,setError]=useState('');
    const interaction=useRef({hover:false,focus:false,selected});
    // A draw callback captures the entire decoded model. A ref lets cleanup
    // release it immediately without queueing a React update on an unmounted card.
    const draw=useRef<((delta:number)=>void)|undefined>(undefined);
    const target=bundle && initialTarget(bundle);
    const actions=useMemo(()=>target&&catalogActions(target,bundle?.previewAnimation),[target,bundle]);
    // Playback belongs to the card, not to the WebGL context. The latter is
    // released whenever the card leaves the viewport, even while paused.
    const player=useMemo(()=>{
        if(!target||!actions)return;
        const preview=new CatalogPreview(target,actions,bundle?.catalog?.disableRotation);
        let snapshot:ReturnType<CatalogPreview['sample']>|undefined;
        return (delta:number)=>{
            if(delta===0 && snapshot)return snapshot;
            const input=interaction.current;
            snapshot=preview.sample(delta,input.hover,input.selected||input.focus);
            return snapshot;
        };
    },[target,actions,bundle]);
    useEffect(()=>{
        interaction.current.selected=selected;
        if(!active){
            interaction.current.hover=interaction.current.focus=false;
            // Hidden galleries should not pin a full page of decoded
            // archives in addition to the shared, size-bounded cache.
            // Paused cards keep their exact frame across a round trip to the viewer.
            if(playing)setContents(undefined);
        }
    },[selected,active,playing]);
    useEffect(()=>{
        const observer=new IntersectionObserver(([item])=>setVisible(item.isIntersecting));
        observer.observe(host.current!);
        return ()=>observer.disconnect();
    },[]);
    useEffect(()=>{
        if(!active || !visible || contents || error)return;
        let canceled=false;
        queue(async()=>{
            if(canceled)return;
            try{
                const result=await readEntry(entry);
                if(canceled)return;
                setContents(result);
                if((entry.kind==='ZIP'||entry.kind==='7Z') && ('entries' in result || !result.source))markReadOnly(entry);
            }catch(reason){if(!canceled)setError(message(reason))}
        });
        return ()=>{canceled=true};
    },[active,visible,entry,contents,error,queue,markReadOnly]);

    useEffect(()=>{
        if(!active || !visible || !bundle || !target || !actions || !player || error)return;
        let canceled=false,view:Viewport|undefined;
        const model=bundle;
        queue(async()=>{
            if(canceled)return;
            try{
                const {bones,texture}=previewAssets(target,model.defaultTexture);
                if(!bones?.length)throw Error('模型缺少可预览的几何');
                view=Viewport.card();
                await view.texture(texture);
                if(canceled)return;
                view.setGeometry(bones,target.forceCulling);
                const viewport=view;
                const render=viewport.mountCard(host.current!,model.catalog);
                const step=(delta:number)=>{
                    if(canceled)return;
                    const state=player(delta);
                    viewport.applyEffects(state.tints);
                    viewport.poseFrame(state.pose);
                    const canvas=viewport.cardCanvas!;
                    const action=[actions.base,state.hover,state.focus].filter(Boolean).join(' + ');
                    if(canvas.dataset.animation!==action)canvas.dataset.animation=action;
                    render();
                };
                step(0);
                draw.current=step;
            }catch(reason){if(!canceled)setError(message(reason))}
        });
        return ()=>{
            canceled=true;
            draw.current=undefined;
            view?.dispose();
        };
    },[active,visible,bundle,error,queue,actions,target,player]);
    useEffect(()=>{
        if(!active || !visible || !playing || !bundle || error)return;
        return animate(delta=>{
            try{draw.current?.(delta)}catch(reason){setError(message(reason))}
        },()=>{
            const {hover,focus,selected}=interaction.current;
            return 1000/(hover||focus||selected?30:15);
        });
    },[active,visible,playing,bundle,error]);
    const archive=!!group && !pack;
    const format=archive?entry.kind+' 合集':bundle?.format??entry.kind;
    const art=bundle?.catalog;
    const name=pack?.name||art?.displayName?.trim()||bundle?.name?.trim()||
        (group?entry.label.replace(/\.(zip|7z)$/i,''):entry.label);
    const {text:label,parts}=useMemo(()=>catalogLabel(name),[name]);
    const anim=actions?.base?.slice(actions.base.indexOf('/')+1);
    const disabled=batch && readOnly;
    const details=[number+' · '+label+' · '+format,pack?.description,group&&group.entries.length+' 项',
        bundle?.authors?.join(' / '),entry.path,anim&&'选模动画 '+anim,pack?.warning,error]
        .filter(Boolean).join('\n');
    return <div className={'card-slot'+(checked?' checked':'')}
        onContextMenu={e=>{
            e.preventDefault();
            const owner=e.currentTarget.querySelector<HTMLElement>('.model-card')!;
            const rect=owner.getBoundingClientRect();
            const atPointer=e.clientX!==0||e.clientY!==0;
            menu({entry,owner,x:atPointer?e.clientX:rect.left+10,y:atPointer?e.clientY:rect.top+10});
        }}
        onPointerEnter={()=>{interaction.current.hover=true}}
        onPointerLeave={()=>{interaction.current.hover=false}}>
      <button type="button" className={'model-card'+(group?' pack-card':'')} data-index={number} disabled={disabled}
        aria-pressed={batch?checked:undefined} aria-label={archive?'合集 · '+label:undefined}
        title={details} onClick={()=>open(entry,contents)}
        onKeyDown={e=>{
            if(e.key==='ContextMenu'||(e.shiftKey&&e.key==='F10')){
                e.preventDefault();
                const rect=e.currentTarget.getBoundingClientRect();
                menu({entry,owner:e.currentTarget,x:rect.left+10,y:rect.top+10});
            }
        }}
        onFocus={()=>{interaction.current.focus=true}} onBlur={()=>{interaction.current.focus=false}}>
        <div className="catalog-stage" ref={host}>
            {group&&<PackArt cover={pack?.cover} archive={archive}/>}
            {art?.background&&<img className="catalog-back" src={art.background} alt="" onError={e=>e.currentTarget.hidden=true}/>}
            {art?.foreground&&<img className="catalog-front" src={art.foreground} alt="" onError={e=>e.currentTarget.hidden=true}/>}
        </div>
        {error?<span className="card-error">{error}</span>:!contents?<span className="card-pending">正在读取…</span>:null}
        <span className="card-name"><strong>{parts.map(({text,style},i)=>
            <span key={i} style={style}>{text}</span>)}</strong></span>
        {batch&&<span className="card-choice">{disabled?'只读':checked?'✓ 已选':'选择'}</span>}
      </button>
      {!batch && !!actions?.focus && !error&&<button className="catalog-focus" type="button"
          aria-label={'选中预览 '+label} aria-pressed={selected}
          title={selected?'取消选中':'播放选中动画 focus'} onClick={select}>
          <Icon name={selected?'pause':'play'}/>{selected?'已选中':'选中'}
      </button>}
    </div>;
}

interface LibraryProps extends RefreshProps {
    reveal:(entry:Entry)=>void;
    name:string;entries:Entry[];active:boolean;open:Open;settings:Preferences;
    pack?:ModelPack;back?:()=>void;
    update:(patch:Partial<Preferences>)=>void;summary?:string;
}
export function Library({name,entries,active,open,settings,update,summary,pack,back,reveal,...refresh}:LibraryProps){
    const [menu,setMenu]=useState<Context>();
    const option=useRef<HTMLButtonElement>(null);
    useLayoutEffect(()=>{
        if(!menu)return;
        const el=option.current;
        const close=()=>setMenu(undefined);
        if(!el||!active||!entries.includes(menu.entry)){close();return}
        const box=el.getBoundingClientRect();
        el.style.left=Math.max(6,Math.min(menu.x,innerWidth-box.width-6))+'px';
        el.style.top=Math.max(6,Math.min(menu.y,innerHeight-box.height-6))+'px';
        el.focus({preventScroll:true});
        const outside=(e:Event)=>{if(!el.contains(e.target as Node))close()};
        window.addEventListener('pointerdown',outside,true);
        window.addEventListener('scroll',close,true);
        window.addEventListener('resize',close);
        window.addEventListener('blur',close);
        return ()=>{
            window.removeEventListener('pointerdown',outside,true);
            window.removeEventListener('scroll',close,true);
            window.removeEventListener('resize',close);
            window.removeEventListener('blur',close);
        };
    },[menu,active,entries]);
    const {pageSize,order}=settings;
    const [batch,setBatch]=useState(false);
    const [selected,setSelected]=useState<Entry>();
    const [marked,setMarked]=useState<Set<Entry>>(new Set());
    const [archives,setArchives]=useState<Set<Entry>>(new Set());
    const markReadOnly=useCallback((e:Entry)=>setArchives(prev=>prev.has(e)?prev:new Set(prev).add(e)),[]);
    const exportable=(e:Entry)=>!e.children && e.kind!=='YSM' && e.kind!=='MXC' && !archives.has(e);
    const [packing,setPacking]=useState(false);
    const [exporting,setExporting]=useState(false);
    useEffect(()=>{
        const present=new Map(entries.map(entry=>[entry.path,entry]));
        function retained(previous:Set<Entry>){
            const next=new Set<Entry>();
            for(const old of previous){
                const item=present.get(old.path);
                if(item?.kind===old.kind && item.stamp===old.stamp)next.add(item);
            }
            return next;
        }
        setMarked(retained);
        setArchives(retained);
        setSelected(previous=>previous&&present.get(previous.path));
    },[entries]);
    const chosen=useMemo(()=>entries.filter(item=>marked.has(item)&&!archives.has(item)),[marked,entries,archives]);
    function toggle(entry:Entry){
        setMarked(prev=>{const next=new Set(prev);if(next.has(entry))next.delete(entry);else next.add(entry);return next});
    }
    const [query,setQuery]=useState('');
    const [playing,setPlaying]=useState(()=>!matchMedia('(prefers-reduced-motion: reduce)').matches);
    const [current,setCurrent]=useState(1);
    const scroll=useRef<HTMLDivElement>(null);
    const {page,pages,total,items}=useMemo(()=>pageOf(entries,query,current,pageSize,order),[entries,query,current,pageSize,order]);
    const queue=useMemo(workQueue,[]);
    function changePage(next:number){
        setCurrent(next);
        if(scroll.current)scroll.current.scrollTop=0;
    }
    const from=Math.max(1,Math.min(page-2,pages-4));
    const unit=entries.some(e=>e.children || archives.has(e))?'项':'个模型';
    return <section className="library" hidden={!active}>
        {active&&<Backdrop/>}
        <div className="library-head">
            <div className="library-title">
                {back&&<button aria-label="返回上一级" title="返回上一级" onClick={back}><Icon name="arrow"/></button>}
                <h1>模型总览 <span title={name}>{name}</span></h1>
            </div>
            <RefreshButton kind="library" {...refresh}/>
            {!batch && !!entries.length&&<button onClick={()=>setPacking(true)} disabled={refresh.refreshing}>
                <Icon name="folder"/>制作模型包</button>}
            {canExport&&(batch||entries.some(exportable))&&<button className="choose-batch" aria-pressed={batch} onClick={()=>{setBatch(!batch);setMarked(new Set())}}><Icon name={batch?'close':'download'}/>{batch?'退出选择':'批量导出'}</button>}
            <button type="button" className="catalog-toggle" aria-label={playing?'暂停预览':'播放预览'} onClick={()=>setPlaying(!playing)}>
                <Icon name={playing?'pause':'play'}/><span>{playing?'暂停预览':'播放预览'}</span>
            </button>
        </div>
        <div className="library-tools">
            <label className="filter"><Icon name="search"/><input type="search" value={query} aria-label="筛选模型"
                placeholder="搜索名称或目录" onChange={e=>{setQuery(e.target.value);changePage(1)}}/></label>
            {batch?<div className="batch-tools">
                <button onClick={()=>setMarked(new Set([...marked,...items.filter(exportable)]))}>选择本页</button>
                <button onClick={()=>setMarked(new Set(entries.filter(e=>exportable(e)&&matchesEntry(e,query))))}>全部源模型</button>
                <button onClick={()=>setMarked(new Set())}>清空</button>
                <button className="accent" disabled={!chosen.length || refresh.refreshing} onClick={()=>setExporting(true)}>导出所选 · {chosen.length}</button>
            </div>:<span className={'library-summary'+(pack?.description||pack?.warning?' pack-info':'')} title={[pack?.description,pack?.warning].filter(Boolean).join('\n')}>
                {summary||'共 '+entries.length+' '+unit}{pack?.description&&' · '+pack.description}
                {pack?.warning&&<em> · {pack.warning}</em>}</span>}
            <label>排序<select aria-label="排序" value={order} onChange={e=>{update({order:e.target.value as Preferences['order']});changePage(1)}}>
                {Object.entries(orders).map(([id,label])=><option key={id} value={id}>{label}</option>)}
            </select></label>
            <label>每页<select aria-label="每页数量" value={pageSize} onChange={e=>{update({pageSize:+e.target.value});changePage(1)}}>
                {pageSizes.map(n=><option key={n}>{n}</option>)}
            </select></label>
        </div>
        <div className="library-scroll" ref={scroll}>
            {total?<div className="model-grid" data-page-size={pageSize}>{items.map((entry,i)=>
                <Card key={entry.path+'@'+(refresh.revision??0)} entry={entry} menu={setMenu} readOnly={!exportable(entry)} markReadOnly={markReadOnly}
                    batch={batch} checked={batch&&marked.has(entry)&&exportable(entry)} number={(page-1)*pageSize+i+1} queue={queue} open={batch?toggle:open}
                    active={active} playing={playing&&!exporting&&!packing} selected={selected===entry} select={()=>setSelected(selected===entry?undefined:entry)}/>)}</div>:
                <div className="missing"><Icon name="folder"/>
                    <h2>{entries.length?'没有匹配的模型':'未在此目录中找到模型'}</h2>
                    {entries.length?<button onClick={()=>{setQuery('');changePage(1)}}>清除筛选</button>:
                        <p>{supportedModels}</p>}
                </div>}
        </div>
        <nav className="pager" aria-label="模型分页">
            <span aria-live="polite">共 {total} {unit} · 第 {page} / {pages} 页</span>
            <button disabled={page===1} onClick={()=>changePage(page-1)}>上一页</button>
            {Array.from({length:Math.min(5,pages)},(_,i)=>i+from).map(n=>
                <button key={n} aria-current={n===page?'page':undefined} onClick={()=>changePage(n)}>{n}</button>)}
            <button disabled={page===pages} onClick={()=>changePage(page+1)}>下一页</button>
        </nav>
        {canExport&&exporting&&<BatchDialog entries={chosen} close={()=>setExporting(false)}/>}
        {packing&&<PackDialog entries={entries} name={name} pack={pack} close={()=>setPacking(false)}/>}
        {menu&&active&&createPortal(<div role="menu" style={{display:'contents'}} aria-label="模型操作">
            <button ref={option} className="location-option" type="button" role="menuitem"
                onBlur={()=>setMenu(undefined)}
                onKeyDown={e=>{
                    if(e.key==='Escape'){e.preventDefault();setMenu(undefined);menu.owner.focus({preventScroll:true})}
                }}
                onClick={()=>{setMenu(undefined);reveal(menu.entry)}}>
                <Icon name="folder"/>打开模型所在文件夹
            </button>
        </div>,document.querySelector('main')!)}
    </section>
}
