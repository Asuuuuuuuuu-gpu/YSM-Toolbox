import {useState} from 'react';
import {zipSync} from 'fflate';
import {desktop} from './desktop';
import {downloadName,writeExport,type ExportFormat} from './exportModel';
import {compiled,defaultFormat,legacyLayout,planFor,type Compatibility} from './exportCompatibility';
import {AnimationReview,ExportReview,FormatOptions,FormatSwitch,IdentityNote,LegacyReview} from './ExportReview';
import {inspectAnimations,type AnimationNotice} from './animationCheck';
import {inspectSource,saveAction,saveOutput,size,thumbnail,useExportDialog} from './exportShared';
import {exportError,outputNotice} from './exportFeedback';
import type {Notice} from './FeedbackNotice';
import {readFor,type Entry} from './library';

interface Job {result:string;error?:boolean;discarded?:number;warning?:boolean}
interface Pack {name:string;blob:Blob}
interface Check {entry:Entry;report?:Compatibility;notice?:AnimationNotice;layout?:string;error?:string}

async function sourceModel(entry:Entry,signal:AbortSignal){
    const model=await readFor(entry,signal);
    signal.throwIfAborted();
    if('entries' in model)throw Error('请进入此目录或模型包后选择源模型');
    if(!model.source)throw Error('已打包模型仅供阅览');
    return {model,source:model.source};
}

function batchCaution(jobs:Job[],total:number){
    const failed=jobs.filter(job=>job.error).length;
    const discarded=jobs.reduce((sum,job)=>sum+(job.discarded??0),0);
    const warnings=jobs.filter(job=>job.warning&&!job.discarded).length;
    return [failed&&failed+' 个失败',discarded&&'已舍弃 '+discarded+' 项',warnings&&warnings+' 个需核对',
        total>jobs.length&&(total-jobs.length)+' 个未完成'].filter(Boolean).join('，');
}

interface Props {entries:Entry[];close:()=>void;notice?:Notice}
export function BatchDialog({entries,close,notice}:Props){
    const [jobs,setJobs]=useState<Job[]>([]);
    const [packs,setPacks]=useState<Pack[]>([]);
    const [format,setFormat]=useState<ExportFormat>(defaultFormat);
    function animationCheck(model:Awaited<ReturnType<typeof sourceModel>>['model']){
        return inspectAnimations(model,format==='mxc');
    }
    const [checks,setChecks]=useState<Check[]>();
    const [checking,setChecking]=useState<number>();
    const {dialog,dismiss,location,pick,chooseLocation,pending,run,status,setStatus}=useExportDialog(close,
        '正在取消，已完成的文件会保留',{notice,selected:()=>{setJobs([]);setStatus('')}});
    const reviewed=checks?.flatMap(({entry,report})=>report?[{model:entry.path,report}]:[])??[];
    const notices=checks?.flatMap(({entry,notice})=>notice?[{model:entry.path,notice}]:[])??[];
    const hasLoss=reviewed.some(item=>planFor(item.report,format)?.issues.length);
    const layouts=checks?.flatMap(({entry,layout})=>layout?[{model:entry.path,reason:layout}]:[])??[];
    const needsApproval=hasLoss||notices.length>0||layouts.length>0;
    function changeFormat(next:ExportFormat){
        notice?.();
        setFormat(next);setJobs([]);setStatus('');setPacks([]);
        setChecks(undefined);
    }
    function failedAction(reason:unknown){
        setStatus(reason instanceof Error?reason.message:String(reason));
        notice?.('error',exportError(reason,'批量导出失败，请查看详情'));
    }
    function start(acceptLoss=false){
        if(needsApproval&&!acceptLoss)return;
        return run(async signal=>{
            setJobs([]);setPacks([]);setStatus('');
            // Inspect the entire selection before opening a destination or
            // producing even the first compatible file. Keep no model blobs.
            let checked=checks;
            if(!checked){
                checked=[];
                for(const entry of entries){
                    if(signal.aborted)break;
                    setChecking(checked.length);
                    setStatus('正在检查兼容性 '+(checked.length+1)+' / '+entries.length+' · '+entry.label);
                    try{
                        const {model,source}=await sourceModel(entry,signal);
                        const report=compiled(format)?await inspectSource(source,signal):undefined;
                        checked.push({entry,report,notice:animationCheck(model),layout:legacyLayout(source,format)});
                    }catch(e){
                        if(signal.aborted)break;
                        checked.push({entry,error:e instanceof Error?e.message:String(e)});
                    }
                }
                setChecking(undefined);
                if(signal.aborted){setStatus('已取消检查，未导出文件');return}
                const incompatible=checked.filter(item=>item.layout||planFor(item.report,format)?.issues.length).length;
                const animations=checked.filter(item=>item.notice).length;
                const errors=checked.filter(item=>item.error).length;
                if(errors===checked.length){
                    setJobs(checked.map(item=>({result:item.error!,error:true})));
                    setStatus('没有通过检查的模型');
                    notice?.('error',errors+' 个模型检查失败');
                    return;
                }
                if(incompatible||animations){
                    setChecks(checked);
                    setStatus('已暂停，尚未写入任何模型。');
                    const warning=incompatible?incompatible+' 个模型不兼容':animations+' 个模型的动画需核对';
                    notice?.('warning',warning+(errors?'，'+errors+' 个检查失败':''));
                    return;
                }
                setStatus('');
            }
            const dest=desktop?location??await pick(signal):undefined;
            if(signal.aborted||desktop && !dest)return;
            setChecks(undefined);
            const names=new Set<string>();
            const completed:Job[]=[];
            let parts:Record<string,Uint8Array>=Object.create(null),bytes=0,part=0;
            const seal=()=>{
                if(bytes===0)return;
                const blob=new Blob([zipSync(parts,{level:0}).slice()],{type:'application/zip'});
                const pack={name:'YSM-Toolbox-'+format+'-'+(++part)+'.zip',blob};
                setPacks(prev=>[...prev,pack]);
                parts=Object.create(null);bytes=0;
            };
            for(let i=0;i<entries.length;i++){
                if(signal.aborted)break;
                const entry=entries[i];
                setStatus('正在处理 '+(i+1)+' / '+entries.length+' · '+entry.label);
                try{
                    const item=checked?.[i];
                    if(item?.error)throw Error(item.error);
                    const plan=planFor(item?.report,format);
                    if(item?.entry!==entry||(compiled(format)&&!plan))throw Error('模型列表已变化，请重新检查');
                    const confirmation=acceptLoss&&plan?.issues.length?plan.confirmation:undefined;
                    const {model,source}=await sourceModel(entry,signal);
                    if(legacyLayout(source,format)!==item.layout)throw Error('源文件结构已变化，请重新检查');
                    if(JSON.stringify(animationCheck(model))!==JSON.stringify(item.notice))
                        throw Error('动画绑定已变化，请重新检查');
                    const preview=format==='mxc' && !source.thumbnail?await thumbnail(model,signal):undefined;
                    const name=downloadName(source.name||model.name,format)||downloadName('模型',format);
                    const out=await writeExport(source,{format,signal,output:dest,name,preview,confirmation,sourceOnly:!!item.layout&&acceptLoss});
                    const warnings=out.warnings+(model.warnings?.length??0);
                    let result:string;
                    if('path' in out){
                        result=out.name+' · '+size(out.size);
                    }else{
                        signal.throwIfAborted();
                        if(bytes+out.file.size>128*1024*1024)seal();
                        let unique=name,n=1;
                        while(names.has(unique.toLowerCase()))unique=name.replace(/(\.[^.]+)$/,' ('+(++n)+')$1');
                        names.add(unique.toLowerCase());
                        parts[unique]=new Uint8Array(await out.file.arrayBuffer());
                        bytes+=out.file.size;
                        result=unique+' · '+size(out.file.size);
                    }
                    if(confirmation)result+=' · 已舍弃 '+plan!.issues.length+' 项';
                    if(item.layout)result+=' · 仅封装源文件';
                    if(item.notice)result+=' · 动画需核对';
                    if(warnings)result+=' · '+warnings+' 条提示';
                    completed.push({result,discarded:plan?.issues.length,warning:!!(item.layout||item.notice||warnings)});
                }catch(e){
                    if(signal.aborted)break;
                    completed.push({result:e instanceof Error?e.message:String(e),error:true});
                }
                setJobs([...completed]);
                await new Promise<void>(resolve=>setTimeout(resolve,0));
            }
            seal();
            if(signal.aborted){setStatus('已取消，已完成的文件保留');return}
            const count=completed.filter(job=>!job.error).length;
            if(!count){
                setStatus('未导出文件，请检查下方错误');
                notice?.('error',completed.length+' 个模型导出失败');
                return;
            }
            setStatus(dest?'已处理完成 · '+dest.path:'处理完成，请'+saveAction+'下方压缩包');
            const warning=batchCaution(completed,entries.length);
            const done=dest?'已保存 '+count+' 个模型':'已打包 '+count+' 个模型';
            notice?.(warning?'warning':'success',warning?done+'，'+warning:done);
        },failedAction);
    }
    const failed=jobs.filter(j=>j.error).length;
    return <dialog {...dialog} className="export-dialog batch-dialog" aria-label="批量导出">
        <h3>批量导出 · {entries.length}</h3>
        <label>导出格式<select value={format} disabled={pending} onChange={e=>changeFormat(e.target.value as ExportFormat)}>
            <FormatOptions/>
        </select></label>
        {desktop&&<button type="button" onClick={chooseLocation} disabled={pending}>选择保存位置</button>}
        <p className="stats">{location?.path|| (desktop?'保存时选择输出目录':'完成后可'+saveAction+' ZIP')} · 同名自动编号</p>
        {!compiled(format)&&<p className="stats">源文件包会包含每个模型目录中的完整资源，请检查分享范围。</p>}
        {compiled(format)&&!checks&&!pending&&!jobs.length&&<p className="stats">开始后会先检查所有模型，遇到不兼容内容将暂停并询问。</p>}
        {format==='ysm-v3'&&<p className="stats">内部版本 32 · 未声明行为版本时使用 2.6.5。模型标识可能与游戏导出不同。</p>}
        <IdentityNote format={format}/>
        <AnimationReview items={notices}/>
        <LegacyReview items={layouts} format={format}/>
        {hasLoss&&<ExportReview key={format} items={reviewed} format={format}/>}
        {!!status&&<p role="status">{status}</p>}
        {!checks&&<progress value={checking??jobs.length} max={entries.length}/>}
        {!checks&&checking===undefined&&<p>{jobs.length-failed} 成功 · {failed} 失败 · {entries.length-jobs.length} 未完成</p>}
        <ol>{entries.map((entry,i)=>{
            const check=checks?.[i],loss=planFor(check?.report,format)?.issues.length;
            const state=check?.error || (check?.layout?'旧版结构不兼容':loss?loss+' 项不兼容':check?.notice?.summary??(check?'检查通过':checking!==undefined&&i<checking?'已检查':'等待处理'));
            return <li key={entry.path} className={jobs[i]?.error||check?.error?'failed':''}>
                <strong title={entry.path}>{entry.path}</strong> <span>{jobs[i]?.result??state}</span></li>;
        })}</ol>
        {packs.map(p=><button className="pack-download" key={p.name} disabled={pending}
            onClick={()=>void run(async signal=>{
                const {state,message}=await saveOutput(p.blob,p.name,signal);
                if(signal.aborted)return;
                setStatus(message);
                outputNotice(notice,state,'压缩包',batchCaution(jobs,entries.length));
            },failedAction)}>{saveAction} {p.name} · {size(p.blob.size)}</button>)}
        <div className="export-buttons">{pending?<button onClick={dismiss}>取消导出</button>:<>
            <button onClick={dismiss}>关闭</button>
            {needsApproval?<div className="review-actions">
                <button className="discard-export" onClick={()=>void start(true)}>{layouts.length?'仅批量封装源文件':hasLoss?'舍弃并批量导出':'仍要批量导出'}</button>
                {layouts.length>0&&compiled(defaultFormat)&&<button className="accent" onClick={()=>changeFormat(defaultFormat)}>全部改用 MXC</button>}
                {hasLoss&&<FormatSwitch items={reviewed} format={format} change={changeFormat} disabled={pending}/>}
            </div>:
                <button className="accent" onClick={()=>void start()}>{jobs.length?'再次导出':'开始导出'}</button>}
        </>}</div>
    </dialog>
}
