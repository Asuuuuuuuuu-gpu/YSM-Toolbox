import {BatchDialog} from './BatchDialog';
import {PackDialog} from './PackDialog';
import {useFeedback} from './FeedbackNotice';
import {CardRecorder} from './CardRecorder';
import {CaptureDialog,snapshot,type Snapshot} from './CaptureDialog';
import {RecordingDialog} from './RecordingDialog';
import {ariaKey,blocked,hint,keyOf} from './bindings';
import type {Bundle} from './types';
import {PackArt} from './PackArt';
import type {ModelPack} from './modelPack';
import {canExport,supportedModels} from './platform';
import {Backdrop} from './Backdrop';
import type {Preferences} from './desktop';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {matchesEntry,orders,pageOf,pageSizes,readFor,workQueue,type Contents,type Entry} from './library';
import {initialTarget,previewAssets} from './modelDefaults';
import {animate} from './clock';
import {CatalogPreview,catalogActions,catalogLabel} from './catalog';
import {Viewport} from './scene';
import {Icon} from './icons';
import {RefreshButton,type RefreshProps} from './RefreshButton';
import {usePreferences} from './usePreferences';

type Open=(entry:Entry,contents?:Contents)=>void;
type Context={entry:Entry;x:number;y:number;owner:HTMLElement;bundle?:Bundle;capture:()=>void;record:()=>void};
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

interface CardProps {
    menu:(value:Context)=>void;
    capture?:(value:Snapshot)=>void;
    record?:(value:Snapshot)=>void;
    markReadOnly:(entry:Entry)=>void;readOnly:boolean;
    batch:boolean;checked:boolean;entry:Entry;number:number;open:Open;queue:ReturnType<typeof workQueue>;
    active:boolean;playing:boolean;selected:boolean;select:()=>void;
}

function Card({entry,markReadOnly,readOnly,batch,checked,number,open,queue,active,playing,selected,select,menu,capture,record}:CardProps){
    const host=useRef<HTMLDivElement>(null);
    const mounted=useRef<Viewport>(undefined);
    const {settings:{preview,bindings},gpuFallback}=usePreferences();
    const [visible,setVisible]=useState(false);
    const [contents,setContents]=useState<Contents>();
    const bundle=contents && !('entries' in contents)?contents:undefined;
    const group=contents && 'entries' in contents?contents:undefined;
    const pack=group?.pack;
    const [error,setError]=useState('');
    const interaction=useRef({hover:false,focus:false,selected});
    const leaving=useRef(false);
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
            leaving.current=!!(snapshot.hover||snapshot.focus)||snapshot.layers.some(layer=>layer.released);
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
        const life=new AbortController();
        const {signal}=life;
        // readFor already limits decoding to two jobs. Do not put reads on
        // the render queue: the first decoded card can draw immediately.
        readFor(entry,signal).then(result=>{
            if(signal.aborted)return;
            setContents(result);
            if((entry.kind==='ZIP'||entry.kind==='7Z') && ('entries' in result || !result.source))markReadOnly(entry);
        }).catch(reason=>{if(!signal.aborted)setError(message(reason))});
        return ()=>life.abort();
    },[active,visible,entry,contents,error,markReadOnly]);

    useEffect(()=>{
        if(!active || !visible || !bundle || !target || !actions || !player || error)return;
        const life=new AbortController();
        let view:Viewport|undefined;
        const model=bundle;
        queue(async()=>{
            const {bones,texture}=previewAssets(target,model.defaultTexture);
            if(!bones?.length)throw Error('模型缺少可预览的几何');
            view=Viewport.card(preview,gpuFallback);
            await view.texture(texture);
            if(life.signal.aborted)return;
            view.setGeometry(bones,target.forceCulling);
            view.setBaseHidden(target);
            const viewport=view;
            const render=viewport.mountCard(host.current!,model.catalog);
            const step=(delta:number)=>{
                if(life.signal.aborted)return;
                const state=player(delta);
                viewport.applyEffects(state.tints);
                viewport.poseFrame(state.pose);
                const canvas=viewport.cardCanvas!;
                const action=[actions.base,state.hover,state.focus].filter(Boolean).join(' + ');
                if(canvas.dataset.animation!==action)canvas.dataset.animation=action;
                render();
            };
            step(0);
            mounted.current=viewport;
            draw.current=step;
        },life.signal).catch(reason=>{if(!life.signal.aborted)setError(message(reason))});
        return ()=>{
            life.abort();
            draw.current=undefined;
            mounted.current=undefined;
            view?.dispose();
        };
    },[active,visible,bundle,error,queue,actions,target,player,preview.gpu,preview.antialias]);
    useEffect(()=>{
        if(!active || !visible || !playing || !bundle || error || preview.strategy==='still')return;
        return animate(delta=>{
            try{draw.current?.(delta)}catch(reason){setError(message(reason))}
        },()=>{
            const {hover,focus,selected}=interaction.current;
            if(hover||focus||selected)return 1000/preview.activeRate;
            if(preview.strategy==='interactive'&&!leaving.current)return Infinity;
            return 1000/preview.rate;
        },(number*.61803398875)%1);
    },[active,visible,playing,bundle,error,preview.strategy,preview.rate,preview.activeRate,number]);
    const archive=!!group && !pack;
    const format=archive?entry.kind+' 合集':bundle?.format??entry.kind;
    const art=bundle?.catalog;
    const name=pack?.name||art?.displayName?.trim()||bundle?.name?.trim()||
        (group?entry.label.replace(/\.(zip|7z)$/i,''):entry.label);
    const {text:label,parts}=useMemo(()=>catalogLabel(name),[name]);
    const screenshot=()=>{if(bundle)capture?.(snapshot(mounted.current,name,bundle))};
    const studio=()=>{if(bundle)record?.(snapshot(mounted.current,name,bundle))};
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
            menu({entry,bundle,owner,capture:screenshot,record:studio,x:atPointer?e.clientX:rect.left+10,y:atPointer?e.clientY:rect.top+10});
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
                menu({entry,bundle,owner:e.currentTarget,capture:screenshot,record:studio,x:rect.left+10,y:rect.top+10});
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
      {!batch&&bundle&&!error&&<button className="catalog-capture" type="button" disabled={!capture}
          title={hint('高清截图',bindings.capture)} aria-label={'高清截图 '+label} aria-haspopup="dialog"
          aria-keyshortcuts={ariaKey(bindings.capture)} onClick={screenshot}><Icon name="camera"/></button>}
      {!batch&&bundle&&!error&&<button className="catalog-capture catalog-record" type="button" disabled={!record}
          title="动画录制" aria-label={'动画录制 '+label} aria-haspopup="dialog" onClick={studio}><Icon name="record"/></button>}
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
    const {configuring}=usePreferences();
    const [menu,setMenu]=useState<Context>();
    const [recording,setRecording]=useState<Bundle>();
    const [capture,setCapture]=useState<Snapshot>();
    const [studio,setStudio]=useState<Snapshot>();
    const option=useRef<HTMLDivElement>(null);
    useLayoutEffect(()=>{
        if(!menu)return;
        const el=option.current;
        const close=()=>setMenu(undefined);
        if(!el||!active||!entries.includes(menu.entry)){close();return}
        const box=el.getBoundingClientRect();
        el.style.left=Math.max(6,Math.min(menu.x,innerWidth-box.width-6))+'px';
        el.style.top=Math.max(6,Math.min(menu.y,innerHeight-box.height-6))+'px';
        el.querySelector('button')?.focus({preventScroll:true});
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
    const {notice,feedback}=useFeedback(active&&!configuring&&!capture&&!recording&&!studio,
        JSON.stringify([refresh.revision,batch]),packing||exporting);
    useLayoutEffect(()=>{setPacking(false);setExporting(false)},[active,entries]);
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
    useEffect(()=>{
        const key=settings.bindings.capture;
        if(!key||!active||batch||refresh.refreshing)return;
        function shortcut(event:KeyboardEvent){
            if(blocked(event)||keyOf(event)!==key)return;
            const slot=scroll.current?.querySelector('.card-slot:hover')??scroll.current?.querySelector('.card-slot:focus-within');
            const button=slot?.querySelector<HTMLButtonElement>('.catalog-capture');
            if(!button&&!menu?.bundle)return;
            event.preventDefault();
            if(event.repeat)return;
            if(menu){menu.owner.focus({preventScroll:true});menu.capture();setMenu(undefined)}
            else button?.click();
        }
        document.addEventListener('keydown',shortcut);
        return ()=>document.removeEventListener('keydown',shortcut);
    },[settings.bindings.capture,menu,active,batch,refresh.refreshing]);
    const {page,pages,total,items}=useMemo(()=>pageOf(entries,query,current,pageSize,order),[entries,query,current,pageSize,order]);
    // One shared WebGL canvas. Decode files in parallel, but only prepare
    // one texture and first draw at a time on the UI thread.
    const queue=useMemo(()=>workQueue(1),[]);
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
            <button type="button" className="catalog-toggle" disabled={settings.preview.strategy==='still'}
                title={settings.preview.strategy==='still'?'在设置中更改播放策略':undefined}
                aria-label={settings.preview.strategy==='still'?'静态预览':playing?'暂停预览':'播放预览'} onClick={()=>setPlaying(!playing)}>
                <Icon name={playing&&settings.preview.strategy!=='still'?'pause':'play'}/><span>{settings.preview.strategy==='still'?'静态预览':playing?'暂停预览':'播放预览'}</span>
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
        {feedback}
        <div className="library-scroll" ref={scroll}>
            {total?<div className="model-grid" data-page-size={pageSize}>{items.map((entry,i)=>
                <Card key={entry.path+'@'+(refresh.revision??0)} entry={entry} menu={setMenu} readOnly={!exportable(entry)} markReadOnly={markReadOnly}
                    batch={batch} checked={batch&&marked.has(entry)&&exportable(entry)} number={(page-1)*pageSize+i+1} queue={queue} open={batch?toggle:open}
                    capture={refresh.refreshing?undefined:setCapture} record={refresh.refreshing?undefined:setStudio} active={active}
                    playing={playing&&!exporting&&!packing&&!recording&&!capture&&!studio&&!configuring&&menu?.entry!==entry}
                    selected={selected===entry} select={()=>setSelected(selected===entry?undefined:entry)}/>)}</div>:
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
        {canExport&&exporting&&<BatchDialog entries={chosen} notice={notice} close={()=>setExporting(false)}/>}
        {packing&&<PackDialog entries={entries} name={name} pack={pack} notice={notice} close={()=>setPacking(false)}/>}
        {active&&recording&&<CardRecorder bundle={recording} initialLighting={settings.vanillaLighting} close={()=>setRecording(undefined)}/>}
        {active&&capture&&<CaptureDialog source={capture} close={()=>setCapture(undefined)}/>}
        {active&&studio&&<RecordingDialog source={studio} lighting={settings.vanillaLighting} close={()=>setStudio(undefined)}/>}
        {menu&&active&&createPortal(<div ref={option} className="location-option" role="menu" aria-label="模型操作"
            onBlur={e=>{if(!e.currentTarget.contains(e.relatedTarget))setMenu(undefined)}}
            onKeyDown={e=>{
                if(e.key==='Escape'){e.preventDefault();setMenu(undefined);menu.owner.focus({preventScroll:true})}
                if(e.key==='ArrowDown'||e.key==='ArrowUp'){
                    e.preventDefault();
                    const buttons=Array.from(e.currentTarget.querySelectorAll('button'));
                    const i=buttons.indexOf(e.target as HTMLButtonElement);
                    buttons[(i+(e.key==='ArrowDown'?1:-1)+buttons.length)%buttons.length].focus();
                }
            }}>
            <button type="button" role="menuitem"
                onClick={()=>{setMenu(undefined);reveal(menu.entry)}}>
                <Icon name="folder"/>打开模型所在文件夹
            </button>
            {menu.bundle&&!batch&&<button type="button" role="menuitem"
                onClick={()=>{menu.owner.focus({preventScroll:true});setRecording(menu.bundle);setMenu(undefined)}}>
                <Icon name="record"/>录制选模动画
            </button>}
            {menu.bundle&&!batch&&<button type="button" role="menuitem" disabled={refresh.refreshing}
                onClick={()=>{menu.owner.focus({preventScroll:true});menu.capture();setMenu(undefined)}}>
                <Icon name="camera"/>高清截图
            </button>}
            {menu.bundle&&!batch&&<button type="button" role="menuitem" disabled={refresh.refreshing}
                onClick={()=>{menu.owner.focus({preventScroll:true});menu.record();setMenu(undefined)}}>
                <Icon name="record"/>动画录制
            </button>}
        </div>,document.querySelector('main')!)}
    </section>
}
