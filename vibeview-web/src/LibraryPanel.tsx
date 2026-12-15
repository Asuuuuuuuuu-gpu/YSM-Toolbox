import {BatchDialog} from './BatchDialog';
import {standalone,supportedModels} from './platform';
import {Backdrop} from './Backdrop';
import type {Preferences} from './desktop';
import {useCallback,useEffect,useMemo,useRef,useState} from 'react';
import {pageOf,pageSizes,readEntry,type Contents,type Entry} from './library';
import {animate} from './clock';
import {CatalogPreview,catalogActions,catalogLabel} from './catalog';
import {Viewport} from './scene';
import {Icon} from './icons';

type Open=(entry:Entry,contents?:Contents)=>void;
const message=(error:unknown)=>error instanceof Error?error.message:String(error);

// Serialize heavy work within two lanes. Queued jobs are skipped after a page change.
function previewQueue(){
    const lanes=[Promise.resolve(),Promise.resolve()];
    let cursor=0;
    return (job:()=>Promise<void>)=>{
        const index=cursor++%lanes.length;
        lanes[index]=lanes[index].then(job,job);
    };
}

interface CardProps {
    markReadOnly:(entry:Entry)=>void;readOnly:boolean;
    batch:boolean;checked:boolean;entry:Entry;number:number;open:Open;queue:ReturnType<typeof previewQueue>;
    active:boolean;playing:boolean;selected:boolean;select:()=>void;
}

function Card({entry,markReadOnly,readOnly,batch,checked,number,open,queue,active,playing,selected,select}:CardProps){
    const host=useRef<HTMLDivElement>(null);
    const [visible,setVisible]=useState(false);
    const [contents,setContents]=useState<Contents>();
    const bundle=contents && !('entries' in contents)?contents:undefined;
    const group=contents && 'entries' in contents?contents.entries:undefined;
    const [error,setError]=useState('');
    const interaction=useRef({hover:false,focus:false,selected});
    const [draw,setDraw]=useState<{step:(delta:number)=>void}>();
    const target=bundle?.targets.find(t=>t.id==='player')??bundle?.targets[0];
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
            // Hidden lightweight galleries should not pin a full page of decoded
            // archives in addition to the shared, size-bounded cache.
            // Paused cards keep their exact frame across a round trip to the viewer.
            if(standalone && playing)setContents(undefined);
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
                if(entry.kind==='ZIP' && ('entries' in result || !result.source))markReadOnly(entry);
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
                const bones=target.geometry.main??Object.values(target.geometry)[0];
                if(!bones?.length)throw Error('模型缺少可预览的几何');
                const url=(model.defaultTexture&&target.textures[model.defaultTexture])||Object.values(target.textures)[0];
                view=Viewport.card();
                await view.texture(url??'');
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
                setDraw({step});
            }catch(reason){if(!canceled)setError(message(reason))}
        });
        return ()=>{
            canceled=true;
            setDraw(undefined);
            view?.dispose();
        };
    },[active,visible,bundle,error,queue,actions,target,player]);
    useEffect(()=>{
        if(!active || !visible || !playing || !draw || error)return;
        return animate(delta=>{
            try{draw.step(delta)}catch(reason){setError(message(reason))}
        },()=>{
            const {hover,focus,selected}=interaction.current;
            return 1000/(hover||focus||selected?30:15);
        });
    },[active,visible,playing,draw,error]);
    const format=bundle?.format??entry.kind;
    const art=bundle?.catalog;
    const name=art?.displayName?.trim()||bundle?.name?.trim()||entry.label;
    const {text:label,parts}=useMemo(()=>catalogLabel(name),[name]);
    const anim=actions?.base?.slice(actions.base.indexOf('/')+1);
    const disabled=batch && readOnly;
    const details=[number+' · '+label+' · '+format,bundle?.authors?.join(' / '),entry.path,anim&&'选模动画 '+anim,error]
        .filter(Boolean).join('\n');
    return <div className={'card-slot'+(checked?' checked':'')}
        onPointerEnter={()=>{interaction.current.hover=true}}
        onPointerLeave={()=>{interaction.current.hover=false}}>
      <button type="button" className="model-card" data-index={number} disabled={disabled}
        aria-pressed={batch?checked:undefined} title={details} onClick={()=>open(entry,contents)}
        onFocus={()=>{interaction.current.focus=true}} onBlur={()=>{interaction.current.focus=false}}>
        <div className="catalog-stage" ref={host}>
            {art?.background&&<img className="catalog-back" src={art.background} alt="" onError={e=>e.currentTarget.hidden=true}/>}
            {art?.foreground&&<img className="catalog-front" src={art.foreground} alt="" onError={e=>e.currentTarget.hidden=true}/>}
        </div>
        {group?<span className="card-collection"><Icon name="folder"/>打开总览 · {group.length} 个模型</span>:
         error?<span className="card-error">{error}</span>:!bundle?<span className="card-pending">正在读取…</span>:null}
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

interface LibraryProps {
    name:string;entries:Entry[];active:boolean;open:Open;settings:Preferences;
    update:(patch:Partial<Preferences>)=>void;refresh?:()=>void;summary?:string;
}
export function Library({name,entries,active,open,settings,update,refresh,summary}:LibraryProps){
    const {pageSize,order}=settings;
    const [batch,setBatch]=useState(false);
    const [selected,setSelected]=useState<Entry>();
    const [marked,setMarked]=useState<Set<Entry>>(new Set());
    const [archives,setArchives]=useState<Set<Entry>>(new Set());
    const markReadOnly=useCallback((e:Entry)=>setArchives(prev=>prev.has(e)?prev:new Set(prev).add(e)),[]);
    const exportable=(e:Entry)=>e.kind!=='YSM' && e.kind!=='MXC' && !archives.has(e);
    const [exporting,setExporting]=useState(false);
    useEffect(()=>{
        const present=new Set(entries);
        setMarked(previous=>new Set([...previous].filter(item=>present.has(item))));
        setArchives(previous=>new Set([...previous].filter(item=>present.has(item))));
        setSelected(previous=>previous&&present.has(previous)?previous:undefined);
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
    const queue=useMemo(previewQueue,[]);
    function changePage(next:number){
        setCurrent(next);
        if(scroll.current)scroll.current.scrollTop=0;
    }
    const from=Math.max(1,Math.min(page-2,pages-4));
    return <section className="library" hidden={!active}>
        {active&&<Backdrop/>}
        <div className="library-head">
            <div><h1>模型总览 <span title={name}>{name}</span></h1></div>
            {refresh&&<button className="library-refresh" title="重新扫描目录" onClick={refresh}><Icon name="refresh"/>刷新</button>}
            {!standalone&&(batch||entries.some(exportable))&&<button className="choose-batch" aria-pressed={batch} onClick={()=>{setBatch(!batch);setMarked(new Set())}}><Icon name={batch?'close':'download'}/>{batch?'退出选择':'批量导出'}</button>}
            <button type="button" className="catalog-toggle" onClick={()=>setPlaying(!playing)}>
                <Icon name={playing?'pause':'play'}/>{playing?'暂停预览':'播放预览'}
            </button>
            <label className="filter"><Icon name="search"/><input type="search" value={query} aria-label="筛选模型"
                placeholder="搜索文件名或目录" onChange={e=>{setQuery(e.target.value);changePage(1)}}/></label>
        </div>
        <div className="library-tools">
            {batch?<div className="batch-tools">
                <button onClick={()=>setMarked(new Set([...marked,...items.filter(exportable)]))}>选择本页</button>
                <button onClick={()=>setMarked(new Set(entries.filter(e=>exportable(e)&&e.path.toLowerCase().includes(query.trim().toLowerCase()))))}>全部源模型</button>
                <button onClick={()=>setMarked(new Set())}>清空</button>
                <button className="accent" disabled={!chosen.length} onClick={()=>setExporting(true)}>导出所选 · {chosen.length}</button>
            </div>:<span>{summary||'共 '+entries.length+' 个模型'}</span>}
            <label>排序<select aria-label="排序" value={order} onChange={e=>{update({order:e.target.value as Preferences['order']});changePage(1)}}>
                <option value="path">名称升序</option><option value="reverse">名称降序</option><option value="newest">最近修改</option><option value="size">文件大小</option><option value="kind">文件类型</option>
            </select></label>
            <label>每页<select aria-label="每页数量" value={pageSize} onChange={e=>{update({pageSize:+e.target.value});changePage(1)}}>
                {pageSizes.map(n=><option key={n}>{n}</option>)}
            </select></label>
        </div>
        <div className="library-scroll" ref={scroll}>
            {total?<div className="model-grid" data-page-size={pageSize}>{items.map((entry,i)=>
                <Card key={entry.path+'@'+entry.stamp} entry={entry} readOnly={!exportable(entry)} markReadOnly={markReadOnly}
                    batch={batch} checked={batch&&marked.has(entry)&&exportable(entry)} number={(page-1)*pageSize+i+1} queue={queue} open={batch?toggle:open}
                    active={active} playing={playing&&!exporting} selected={selected===entry} select={()=>setSelected(selected===entry?undefined:entry)}/>)}</div>:
                <div className="missing"><Icon name="folder"/>
                    <h2>{entries.length?'没有匹配的模型':'未在此目录中找到模型'}</h2>
                    {entries.length?<button onClick={()=>{setQuery('');changePage(1)}}>清除筛选</button>:
                        <p>{standalone?supportedModels:'可读取 .ysm、.mxc、.zip，以及含 ysm.json 或 main.json 和 arm.json 的目录。'}</p>}
                </div>}
        </div>
        <nav className="pager" aria-label="模型分页">
            <span aria-live="polite">共 {total} 个模型 · 第 {page} / {pages} 页</span>
            <button disabled={page===1} onClick={()=>changePage(page-1)}>上一页</button>
            {Array.from({length:Math.min(5,pages)},(_,i)=>i+from).map(n=>
                <button key={n} aria-current={n===page?'page':undefined} onClick={()=>changePage(n)}>{n}</button>)}
            <button disabled={page===pages} onClick={()=>changePage(page+1)}>下一页</button>
        </nav>
        {!standalone&&exporting&&<BatchDialog entries={chosen} close={()=>setExporting(false)}/>}
    </section>
}
