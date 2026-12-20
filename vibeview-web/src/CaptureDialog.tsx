import {useEffect,useState} from 'react';
import type {Viewport} from './scene';
import type {Bundle} from './types';
import type {CaptureFrame} from './capture';
import {captureName} from './captureUi';
import {captureCard,drawCapture,encodePng,type CardLayers} from './captureSave';
import {CaptureFields,CaptureStage,initialPlan,plannedSize,sizeIssue,type CapturePlan} from './CaptureFraming';
import {usePreferences} from './usePreferences';
import {download,size,useExportDialog} from './exportShared';
import {Icon} from './icons';
import './capture.css';

type Shot={frame:CaptureFrame;name:string;card?:Bundle};
export type Snapshot=Shot|{error:string};
const message=(e:unknown)=>e instanceof Error?e.message:String(e);

// Read the last completed frame on the input event, before React can pause
// playback, release a movement key or transfer focus to the modal.
export function snapshot(view:Viewport|null|undefined,name:string,card?:Bundle):Snapshot{
    try{
        if(!view)throw Error('模型尚未显示，请在加载完成后重试');
        return {frame:view.captureFrame(),name,card};
    }catch(e){return {error:message(e)}}
}

export function CaptureDialog({source,close}:{source:Snapshot;close:()=>void}){
    const {dialog,dismiss,pending,run,status,setStatus}=useExportDialog(close,'已取消');
    const {settings}=usePreferences();
    const shot='frame' in source?source:undefined;
    const [plan,setPlan]=useState(()=>shot&&initialPlan(shot.frame,settings.capture,!!shot.card));
    const [layers,setLayers]=useState<CardLayers>();
    const [result,setResult]=useState<{file:Blob;url:string}>();
    const [error,setError]=useState('error' in source?source.error:'');
    const [actual,setActual]=useState(false);
    useEffect(()=>{
        if(!shot)return;
        let closed=false;
        if(shot.card)void captureCard(shot.card,shot.name).then(value=>{
            if(!closed)setLayers(value);
        },e=>{if(!closed)setError(message(e))});
        return ()=>{closed=true;shot.frame.dispose()};
    },[shot]);
    useEffect(()=>()=>{if(result)URL.revokeObjectURL(result.url)},[result]);
    function reset(){
        setStatus('');setError('');setActual(false);setResult(undefined);
    }
    function change(patch:Partial<CapturePlan>){
        setPlan(prev=>prev&&{...prev,...patch});
        if(error||status)reset();
    }
    const ready=shot&&plan&&(!shot.card||layers);
    const fields=ready?{frame:shot.frame,plan,card:layers,change}:undefined;
    const output=fields&&plannedSize(fields.frame,fields.plan,!!layers);
    const issue=output&&sizeIssue(output);
    function preview(){
        if(!fields||!output||issue)return;
        reset();
        void run(async signal=>{
            const {frame,plan,card}=fields;
            const image=drawCapture(frame,{...output,crop:plan.crop,camera:plan.locked??plan.camera},plan.quality,card);
            const file=await encodePng(image,signal);
            signal.throwIfAborted();
            setResult({file,url:URL.createObjectURL(file)});
        },e=>setError(message(e)));
    }
    function save(){
        if(!shot||!result)return;
        setError('');setStatus('');
        void run(async signal=>{
            const name=layers?.label.text??shot.name;
            const saved=await download(result.file,captureName(name,!!layers),signal);
            if(!signal.aborted)setStatus(saved);
        },e=>setError(message(e)));
    }
    return <dialog {...dialog} className="export-dialog capture-dialog" aria-label="高清截图">
        <h3>高清截图
            <small>{output&&output.width+' × '+output.height}{result&&' · '+size(result.file.size)}</small>
            {result&&<button aria-pressed={actual} onClick={()=>setActual(!actual)}>{actual?'适应窗口':'原始大小'}</button>}
        </h3>
        {result?<div className="capture-result" data-actual={actual}><img src={result.url} alt="截图预览"/></div>:
            fields?<div className="capture-body">
                <CaptureStage {...fields}/>
                <fieldset className="capture-fields" disabled={pending}>
                    <CaptureFields {...fields}/>
                    {layers&&plan?.quality.art&&layers.warning&&<small role="note">{layers.warning}</small>}
                </fieldset>
            </div>:!error&&<p role="status">正在准备…</p>}
        {(issue||error)?<p role="alert">{issue||error}</p>:status&&<p role="status">{status}</p>}
        <div className="export-buttons">
            <button onClick={dismiss}>取消</button>
            {result?<><button disabled={pending} onClick={reset}>重新取景</button>
                <button className="accent" disabled={pending} onClick={save}><Icon name="download"/>{pending?'正在保存':'保存 PNG'}</button></>:
                <button className="accent" disabled={pending||!fields||!!issue} onClick={preview}>
                    <Icon name="camera"/>{pending?'正在生成':'预览 PNG'}
                </button>}
        </div>
    </dialog>;
}
