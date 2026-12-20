import {useEffect,useRef,useState,type SyntheticEvent} from 'react';
import {choose,release,type FileGrant} from './desktop';
import {platform,sharedFormats} from './platform';
import {inspectPacked} from './archiveWorker';
import {saveDocument} from './androidSave';
import {inspectExport} from './exportCompatibility';
import {exportFiles,packageSource} from './exportModel';
import {catalogActions,CatalogPreview} from './catalog';
import {Viewport} from './scene';
import type {Notice} from './FeedbackNotice';
import type {Bundle,ModelSource} from './types';

export function useExportDialog(close:()=>void,cancelText:string,
    options?:{notice?:Notice;selected?:()=>void;error?:(message:string)=>void}){
    const [status,setStatus]=useState('');
    const ref=useRef<HTMLDialogElement>(null);
    const request=useRef<AbortController|null>(null);
    const [pending,setPending]=useState(false);
    const [location,setLocation]=useState<FileGrant>();
    useEffect(()=>{
        const dialog=ref.current!;
        dialog.showModal();
        return ()=>{request.current?.abort();dialog.close()};
    },[]);
    useEffect(()=>()=>release(location),[location]);

    async function pick(signal:AbortSignal){
        try{
            const [grant]=await choose('choose.output')??[];
            if(!grant)return;
            if(!ref.current||signal.aborted){release(grant);return}
            setLocation(grant);
            options?.selected?.();
            return grant;
        }catch(e){
            if(!ref.current||signal.aborted)return;
            (options?.error??setStatus)(e instanceof Error?e.message:String(e));
            options?.notice?.('error','无法选择保存位置');
        }
    }
    function dismiss(){
        if(!request.current)return close();
        request.current.abort();
        options?.notice?.();
        setStatus(cancelText);
    }
    async function run(work:(signal:AbortSignal)=>Promise<void>,onError=(error:unknown)=>setStatus(String(error))){
        if(request.current)return;
        const controller=request.current=new AbortController();
        options?.notice?.();
        setPending(true);
        try{await work(controller.signal)}
        catch(e){
            // A cancelled Android write may still leave a partial file. Only
            // suppress the abort itself, never the destination's write error.
            const signal=controller.signal;
            if(ref.current&&(!signal.aborted||platform==='android'&&e!==signal.reason))onError(e);
        }
        finally{request.current=null;setPending(false)}
    }
    function chooseLocation(){void run(async signal=>{await pick(signal)})}
    const dialog={ref,onCancel(event:SyntheticEvent){event.preventDefault();dismiss()}};
    return {dialog,dismiss,location,pick,chooseLocation,pending,run,status,setStatus};
}

export async function inspectSource(source:ModelSource,signal:AbortSignal){
    if(sharedFormats){
        const {files}=await exportFiles(source,signal);
        return inspectPacked({action:'inspect',files},signal);
    }
    return inspectExport(await packageSource(source,undefined,signal),signal);
}

export async function thumbnail(bundle:Bundle,signal:AbortSignal) {
    const target=bundle.targets.find(target=>target.id==='player');
    if(!target)throw Error('找不到玩家模型');
    const idle=new CatalogPreview(target,catalogActions(target,'idle')).sample(0,false,false);
    return Viewport.thumbnail(target,bundle.defaultTexture,idle,signal,bundle.catalog);
}

export const saveAction=platform==='android'?'保存':'下载';
export async function saveOutput(blob:Blob,name:string,signal:AbortSignal) {
    signal.throwIfAborted();
    if(platform==='android')return await saveDocument(blob,name,signal)?
        {state:'saved' as const,message:'已保存 · '+name}:{state:'cancelled' as const,message:'已取消保存'};
    const link=document.createElement('a');
    link.href=URL.createObjectURL(blob);
    link.download=name;
    document.body.append(link);
    try{link.click()}
    finally{
        link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }
    // Neither a browser download nor WebView2's picker acknowledges a write.
    return {state:'requested' as const,message:'已请求下载 '+name};
}
export async function download(blob:Blob,name:string,signal:AbortSignal) {
    return (await saveOutput(blob,name,signal)).message;
}

export function size(bytes:number) {
    return bytes<1024*1024?Math.ceil(bytes/1024)+' KiB':(bytes/1024/1024).toFixed(2)+' MiB';
}
