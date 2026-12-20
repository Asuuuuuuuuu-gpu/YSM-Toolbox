import {isLegacyMain,isManifest,MiB,parent} from './archive.ts';
import {packJson,packPng,readPack,type ModelPack} from './modelPack.ts';
import type {Bundle} from './types';
export {previewKey} from './modelDefaults.ts';

const readers=()=>import('./raw.ts');
const sort=new Intl.Collator('zh-CN',{numeric:true});
const byPath=(a:Entry,b:Entry)=>Number(!!b.children)-Number(!!a.children)||sort.compare(a.path,b.path);
const basename=(path:string)=>path.split('/').pop()!;
const archiveFile=/\.(zip|7z)$/i;

export const pageSize=10;
export const pageSizes=[4,8,pageSize,12,16,24];
export const orders={path:'名称升序',reverse:'名称降序',newest:'最近修改',size:'文件大小',kind:'文件类型'};
export type Order=keyof typeof orders;
export interface Collection {entries:Entry[];pack?:ModelPack}
export type Contents=Bundle|Collection;
export interface Entry {
    path:string;
    label:string;
    kind:'目录'|'旧版目录'|'ZIP'|'7Z'|'YSM'|'MXC'|'文件夹'|'模型包';
    load:(signal?:AbortSignal)=>Promise<Contents>;
    stamp:string;
    modified:number;
    bytes:number;
    // The outer file is the only physical path to rescan for an archive member.
    container?:string;
    file?:File;
    members?:Map<string,File>;
    children?:Entry[];
}

export function single(file:File,path=file.name,container?:string,depth=0):Entry {
    const kind=/\.zip$/i.test(path)?'ZIP':/\.7z$/i.test(path)?'7Z':/\.mxc$/i.test(path)?'MXC':'YSM';
    return {path,file,container,label:file.name,kind,stamp:file.size+'-'+file.lastModified,modified:file.lastModified,bytes:file.size,
        load:async signal=>{
            if(!archiveFile.test(path))return (await readers()).openFile(file,signal);
            const result=await archiveCollection(file,path,signal,container,depth);
            if(!result.pack && !result.entries.length)throw Error(kind+' 内未找到源模型、.ysm 或 .mxc');
            if(!result.pack && result.entries.length===1 && !result.entries[0].children)return result.entries[0].load(signal);
            return result;
        }};
}

// A distribution archive may contain one enclosing directory. An unmarked
// collection still opens as a gallery, without claiming a pack manifest.
async function archiveCollection(file:File,path:string,signal?:AbortSignal,container?:string,depth=0):Promise<Collection>{
    const files=await (await readers()).archiveFiles(file,signal);
    const name=file.name.replace(archiveFile,'');
    const markers=packMarkers(files);
    const wrapper=[...markers.keys()].sort((a,b)=>a.length-b.length)[0];
    const pack=wrapper!==undefined && (!wrapper || [...files.keys()].every(key=>
        key.startsWith(wrapper+'/') || key.startsWith('__MACOSX/') || !key.includes('/') && !/\.(zip|7z|ysm|mxc|json)$/i.test(key)));
    const root=pack && wrapper?path+'/'+wrapper:path;
    // Index archives lazily. A distribution can also contain an existing
    // pack, but never follow arbitrary chains of compressed files.
    const indexed=await indexAsync(files,signal,name,depth===0 || depth===1 && pack);
    const items:Entry[]=[];
    for(const item of indexed){
        // In plain multi-model ZIPs, ignore placeholders called *.zip or
        // *.7z. In a declared pack keep even damaged items for diagnostics.
        if(!pack && item.file && archiveFile.test(item.path)){
            signal?.throwIfAborted();
            const head=new Uint8Array(await item.file.slice(0,6).arrayBuffer());
            const magic=item.kind==='ZIP'?[80,75,3,4]:[55,122,188,175,39,28];
            if(!magic.every((value,i)=>value===head[i]))continue;
        }
        items.push(item);
    }
    if(!pack && items.length===1 && archiveFile.test(items[0].path) && items[0].file)return {entries:[]};
    const physical=container??path;
    const entries=items.map(item=>{
        const key=item.path?path+'/'+item.path:path;
        return item.file?single(item.file,key,physical,depth+1):{...item,path:key,container:physical};
    });
    if(!pack && entries.length<2)return {entries};
    const metadata=new Map([...markers].map(([dir,files])=>[dir?path+'/'+dir:path,files]));
    return folderCollection(entries,metadata,root,wrapper?basename(wrapper):name,signal,physical);
}

function nearest(path:string,roots:Map<string,Map<string,File>>){
    let prefix=parent(path);
    for(;;){
        if(roots.has(prefix))return prefix;
        if(!prefix)return undefined;
        prefix=parent(prefix.slice(0,-1));
    }
}

/** Index paths once. Each model owns its own source tree, never its siblings or child packages. */
function* indexSteps(files:Map<string,File>,archiveName?:string,nested=false){
    let count=0;
    const roots=new Map<string,Map<string,File>>();
    const legacy=new Set<string>();
    const entries:Entry[]=[];
    for(const path of files.keys()){
        if(++count%1024===0)yield count;
        if(isManifest(path))roots.set(parent(path),new Map());
    }
    for(const path of files.keys()){
        if(++count%1024===0)yield count;
        if(!isLegacyMain(path,files))continue;
        const prefix=parent(path);
        if(roots.has(prefix))continue;
        // A manifest's models/main.json and models/arm.json are normally just geometry.
        if(nearest(path,roots)!==undefined && !files.has(prefix+'info.json'))continue;
        legacy.add(prefix);
    }
    for(const path of legacy)roots.set(path,new Map());
    for(const [path,file] of files){
        if(++count%1024===0)yield count;
        if(/\.(ysm|mxc|zip|7z)$/i.test(path)){
            if(!archiveFile.test(path) || (archiveName===undefined || nested) && nearest(path,roots)===undefined)
                entries.push(single(file,path));
            continue;
        }
        if(isPackFile(path))continue;
        const owner=nearest(path,roots);
        if(owner!==undefined)roots.get(owner)!.set(path,file);
    }
    for(const [prefix,group] of roots){
        const path=prefix.slice(0,-1);
        if(++count%1024===0)yield count;
        let bytes=0,modified=0,hash=2166136261;
        for(const key of [...group.keys()].sort()){
            if(++count%1024===0)yield count;
            const file=group.get(key)!;
            bytes+=file.size;
            modified=Math.max(modified,file.lastModified);
            const stamp=key+' '+file.size+' '+file.lastModified;
            for(let i=0;i<stamp.length;i++)hash=Math.imul(hash^stamp.charCodeAt(i),16777619)>>>0;
        }
        const members=new Map([...group].map(([key,file])=>[key.slice(prefix.length),file]));
        const label=basename(path)||archiveName||'模型';
        entries.push({path,members,bytes,modified,stamp:group.size+'-'+bytes+'-'+modified+'-'+hash,label,kind:legacy.has(prefix)?'旧版目录':'目录',
            load:async signal=>(await readers()).readFiles(members,label,signal)});
    }
    return entries.sort(byPath);
}

export function indexFolder(files:Map<string,File>,archiveName?:string){
    const steps=indexSteps(files,archiveName);
    for(;;){const step=steps.next();if(step.done)return step.value}
}
export async function indexAsync(files:Map<string,File>,signal?:AbortSignal,archiveName?:string,nested=false){
    const steps=indexSteps(files,archiveName,nested);
    for(;;){
        signal?.throwIfAborted();
        const step=steps.next();
        if(step.done)return step.value;
        await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
}
const isPackFile=(path:string)=>/(^|\/)ysm-pack\.(json|png)$/i.test(path);
function packMarkers(files:Map<string,File>){
    const markers=new Map<string,Map<string,File>>();
    for(const [path,file] of files){
        if(!isPackFile(path))continue;
        const folder=parent(path).slice(0,-1);
        const group=markers.get(folder)??new Map<string,File>();
        group.set(basename(path).toLowerCase(),file);
        markers.set(folder,group);
    }
    return markers;
}

// Build from leaves upwards so even a one-model subdirectory stays navigable.
// A source directory itself is already a leaf, not an extra folder level.
async function folderCollection(items:Entry[],markers:ReturnType<typeof packMarkers>,root:string,
    fallback:string,signal?:AbortSignal,container?:string):Promise<Collection>{
    const folders=new Map<string,Entry[]>([[root,[]]]);
    const allModels=new Set(items.filter(e=>e.members).map(e=>e.path));
    function directory(path:string){
        if(!path.startsWith(root+'/'))return root;
        let current=path;
        while(!folders.has(current)){
            folders.set(current,[]);
            current=parent(current).slice(0,-1);
        }
        return path;
    }
    function insideSource(path:string){
        let owner=parent(path).slice(0,-1);
        while(owner && owner.length>=root.length){
            if(allModels.has(owner))return true;
            owner=parent(owner).slice(0,-1);
        }
        return false;
    }
    for(const item of items)if(!insideSource(item.path))
        folders.get(directory(parent(item.path).slice(0,-1)))!.push(item);
    for(const path of markers.keys())if(!allModels.has(path) && !insideSource(path))directory(path);
    for(const path of [...folders.keys()].sort((a,b)=>b.length-a.length)){
        const children=folders.get(path)!.sort(byPath);
        if(path===root)continue;
        const members=markers.get(path)??new Map<string,File>(),label=basename(path);
        let bytes=0,modified=0,hash=2166136261;
        function include(key:string,size:number,mtime:number){
            for(let i=0;i<key.length;i++)hash=Math.imul(hash^key.charCodeAt(i),16777619)>>>0;
            bytes+=size;
            modified=Math.max(modified,mtime);
        }
        for(const item of children)include(item.path+' '+item.stamp,item.bytes,item.modified);
        for(const key of [packJson,packPng]){
            const file=members.get(key);
            if(file)include(key+' '+file.size+' '+file.lastModified,file.size,file.lastModified);
        }
        const entry:Entry={path,label,children,members,container,bytes,modified,stamp:hash+'-'+bytes+'-'+modified,
            kind:members.size?'模型包':'文件夹',
            load:async signal=>({entries:children,pack:await readPack(members,label,signal)})};
        folders.get(parent(path).slice(0,-1))!.push(entry);
    }
    const files=markers.get(root);
    return {entries:folders.get(root)!,pack:files?await readPack(files,fallback,signal):undefined};
}

export async function scanLibrary(files:Map<string,File>,root:string,signal:AbortSignal){
    return folderCollection(await indexAsync(files,signal),packMarkers(files),root,basename(root),signal);
}

// Navigate by full logical path. This also works when the parent tab was
// closed, or a refreshed archive now contains only one model.
export async function refreshLibrary(files:Map<string,File>,path:string,signal:AbortSignal):Promise<Collection>{
    signal.throwIfAborted();
    let physical=path;
    while(physical && !files.has(physical))physical=parent(physical).slice(0,-1);
    if(!physical){
        if(![...files.keys()].some(key=>key.startsWith(path+'/')) && archiveFile.test(path))
            throw Error('找不到原压缩包 · '+path);
        return scanLibrary(new Map([...files].filter(([key])=>key.startsWith(path+'/'))),path,signal);
    }
    let result=await archiveCollection(files.get(physical)!,physical,signal);
    let current=physical,depth=0;
    while(current!==path){
        const child=result.entries.find(e=>path===e.path || path.startsWith(e.path+'/'));
        if(!child || child.path===current)throw Error('找不到原模型包 · '+path);
        current=child.path;
        if(child.file && archiveFile.test(current))result=await archiveCollection(child.file,current,signal,physical,++depth);
        else if(child.children)result=await child.load(signal) as Collection;
        else throw Error('找不到原模型包 · '+path);
    }
    return result;
}

export function reconcile(previous:Entry[],next:Entry[]){
    const prior=new Map(previous.map(e=>[e.path,e]));
    let added=0,updated=0;
    const entries=next.map(entry=>{
        const old=prior.get(entry.path);
        if(!old){added++;return entry}
        prior.delete(entry.path);
        if(old.stamp===entry.stamp && old.kind===entry.kind)return old;
        updated++;
        return entry;
    });
    return {entries,added,updated,removed:prior.size};
}
const displayed=new WeakMap<Entry,string>();
export function matchesEntry(entry:Entry,query:string){
    const needle=query.trim().toLowerCase();
    return !needle || entry.path.toLowerCase().includes(needle) || !!displayed.get(entry)?.includes(needle);
}
export function pageOf(entries:Entry[],query:string,requested:number,size=pageSize,order:Order='path'){
    const needle=query.trim().toLowerCase();
    const matches=needle?entries.filter(e=>matchesEntry(e,needle)):entries.slice();
    if(order==='reverse')matches.reverse();
    if(order==='newest')matches.sort((a,b)=>b.modified-a.modified);
    if(order==='size')matches.sort((a,b)=>b.bytes-a.bytes);
    if(order==='kind')matches.sort((a,b)=>a.kind.localeCompare(b.kind,'zh-CN'));
    const perPage=Number.isInteger(size)&&size>0?size:pageSize;
    const pages=Math.max(1,Math.ceil(matches.length/perPage));
    const page=Math.max(1,Math.min(pages,requested));
    return {page,pages,total:matches.length,items:matches.slice((page-1)*perPage,page*perPage)};
}

interface PendingRead {task:Promise<Contents>;controller:AbortController;users:number}
const running=new Map<Entry,PendingRead>();
const recent=new Map<Entry,Contents>();
// Keep decoding and display preparation in separate FIFO queues. An item
// that leaves the page while waiting must not hold its model or take a slot.
export function workQueue(parallelism=2){
    if(!Number.isInteger(parallelism)||parallelism<1)throw Error('任务并发数须为正整数');
    let slots=parallelism;
    const waiting:Array<()=>void>=[];
    return async function run<T>(job:()=>Promise<T>,signal?:AbortSignal){
        signal?.throwIfAborted();
        if(!slots)await new Promise<void>((resolve,reject)=>{
            const start=()=>{signal?.removeEventListener('abort',cancel);resolve()};
            const cancel=()=>{
                const index=waiting.indexOf(start);
                if(index!==-1)waiting.splice(index,1);
                reject(signal?.reason);
            };
            waiting.push(start);
            signal?.addEventListener('abort',cancel,{once:true});
        });
        else slots--;
        // File and texture providers may complete after cancellation. Pass
        // the slot on immediately and never release it a second time.
        let released=false;
        const release=()=>{
            if(released)return;
            released=true;
            const next=waiting.shift();
            if(next)next();
            else slots++;
        };
        try{
            signal?.throwIfAborted();
            signal?.addEventListener('abort',release,{once:true});
            return await job();
        }finally{
            signal?.removeEventListener('abort',release);
            release();
        }
    };
}
const decode=workQueue();
export function evict(entries?:Iterable<Entry>){
    if(!entries)recent.clear();
    for(const entry of entries??running.keys()){
        recent.delete(entry);
        const request=running.get(entry);
        running.delete(entry);
        request?.controller.abort();
    }
}
function startRead(entry:Entry):PendingRead{
    const controller=new AbortController();
    const current=()=>!controller.signal.aborted;
    const task=decode(()=>entry.load(controller.signal),controller.signal).then(bundle=>{
        if(!('entries' in bundle) && !bundle.targets?.length)throw Error('模型没有可显示的目标');
        // Closing or rescanning while a decode is in flight invalidates it.
        // Never cache late results or erase a newer request for the same entry.
        if(current()){
            const title='entries' in bundle?bundle.pack?.name:bundle.catalog?.displayName||bundle.name;
            if(title)displayed.set(entry,title.toLowerCase());
            cacheBundle(entry,bundle);
        }
        return bundle;
    }).finally(()=>{if(current())running.delete(entry)});
    const request={task,controller,users:0};
    running.set(entry,request);
    return request;
}
// An unscoped request (for example, opening a detail tab) owns the read
// until completion or explicit eviction. Keep readEntry usable as a map callback.
export function readEntry(entry:Entry){return readFor(entry)}
export function readFor(entry:Entry,signal?:AbortSignal):Promise<Contents>{
    if(signal?.aborted)return Promise.reject(signal.reason);
    const cached=recent.get(entry);
    if(cached){recent.delete(entry);recent.set(entry,cached);return Promise.resolve(cached)}
    const request=running.get(entry)??startRead(entry);
    request.users++;
    if(!signal)return request.task;
    return new Promise<Contents>((resolve,reject)=>{
        const cancel=()=>{
            if(--request.users===0 && running.get(entry)===request){
                running.delete(entry);
                request.controller.abort();
            }
            reject(signal.reason);
        };
        signal.addEventListener('abort',cancel,{once:true});
        request.task.then(resolve,reject).finally(()=>signal.removeEventListener('abort',cancel));
    });
}
function cacheBundle(entry:Entry,bundle:Contents){
    recent.set(entry,bundle);
    let used=0;
    for(const [key,item] of [...recent].reverse()){
        const content='entries' in item?item.entries.reduce((n,e)=>n+e.bytes,0)
            :item.expandedBytes??Array.from(item.source?.files.values()??[]).reduce((n,file)=>n+file.size,0);
        const size=Math.max(key.bytes||0,content);
        if(used+size>64*MiB)recent.delete(key);
        else used+=size;
    }
    while(recent.size>pageSize)recent.delete(recent.keys().next().value!);
}
