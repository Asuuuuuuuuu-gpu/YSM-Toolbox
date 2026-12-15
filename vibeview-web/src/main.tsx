import {lazy,Suspense,useEffect,useRef,useState} from 'react';
import {createRoot} from 'react-dom/client';
import {Home} from './Home';
import {android,standalone} from './platform';
import {Backdrop,FlightProvider} from './Backdrop';
import {PortraitGuide} from './Portraits';
import {Icon,ToolboxMark} from './icons';
import {evict,indexAsync,readEntry,reconcile,single,type Contents,type Entry} from './library';
import {choose,defaultSettings,desktop,loadPreferences,modelPath,release,replacePreset,savePreferences,scanDesktop,type DesktopGrant,type Preferences} from './desktop';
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

async function directory(entry:FileSystemEntry,files:Map<string,File>,signal:AbortSignal){
    signal.throwIfAborted();
    if(entry.isFile){
        const f=await new Promise<File>((yes,no)=>(entry as FileSystemFileEntry).file(yes,no));
        files.set(entry.fullPath.slice(1),f);return;
    }
    const reader=(entry as FileSystemDirectoryEntry).createReader();
    for(;;){
        const entries=await new Promise<FileSystemEntry[]>((yes,no)=>reader.readEntries(yes,no));
        if(!entries.length)return;
        for(let i=0;i<entries.length;i+=12)await Promise.all(entries.slice(i,i+12).map(child=>directory(child,files,signal)));
    }
}

type Tab={id:number;title:string;grant?:DesktopGrant;origin?:number} & (
    {type:'library';entry?:Entry;entries:Entry[];summary?:string;directory?:FileSystemEntry} |
    {type:'model';entry:Entry;bundle?:Bundle;error?:string}
);

function App(){
    const [settings,setSettings]=useState<Preferences>(defaultSettings);
    const day=settings.theme==='day';
    const scanning=useRef<{controller:AbortController;origin?:number}|null>(null);
    const [progress,setProgress]=useState('');
    const refreshing=useRef<number|undefined>(undefined);
    const changed=useRef(false);
    const [tabs,setTabs]=useState<Tab[]>([]);
    const [active,setActive]=useState(0);
    const [revision,setRevision]=useState(0);
    const [drag,setDrag]=useState(false);
    const [error,setError]=useState('');
    const file=useRef<HTMLInputElement>(null),folder=useRef<HTMLInputElement>(null);
    const serial=useRef(0);
    const bar=useRef<HTMLDivElement>(null);
    useEffect(()=>{
        loadPreferences().then(value=>{if(!changed.current)setSettings(value)}).catch(()=>setError('上次设置读取失败，已使用默认界面。'));
        return ()=>scanning.current?.controller.abort();
    },[]);
    function updateSettings(patch:Partial<Preferences>){
        changed.current=true;
        setSettings(prev=>({...prev,...patch}));
    }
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
        setActive(tab.id);
        setError('');
    }
    function cancel(){
        scanning.current?.controller.abort();
        setProgress('');
        scanning.current=null;
    }
    async function scan(source:DesktopGrant|FileSystemEntry|Map<string,File>,refresh?:number){
        cancel();
        const controller=new AbortController();
        scanning.current={controller,origin:refresh};
        const signal=controller.signal;
        const grant='id' in source?source:undefined;
        const root='isDirectory' in source?source:undefined;
        setProgress('正在扫描文件夹…');
        try{
            let files:Map<string,File>,warnings=0;
            if(source instanceof Map)files=source;
            else if('isDirectory' in source){
                files=new Map();
                await directory(source,files,signal);
            }else{
                const indexed=await scanDesktop(source,signal,count=>setProgress('已扫描 '+count+' 个文件'));
                files=indexed.files;
                warnings=indexed.warnings;
            }
            signal.throwIfAborted();
            const title=grant?.name || root?.name || files.keys().next().value?.split('/')[0]||'本地目录';
            setProgress('正在整理 '+files.size+' 个文件…');
            const entries=await indexAsync(files,signal);
            signal.throwIfAborted();
            const warning=warnings?'已跳过 '+warnings+' 个无法读取的项目':'';
            const prior=tabs.find(t=>t.id===refresh && t.type==='library');
            if(prior?.type==='library' && prior.title===title){
                const delta=reconcile(prior.entries,entries);
                const next=new Set(delta.entries);
                evictUnused(prior.entries.filter(e=>!next.has(e)));
                const summary='新增 '+delta.added+' · 更新 '+delta.updated+' · 移除 '+delta.removed+(warning?' · '+warning:'');
                setTabs(all=>all.map(t=>t.id===prior.id&&t.type==='library'?{...t,entries:delta.entries,summary}:t));
                setActive(prior.id);
            }else add({id:++serial.current,type:'library',title,entries,grant,summary:warning,directory:root});
            if(grant)updateSettings({recent:[grant.path,...settings.recent.filter(p=>p!==grant.path)].slice(0,10)});
        }catch(e){
            if(!refresh)release(grant);
            if(!signal.aborted)setError(e instanceof Error?e.message:String(e));
        }finally{
            if(scanning.current?.controller===controller){scanning.current=null;setProgress('')}
        }
    }
    function open(entry:Entry,contents?:Contents,origin?:number,grant?:DesktopGrant){
        const existing=tabs.find(tab=>tab.entry===entry && (tab.type==='library'||!tab.error));
        if(existing){setActive(existing.id);return}
        const id=++serial.current;
        const info={id,entry,origin,grant:grant??tabs.find(t=>t.id===origin)?.grant};
        const resolve=(result?:Contents):Tab=>result && 'entries' in result?
            {...info,type:'library',title:entry.label,entries:result.entries}:
            {...info,type:'model',bundle:result,title:result?.name||entry.label};
        add(resolve(contents));
        if(contents)return;
        const replace=(result:Tab)=>setTabs(all=>all.map(tab=>tab.id===id?result:tab));
        readEntry(entry).then(result=>replace(resolve(result)),
            reason=>replace({...info,type:'model',title:entry.label,error:reason instanceof Error?reason.message:String(reason)}));
    }
    function evictUnused(entries:Entry[]){
        // Closing or refreshing a gallery must not cancel a pending child tab.
        const open=new Set(tabs.map(t=>t.entry));
        evict(entries.filter(entry=>!open.has(entry)));
    }
    function close(id:number){
        const index=tabs.findIndex(t=>t.id===id),tab=tabs[index];
        if(!tab)return;
        if(scanning.current?.origin===id)cancel();
        if(tab.type==='library')evictUnused(tab.entries);
        if(tab.entry)evict([tab.entry]);
        if(tab.grant&&!tabs.some(t=>t.id!==id&&t.grant===tab.grant))release(tab.grant);
        if(id===active){
            const origin=tabs.find(t=>t.id===tab.origin);
            setActive((origin||tabs[index+1]||tabs[index-1])?.id??0);
        }
        setTabs(prev=>prev.filter(t=>t.id!==id));
    }
    async function nativeChoose(type:'choose.model'|'choose.folder'|'reopen.folder',path?:string){
        try{
            const grants=await choose(type,path);
            for(const grant of grants??[]){
                if(grant.type==='choose.folder'){
                    const existing=tabs.find(t=>t.type==='library'&&!t.entry&&t.grant?.path===grant.path);
                    if(existing?.grant){
                        release(grant);
                        await scan(existing.grant,existing.id);
                    }else await scan(grant);
                }else{
                    try{
                        const {files}=await scanDesktop(grant,new AbortController().signal,()=>{});
                        const f=files.values().next().value;
                        if(!f)throw Error('无法读取所选文件');
                        open(single(f),undefined,undefined,grant);
                    }catch(e){release(grant);setError(String(e))}
                }
            }
        }catch(e){setError(e instanceof Error?e.message:String(e))}
    }
    const chooseFile=()=>desktop?void nativeChoose('choose.model'):file.current?.click();
    const chooseFolder=()=>{
        if(android){chooseFile();return}
        refreshing.current=undefined;
        if(desktop)void nativeChoose('choose.folder');
        else folder.current?.click();
    };
    function refresh(tab:Extract<Tab,{type:'library'}>){
        const source=tab.grant??tab.directory;
        if(source)void scan(source,tab.id);
        else {refreshing.current=tab.id;folder.current?.click()}
    }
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
    return <main data-theme={day?'day':'night'} data-landing={!tabs.length} onDragOver={e=>{e.preventDefault();setDrag(true)}}
        onDragLeave={e=>{if(!e.currentTarget.contains(e.relatedTarget as Node))setDrag(false)}}
        onDrop={e=>{
            e.preventDefault();setDrag(false);
            const entry=e.dataTransfer.items[0]?.webkitGetAsEntry();
            if(entry?.isDirectory){
                void scan(entry);
            }else for(const f of e.dataTransfer.files)open(single(f));
        }}>
        <header className="topbar">
            <button className="wordmark" onClick={()=>setActive(0)} aria-label="YSM工具箱首页">
                <ToolboxMark/>
            </button>
            <div className="tab-group" role="tablist" aria-label="工作标签页">
                {renderedTabs[0]}
                <div className="tabs" ref={bar}>{renderedTabs.slice(1)}</div>
            </div>
            <div className="quick-actions">
                {!android&&<button className="quick-open" aria-label={active?'选择文件夹':'快速打开文件夹'} title="选择文件夹" onClick={chooseFolder}><Icon name="folder"/></button>}
                <button className="quick-open" aria-label={active?'选择模型':'快速打开模型'} title="选择模型" onClick={chooseFile}><Icon name="cube"/></button>
                {!standalone&&<PortraitGuide refresh={()=>setRevision(n=>n+1)}/>}
                <button className="theme" title={day?'切换到深色':'切换到浅色'} aria-label="切换明暗主题" aria-pressed={day}
                    onClick={()=>updateSettings({theme:day?'night':'day'})}>
                    <Icon name={day?'sun':'moon'}/>
                </button>
            </div>
        </header>
        <input hidden type="file" multiple={!android} ref={file} accept={standalone?'.ysm,.zip,application/zip':'.ysm,.mxc,.zip'} onChange={e=>{
            const selected=Array.from(e.target.files??[]);e.target.value='';for(const f of selected)open(single(f))}}/>
        <input hidden type="file" multiple ref={folder} onChange={e=>{
            const files=new Map(Array.from(e.target.files??[],f=>[f.webkitRelativePath,f]));e.target.value='';
            if(files.size)void scan(files,refreshing.current);refreshing.current=undefined}}/>
        <div role="tabpanel" id="panel-0" aria-labelledby="tab-0" hidden={active!==0}>
            <Home active={!active} revision={revision} folder={chooseFolder} file={chooseFile} recent={desktop?settings.recent:[]} reopen={path=>void nativeChoose('reopen.folder',path)}
                forget={path=>updateSettings({recent:settings.recent.filter(item=>item!==path)})}/>
        </div>
        {tabs.map(tab=><div role="tabpanel" id={'panel-'+tab.id} aria-labelledby={'tab-'+tab.id} hidden={active!==tab.id} key={tab.id}>
            <Suspense fallback={<div className="missing" role="status">{active===tab.id&&<Backdrop/>}正在打开 {tab.title}…</div>}>
            {tab.type==='library'?<Library entries={tab.entries} name={tab.title} active={active===tab.id}
                settings={settings} update={updateSettings} refresh={tab.entry?undefined:()=>refresh(tab)} summary={tab.summary}
                open={(entry,model)=>open(entry,model,tab.id)}/>:
             tab.bundle?<Viewer bundle={tab.bundle} active={active===tab.id} sourceName={tab.entry.label}
                modelPath={modelPath(tab.entry.path,tab.grant)} presets={settings.presets}
                storePreset={(key,values)=>updateSettings({presets:replacePreset(settings.presets,key,values)})}
                origin={tabs.find(t=>t.id===tab.origin)?.id} navigate={setActive}/>:
             tab.error?<div className="missing">{active===tab.id&&<Backdrop/>}<Icon name="cube"/><h2>无法打开 {tab.title}</h2>
                <p role="alert">{tab.error}</p><button onClick={()=>close(tab.id)}>关闭标签页</button></div>:
                <div className="missing" role="status">{active===tab.id&&<Backdrop/>}正在读取 {tab.title}…</div>}
            </Suspense>
        </div>)}
        {progress&&<div className="scan-progress" role="status"><span>{progress}</span><button onClick={cancel}>取消扫描</button></div>}
        {error&&<button className="notice" onClick={()=>setError('')}>{error} ×</button>}
        {drag&&<div className="drop">松开以打开文件夹或模型</div>}
    </main>
}
createRoot(document.getElementById('root')!).render(<FlightProvider><App/></FlightProvider>);




