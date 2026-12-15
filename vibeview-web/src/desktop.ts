import {pageSize as defaultPageSize,pageSizes,orders,type Order} from './library.ts';
import {hasModelService} from './platform.ts';

export interface DesktopGrant {id:string;type:'choose.model'|'choose.folder'|'choose.output';path:string;name:string}
interface WebView {
    postMessage(data:{id:string;type:string;data:object}):void;
    addEventListener(name:'message',handler:(event:MessageEvent)=>void):void;
}
const bridge=hasModelService?(globalThis as typeof globalThis & {chrome?:{webview?:WebView}}).chrome?.webview:undefined;
export const desktop=hasModelService && !!bridge;
let seq=0;
const callbacks=new Map<string,{success:(data:any)=>void;reject:(e:Error)=>void}>();
bridge?.addEventListener('message',e=>{
    const response=e.data;
    if(typeof response?.id!=='string')return;
    const callback=callbacks.get(response.id);
    if(!callback)return;
    callbacks.delete(response.id);
    if(response.ok)callback.success(response.data);
    else callback.reject(Error(response.error||'桌面操作未完成'));
});
export function invoke<T>(type:string,data:object={}):Promise<T>{
    return new Promise<T>((success,reject)=>{
        if(!bridge)return reject(Error('当前环境没有桌面宿主'));
        const id='app-'+(++seq);
        callbacks.set(id,{success,reject});
        try{bridge.postMessage({id,type,data})}
        catch(e){callbacks.delete(id);reject(e)}
    });
}
export function choose(type:DesktopGrant['type']|'reopen.folder',path?:string){
    return invoke<DesktopGrant[]|null>(type,path?{path}:{});
}
export function release(grant?:DesktopGrant){
    if(hasModelService && grant)void fetch('/api/desktop/release',{method:'POST',headers:{'X-YSM-Grant':grant.id}}).catch(()=>{});
}
export interface Preferences {
    theme:'day'|'night';pageSize:number;order:Order;recent:string[];
    presets:Record<string,Record<string,number>>;
}
export const defaultSettings:Preferences={theme:'day',pageSize:defaultPageSize,order:'path',recent:[],presets:{}};
export function preferences(raw:(Partial<Preferences>&{libraryLayout?:number})|undefined):Preferences{
    const recent=Array.isArray(raw?.recent)?raw.recent.filter(s=>typeof s==='string').slice(0,10):[];
    const presets:Preferences['presets']=Object.create(null);
    for(const [key,values] of Object.entries(raw?.presets??{}).slice(0,80)){
        presets[key]=Object.fromEntries(Object.entries(values??{}).filter(([name,v])=>/^(v|roaming)\.[a-z_0-9]+$/.test(name) && Number.isFinite(v)).slice(0,300));
    }
    // Earlier releases saved the old default even when only the theme changed.
    const saved=raw?.pageSize;
    const legacyDefault=saved===8 && !raw?.libraryLayout;
    const pageSize=saved!==undefined && pageSizes.includes(saved) && !legacyDefault?saved:defaultPageSize;
    return {theme:raw?.theme==='night'?'night':'day',pageSize,
        order:typeof raw?.order==='string'&&Object.hasOwn(orders,raw.order)?raw.order:'path',recent,presets};
}
export function modelPath(path:string,grant?:DesktopGrant){
    if(!grant)return 'web/'+path;
    const full=path.includes('/')?grant.path+'/'+path.slice(path.indexOf('/')+1):grant.path;
    return 'desktop/'+full.replaceAll('\\','/').toLowerCase();
}
export function replacePreset(presets:Preferences['presets'],key:string,values?:Record<string,number>){
    const others=Object.entries(presets).filter(([k])=>k!==key);
    if(!values)return Object.fromEntries(others);
    return Object.fromEntries([[key,values],...others.slice(0,79)]);
}
export async function loadPreferences(){
    if(desktop)return preferences(await invoke<Preferences>('settings.get'));
    const json=localStorage.getItem('ysm-toolbox');
    try{return preferences(json?JSON.parse(json):undefined)}
    catch{return defaultSettings}
}
export async function savePreferences(settings:Preferences){
    const stored={...settings,libraryLayout:2};
    if(desktop)await invoke('settings.set',stored);
    else localStorage.setItem('ysm-toolbox',JSON.stringify(stored));
}

// A folder scan transfers metadata. Content is only read when opening a
// model, building its card, or exporting a selected source.
class DiskFile extends File {
    private grant:DesktopGrant;
    private path:string;
    private byteCount:number;
    constructor(grant:DesktopGrant,path:string,size:number,lastModified:number){
        super([],path.split('/').at(-1)!,{lastModified,type:/\.png$/i.test(path)?'image/png':/\.ogg$/i.test(path)?'audio/ogg':''});
        this.grant=grant;
        this.path=path;
        this.byteCount=size;
    }
    override get size(){return this.byteCount}
    async fetchBytes(signal?:AbortSignal){
        const response=await fetch('/api/desktop/read',{method:'POST',signal,headers:{
            'X-YSM-Grant':this.grant.id,'X-YSM-Path':encodeURIComponent(this.path),
            'X-YSM-Stamp':this.byteCount+'-'+this.lastModified
        }});
        if(!response.ok)throw Error((await response.text()).slice(0,320)||'读取本机文件失败');
        const buffer=await response.arrayBuffer();
        if(buffer.byteLength!==this.byteCount)throw Error('文件已变化，请刷新模型或列表 · '+this.name);
        return buffer;
    }
    override arrayBuffer(){return this.fetchBytes()}
    override async text(){return new TextDecoder().decode(await this.fetchBytes())}
}
export async function materialize<T extends Blob>(file:T,signal?:AbortSignal):Promise<T|File>{
    if(!hasModelService || !(file instanceof DiskFile))return file;
    return new File([await file.fetchBytes(signal)],file.name,{type:file.type,lastModified:file.lastModified});
}
export async function scanDesktop(grant:DesktopGrant,signal:AbortSignal,progress:(count:number)=>void,relative?:string){
    if(!hasModelService)throw Error('当前环境没有桌面模型服务');
    const headers:Record<string,string>={'X-YSM-Grant':grant.id};
    if(relative)headers['X-YSM-Path']=encodeURIComponent(relative);
    const response=await fetch('/api/desktop/scan',{method:'POST',headers,signal});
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
