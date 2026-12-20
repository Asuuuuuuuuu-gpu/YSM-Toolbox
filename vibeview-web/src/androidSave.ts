import {androidPort} from './androidPort.ts';

const channel=androidPort('ysm-save-v1');
let sequence=0;
let active=false;
const chunk=96*1024;
export async function saveDocument(file:Blob,name:string,signal:AbortSignal,port=channel()){
    signal.throwIfAborted();
    if(!port)throw Error('系统保存接口尚未连接，请重新打开工具箱');
    if(active)throw Error('请先完成当前保存');
    if(!file.size || name.length>200 || !/\.(ysm|mxc|zip|gif|png|webm|mp4)$/.test(name) || /[\\/:*?"<>|\x00-\x1f\x7f]/.test(name))
        throw Error('无法保存此文件');
    active=true;
    const id=++sequence+':';
    let pending:((result:string)=>void)|undefined;
    let selected=false;
    const cancel=()=>{
        try{port.postMessage(id+'cancel')}catch{/* A disconnected WebView cannot acknowledge cancellation. */}
    };
    const abort=()=>{pending?.('abort');cancel()};
    signal.addEventListener('abort',abort,{once:true});
    port.onmessage=({data})=>{
        if(typeof data==='string' && data.startsWith(id)){
            const state=data.slice(id.length);
            if(state==='ready'||state==='incomplete')selected=true;
            pending?.(state);
        }
    };
    port.onmessageerror=()=>pending?.('error');
    const send=async(command:string,writing=false)=>{
        signal.throwIfAborted();
        let timer:ReturnType<typeof setTimeout>|undefined;
        let result:string;
        try{
            result=await new Promise<string>(resolve=>{
                pending=resolve;
                // Never time out the user while the system picker is open.
                if(writing)timer=setTimeout(()=>resolve('error'),60000);
                port.postMessage(id+command);
            });
        }finally{
            clearTimeout(timer);
            pending=undefined;
        }
        signal.throwIfAborted();
        if(result==='error'||result==='incomplete')throw Error('保存失败，请检查剩余空间和文件权限');
        return result;
    };
    try{
        const picked=await send('create:'+file.size+':'+name);
        if(picked==='cancel')return false;
        if(picked!=='ready')throw Error('系统文件选择器未就绪');
        for(let at=0;at<file.size;at+=chunk){
            const part=new Uint8Array(await file.slice(at,at+chunk).arrayBuffer());
            let binary='';
            // Pass the typed view directly. Spreading 16K integers allocates
            // a temporary list for every piece on older JS engines.
            for(let i=0;i<part.length;i+=16384)binary+=Reflect.apply(String.fromCharCode,null,part.subarray(i,i+16384));
            const reply=await send('write:'+btoa(binary),true);
            if(reply!==(at+chunk>=file.size?'done':'next'))throw Error('文件写入长度异常');
        }
        return true;
    }catch(error){
        if(!signal.aborted)cancel();
        if(selected){
            const reason=signal.aborted?'保存已中断':error instanceof Error?error.message:'保存失败';
            throw Error(reason+'，目标位置可能留下不完整文件。请检查该文件后重新选择位置保存。',{cause:error});
        }
        throw error;
    }finally{
        signal.removeEventListener('abort',abort);
        port.onmessage=port.onmessageerror=null;
        active=false;
    }
}
