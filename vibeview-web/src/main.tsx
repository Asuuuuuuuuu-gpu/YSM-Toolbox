import {lazy,Suspense,useCallback,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import './androidSave';
import {Home} from './Home';
import {WorkspacePreferences} from './usePreferences';
import {Settings} from './Settings';
import {replaceCustom} from './layerSettings';
import {replacePosePreset} from './poseSettings';
import {editing,keyOf,type PointerMode} from './bindings';
import {useDocumentTree,hasModelService,modelAccept} from './platform';
import {chooseTree} from './androidFolder';
import {Backdrop,FlightProvider} from './Backdrop';
import {PortraitGuide} from './Portraits';
import {Icon,ToolboxMark} from './icons';
import {evict,scanLibrary,refreshLibrary,readEntry,reconcile,single,type Collection,type Contents,type Entry} from './library';
import {choose,defaultSettings,desktop,invoke,loadPreferences,modelPath,release,replacePreset,savePreferences,type FileGrant,type Preferences} from './desktop';
import {revealModel} from './modelLocation';
import {modelTitle} from './modelLabel';
import {fromDrop,fromGrant,fromHandle,pickHandles,refreshedEntries,refreshedModel,scanSource,snapshot,type Source} from './sources';
import {RefreshButton} from './RefreshButton';
import type {Bundle} from './types';
import './style.css';
import './shell.css';
import './start.css';
import './library.css';
import './panels.css';
import './export.css';
import './wheel.css';
import './workspace.css';
import './touch.css';
import './plates.css';

// Defer the 3D renderer and simulation until the first model or gallery is requested.
const Library=lazy(async()=>({default:(await import('./LibraryPanel')).Library}));
const Viewer=lazy(async()=>({default:(await import('./Viewer')).Viewer}));

type Tab={id:number;title:string;source:Source;origin?:number;archive?:string;revision?:number;refreshing?:boolean;notice?:string} & (
    {type:'library';entry?:Entry;summary?:string} & Collection |
    {type:'model';entry:Entry;bundle?:Bundle;error?:string}
);
const message=(reason:unknown)=>reason instanceof Error?reason.message:String(reason);
const canceled=(reason:unknown)=>reason instanceof DOMException && reason.name==='AbortError';
const workspaceBusy=()=>!!document.querySelector('dialog[open],[data-recording-active]');
function App(){
    const [settings,setSettings]=useState<Preferences>(defaultSettings);
    const [configuring,configure]=useState(false);
    const [rail,expandRail]=useState(()=>matchMedia('(min-width:1700px)').matches);
    const [activeMode,reportMode]=useState<PointerMode>();
    const day=settings.theme==='day';
    const scanning=useRef<AbortController|null>(null);
    const [progress,setProgress]=useState('');
    const updates=useRef(new Map<number,AbortController>());
    const changed=useRef(false);
    const [tabs,setTabs]=useState<Tab[]>([]);
    const openTabs=useRef<Tab[]>([]);
    useEffect(()=>{
        const live=new Set(tabs.map(t=>t.source));
        // A child tab can outlive its parent or keep its old grant when the
        // parent is explicitly reopened with a new one.
        for(const source of new Set(openTabs.current.map(t=>t.source))){
            if(!live.has(source))release(source.grant);
        }
        openTabs.current=tabs;
    },[tabs]);
    const [active,setActive]=useState(0);
    const [revision,setRevision]=useState(0);
    const [drag,setDrag]=useState(false);
    const [error,setError]=useState('');
    const file=useRef<HTMLInputElement>(null),folder=useRef<HTMLInputElement>(null);
    const serial=useRef(0);
    const bar=useRef<HTMLDivElement>(null);
    useEffect(()=>{
        loadPreferences().then(value=>{if(!changed.current)setSettings(value)}).catch(()=>setError('上次设置读取失败，已使用默认界面。'));
        return ()=>{
            scanning.current?.abort();
            for(const controller of updates.current.values())controller.abort();
        };
    },[]);
    function updateSettings(patch:Partial<Preferences>){
        changed.current=true;
        setSettings(prev=>({...prev,...patch}));
    }
    const gpuFallback=useCallback(()=>{
        changed.current=true;
        setSettings(prev=>prev.preview.gpu==='default'?prev:{...prev,preview:{...prev.preview,gpu:'default'}});
    },[]);
    useEffect(()=>{
        if(!changed.current)return;
        void savePreferences(settings).catch(e=>setError('设置未保存 · '+e.message));
    },[settings]);
    useEffect(()=>{folder.current?.setAttribute('webkitdirectory','')},[]);
    useEffect(()=>{
        const strip=bar.current;
        if(!strip)return;
        const scrollTabs=(event:WheelEvent)=>{
            if(event.ctrlKey||event.shiftKey||event.deltaX||strip.scrollWidth<=strip.clientWidth)return;
            event.preventDefault();
            const unit=event.deltaMode===WheelEvent.DOM_DELTA_LINE?16:event.deltaMode===WheelEvent.DOM_DELTA_PAGE?strip.clientWidth:1;
            strip.scrollLeft+=event.deltaY*unit;
        };
        strip.addEventListener('wheel',scrollTabs,{passive:false});
        return ()=>strip.removeEventListener('wheel',scrollTabs);
    },[]);
    useEffect(()=>{
        const strip=bar.current;
        const tab=strip?.querySelector<HTMLElement>('[aria-selected=true]')?.parentElement;
        if(!strip||!tab)return;
        const reveal=()=>tab.scrollIntoView({inline:'nearest',block:'nearest'});
        reveal();
        const observation=new ResizeObserver(reveal);
        observation.observe(tab);
        observation.observe(strip);
        return ()=>observation.disconnect();
    },[active]);

    function add(tab:Tab){
        setTabs(prev=>[...prev,tab]);
        // A scan may finish while another tab is recording or saving.
        if(!workspaceBusy())setActive(tab.id);
        setError('');
    }
    function replace(tab:Tab){
        setTabs(all=>all.map(t=>t.id===tab.id?tab:t));
    }
    function cancel(){
        scanning.current?.abort();
        setProgress('');
        scanning.current=null;
    }
    async function scan(source:Source,initial?:Map<string,File>){
        cancel();
        const controller=scanning.current=new AbortController();
        const {signal}=controller,{grant}=source;
        setProgress('正在扫描文件夹…');
        try{
            const {files,warnings}=initial?{files:initial,warnings:0}:
                await scanSource(source,signal,count=>setProgress('已扫描 '+count+' 个文件'));
            signal.throwIfAborted();
            setProgress('正在整理 '+files.size+' 个文件…');
            const library=await scanLibrary(files,source.name,signal);
            signal.throwIfAborted();
            add({id:++serial.current,type:'library',title:library.pack?.name||source.name,...library,source,
                summary:warnings?'已跳过 '+warnings+' 个无法读取的项目':''});
            if(desktop && grant)updateSettings({recent:[grant.path,...settings.recent.filter(p=>p!==grant.path)].slice(0,10)});
        }catch(e){
            release(grant);
            if(!signal.aborted)setError(message(e));
        }finally{
            if(scanning.current===controller){scanning.current=null;setProgress('')}
        }
    }
    function open(entry:Entry,source:Source,contents?:Contents,origin?:Tab){
        const existing=tabs.find(tab=>tab.source===source && tab.entry?.path===entry.path &&
            tab.origin===origin?.id && (tab.type==='library'||!tab.error));
        if(existing){if(!workspaceBusy())setActive(existing.id);return}
        const id=++serial.current;
        const info={id,entry,source,origin:origin?.id,archive:entry.container?origin?.entry?.path:undefined};
        const resolve=(result?:Contents):Tab=>result && 'entries' in result?
            {...info,type:'library',title:result.pack?.name||entry.label,...result}:
            {...info,type:'model',bundle:result,title:modelTitle(result?.name,entry.label)};
        add(resolve(contents));
        if(contents)return;
        readEntry(entry).then(result=>replace(resolve(result)),
            reason=>replace({...info,type:'model',title:modelTitle(undefined,entry.label),error:message(reason)}));
    }
    function evictUnused(entries:Entry[]){
        // Closing or refreshing a gallery must not cancel a pending child tab.
        const open=new Set(openTabs.current.map(t=>t.entry));
        evict(entries.filter(entry=>!open.has(entry)));
    }
    function close(id:number){
        const index=tabs.findIndex(t=>t.id===id),tab=tabs[index];
        if(!tab)return;
        updates.current.get(id)?.abort();
        if(tab.type==='library')evictUnused(tab.entries);
        if(tab.entry)evict([tab.entry]);
        if(id===active){
            const origin=tabs.find(t=>t.id===tab.origin);
            setActive((origin||tabs[index+1]||tabs[index-1])?.id??0);
        }
        setTabs(prev=>prev.filter(t=>t.id!==id));
    }
    async function openSource(source:Source){
        if(source.folder)return scan(source);
        try{
            const {files}=await scanSource(source,new AbortController().signal,()=>{});
            const f=files.values().next().value;
            if(!f)throw Error('无法读取所选文件');
            open(single(f),source);
        }catch(e){release(source.grant);setError(message(e))}
    }
    async function nativeChoose(type:'choose.model'|'choose.folder'|'reopen.folder',path?:string){
        try{
            const grants=await choose(type,path);
            for(const grant of grants??[]){
                const existing=openTabs.current.find(t=>t.source.grant?.path===grant.path &&
                    (grant.type==='choose.folder'?t.type==='library'&&!t.entry:!t.origin && !!t.notice));
                if(existing){
                    if(workspaceBusy()){release(grant);continue}
                    setActive(existing.id);
                    await refresh(existing,fromGrant(grant));
                }else await openSource(fromGrant(grant));
            }
        }catch(e){setError(message(e))}
    }
    async function pick(directory:boolean){
        if(desktop)return nativeChoose(directory?'choose.folder':'choose.model');
        const fallback=()=> (directory?folder:file).current?.click();
        try{
            if(directory && useDocumentTree){
                const grant=await chooseTree();
                if(grant)await openSource(fromGrant(grant));
                return;
            }
            const selection=pickHandles(directory);
            if(!selection)return fallback();
            for(const handle of await selection)await openSource(fromHandle(handle));
        }catch(e){
            if(e instanceof DOMException && (e.name==='SecurityError'||e.name==='NotSupportedError'))fallback();
            else if(!canceled(e))setError(message(e));
        }
    }
    const chooseFile=()=>void pick(false);
    const chooseFolder=()=>void pick(true);
    async function reveal(source:Source,entry:Entry){
        try{
            if(useDocumentTree&&!source.grant){
                const grant=await chooseTree(undefined,source.name);
                if(grant)await openSource(fromGrant(grant));
                return;
            }
            const files=await revealModel(source,entry);
            if(files)for(const handle of files)await openSource(fromHandle(handle));
        }catch(e){if(!canceled(e))setError(message(e))}
    }
    async function dropped(item:DataTransferItem):Promise<Source|undefined>{
        // Capture all handles while the original drop event is still active.
        const file=item.getAsFile?.(),entry=item.webkitGetAsEntry?.();
        if(desktop&&file){
            try{
                const [grant]=await invoke<FileGrant[]>('drop.item',{folder:!!entry?.isDirectory},file);
                if(grant)return fromGrant(grant);
            }catch{/* Older WebView2 runtimes still provide a browser entry. */}
        }else if(!desktop){
            const available=item as DataTransferItem & {getAsFileSystemHandle?:()=>Promise<FileSystemHandle|null>};
            const handle=await available.getAsFileSystemHandle?.().catch(()=>null);
            if(handle)return fromHandle(handle as FileSystemFileHandle|FileSystemDirectoryHandle);
        }
        if(entry)return fromDrop(entry);
        if(file)openFile(file);
    }
    function openFile(f:File){open(single(f),{name:f.name,folder:false})}
    async function refresh(tab:Tab,source=tab.source){
        if(updates.current.has(tab.id) || (tab.type==='model'&&!tab.bundle&&!tab.error)){
            if(source!==tab.source)release(source.grant);
            return;
        }
        const controller=new AbortController();
        const {signal}=controller;
        updates.current.set(tab.id,controller);
        replace({...tab,refreshing:true,notice:undefined});
        try{
            const scope=tab.entry?.container??tab.entry?.path;
            const {files,warnings}=await scanSource(source,signal,()=>{},scope);
            signal.throwIfAborted();
            const done={source,revision:(tab.revision??0)+1,refreshing:false,notice:undefined};
            if(tab.type==='model'){
                const entries=await refreshedEntries(files,tab.archive,signal);
                const model=await refreshedModel(entries,tab.entry.path,signal);
                signal.throwIfAborted();
                if(tab.bundle && !model.bundle.targets.some(t=>Object.values(t.geometry).some(bones=>bones.length)))
                    throw Error('新模型没有可显示的骨骼，请检查几何文件');
                evict([tab.entry]);
                replace({...tab,...model,...done,error:undefined});
            }else{
                const {entries,pack}=await refreshLibrary(files,tab.entry?.path??source.name,signal);
                signal.throwIfAborted();
                const delta=reconcile(tab.entries,entries);
                const summary='新增 '+delta.added+' · 更新 '+delta.updated+' · 移除 '+delta.removed+(warnings?' · 已跳过 '+warnings+' 项':'');
                // Always use the newly scanned files, even when a tool preserved size and mtime.
                evictUnused(tab.entries);
                replace({...tab,...done,entries,pack,title:pack?.name||tab.entry?.label||source.name,summary});
            }
        }catch(e){
            if(source!==tab.source)release(source.grant);
            if(!signal.aborted)replace({...tab,refreshing:false,notice:canceled(e)?tab.notice:'刷新失败 · '+message(e)});
        }finally{
            updates.current.delete(tab.id);
        }
    }
    useEffect(()=>{
        const tab=tabs.find(t=>t.id===active);
        const shortcut=(e:KeyboardEvent)=>{
            const {bindings}=settings,key=keyOf(e);
            if(!key || e.defaultPrevented)return;
            if(e.isComposing||workspaceBusy()||(key!=='F5'&&editing(e.target))){
                if(tabs.length&&key==='F5')e.preventDefault();
                return;
            }
            if(tab && key===bindings.refresh){
                e.preventDefault();
                if(!e.repeat)void refresh(tab);
                return;
            }
            if(tab && key===bindings.close){e.preventDefault();if(!e.repeat)close(tab.id);return}
            if(tabs.length && (key===bindings.next||key===bindings.previous)){
                e.preventDefault();
                if(e.repeat)return;
                const order=[0,...tabs.map(t=>t.id)];
                setActive(order[(order.indexOf(active)+(key===bindings.next?1:-1)+order.length)%order.length]);
            }
            if(tabs.length&&key==='F5')e.preventDefault();
        };
        window.addEventListener('keydown',shortcut);
        return ()=>window.removeEventListener('keydown',shortcut);
    },[active,tabs,settings.bindings]);
    const items=[{id:0,type:'home',title:'起始页'} as const,...tabs];
    const renderedTabs=items.map((tab,i)=><div className="tab" key={tab.id} role="presentation"
        onAuxClick={e=>{if(e.button===1)close(tab.id)}}>
        <button type="button" role="tab" id={'tab-'+tab.id} aria-selected={tab.id===active}
            aria-label={tab.id===0?tab.title:undefined} aria-controls={'panel-'+tab.id} tabIndex={tab.id===active?0:-1}
            title={tab.type==='model'?tab.entry.path:tab.title} onClick={()=>setActive(tab.id)}
            onKeyDown={e=>{
                if(e.key==='Delete' && tab.id){close(tab.id);requestAnimationFrame(()=>bar.current?.parentElement?.querySelector<HTMLButtonElement>('[aria-selected=true]')?.focus());return}
                const next=({Home:0,End:items.length-1,ArrowLeft:(i+items.length-1)%items.length,ArrowRight:(i+1)%items.length} as Record<string,number>)[e.key];
                if(next===undefined)return;
                e.preventDefault();
                setActive(items[next].id);
                document.getElementById('tab-'+items[next].id)?.focus();
            }}>
            <Icon name={tab.type==='library'?'grid':tab.type==='model'?'cube':'home'}/>
            <span>{tab.type==='library'?'总览 · ':''}{tab.title}</span>
            {items.some(t=>t.id<tab.id && t.title===tab.title)&&<sup aria-hidden="true">
                {items.filter(t=>t.id<=tab.id && t.title===tab.title).length}
            </sup>}
        </button>
        {tab.id!==0&&<button className="tab-close" aria-label={'关闭 '+tab.title} onClick={()=>close(tab.id)}><Icon name="close"/></button>}
    </div>);
    return <WorkspacePreferences.Provider value={{settings,configuring,gpuFallback}}>
      <main data-theme={day?'day':'night'} data-rail={rail?'open':'closed'} data-landing={!tabs.length} data-reduced={settings.preview.reduceMotion} onDragOver={e=>{
            e.preventDefault();
            if(workspaceBusy()){e.dataTransfer.dropEffect='none';return}
            setDrag(true);
        }}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDrag(false)}}
        onDrop={e=>{
            e.preventDefault();setDrag(false);
            if(workspaceBusy())return;
            const items=Array.from(e.dataTransfer.items).filter(item=>item.kind==='file');
            if(items.length)void Promise.all(items.map(dropped)).then(async sources=>{
                for(const source of sources)if(source)await openSource(source);
            }).catch(e=>setError(message(e)));
            else for(const f of e.dataTransfer.files)openFile(f);
        }}>
        <header className="topbar" aria-label="工作区导航">
            <button className="wordmark" onClick={()=>setActive(0)} aria-label="YSM工具箱首页">
                <ToolboxMark/>
                <span className="rail-caption">工具箱</span>
            </button>
            <button type="button" className="rail-toggle" aria-label={rail?'收起导航':'展开导航'}
                aria-expanded={rail} title={rail?'收起导航':'展开导航'} onClick={()=>expandRail(!rail)}>
                <Icon name="rail"/><span className="rail-caption">收起导航</span>
            </button>
            <div className="tab-group" role="tablist" aria-label="工作标签页">
                {renderedTabs[0]}
                <div className="tabs" ref={bar}>{renderedTabs.slice(1)}</div>
            </div>
            <div className="quick-actions">
                <button className="quick-open" aria-label={active?'选择文件夹':'快速打开文件夹'} title="选择文件夹" onClick={chooseFolder}>
                    <Icon name="folder"/><span className="rail-caption">打开文件夹</span>
                </button>
                <button className="quick-open" aria-label={active?'选择模型':'快速打开模型'} title="选择模型" onClick={chooseFile}>
                    <Icon name="cube"/><span className="rail-caption">打开模型</span>
                </button>
                {hasModelService&&<PortraitGuide refresh={()=>setRevision(n=>n+1)}/>}
                <button className="theme" title={day?'切换到深色':'切换到浅色'} aria-label="切换明暗主题" aria-pressed={day}
                    onClick={()=>updateSettings({theme:day?'night':'day'})}>
                    <Icon name={day?'sun':'moon'}/>
                    <span className="rail-caption">{day?'深色主题':'浅色主题'}</span>
                </button>
                <button aria-label="设置" title="设置" aria-haspopup="dialog" onClick={()=>configure(true)}>
                    <Icon name="settings"/><span className="rail-caption">设置</span>
                </button>
            </div>
        </header>
        <input hidden type="file" multiple ref={file} accept={modelAccept} onChange={e=>{
            const selected=Array.from(e.target.files??[]);e.target.value='';selected.forEach(openFile)}}/>
        {!useDocumentTree&&<input hidden type="file" multiple ref={folder} onChange={e=>{
            const selected=Array.from(e.target.files??[]);e.target.value='';
            if(selected.length){
                const {source,files}=snapshot(selected,true);
                void scan(source,files);
            }}}/>}
        <div role="tabpanel" id="panel-0" aria-labelledby="tab-0" hidden={active!==0}>
            <Home active={!active} revision={revision} folder={chooseFolder} file={chooseFile} recent={desktop?settings.recent:[]} reopen={path=>void nativeChoose('reopen.folder',path)}
                forget={path=>updateSettings({recent:settings.recent.filter(item=>item!==path)})}/>
        </div>
        {tabs.map(tab=><div role="tabpanel" id={'panel-'+tab.id} aria-labelledby={'tab-'+tab.id} hidden={active!==tab.id} key={tab.id}>
            <Suspense fallback={<div className="missing" role="status">{active===tab.id&&<Backdrop/>}正在打开 {tab.title}…</div>}>
            {tab.type==='library'?<Library entries={tab.entries} name={tab.title} active={active===tab.id}
                reveal={entry=>void reveal(tab.source,entry)}
                pack={tab.pack} back={tab.origin && tabs.some(t=>t.id===tab.origin)?()=>setActive(tab.origin!):undefined}
                settings={settings} update={updateSettings} refresh={()=>void refresh(tab)} refreshing={tab.refreshing}
                revision={tab.revision} summary={tab.summary} open={(entry,model)=>open(entry,tab.source,model,tab)}/>:
             tab.bundle?<Viewer bundle={tab.bundle} active={active===tab.id} reportMode={reportMode} sourceName={tab.entry.label}
                reveal={()=>void reveal(tab.source,tab.entry)} vanillaLighting={settings.vanillaLighting}
                changeLighting={vanillaLighting=>updateSettings({vanillaLighting})}
                refresh={()=>void refresh(tab)} refreshing={tab.refreshing} revision={tab.revision}
                modelPath={modelPath(tab.entry.path,tab.source.grant)} presets={settings.presets}
                storeLayers={(key,custom)=>updateSettings({animationLayers:replaceCustom(settings.animationLayers,key,custom)})}
                storePose={(key,preset)=>updateSettings({posePresets:replacePosePreset(settings.posePresets,key,preset)})}
                storePreset={(key,values)=>updateSettings({presets:replacePreset(settings.presets,key,values)})}
                origin={tabs.find(t=>t.id===tab.origin)?.id} navigate={setActive}/>:
             tab.error?<div className="missing">{active===tab.id&&<Backdrop/>}<Icon name="cube"/><h2>无法打开 {tab.title}</h2>
                <p role="alert">{tab.error}</p><RefreshButton kind="model" refresh={()=>void refresh(tab)} refreshing={tab.refreshing}/>
                <button onClick={()=>close(tab.id)}>关闭标签页</button></div>:
                <div className="missing" role="status">{active===tab.id&&<Backdrop/>}正在读取 {tab.title}…</div>}
            </Suspense>
            {tab.notice&&<div role="alert" className="notice">{tab.notice}
                <button aria-label="关闭提示" onClick={()=>replace({...tab,notice:undefined})}><Icon name="close"/></button></div>}
        </div>)}
        {progress&&<div className="scan-progress" role="status"><span>{progress}</span><button onClick={cancel}>取消扫描</button></div>}
        {error&&<button className="notice" onClick={()=>setError('')}>{error} ×</button>}
        {drag&&<div className="drop">松开以打开文件夹或模型</div>}
        {configuring&&<Settings mode={activeMode} close={()=>configure(false)} apply={updateSettings}/>}
      </main>
    </WorkspacePreferences.Provider>
}
createRoot(document.getElementById('root')!).render(<FlightProvider><App/></FlightProvider>);




