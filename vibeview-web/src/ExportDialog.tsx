import {useEffect,useMemo,useState} from 'react';
import {desktop} from './desktop';
import {inspectSource,saveAction,saveOutput,size,thumbnail,useExportDialog} from './exportShared';
import {exportError,outputNotice,type SaveState} from './exportFeedback';
import type {Notice} from './FeedbackNotice';
import {platform} from './platform';
import {downloadName,writeExport,extension,type FileExport,type SavedExport,type ExportFormat} from './exportModel';
import {compiled,defaultFormat,formatNames,legacyLayout,planFor,ReviewRequired,type Compatibility} from './exportCompatibility';
import {AnimationReview,ExportReview,FormatOptions,FormatSwitch,IdentityNote,LegacyReview} from './ExportReview';
import {inspectAnimations} from './animationCheck';
import type {Bundle,ModelSource} from './types';

interface Props {
    bundle:Bundle;
    source:ModelSource;
    notice?:Notice;
    onClose:()=>void;
}

export function ExportDialog({bundle,source,notice,onClose}:Props) {
    const [saved,setSaved]=useState<SavedExport>();
    const [format,setFormat]=useState<ExportFormat>(defaultFormat);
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
    function close(){
        if(previewError)notice?.();
        onClose();
    }
    const {dialog,dismiss,location,pick,chooseLocation,pending,run,status,setStatus}=useExportDialog(close,
        platform==='android'?'已取消导出，若已选定文件，请检查是否写入完整':'已取消导出',{
        notice,error:setError,selected:()=>{setSaved(undefined);setStatus('');setError('')}
    });
    const [result,setResult]=useState<FileExport>();
    const warning=useMemo(()=>inspectAnimations(bundle,format==='mxc'),[bundle,format]);
    const filename=downloadName(name,format);
    const needsCheck=compiled(format)&&!report;
    const plan=planFor(report,format);
    const review=!!plan?.issues.length;
    const layout=legacyLayout(source,format);
    const missingPreview=format==='mxc' && !preview && !useAuthorImage;
    const disabled=pending || missingPreview || needsCheck || !filename;

    const problem=needsCheck&&checkError?exportError(checkError,'模型格式检查失败'):
        missingPreview&&previewError?'无法生成模型预览图':'';
    const animationWarning=warning?.unbound?warning.unbound+' 条动画轨道未匹配':warning?.summary;
    const caution=review?plan!.issues.length+' 项内容与 '+formatNames[format]+' 不兼容':
        layout?formatNames[format]+' 不兼容当前目录结构':animationWarning;
    useEffect(()=>{
        if(problem)notice?.('error',problem);
        else if(!needsCheck&&caution)notice?.('warning',caution);
    },[format,problem,needsCheck,caution,notice]);

    function changeFormat(next:ExportFormat){
        if(pending)return;
        notice?.();setCheckError('');setPreviewError('');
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
    },[source,format,needsCheck,attempt]);

    useEffect(()=>{
        if(useAuthorImage || format!=='mxc' || preview || previewError)return;
        const controller=new AbortController();
        thumbnail(bundle,controller.signal).then(blob=>{
            if(!controller.signal.aborted)setPreview(blob);
        }).catch(reason=>{
            if(!controller.signal.aborted)setPreviewError(reason instanceof Error&&reason.message||'预览图生成失败');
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

    function reportOutput(output:FileExport|SavedExport,state:SaveState){
        const diagnostics=output.warnings+(bundle.warnings?.length??0);
        outputNotice(notice,state,'模型',review?'已舍弃 '+plan!.issues.length+' 项不兼容内容':
            layout?'仅封装，旧版可能无法加载':animationWarning||
            (diagnostics?diagnostics+' 条提示需核对':undefined));
    }
    async function send(output:FileExport,signal:AbortSignal){
        setStatus(platform==='android'?'请在系统对话框中选择保存位置…':'正在准备下载…');
        const {message,state}=await saveOutput(output.file,filename,signal);
        if(signal.aborted)return;
        setStatus(message);
        reportOutput(output,state);
    }
    function submit(acceptLoss=false) {
        if(disabled || ((review||layout) && !acceptLoss && !result))return;
        return run(async signal=>{
            setError('');
            if(result)return send(result,signal);
            const confirmation=review&&acceptLoss?plan!.confirmation:undefined;
            setSaved(undefined);setStatus('');
            const dest=desktop?location??await pick(signal):undefined;
            if(signal.aborted || (desktop && !dest))return;
            setStatus('正在打包源文件…');
            const output=await writeExport(source,{format,signal,output:dest,name:filename,confirmation,sourceOnly:!!layout&&acceptLoss,
                preview:format==='mxc'&&!useAuthorImage?preview:undefined,
                progress(count,total){
                    if(!signal.aborted)setStatus(count===total?'正在写入并校验 '+extension(format)+'…':
                        '正在打包源文件 '+count+' / '+total);
                }});
            signal.throwIfAborted();
            if('path' in output){
                setSaved(output);
                setStatus('已保存 · '+output.path);
                reportOutput(output,'saved');
                return;
            }
            setResult(output);
            await send(output,signal);
        },reason=>{
            if(reason instanceof ReviewRequired){
                const losses=planFor(reason.report,format)?.issues.length;
                setReport(reason.report);
                setStatus(reason.message);
                // A new count triggers the compatibility notice above.
                if(!losses||losses===plan?.issues.length)notice?.('warning','源模型已变化，请重新核对');
                return;
            }
            setStatus('');
            notice?.('error',exportError(reason,'模型导出失败，请查看详情'));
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
                        onChange={event=>{notice?.();setName(event.target.value);setSaved(undefined);setStatus('');setError('')}}/></label>
                    <p className="stats">{filename||'请输入有效文件名'}</p>
                </div>
            </div>
            {desktop&&<div className="pick-destination"><button type="button" disabled={pending} onClick={chooseLocation}>选择保存位置</button>
                <p className="stats">{location?.path||'保存时选择目录'} · 同名文件将自动编号</p></div>}
            {bundle.warnings?.map((text,i)=><p key={i} role="alert">{text}</p>)}
            {format==='mxc'&&<p className="stats">MXC · 脚本版本 {source.declaredVersion||'3.0.0'}{source.declaredVersion?'（模型声明）':''}</p>}
            {!result&&!saved&&warning&&<AnimationReview items={[{notice:warning}]}/>}
            <IdentityNote format={format}/>
            {saved&&<p className="stats">已回读 · {size(saved.size)} · {saved.warnings} 条提示</p>}
            {format==='mxc' && plan && !plan.issues.some(i=>i.code==='physicsSize')&&bundle.targets.some(t=>t.physics)&&<p className="stats">此模型包含 Jolt 物理。MXC 导出会编译并回读校验物理定义。</p>}
            {format==='ysm-v3'&&<p className="stats">未声明行为版本时使用 2.6.5。模型标识可能与游戏导出不同。</p>}
            {needsCheck&&(checkError?<div>
                <p role="alert">格式检查未完成 · {checkError}</p>
                <button type="button" onClick={()=>{notice?.();setCheckError('');retry(n=>n+1)}}>重新检查</button>
            </div>:<p role="status">正在检查格式兼容性…</p>)}
            {review&&report&&!result&&<ExportReview key={format} items={[{report}]} format={format}/>}
        {layout&&!result?<LegacyReview items={[{reason:layout}]} format={format}/>:
            !compiled(format)&&<p>YSM {format.slice(4)} 会保留下方列出的全部源文件。请核对分享范围和目标模组版本。</p>}
            <button type="button" className="export-list" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>
                {expanded?'收起':'查看'}源文件（{source.files.size}）</button>
            {expanded&&<ul>{Array.from(source.files,([path,file])=>
                <li key={path}>{path}<span>{size(file.size)}</span></li>)}</ul>}
            {missingPreview&&previewError&&<div>
                <p role="alert">{previewError}</p>
                <button type="button" disabled={pending} onClick={()=>{notice?.();setPreviewError('')}}>重试预览图</button>
            </div>}
            {error&&<p role="alert">{error}</p>}
            {status&&<p role="status">{status}</p>}
            {pending&&<progress aria-label="正在导出模型"/>}
            {result&&<div className="export-result">
                {!compiled(format)&&<p className="stats">已回读并逐字节核对全部源文件</p>}
                {format==='ysm-v3'&&<p className="stats">YSM v3 · 内部版本 32 · 已通过回读校验</p>}
                <p className="stats">{size(result.file.size)}{format==='mxc'&&(result.authorPreview?' · 已保留作者预览图':' · 已嵌入生成预览图')}</p>
                {result.modelId&&<p className="stats">模型标识 {result.modelId}</p>}
                {result.warnings>0&&<p role="alert">转换产生 {result.warnings} 条诊断，请核对导出模型。</p>}
            </div>}
            {review&&(saved||result)&&<p className="stats">本次导出已舍弃 {plan!.issues.length} 项不兼容内容，源模型未改动。</p>}
            <div className="export-buttons">
                <button type="button" onClick={dismiss}>{pending?'取消导出':'关闭'}</button>
            {layout&&!result?<div className="review-actions">
                <button type="button" disabled={disabled} onClick={()=>void submit(true)}>仅封装源文件 .ysm</button>
                {compiled(defaultFormat)&&<button type="button" className="accent" disabled={pending}
                    onClick={()=>changeFormat(defaultFormat)}>改用 MXC</button>}
            </div>:review&&report&&!result?<div className="review-actions">
                    <button type="button" className="discard-export" disabled={disabled}
                        onClick={()=>void submit(true)}>舍弃并导出 {extension(format)}</button>
                    <FormatSwitch items={[{report}]} format={format} change={changeFormat} disabled={pending}/>
                </div>:<button className="accent" type="submit" disabled={disabled}>
                        {warning&&!saved&&!result?'仍要导出':desktop?'保存':(result?'再次':'')+saveAction} {extension(format)}</button>}
            </div>
        </form>
    </dialog>;
}
