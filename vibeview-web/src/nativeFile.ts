import {hasModelService,useDocumentTree} from './platform.ts';

export interface FileGrant {id:string;type:'choose.model'|'choose.folder'|'choose.output';path:string;name:string}

// Both hosts serve metadata and file bytes on the origin of the viewer.
// WebView intercepts GETs locally. The Windows service accepts POST only.
function request(action:'read'|'scan',headers:Record<string,string>,signal?:AbortSignal){
    if(hasModelService)return fetch('/api/desktop/'+action,{method:'POST',headers,signal});
    if(useDocumentTree)return fetch('/_device/'+action,{headers,signal,cache:'no-store'});
    throw Error('当前环境没有本机目录接口');
}

// A folder scan transfers metadata. Content is only read when opening a
// model, building its card, or exporting a selected source.
export class DiskFile extends File {
    private grant:FileGrant;
    private path:string;
    private byteCount:number;
    constructor(grant:FileGrant,path:string,size:number,lastModified:number){
        super([],path.split('/').at(-1)!,{lastModified,type:/\.png$/i.test(path)?'image/png':/\.ogg$/i.test(path)?'audio/ogg':''});
        this.grant=grant;
        this.path=path;
        this.byteCount=size;
    }
    override get size(){return this.byteCount}
    async fetchBytes(signal?:AbortSignal){
        const response=await request('read',{
            'X-YSM-Grant':this.grant.id,'X-YSM-Path':encodeURIComponent(this.path),
            'X-YSM-Stamp':this.byteCount+'-'+this.lastModified
        },signal);
        if(!response.ok)throw Error((await response.text()).slice(0,320)||'读取本机文件失败');
        const buffer=await response.arrayBuffer();
        if(buffer.byteLength!==this.byteCount)throw Error('文件已变化，请刷新模型或列表 · '+this.name);
        return buffer;
    }
    override arrayBuffer(){return this.fetchBytes()}
    override async text(){return new TextDecoder().decode(await this.fetchBytes())}
}
export async function materialize<T extends Blob>(file:T,signal?:AbortSignal):Promise<T|File>{
    if(!(file instanceof DiskFile))return file;
    return new File([await file.fetchBytes(signal)],file.name,{type:file.type,lastModified:file.lastModified});
}

export async function scanGrant(grant:FileGrant,signal:AbortSignal,progress:(count:number)=>void,relative?:string){
    const headers:Record<string,string>={'X-YSM-Grant':grant.id};
    if(relative)headers['X-YSM-Path']=encodeURIComponent(relative);
    const response=await request('scan',headers,signal);
    if(!response.ok || !response.body)throw Error((await response.text()).slice(0,320)||'无法列出目录');
    const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();
    const files=new Map<string,File>();
    let warnings=0,tail='',last=0;
    const collect=(line:string)=>{
        if(!line.trim())return;
        const item=JSON.parse(line);
        if(!Array.isArray(item)){warnings++;return}
        const [path,size,mtime]=item;
        const key=grant.type==='choose.folder'?grant.name+'/'+path:path;
        files.set(key,new DiskFile(grant,path,size,mtime));
    };
    try{
        for(;;){
            signal.throwIfAborted();
            const chunk=await reader.read();
            if(chunk.done)break;
            const lines=(tail+chunk.value).split('\n');
            tail=lines.pop()!;
            lines.forEach(collect);
            if(performance.now()-last>60){
                progress(files.size);
                last=performance.now();
                await new Promise<void>(resolve=>setTimeout(resolve,0));
            }
        }
        collect(tail);
        signal.throwIfAborted();
        return {files,warnings};
    }finally{await reader.cancel().catch(()=>{});reader.releaseLock()}
}
