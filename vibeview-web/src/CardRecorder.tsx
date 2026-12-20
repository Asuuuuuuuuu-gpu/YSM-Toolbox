import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {cardFileName,cardSequence,cardSource,cardTiming,maxSeconds} from './catalogTake';
import {createCardStudio} from './catalogCanvas';
import {recordCard,type PaintCard} from './recordCard';
import {size,useExportDialog} from './exportShared';
import {useRecordingActions} from './RecordingActions';
import {Icon} from './icons';
import {keyOf,keyLabel,ariaKey} from './bindings';
import {usePreferences} from './usePreferences';
import type {Bundle} from './types';
import './cardRecorder.css';

type Studio=Awaited<ReturnType<typeof createCardStudio>>;
const message=(e:unknown)=>e instanceof Error?e.message:String(e);

export function CardRecorder({bundle,initialLighting,close}:{bundle:Bundle;initialLighting:boolean;close:()=>void}){
    const {dialog,dismiss,pending,run,status,setStatus}=useExportDialog(close,'已取消');
    const recordKey=usePreferences().settings.bindings.record;
    const source=useMemo(()=>cardSource(bundle),[bundle]);
    const [choice,setChoice]=useState(source.choices[0]);
    const [time,setTime]=useState<string>();
    const [match,setMatch]=useState(true);
    const [loop,setLoop]=useState(true);
    const [fps,setFps]=useState(20);
    const [scale,setScale]=useState(5);
    const [art,setArt]=useState(true);
    const [names,setNames]=useState(true);
    const [lighting,setLighting]=useState(initialLighting);
    const [studio,setStudio]=useState<Studio>();
    const [failure,setFailure]=useState('');
    const [frames,setFrames]=useState(0);
    const [result,setResult]=useState<{file:Blob;url:string}>();
    const [paused,setPaused]=useState(false);
    const canvas=useRef<HTMLCanvasElement>(null);
    const recordButton=useRef<HTMLButtonElement>(null);
    const paint=useRef<PaintCard>(undefined);
    const stop=useRef(false);
    const preview=useRef<{sample:ReturnType<typeof cardSequence>;index:number}>(undefined);
    const matched=match && !!choice.duration;
    const custom=time??String(Math.min(choice.seconds,maxSeconds));
    const seconds=matched?choice.duration!:Number(custom);
    const valid=matched || (seconds>=.01 && seconds<=maxSeconds);
    const timing=useMemo(()=>cardTiming(valid?seconds:choice.seconds,fps),[valid,seconds,choice,fps]);
    const recording=pending && !result;
    const ready=!!studio && !failure;
    const filename=cardFileName(source.label.text,choice.id);
    const {unsaved,actions,cancel}=useRecordingActions({recording,file:result?.file,filename,close,exitLabel:'关闭',
        retake:()=>{setResult(undefined);setStatus('')}});

    useEffect(()=>{
        const life=new AbortController();
        void createCardStudio(bundle,source,life.signal).then(studio=>{
            if(!life.signal.aborted)setStudio(()=>studio);
        }).catch(e=>{if(!life.signal.aborted)setFailure(message(e))});
        return ()=>life.abort();
    },[source,bundle]);
    useEffect(()=>{
        if(!studio||!canvas.current)return;
        try{paint.current=studio.prepare(canvas.current,scale,art,names,lighting)}
        catch(e){setFailure(message(e))}
        return ()=>{paint.current=undefined};
    },[studio,scale,art,names,lighting]);
    useEffect(()=>{preview.current=undefined},[source,choice,scale,art,names,lighting,timing,loop,pending]);
    useEffect(()=>{
        if(!ready||pending||result||!paint.current)return;
        if(paused && preview.current)return;
        let timer:number;
        const draw=()=>{
            if(stop.current || !paint.current)return;
            try{
                if(!preview.current||preview.current.index===timing.count)
                    preview.current={sample:cardSequence(source,choice.id,timing,loop),index:0};
                const cursor=preview.current;
                paint.current(cursor.sample(cursor.index++));
                if(!loop && cursor.index===timing.count)setPaused(true);
                else if(!paused)timer=window.setTimeout(draw,1000*timing.step);
            }catch(e){setFailure(message(e))}
        };
        draw();
        return ()=>clearTimeout(timer);
    },[ready,pending,result,choice,source,timing,loop,paused,art,names,lighting,scale]);
    useEffect(()=>()=>{if(result)URL.revokeObjectURL(result.url)},[result]);

    function toggle(){
        if(recording){stop.current=true;return}
        if(!ready||!paint.current||!valid||result)return;
        // The settings are disabled and the preview button disappears on
        // start. Keep keyboard focus on the same control for the second F9.
        recordButton.current?.focus({preventScroll:true});
        const render=paint.current;
        stop.current=false;
        setFrames(0);setStatus('');
        void run(async signal=>{
            try{
                const {file}=await recordCard(source,choice.id,render,seconds,fps,!art,loop,signal,()=>stop.current,setFrames);
                signal.throwIfAborted();
                setResult({file,url:URL.createObjectURL(file)});
            }finally{stop.current=false}
        },error=>setStatus(message(error)));
    }
    const latest=useRef(toggle);
    useLayoutEffect(()=>{latest.current=toggle});
    useEffect(()=>{
        const modal=dialog.ref.current;
        function shortcut(e:KeyboardEvent){
            if(!modal?.open || e.defaultPrevented || !recordKey || keyOf(e)!==recordKey)return;
            if((e.target instanceof HTMLInputElement && e.target.type==='number'||e.target instanceof HTMLSelectElement)
                && !/^F\d+$/.test(recordKey))return;
            // Disabling a field or removing the retry button can leave focus
            // on body. Never take shortcuts from another dialog.
            if(e.target!==document.body && (!(e.target instanceof Element) || e.target.closest('dialog')!==modal))return;
            e.preventDefault();
            if(!e.repeat&&!e.isComposing)latest.current();
        }
        // Local commands run before the workspace suppresses browser F5.
        document.addEventListener('keydown',shortcut);
        return ()=>document.removeEventListener('keydown',shortcut);
    },[dialog.ref,recordKey]);
    return <dialog ref={dialog.ref} className="export-dialog card-recorder" aria-label="录制选模动画"
        data-unsaved-recording={unsaved?'':undefined}
        onCancel={e=>{e.preventDefault();if(result)cancel();else if(recording)toggle();else dismiss()}}>
        <h3>录制选模动画<small>GIF</small></h3>
        <div className="take-body">
            <figure>
                <div className="take-view">
                    <canvas hidden={!!result} ref={canvas} aria-label="选模动画预览"/>
                    {result&&<img src={result.url} alt="录制成片"/>}
                    {!ready&&<span>{failure?'预览不可用':'正在准备…'}</span>}
                </div>
                <figcaption>{result?<button onClick={()=>setResult({...result,url:URL.createObjectURL(result.file)})}>
                    <Icon name="refresh"/>重播成片</button>:recording?'正在录制':<button disabled={!ready} onClick={()=>setPaused(!paused)}>
                    <Icon name={paused?'play':'pause'}/>{paused?'播放预览':'暂停预览'}</button>}</figcaption>
            </figure>
            <div className="take-settings">
                <strong title={source.label.text}>{source.label.text}</strong>
                <fieldset disabled={pending||!!result}>
                    <label>选模动作<select title={choice.key} value={choice.id} onChange={e=>{
                        const next=source.choices.find(item=>item.id===e.target.value)!;
                        setChoice(next);setPaused(false);setStatus('');
                    }}>
                        {source.choices.map(item=><option key={item.id} value={item.id}>{item.label} · {item.key||'默认姿势'}</option>)}
                    </select></label>
                    <div className="take-checks take-match">
                        <label><input type="checkbox" checked={matched} disabled={!choice.duration}
                            onChange={e=>{setMatch(e.target.checked);setPaused(false)}}/>匹配动画时长</label>
                        {!choice.duration&&<small>动作未声明时长</small>}
                    </div>
                    <div className="take-pair">
                        <label>时长（秒）<input type="number" min=".01" max={matched?undefined:maxSeconds} step=".01"
                            disabled={matched} value={matched?choice.seconds:custom}
                            aria-invalid={!valid} onChange={e=>setTime(e.target.value)}/></label>
                        <label>帧率<select value={fps} onChange={e=>setFps(Number(e.target.value))}>
                            {[12,20,24,30].map(n=><option key={n} value={n}>{n} FPS</option>)}
                        </select></label>
                    </div>
                    <label>输出尺寸<select value={scale} onChange={e=>setScale(Number(e.target.value))}>
                        {[3,5,10].map(n=><option key={n} value={n}>{52*n} × {90*n}</option>)}
                    </select></label>
                    <div className="take-checks">
                        <label><input type="checkbox" checked={art} onChange={e=>setArt(e.target.checked)}/>背景与边框</label>
                        <label><input type="checkbox" checked={names} onChange={e=>setNames(e.target.checked)}/>模型名称</label>
                        <label title="仅对录制窗口的模型应用近似 Minecraft 原版实体光照">
                            <input type="checkbox" checked={lighting} onChange={e=>setLighting(e.target.checked)}/>原版光照
                        </label>
                    </div>
                    <div className="take-checks take-end" role="radiogroup" aria-label="播放结束">
                        <label><input type="radio" name="take-end" checked={!loop}
                            onChange={()=>{setLoop(false);setPaused(false)}}/>停止在最后一帧</label>
                        <label><input type="radio" name="take-end" checked={loop}
                            onChange={()=>{setLoop(true);setPaused(false)}}/>循环播放</label>
                    </div>
                </fieldset>
                <p className="stats">{!valid?'时长范围为 0.01 至 30 秒':result?frames+' 帧 · '+size(result.file.size):
                    recording?'已生成 '+frames+' / '+timing.count+' 帧':timing.count+' 帧 · '+(art?'完整卡片':'透明底色')}</p>
                {recording&&<progress aria-label="录制进度" max={timing.count} value={frames}/>}
                {matched&&seconds>maxSeconds&&!result&&<p className="stats" role="note">
                    动作超过 {maxSeconds} 秒，GIF 可能超过 96 MiB。{recording?'可提前停止录制。':'可取消匹配，改录较短的片段。'}</p>}
            </div>
        </div>
        {art&&studio?.warning&&!failure&&<p className="stats" role="note">{studio.warning}</p>}
        {failure?<p role="alert">{failure}</p>:status&&<p role="status">{status}</p>}
        {result?actions:<div className="export-buttons">
            <button onClick={dismiss}>{pending?'取消':'关闭'}</button>
            <button ref={recordButton} className="accent" disabled={!ready||!valid} onClick={toggle} aria-keyshortcuts={ariaKey(recordKey)}>
                <Icon name={recording?'pause':'record'}/>{recording?'停止录制':'开始录制'} {recordKey&&<kbd>{keyLabel(recordKey)}</kbd>}
            </button>
        </div>}
    </dialog>;
}
