import {materialize,type FileGrant} from './desktop.ts';
import {MiB,maxBytes,modelFormat,validateSource,type ModelFormat} from './archive.ts';
import {compiled,legacyLayout,requestExport,ReviewRequired} from './exportCompatibility.ts';
import {canWriteLegacy,hasModelService,sharedFormats} from './platform.ts';
import {compilePacked,encode} from './archiveWorker.ts';
import {visualLosses} from './packed/inspect.ts';
import {legacyManifest,renderTargets} from './sourceLayout.ts';
import {modelJson} from './modelJson.ts';
import type {ExportProgress} from './legacyWriter.ts';
import {Zip,ZipDeflate,ZipPassThrough} from 'fflate';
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

export async function zipFiles(files:ReadonlyMap<string,File>,signal:AbortSignal,
    progress?:(count:number,total:number)=>void,prefix='',preview?:Blob) {
    signal.throwIfAborted();
    validateSource(files);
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
        const entry=/\.(zip|7z|ysm|mxc)$/i.test(path)?new ZipPassThrough(path):new ZipDeflate(path,{level:1});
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
    for(const [path,file] of files){
        signal.throwIfAborted();
        await add(prefix+path,file);
        progress?.(++count,files.size);
    }
    if(preview)await add('preview.png',preview);
    zip.end();
    return new Blob(chunks,{type:prefix?'application/octet-stream':'application/zip'});
}

export function packageSource(source:ModelSource,preview?:Blob,signal=new AbortController().signal,
    progress?:(count:number,total:number)=>void) {
    return zipFiles(source.files,signal,progress,'model/',preview);
}

function exportInfo(headers:Headers){
    return {warnings:Number(headers.get('X-YSM-Warnings')??0),authorPreview:headers.get('X-YSM-Preview')==='author',
        modelId:headers.get('X-YSM-Model-Id')};
}

// Native directory entries are lazy handles. Only immutable Files can cross
// the worker boundary. Re-read for export so a changed input invalidates review.
export async function exportFiles(source:ModelSource,signal:AbortSignal,progress?:ExportProgress){
    const size=validateSource(source.files);
    const files=new Map<string,File>();
    for(const [path,file] of source.files){
        signal.throwIfAborted();
        files.set(path,await materialize(file,signal));
        progress?.(files.size,source.files.size);
    }
    signal.throwIfAborted();
    return {files,size};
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
async function saved(response:Response){
    const result:{name:string;path:string;size:number}=await response.json();
    return {...result,...exportInfo(response.headers)};
}

type Destination={output?:FileGrant;name:string};
interface WriteOptions extends Destination {
    format:ExportFormat;signal:AbortSignal;preview?:Blob;confirmation?:string;progress?:ExportProgress;
    sourceOnly?:boolean;
}
export type SavedExport=Awaited<ReturnType<typeof saved>>;
export type FileExport=Awaited<ReturnType<typeof exportModel>>;

/** Same generator for single and batch exports. Only desktop grants can save
 * directly into a directory. Standalone builds never submit a package. */
export async function writeExport(source:ModelSource,options:WriteOptions):Promise<SavedExport|FileExport>{
    const {format,signal,preview,confirmation,progress,output,name}=options;
    signal.throwIfAborted();
    if(!compiled(format)&&confirmation)throw Error('源文件包无需舍弃内容，请重新选择格式');
    if(!options.sourceOnly&&legacyLayout(source,format))throw Error('旧版无法按原结构读取，请切换格式或确认仅封装源文件');
    const headers:Record<string,string>=output?{'X-YSM-Output':output.id,'X-YSM-Name':encodeURIComponent(name)}:{};
    if(sharedFormats && compiled(format)){
        const {files}=await exportFiles(source,signal,progress);
        const result=await compilePacked({action:'compile',files,format,preview,confirmation},signal);
        signal.throwIfAborted();
        if('review' in result)throw new ReviewRequired(result.review);
        if(!hasModelService)return result;
        headers['X-YSM-Verify-Compiled']='1';
        headers['X-YSM-Model-Id']=result.modelId;
        const response=await requestExport(result.file,format,signal,undefined,headers);
        if(response.headers.get('X-YSM-Model-Id')!==result.modelId)throw Error('本机回读时模型标识不一致');
        const warnings=result.warnings+exportInfo(response.headers).warnings;
        if(output)return {...await saved(response),warnings,authorPreview:result.authorPreview};
        if(response.status!==204)throw Error('本机验证未完成，请更新桌面模型服务');
        return {...result,warnings};
    }
    if(!compiled(format) && canWriteLegacy()){
        const {size,files}=await exportFiles(source,signal);
        const file=await encode({files,version:format==='ysm-v1'?1:2},size,signal,progress);
        signal.throwIfAborted();
        if(!hasModelService)return {file,modelId:null,authorPreview:false,warnings:0};
        // The native importer independently checks the exact bytes that will be saved.
        headers['X-YSM-Verify-Source']='1';
        const response=await requestExport(file,format,signal,undefined,headers);
        if(output)return saved(response);
        if(response.status!==204)throw Error('本机验证未完成，请更新桌面模型服务');
        return {file,...exportInfo(response.headers)};
    }
    if(!hasModelService)throw Error('当前环境无法写入所选格式');
    // The service-only development fallback predates the visual fields. Check
    // the same manifest bytes we package, even for a lazy directory grant.
    if(compiled(format)){
        validateSource(source.files);
        const files=new Map(source.files);
        const entry=files.get('ysm.json');
        if(entry)files.set('ysm.json',await materialize(entry,signal));
        const manifest=entry?modelJson(await files.get('ysm.json')!.text(),'ysm.json').data:legacyManifest(files);
        const props=manifest.properties??{};
        const origin=String(props.origin_ver??props.originVer??'').trim();
        if(visualLosses({targets:renderTargets(manifest.files??{},false),props,origin,has:path=>files.has(path)}).length)
            throw Error('本机旧版模型服务无法保留特效、发光图或独立更新设置。请使用完整版本，或将源文件封装为 YSM v1/v2。');
        source={...source,files};
    }
    const body=await packageSource(source,preview,signal,progress);
    signal.throwIfAborted();
    if(output)return saved(await requestExport(body,format,signal,confirmation,headers));
    return exportModel(body,format,signal,confirmation);
}
