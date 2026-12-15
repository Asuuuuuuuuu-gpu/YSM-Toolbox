import {useEffect,useState} from 'react';
import {desktop} from './desktop';
import {download,inspectSource,size,thumbnail,useExportDialog} from './exportShared';
import {downloadName,exportModel,saveToFolder,extension,packageSource,type ExportFormat} from './exportModel';
import {compiled,planFor,ReviewRequired,type Compatibility} from './exportCompatibility';
import {ExportReview,FormatOptions,FormatSwitch} from './ExportReview';
import type {Bundle,ModelSource} from './types';

interface Props {
    bundle:Bundle;
    source:ModelSource;
    onClose:()=>void;
}

export function ExportDialog({bundle,source,onClose}:Props) {
    const [saved,setSaved]=useState<Awaited<ReturnType<typeof saveToFolder>>>();
    const [format,setFormat]=useState<ExportFormat>('mxc');
    const [name,setName]=useState(source.name);
    const [preview,setPreview]=useState<Blob>();
    const [previewError,setPreviewError]=useState('');
    const [image,setImage]=useState('');
    const [useAuthorImage,setUseAuthorImage]=useState(!!source.thumbnail);
    const [expanded,setExpanded]=useState(false);
    const [error,setError]=useState('');
    const [report,setReport]=useState<Compatibility>();
    const [checkError,setCheckError]=useState('');
    const [attempt,retry]=useState(0);
    const {dialog,dismiss,location,pick,pending,run,status,setStatus}=useExportDialog(onClose,'已取消导出',{
        error:setError,selected:()=>{setSaved(undefined);setStatus('');setError('')}
    });
    const [result,setResult]=useState<Awaited<ReturnType<typeof exportModel>>>();
    const filename=downloadName(name,format);
    const needsCheck=compiled(format)&&!report;
    const plan=planFor(report,format);
    const review=!!plan?.issues.length;
    const missingPreview=format==='mxc' && !preview && !useAuthorImage;
    const disabled=pending || missingPreview || needsCheck || !filename;

    function changeFormat(next:ExportFormat){
        if(pending)return;
        setFormat(next);setSaved(undefined);setError('');setStatus('');setResult(undefined);
    }

    useEffect(()=>{
        if(!needsCheck)return;
        const controller=new AbortController();
        const {signal}=controller;
        setCheckError('');
        inspectSource(source,signal)
            .then(value=>{if(!signal.aborted)setReport(value)})
            .catch(reason=>{if(!signal.aborted)setCheckError(reason instanceof Error?reason.message:String(reason))});
        return ()=>controller.abort();
    },[source,needsCheck,attempt]);

    useEffect(()=>{
        if(useAuthorImage || format!=='mxc' || preview || previewError)return;
        const controller=new AbortController();
        thumbnail(bundle,controller.signal).then(blob=>{
            if(!controller.signal.aborted)setPreview(blob);
        }).catch(reason=>{
            if(!controller.signal.aborted)setPreviewError('预览图生成失败，'+reason.message);
        });
        return ()=>controller.abort();
    },[bundle,format,useAuthorImage,preview,previewError]);

    useEffect(()=>{
        const file=useAuthorImage?source.thumbnail:preview;
        if(!file){setImage('');return}
        const url=URL.createObjectURL(file);
        setImage(url);
        return ()=>URL.revokeObjectURL(url);
    },[source.thumbnail,useAuthorImage,preview]);

    function send(file:Blob){
        download(file,filename);
        setStatus('已请求下载 '+filename);
    }
    function submit(acceptLoss=false) {
        if(disabled || (review && !acceptLoss && !result))return;
        if(result)return send(result.file);
        return run(async signal=>{
            const confirmation=review&&acceptLoss?plan!.confirmation:undefined;
            setError('');
            setSaved(undefined);
            setStatus('正在打包源文件…');
            const dest=desktop?location??await pick():undefined;
            if(signal.aborted || (desktop && !dest)){if(!signal.aborted)setStatus('');return}
            const body=await packageSource(source,format==='mxc'&&!useAuthorImage?preview:undefined,signal,(count,total)=>{
                if(!signal.aborted)setStatus('正在打包源文件 '+count+' / '+total);
            });
            signal.throwIfAborted();
            setStatus('正在写入并校验 '+extension(format)+'…');
            if(dest){
                const done=await saveToFolder(body,format,signal,dest,filename,confirmation);
                signal.throwIfAborted();
                setSaved(done);
                setStatus('已保存 · '+done.path);
                return;
            }
            const output=await exportModel(body,format,signal,confirmation);
            signal.throwIfAborted();
            send(output.file);
            setResult(output);
        },reason=>{
            setStatus('');
            if(reason instanceof ReviewRequired)setReport(reason.report);
            setError(reason instanceof Error?reason.message:String(reason));
        });
    }

    return <dialog {...dialog} className="export-dialog" aria-labelledby="export-title">
        <h3 id="export-title">游戏外导出</h3>
        <form onSubmit={event=>{event.preventDefault();void submit()}}>
            <div className="export-options">
                {format==='mxc'&&<figure>
                    {image?<img src={image} alt="模型预览图" onError={()=>setUseAuthorImage(false)}/>:
                        <div>{missingPreview&&!previewError?'正在渲染…':'预览不可用'}</div>}
                    <figcaption>{useAuthorImage?'作者预览图':'待机首帧'}</figcaption>
                </figure>}
                <div>
                    <label>导出格式<select value={format} disabled={pending}
                        onChange={event=>changeFormat(event.target.value as ExportFormat)}>
                        <FormatOptions/>
                    </select></label>
                    <label>输出文件名<input type="text" required maxLength={180} value={name} disabled={pending}
                        onChange={event=>{setName(event.target.value);setSaved(undefined);setStatus('')}}/></label>
                    <p className="stats">{filename||'请输入有效文件名'}</p>
                </div>
            </div>
            {desktop&&<div className="pick-destination"><button type="button" disabled={pending} onClick={()=>void pick()}>选择保存位置</button>
                <p className="stats">{location?.path||'保存时选择目录'} · 同名文件将自动编号</p></div>}
            {bundle.warnings?.map((text,i)=><p key={i} role="alert">{text}</p>)}
            {saved&&<p className="stats">已回读 · {size(saved.size)} · {saved.warnings} 条提示</p>}
            {format==='mxc' && plan && !plan.issues.some(i=>i.code==='physicsSize')&&bundle.targets.some(t=>t.physics)&&<p className="stats">此模型包含 Jolt 物理。MXC 导出会编译并回读校验物理定义。</p>}
            {format==='ysm-v3'&&<p className="stats">未声明行为版本时使用 2.7.0。模型标识可能与游戏导出不同。</p>}
            {needsCheck&&(checkError?<div>
                <p role="alert">格式检查未完成 · {checkError}</p>
                <button type="button" onClick={()=>retry(n=>n+1)}>重新检查</button>
            </div>:<p role="status">正在检查格式兼容性…</p>)}
            {review&&report&&!result&&<ExportReview key={format} items={[{report}]} format={format}/>}
            {(format==='ysm-v1'||format==='ysm-v2')&&<p>YSM {format.slice(4)} 会保留下方列出的全部源文件。请核对分享范围和目标模组版本。</p>}
            <button type="button" className="export-list" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
                {expanded?'收起':'查看'}源文件（{source.files.size}）</button>
            {expanded&&<ul>{Array.from(source.files,([path,file])=>
                <li key={path}>{path}<span>{size(file.size)}</span></li>)}</ul>}
            {missingPreview&&previewError&&<p role="alert">{previewError}</p>}
            {error&&<p role="alert">{error}</p>}
            {status&&<p role="status">{status}</p>}
            {pending&&<progress aria-label="正在导出模型"/>}
            {result&&<div className="export-result">
                {format==='ysm-v3'&&<p className="stats">YSM v3 · 内部版本 32 · 已通过原生回读</p>}
                <p className="stats">{size(result.file.size)}{format==='mxc'&&(result.authorPreview?' · 已保留作者预览图':' · 已嵌入生成预览图')}</p>
                {result.modelId&&<p className="stats">模型标识 {result.modelId}</p>}
                {result.warnings>0&&<p role="alert">转换产生 {result.warnings} 条诊断，请核对导出模型。</p>}
            </div>}
            {review&&(saved||result)&&<p className="stats">本次导出已舍弃 {plan!.issues.length} 项不兼容内容，源模型未改动。</p>}
            <div className="export-buttons">
                <button type="button" onClick={dismiss}>{pending?'取消导出':'关闭'}</button>
                {review&&report&&!result?<div className="review-actions">
                    <button type="button" className="discard-export" disabled={disabled}
                        onClick={()=>void submit(true)}>舍弃并导出 {extension(format)}</button>
                    <FormatSwitch items={[{report}]} format={format} change={changeFormat} disabled={pending}/>
                </div>:<button className="accent" type="submit" disabled={disabled}>
                        {desktop?'保存':result?'再次下载':'下载'} {extension(format)}</button>}
            </div>
        </form>
    </dialog>;
}
