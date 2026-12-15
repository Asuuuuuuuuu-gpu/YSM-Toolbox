import {isLegacyMain,isManifest,MiB,parent} from './archive.ts';
import type {Bundle,Target} from './types';

const readers=()=>import('./raw.ts');

export const pageSize=10;
export const pageSizes=[4,8,pageSize,12,16,24];
export const orders={path:'名称升序',reverse:'名称降序',newest:'最近修改',size:'文件大小',kind:'文件类型'};
export type Order=keyof typeof orders;
export type Contents=Bundle|{entries:Entry[]};
export interface Entry {
    path:string;
    label:string;
    kind:'目录'|'旧版目录'|'ZIP'|'YSM'|'MXC';
    load:(signal?:AbortSignal)=>Promise<Contents>;
    stamp:string;
    modified:number;
    bytes:number;
}

export function single(file:File,path=file.name):Entry {
    const kind=/\.zip$/i.test(path)?'ZIP':/\.mxc$/i.test(path)?'MXC':'YSM';
    return {path,label:file.name,kind,stamp:file.size+'-'+file.lastModified,modified:file.lastModified,bytes:file.size,
        load:async signal=>kind==='ZIP'?readArchive(file,path,signal):(await readers()).openFile(file,signal)};
}

// Keep directory scans cheap. Only read the ZIP when its card is visible or opened.
// Multiple models share a nested gallery. A nested ZIP is never recursively expanded.
async function readArchive(file:File,path:string,signal?:AbortSignal):Promise<Contents>{
    const entries=await archiveEntries(file,path,signal);
    if(!entries.length)throw Error('ZIP 内未找到源模型、.ysm 或 .mxc');
    if(entries.length===1)return entries[0].load(signal);
    return {entries};
}

export async function archiveEntries(file:File,path:string,signal?:AbortSignal){
    const files=await (await readers()).archiveFiles(file,signal);
    const items=indexFolder(files,file.name.slice(0,-4));
    return items.map(item=>({...item,path:item.path?path+'/'+item.path:path}));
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
function* indexSteps(files:Map<string,File>,archiveName?:string){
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
        if(/\.(ysm|mxc|zip)$/i.test(path)){
            if(archiveName===undefined || !/\.zip$/i.test(path))entries.push(single(file,path));
            continue;
        }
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
        entries.push({path,bytes,modified,stamp:group.size+'-'+bytes+'-'+modified+'-'+hash,label:path.split('/').pop()||archiveName||'模型',kind:legacy.has(prefix)?'旧版目录':'目录',
            load:async signal=>(await readers()).readFiles(group,archiveName,signal)});
    }
    const order=new Intl.Collator('zh-CN',{numeric:true});
    return entries.sort((a,b)=>order.compare(a.path,b.path));
}

export function indexFolder(files:Map<string,File>,archiveName?:string){
    const steps=indexSteps(files,archiveName);
    for(;;){const step=steps.next();if(step.done)return step.value}
}
export async function indexAsync(files:Map<string,File>,signal:AbortSignal){
    const steps=indexSteps(files);
    for(;;){
        signal.throwIfAborted();
        const step=steps.next();
        if(step.done)return step.value;
        await new Promise<void>(resolve=>setTimeout(resolve,0));
    }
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
export function pageOf(entries:Entry[],query:string,requested:number,size=pageSize,order:Order='path'){
    const needle=query.trim().toLowerCase();
    const matches=needle?entries.filter(e=>e.path.toLowerCase().includes(needle)):entries.slice();
    if(order==='reverse')matches.reverse();
    if(order==='newest')matches.sort((a,b)=>b.modified-a.modified);
    if(order==='size')matches.sort((a,b)=>b.bytes-a.bytes);
    if(order==='kind')matches.sort((a,b)=>a.kind.localeCompare(b.kind,'zh-CN'));
    const perPage=Number.isInteger(size)&&size>0?size:pageSize;
    const pages=Math.max(1,Math.ceil(matches.length/perPage));
    const page=Math.max(1,Math.min(pages,requested));
    return {page,pages,total:matches.length,items:matches.slice((page-1)*perPage,page*perPage)};
}

export function previewKey(target:Target,action:string,base=false) {
    const animations=target.animations;
    // The manifest names an animation, not necessarily the "main" file.
    const resolve=(name:string)=>[name,'main/'+name,'extra/'+name].find(k=>Object.hasOwn(animations,k))
        ??Object.keys(animations).find(key=>key.slice(key.indexOf('/')+1)===name);
    const name=typeof action==='string'?action.trim():'';
    return (name && resolve(name)) || (base && resolve('idle')) || '';
}

const running=new Map<Entry,{task:Promise<Contents>;controller:AbortController}>();
const recent=new Map<Entry,Contents>();
// FIFO: the next card uses whichever slot frees up first. A gallery job can
// await a model read, so gallery rendering and shared decoding use separate queues.
export function workQueue(){
    let slots=2;
    const waiting:Array<()=>void>=[];
    return async function run<T>(job:()=>Promise<T>,current?:()=>boolean){
        const queued=!slots;
        if(queued)await new Promise<void>(resume=>waiting.push(resume));
        else slots--;
        try{
            if(queued && current && !current())throw new DOMException('已取消读取','AbortError');
            return await job();
        }finally{
            const next=waiting.shift();
            if(next)next();
            else slots++;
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
export function readEntry(entry:Entry):Promise<Contents>{
    const pending=running.get(entry);
    if(pending)return pending.task;
    const cached=recent.get(entry);
    if(cached){recent.delete(entry);recent.set(entry,cached);return Promise.resolve(cached)}
    const controller=new AbortController();
    const current=()=>!controller.signal.aborted;
    const task=decode(()=>entry.load(controller.signal),current).then(bundle=>{
        if(!('entries' in bundle) && !bundle.targets?.length)throw Error('模型没有可显示的目标');
        // Closing or rescanning while a decode is in flight invalidates it.
        // Never cache late results or erase a newer request for the same entry.
        if(current())cacheBundle(entry,bundle);
        return bundle;
    }).finally(()=>{if(current())running.delete(entry)});
    running.set(entry,{task,controller});
    return task;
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
