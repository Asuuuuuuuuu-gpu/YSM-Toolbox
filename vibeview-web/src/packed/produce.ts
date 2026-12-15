import {MiB,type ModelFormat} from '../archive.ts';
import type {Compatibility} from '../exportCompatibility.ts';
import {inspect,withoutLosses} from './inspect.ts';
import {loadSource,sourceTree} from './source.ts';

export type CheckJob={action:'inspect';files:Map<string,File>};
export type CompileJob={
    action:'compile';files:Map<string,File>;format:Extract<ModelFormat,'mxc'|'ysm-v3'>;
    preview?:Blob;confirmation?:string;
};
type Product={
    file:Blob;modelId:string;authorPreview:boolean;warnings:number;
};

export async function inspectPacked(job:CheckJob,signal?:AbortSignal){
    return inspect(await loadSource(job.files,signal));
}

export async function compilePacked(job:CompileJob,signal?:AbortSignal):Promise<Product|{review:Compatibility}>{
    const data=await loadSource(job.files,signal);
    const review=inspect(data),mxc=job.format==='mxc',plan=mxc?review.mxc:review.v3;
    if((job.confirmation??'')!==plan.confirmation)return {review};
    if(!mxc&&job.format!=='ysm-v3')throw Error('无效的导出格式');
    if(job.preview&&job.preview.size>16*MiB)throw Error('预览图超过 16 MiB');
    const source=sourceTree(withoutLosses(data,plan.issues));
    const thumbnail=job.preview?new Uint8Array(await job.preview.arrayBuffer()):undefined;
    signal?.throwIfAborted();
    const {bytes,...info}=mxc?await (await import('./mxcWriter.ts')).writeMxc(source,thumbnail):
        await (await import('./v3Writer.ts')).writeV3(source);
    signal?.throwIfAborted();
    return {file:new Blob([bytes],{type:'application/octet-stream'}),...info};
}
