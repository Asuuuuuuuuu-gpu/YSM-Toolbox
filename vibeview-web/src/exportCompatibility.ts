import type {ExportFormat} from './exportModel.ts';
import {canCompile,hasModelService} from './platform.ts';
import type {ModelSource} from './types';

const lossCodes=['physics','physicsSize','identity','animation','geometry','group','sound','audioFormat',
    'effects','emissive','individualUpdate'] as const;
export type LossCode=typeof lossCodes[number];
export interface Loss {code:LossCode;path:string;name:string;field:string}
export interface LossPlan {issues:Loss[];confirmation:string}
export interface Compatibility {mxc:LossPlan;v3:LossPlan}
export interface ReviewItem {model?:string;report:Compatibility}

export const formatNames:Record<ExportFormat,string>={
    mxc:'MXC','ysm-v3':'YSM v3','ysm-v2':'YSM v2','ysm-v1':'YSM v1'
};
export const compiled=(format:ExportFormat)=>format==='mxc'||format==='ysm-v3';
export const defaultFormat:ExportFormat=canCompile?'mxc':'ysm-v2';

/** Container support does not imply the receiving mod knows the source layout. */
export function legacyLayout(source:ModelSource,format:ExportFormat){
    if(compiled(format))return;
    const reasons:string[]=[];
    const files=source.files;
    if(files.has('ysm.json'))reasons.push('使用 ysm.json 清单');
    const missing=['main.json','arm.json'].filter(path=>!files.has(path));
    if(missing.length)reasons.push('根目录缺少 '+missing.join('、'));
    if([...files.keys()].some(path=>path.includes('/')))reasons.push('包含子目录资源');
    return reasons.length?reasons.join('，'):undefined;
}

export function planFor(report:Compatibility|undefined,format:ExportFormat){
    return format==='mxc'?report?.mxc:format==='ysm-v3'?report?.v3:undefined;
}

export function alternative(items:ReviewItem[],format:ExportFormat):ExportFormat{
    // Prefer a compiled format only if it can retain everything in this selection.
    const other=format==='ysm-v3'?'mxc':'ysm-v3';
    return items.length && items.every(({report})=>!planFor(report,other)?.issues.length)?other:'ysm-v2';
}

const codes=new Set(lossCodes);
async function parseReport(response:Response):Promise<Compatibility>{
    const data=await response.json();
    for(const plan of [data?.mxc,data?.v3]){
        if(!Array.isArray(plan?.issues) || typeof plan.confirmation!=='string'
            || (plan.issues.length?!/^[a-f0-9]{64}$/.test(plan.confirmation):plan.confirmation!=='')
            || !plan.issues.every((i:Loss)=>i && codes.has(i.code) && typeof i.path==='string'
                && typeof i.name==='string' && typeof i.field==='string'))
            throw Error('格式检查结果无效，请重新打开导出窗口');
    }
    return data;
}

export async function inspectExport(body:Blob,signal:AbortSignal){
    if(!hasModelService)throw Error('本机模型服务不可用');
    const response=await fetch('/api/export/check',{method:'POST',body,signal,redirect:'error'});
    if(!response.ok)throw Error((await response.text()).trim().slice(0,600)||'无法检查模型格式');
    return parseReport(response);
}

export class ReviewRequired extends Error {
    report:Compatibility;
    constructor(report:Compatibility){
        super('源模型或格式已变更。请重新核对导出内容。');
        this.report=report;
    }
}

export async function requestExport(body:Blob,format:ExportFormat,signal:AbortSignal,
    confirmation?:string,headers:Record<string,string>={}){
    if(!hasModelService)throw Error('本机模型服务不可用');
    if(confirmation){
        if(!compiled(format) || !/^[a-f0-9]{64}$/.test(confirmation))throw Error('格式确认已失效，请重新检查');
        headers['X-YSM-Accept-Loss']=confirmation;
    }
    const response=await fetch('/api/export/'+format,{method:'POST',body,signal,headers,redirect:'error'});
    if(response.status===409)throw new ReviewRequired(await parseReport(response));
    if(!response.ok){
        const message=(await response.text()).trim().slice(0,600);
        throw Error(message || '模型导出失败（HTTP '+response.status+'）');
    }
    return response;
}
