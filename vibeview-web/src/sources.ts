import {scanGrant,type FileGrant} from './nativeFile.ts';
import {useDocumentTree,modelAccept} from './platform.ts';
import {refreshLibrary,evict,indexAsync,readEntry,type Entry} from './library.ts';
import {modelTitle} from './modelLabel.ts';

type Files=Map<string,File>;
type Handle=FileSystemFileHandle|FileSystemDirectoryHandle;
export interface Source {
    name:string;
    folder:boolean;
    grant?:FileGrant;
    handle?:Handle;
    drop?:FileSystemEntry;
}
export const fromGrant=(grant:FileGrant):Source=>({name:grant.name,folder:grant.type==='choose.folder',grant});
export const fromDrop=(drop:FileSystemEntry):Source=>({name:drop.name,folder:drop.isDirectory,drop});
export const fromHandle=(handle:Handle):Source=>({name:handle.name,folder:handle.kind==='directory',handle});

// Handles live only as long as the tabs. No paths or handles are persisted in the browser.
export function pickHandles(folder:boolean,startIn?:Handle){
    const picker=window as Window & {
        showOpenFilePicker?:(options:object)=>Promise<FileSystemFileHandle[]>;
        showDirectoryPicker?:()=>Promise<FileSystemDirectoryHandle>;
    };
    if(useDocumentTree)return;
    if(folder)return picker.showDirectoryPicker?.().then(handle=>[handle]);
    return picker.showOpenFilePicker?.({multiple:true,...(startIn?{startIn}:{}),types:[{
        description:'YSM 模型或模型包',accept:{'application/octet-stream':['.ysm','.mxc'],
            'application/zip':['.zip'],'application/x-7z-compressed':['.7z']}
    }]});
}

export function snapshot(files:File[],folder:boolean){
    const map=new Map(files.map(file=>[folder?file.webkitRelativePath:file.name,file]));
    const name=map.keys().next().value?.split('/')[0];
    if(!name)throw Error('未能读取所选文件或目录');
    return {source:{name,folder},files:map};
}

// A plain FileList is an immutable snapshot. Re-select explicitly instead of
// pretending that reading the same File object refreshed the model.
function reselect(source:Source,signal:AbortSignal){
    const input=document.createElement('input');
    const cancel=()=>input.dispatchEvent(new Event('cancel'));
    return new Promise<Files>((resolve,reject)=>{
        input.hidden=true;
        input.type='file';
        if(source.folder)input.webkitdirectory=true;
        else input.accept=modelAccept;
        input.oncancel=()=>reject(new DOMException('已取消','AbortError'));
        signal.addEventListener('abort',cancel,{once:true});
        input.onchange=()=>{
            const files=Array.from(input.files??[]);
            if(!files.length)return cancel();
            try{
                const choice=snapshot(files,source.folder);
                if(choice.source.name!==source.name)throw Error('请选择原来的'+(source.folder?'文件夹':'文件')+'「'+source.name+'」');
                resolve(choice.files);
            }catch(error){reject(error)}
        };
        document.body.append(input);
        input.click();
    }).finally(()=>{
        signal.removeEventListener('abort',cancel);
        input.remove();
    });
}

async function readDrop(entry:FileSystemEntry,files:Files,signal:AbortSignal,scope?:string){
    signal.throwIfAborted();
    const path=entry.fullPath.slice(1);
    if(scope && scope!==path && !scope.startsWith(path+'/') && !path.startsWith(scope+'/'))return;
    if(entry.isFile){
        const file=await new Promise<File>((yes,no)=>(entry as FileSystemFileEntry).file(yes,no));
        files.set(path,file);
        return;
    }
    const reader=(entry as FileSystemDirectoryEntry).createReader();
    for(;;){
        const entries=await new Promise<FileSystemEntry[]>((yes,no)=>reader.readEntries(yes,no));
        if(!entries.length)return;
        for(let i=0;i<entries.length;i+=12)await Promise.all(entries.slice(i,i+12).map(child=>readDrop(child,files,signal,scope)));
    }
}

async function readHandle(handle:Handle,path:string,files:Files,signal:AbortSignal,scope?:string){
    signal.throwIfAborted();
    if(handle.kind==='file'){
        files.set(path,await handle.getFile());
        return;
    }
    const dir=handle as FileSystemDirectoryHandle & {values():AsyncIterable<Handle>};
    for await(const child of dir.values()){
        signal.throwIfAborted();
        if(child.name==='.git' || child.name==='node_modules')continue;
        const next=path+'/'+child.name;
        if(scope && scope!==next && !scope.startsWith(next+'/') && !next.startsWith(scope+'/'))continue;
        await readHandle(child,next,files,signal,scope);
    }
}

export async function scanSource(source:Source,signal:AbortSignal,progress:(count:number)=>void,scope?:string){
    signal.throwIfAborted();
    if(source.grant){
        const relative=source.folder && scope?.startsWith(source.name+'/')?scope.slice(source.name.length+1):undefined;
        return scanGrant(source.grant,signal,progress,relative);
    }
    const files:Files=new Map();
    if(source.handle)await readHandle(source.handle,source.name,files,signal,scope);
    else if(source.drop)await readDrop(source.drop,files,signal,scope);
    else return {files:await reselect(source,signal),warnings:0};
    return {files,warnings:0};
}

// A tab opened from a multi-model ZIP keeps its original member path even
// after the parent gallery closes or the ZIP shrinks to a single model.
export async function refreshedEntries(files:Files,archive:string|undefined,signal:AbortSignal){
    signal.throwIfAborted();
    if(!archive)return indexAsync(files,signal);
    return (await refreshLibrary(files,archive,signal)).entries;
}
export async function refreshedModel(entries:Entry[],path:string,signal:AbortSignal){
    signal.throwIfAborted();
    const entry=entries.find(item=>item.path===path);
    if(!entry)throw Error('未找到原模型，请检查文件名、目录和清单');
    // Refresh owns its freshly scanned entry. Do not abort a gallery card
    // or another viewer looking at the previous version of the same path.
    const cancel=()=>evict([entry]);
    signal.addEventListener('abort',cancel,{once:true});
    try{
        const result=await readEntry(entry);
        signal.throwIfAborted();
        if('entries' in result)throw Error('压缩包已包含多个模型，请重新打开查看列表');
        return {entry,bundle:result,title:modelTitle(result.name,entry.label)};
    }finally{signal.removeEventListener('abort',cancel)}
}
