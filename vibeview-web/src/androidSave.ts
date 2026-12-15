import {androidPort} from './androidPort.ts';

const channel=androidPort('ysm-save-v1');
let sequence=0;
let active=false;
const chunk=96*1024;
export async function saveDocument(file:Blob,name:string,signal:AbortSignal,port=channel()){
    signal.throwIfAborted();
    if(!port)throw Error('系统保存接口尚未连接，请重新打开工具箱');
    if(active)throw Error('请先完成当前保存');
    if(!file.size || name.length>200 || !/\.(ysm|mxc|zip)$/.test(name) || /[\\/:*?"<>|\x00-\x1f\x7f]/.test(name))
        throw Error('无法保存此文件');
    active=true;
    const id=++sequence+':';
    let pending:((result:string)=>void)|undefined;
    const abort=()=>{pending?.('abort');port.postMessage(id+'cancel')};
    signal.addEventListener('abort',abort,{once:true});
    port.onmessage=({data})=>{
        if(typeof data==='string' && data.startsWith(id))pending?.(data.slice(id.length));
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
        if(result==='error')throw Error('保存失败，请检查剩余空间和文件权限，确认目标位置是否有未写完的文件');
        return result;
    };
    try{
        const picked=await send('create:'+file.size+':'+name);
        if(picked==='cancel')return false;
        if(picked!=='ready')throw Error('系统文件选择器未就绪');
        for(let at=0;at<file.size;at+=chunk){
            const part=new Uint8Array(await file.slice(at,at+chunk).arrayBuffer());
            let binary='';
            for(let i=0;i<part.length;i+=16384)binary+=String.fromCharCode(...part.subarray(i,i+16384));
            const reply=await send('write:'+btoa(binary),true);
            if(reply!==(at+chunk>=file.size?'done':'next'))throw Error('文件写入长度异常');
        }
        return true;
    }catch(error){
        if(!signal.aborted)port.postMessage(id+'cancel');
        throw error;
    }finally{
        signal.removeEventListener('abort',abort);
        port.onmessage=port.onmessageerror=null;
        active=false;
    }
}
