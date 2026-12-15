import {androidPort} from './androidPort.ts';
import type {FileGrant} from './nativeFile.ts';

const channel=androidPort('ysm-folder-v1');
let pending=false;

export async function chooseTree(port=channel(),startFile?:string):Promise<FileGrant|undefined>{
    if(!port)throw Error('系统目录选择器尚未连接，请重新打开工具箱');
    if(pending)throw Error('请先完成当前目录选择');
    pending=true;
    try{
        return await new Promise((resolve,reject)=>{
            port.onmessageerror=()=>reject(Error('无法接收所选目录'));
            port.onmessage=({data})=>{
                try{
                    const {id,name,cancel,error}=JSON.parse(data);
                    if(cancel)return resolve(undefined);
                    if(error)throw Error(error);
                    if(!/^[a-f0-9]{32}$/.test(id) || !name || typeof name!=='string' ||
                        /[\\/\0]/.test(name) || name==='.' || name==='..')throw Error('无法识别所选文件夹');
                    resolve({id,name,type:'choose.folder',path:''});
                }catch(error){reject(error)}
            };
            port.postMessage(startFile?'choose-at:'+startFile:'choose');
        });
    }finally{
        pending=false;
        port.onmessage=port.onmessageerror=null;
    }
}

export function releaseTree(id:string,port=channel()){
    port?.postMessage('release:'+id);
}

export function revealTree(id:string,relative:string,port=channel()){
    if(!port)throw Error('目录服务尚未连接，请重新打开工具箱');
    port.postMessage('reveal:'+id+':'+relative);
}
