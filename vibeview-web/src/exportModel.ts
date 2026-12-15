import {materialize,type DesktopGrant} from './desktop.ts';
import {MiB,maxBytes,maxMembers,modelFormat,validRelativePath,type ModelFormat} from './archive.ts';
import {requestExport} from './exportCompatibility.ts';
import {Zip,ZipDeflate} from 'fflate';
import type {ModelSource} from './types';

const invalidFilename=/[\\/:*?"<>|\x00-\x1f]/g;
export type ExportFormat=ModelFormat;

export function extension(format:ExportFormat) {
    return format==='mxc'?'.mxc':'.ysm';
}

export function downloadName(input:string,format:ExportFormat) {
    const stem=input.replace(invalidFilename,'_').trim().replace(/\.(mxc|ysm)$/i,'').replace(/[. ]+$/,'');
    if(!stem)return '';
    const reserved=/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem);
    return (reserved?'_':'')+stem.slice(0,180)+extension(format);
}

export async function packageSource(source:ModelSource,preview?:Blob,signal=new AbortController().signal,
    progress?:(count:number,total:number)=>void) {
    signal.throwIfAborted();
    if(source.files.size>maxMembers)throw Error('模型源文件超过 10000 个，请选择单个模型目录');
    let total=0;
    for(const [path,file] of source.files){
        if(!validRelativePath(path) || path.includes(':'))
            throw Error('模型源文件路径无效：'+path);
        total+=file.size;
    }
    if(total>maxBytes)throw Error('模型源文件合计超过 256 MiB');
    if(preview && preview.size>16*MiB)throw Error('预览图超过 16 MiB');
    const chunks:BlobPart[]=[];
    let size=0;
    const zip=new Zip((error,data)=>{
        if(error)throw error;
        size+=data.length;
        if(size>maxBytes)throw Error('打包后的请求超过 256 MiB');
        if(data.length)chunks.push(data.slice());
    });
    async function add(path:string,blob:Blob) {
        blob=await materialize(blob,signal);
        const entry=new ZipDeflate(path,{level:1});
        zip.add(entry);
        const block=512*1024;
        for(let start=0;start<blob.size;start+=block){
            const bytes=await blob.slice(start,start+block).arrayBuffer();
            signal.throwIfAborted();
            entry.push(new Uint8Array(bytes));
        }
        entry.push(new Uint8Array(),true);
    }
    let count=0;
    for(const [path,file] of source.files){
        signal.throwIfAborted();
        await add('model/'+path,file);
        progress?.(++count,source.files.size);
    }
    if(preview)await add('preview.png',preview);
    zip.end();
    return new Blob(chunks,{type:'application/octet-stream'});
}

function exportInfo(headers:Headers){
    return {warnings:Number(headers.get('X-YSM-Warnings')??0),authorPreview:headers.get('X-YSM-Preview')==='author',
        modelId:headers.get('X-YSM-Model-Id')};
}

export async function exportModel(body:Blob,format:ExportFormat,signal:AbortSignal,confirmation?:string) {
    const response=await requestExport(body,format,signal,confirmation);
    const file=await response.blob();
    const header=new Uint8Array(await file.slice(0,10).arrayBuffer());
    if(modelFormat(header)!==format)throw Error('本机服务返回的 '+format.toUpperCase()+' 文件头无效');
    if(format==='ysm-v3'){
        const prefix=new Uint8Array(await file.slice(0,16*MiB+5).arrayBuffer());
        // Historical Windows exports use CRLF. Keep accepting older Toolbox LF headers.
        const n=7; // BOM + YSGP
        if(prefix[n]!==10 && !(prefix[n]===13&&prefix[n+1]===10))throw Error('本机服务返回的 YSM v3 文件头无效');
        const end=prefix.indexOf(0,n);
        if(end<0 || end+5>prefix.length || file.size<=end+5+64 || new DataView(prefix.buffer).getUint32(end+1,true)!==3)
            throw Error('本机服务返回的 YSM v3 版本无效或文件不完整');
    }
    return {file,...exportInfo(response.headers)};
}
export async function saveToFolder(body:Blob,format:ExportFormat,signal:AbortSignal,output:DesktopGrant,name:string,confirmation?:string){
    const response=await requestExport(body,format,signal,confirmation,{
        'X-YSM-Output':output.id,'X-YSM-Name':encodeURIComponent(name)
    });
    const result:{name:string;path:string;size:number}=await response.json();
    return {...result,...exportInfo(response.headers)};
}
