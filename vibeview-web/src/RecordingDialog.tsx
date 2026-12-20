import {useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ariaKey,editing,keyLabel,keyOf} from './bindings';
import {usePreferences} from './usePreferences';
import {useRecordingActions} from './RecordingActions';
import {size} from './exportShared';
import {Icon} from './icons';
import {CaptureDialog,type Snapshot} from './CaptureDialog';
import {CaptureStage,CaptureFields,initialPlan,plannedSize,sizeIssue,type CapturePlan} from './CaptureFraming';
import {RecordingDefaults} from './CaptureOptions';
import {captureName} from './captureUi';
import type {CaptureFrame} from './capture';
import {createClipPreview,sequenceTiming} from './captureSource';
import {cardSource,type CardAction} from './catalogTake';
import {createRecordingCard,type RecordingCard} from './recordingCard';
import {runRecording,type Detail,type Phase,type RecordJob} from './recordingSession';
import {recordingLimits,recordingSupport,type RecordingFormat,type RecordingResult} from './recordEncoder';
import {RecordingPlayback} from './RecordingPlayback';
import './recording.css';

type Props={source:Snapshot;detail?:Detail;lighting:boolean;close:()=>void;unfreeze?:(live:boolean)=>void};
type Shot=Extract<Snapshot,{frame:CaptureFrame}>;
type Preview=Awaited<ReturnType<typeof createClipPreview>>;
const formats={gif:'GIF 动图',png:'PNG 序列（ZIP）',webm:'WebM 视频',mp4:'MP4 视频'};
const message=(e:unknown)=>e instanceof Error?e.message:String(e);
const fpsText=(t:number)=>t.toFixed(2)+' s';
const empty={time:0,frames:0,dropped:0};

export function RecordingDialog(props:Props){
    return 'frame' in props.source?<Studio {...props} source={props.source}/>:<CaptureDialog source={props.source} close={props.close}/>;
}
function Studio({source,detail,close,lighting,unfreeze}:Props&{source:Shot}){
    const {settings:{capture,bindings}}=usePreferences();
    const {frame,card:bundle,name}=source;
    const modal=useRef<HTMLDialogElement>(null);
    const surface=useRef<HTMLCanvasElement>(null);
    const recordButton=useRef<HTMLButtonElement>(null);
    const pointer=useRef({hover:false,selected:false});
    const request=useRef<RecordJob>(undefined);
    const [phase,setPhase]=useState<Phase>('idle');
    const [countdown,setCountdown]=useState(0);
    const [progress,setProgress]=useState(empty);
    const [card,setCard]=useState<RecordingCard>();
    const [preview,setPreview]=useState<Preview>();
    const [result,setResult]=useState<RecordingResult>();
    const [status,setStatus]=useState('');
    const [error,setError]=useState('');
    const [warning,setWarning]=useState('');
    const [reasons,setReasons]=useState<Partial<Record<RecordingFormat,string>>>({});
    const [plan,setPlan]=useState(()=>initialPlan(frame,capture,!!bundle));
    const {quality}=plan;
    const [format,setFormat]=useState<RecordingFormat>('png');
    const [repeat,setRepeat]=useState(true);
    const actions=useMemo(()=>bundle?
        cardSource(bundle).choices.map(c=>({key:c.id as string,label:c.label+' · '+(c.key||'默认姿势'),duration:c.duration??0})):
        Object.entries(detail!.target.animations).map(([key,clip])=>({key,label:key,duration:clip.duration||0})),[detail,bundle]);
    const [choice,select]=useState(()=>actions.find(item=>item.key===detail?.runtime?.session.action)??actions[0]);
    const [live,setLive]=useState(!choice||!!detail?.pose||!!detail?.runtime?.motion||detail?.runtime?.session.mode==='simulation');
    const [start,setStart]=useState('0');
    const [end,setEnd]=useState(String(choice?.duration||3));
    const [loops,setLoops]=useState('1');
    const [cursor,seek]=useState(0);
    const output=plannedSize(frame,plan,!!bundle);
    const {width,height}=output;
    const transparent=bundle?!quality.art:quality.transparent;
    const options=useMemo(()=>({format,width,height,transparent,loop:repeat,fps:quality.fps}),
        [format,width,height,transparent,repeat,quality.fps]);
    const limit=recordingLimits(options);
    const busy=phase!=='idle';
    const interactive=live&&(phase==='countdown'||phase==='shooting');
    const hud=!!detail&&interactive;
    const stem=captureName(card?.layers.label.text??name,!!bundle).replace(/(?:-截图)?\.png$/,'');
    const filename=stem+(live?'-自由录制':'-单动画')+'.'+(result?.extension??'');
    const {unsaved,actions:resultActions,cancel}=useRecordingActions({
        recording:phase==='shooting'||phase==='finishing',file:result?.file,filename,close,retake:reset,
    });
    useLayoutEffect(()=>{
        const bar=document.querySelector<HTMLElement>('.topbar');
        if(!hud||!bar)return;
        bar.inert=true;
        return ()=>{bar.inert=false};
    },[hud]);

    useLayoutEffect(()=>{
        const el=modal.current!;
        if(hud)el.close();
        else if(!el.open)el.showModal();
        unfreeze?.(hud);
    },[hud,unfreeze]);
    useEffect(()=>()=>{
        request.current?.cancel.abort();
        frame.dispose();
    },[frame]);
    useEffect(()=>()=>result?.dispose(),[result]);
    useEffect(()=>{
        if(!bundle)return;
        const life=new AbortController();
        void createRecordingCard(bundle,life.signal).then(value=>{
            if(!life.signal.aborted)setCard(value);
        }).catch(e=>{if(!life.signal.aborted)setError(message(e))});
        return ()=>life.abort();
    },[bundle]);
    useEffect(()=>{
        let active=true;
        const keys=Object.keys(formats) as RecordingFormat[];
        void Promise.all(keys.map(async format=>[format,await recordingSupport({...options,format})])).then(values=>{
            if(active)setReasons(Object.fromEntries(values));
        }).catch(e=>{if(active)setError(message(e))});
        return ()=>{active=false};
    },[options]);
    useEffect(()=>{
        if(!detail||live||!choice||busy||result){setPreview(undefined);return}
        const life=new AbortController();
        void createClipPreview({...detail,signal:life.signal,key:choice.key,fps:quality.fps}).then(value=>{
            if(!life.signal.aborted)setPreview(value);
        }).catch(e=>{if(!life.signal.aborted)setError(message(e))});
        return ()=>{life.abort();setPreview(undefined)};
    },[detail,live,choice,busy,result,quality.fps]);
    const [cardImage,setCardImage]=useState<CaptureFrame>();
    useLayoutEffect(()=>{
        if(!card||live||!choice||busy||result){setCardImage(undefined);return}
        const life=new AbortController();
        const id=requestAnimationFrame(()=>{
            const sample=card.single(choice.key as CardAction,quality.fps);
            void sample(cursor,0,life.signal).then(()=>{
                if(!life.signal.aborted)setCardImage({...frame,render:options=>card.raw({...options,lighting})});
            }).catch(e=>{if(!life.signal.aborted)setError(message(e))});
        });
        return ()=>{cancelAnimationFrame(id);life.abort()};
    },[card,live,choice,busy,result,frame,lighting,quality.fps,cursor]);
    const image=useMemo<CaptureFrame>(()=>live?frame:cardImage??(!preview?frame:
        {...frame,render:options=>preview.draw(cursor,{...options,lighting})}),[live,frame,preview,cardImage,lighting,cursor]);
    const timing={start:+start,end:+end,loops:+loops,fps:quality.fps};
    let invalid='',count=0;
    if(!live){
        if(!choice||!start||!end||!loops||choice.duration>0&&(+end>choice.duration||+start>=choice.duration))
            invalid='请在动作时长内设置起止时间';
        else try{
            const total=sequenceTiming(timing);
            count=total.count;
            if(total.seconds>limit.seconds||+end>Math.max(limit.seconds,choice.duration||0))invalid='请缩短片段或减少循环次数';
        }catch(e){invalid=message(e)}
    }
    const issue=invalid||sizeIssue(output)||reasons[format];
    const disabled=!!issue||!!bundle&&!card;
    const change=(patch:Partial<CapturePlan>)=>setPlan(value=>({...value,...patch}));
    function stop(){
        const job=request.current;
        if(!job)return;
        if(phase==='countdown'&&quality.countdown){job.cancel.abort();return}
        job.early=true;
        job.stop?.();
    }
    function reset(){
        setResult(undefined);setStatus('');setWarning('');setError('');setProgress(empty);
    }
    function dismiss(){
        if(busy){request.current?.cancel.abort();return}
        if(result)cancel();
        else close();
    }
    async function startTake(){
        if(request.current||disabled||result)return;
        recordButton.current?.focus({preventScroll:true});
        reset();
        const job:RecordJob={cancel:new AbortController(),early:false};
        request.current=job;
        pointer.current={hover:false,selected:false};
        setPhase('arming');setCountdown(0);
        let reported=-1;
        try{
            const take=await runRecording({key:choice?.key,...timing,options,detail,card,plan,live,lighting,
                adjustCamera:plan.camera!==frame.camera,pointer:pointer.current,display:()=>surface.current!,
                phase:setPhase,countdown:setCountdown,progress:(time,encoder)=>{
                    if(time-reported<.08)return;
                    reported=time;
                    setProgress({time,frames:encoder.frames,dropped:encoder.dropped});
                }},job);
            if(job.cancel.signal.aborted){take.result.dispose();return}
            setResult(take.result);
            if(take.limited)setWarning('达到录制上限，已保留生成的画面。');
        }catch(e){
            if(!job.cancel.signal.aborted)setError(message(e));
            else setStatus('已取消录制');
        }finally{
            job.cancel.abort();request.current=undefined;
            setPhase('idle');setCountdown(0);
        }
    }
    function toggle(){if(busy)stop();else void startTake()}
    const latest=useRef(toggle);
    useLayoutEffect(()=>{latest.current=toggle});
    const key=bindings.record;
    useEffect(()=>{
        function shortcut(e:KeyboardEvent){
            if(!key||e.defaultPrevented||e.isComposing||keyOf(e)!==key||result)return;
            const focused=e.target;
            if(focused instanceof Element&&focused.closest('input:not([type=checkbox],[type=radio],[type=range]),textarea,[contenteditable=true],[role=textbox]'))return;
            if(focused instanceof HTMLSelectElement&&!/^F\d+$/.test(key))return;
            if(hud&&editing(focused))return;
            e.preventDefault();e.stopPropagation();
            if(!e.repeat)latest.current();
        }
        document.addEventListener('keydown',shortcut,true);
        return ()=>document.removeEventListener('keydown',shortcut,true);
    },[key,result,hud]);
    const controls={plan,frame:image,change,card:card?.layers};
    const pending=phase==='finishing';
    const label=pending?'正在编码':phase==='countdown'&&countdown?'取消倒计时':busy?'停止录制':'开始录制';
    const stats=phase==='countdown'&&countdown?countdown+' 秒后开始':phase==='arming'?'正在准备…':
        fpsText(progress.time)+' · '+progress.frames+' 帧'+(progress.dropped?' · 丢帧 '+progress.dropped:'');
    const command=<button ref={recordButton} className="accent" disabled={pending||!busy&&disabled} aria-label={label}
        aria-keyshortcuts={ariaKey(key)} onClick={toggle}><Icon name={busy?'pause':'record'}/>{label}{key&&<kbd>{keyLabel(key)}</kbd>}</button>;
    return <>
        {hud&&<div className="record-hud" data-recording-active=""><output>{stats}</output>{command}</div>}
        <dialog ref={modal} className="export-dialog capture-dialog recording-dialog" aria-label="动画录制"
            data-unsaved-recording={unsaved?'':undefined}
            onCancel={e=>{e.preventDefault();if(busy)stop();else dismiss()}}>
            <h3>动画录制<small>{result?result.frames+' 帧 · '+fpsText(result.duration)+' · '+size(result.file.size):width+' × '+height}</small></h3>
            {result?<RecordingPlayback result={result}/>:<div className="capture-body">
                {bundle&&live?<div className="capture-stage">
                    <div className="capture-mat">
                        <button className="interactive-card capture-frame" aria-label="互动选模卡片" data-tool="card"
                            onPointerEnter={()=>{pointer.current.hover=true}} onPointerLeave={()=>{pointer.current.hover=false}}
                            onClick={()=>{pointer.current.selected=!pointer.current.selected}}>
                            <canvas ref={surface} width={260} height={450} hidden={!interactive}/>
                            {!interactive&&card&&<CardStill frame={frame} card={card} plan={plan}/>}
                        </button>
                    </div>
                    <small>录制时移入、移出或点按卡片可切换动作。</small>
                </div>:<CaptureStage {...controls}/>}
                <fieldset className="capture-fields" disabled={busy}>
                    <div className="capture-tools take-modes">
                        <button aria-pressed={!live} disabled={!actions.length} onClick={()=>setLive(false)}>单动画录制</button>
                        <button aria-pressed={live} onClick={()=>setLive(true)}>自由录制</button>
                    </div>
                    {live?<small>{bundle?'点击卡片可选中或取消选中。':plan.locked?'保留锁定镜头，可在视口中继续操作。':'跟随当前视角。录制时可在视口中操作。'}</small>:
                        choice&&<>
                            <label>动作<select aria-label="录制动作" value={choice.key} onChange={e=>{
                                const next=actions.find(item=>item.key===e.target.value)!;
                                select(next);setStart('0');setEnd(String(next.duration||3));seek(0);setError('');
                            }}>{actions.map(c=><option key={c.key} value={c.key}>{c.label}</option>)}</select></label>
                            <div className="capture-pair">
                                <label>起点<input aria-label="起点秒数" value={start} type="number" step=".01" min={0}
                                    onChange={e=>{setStart(e.target.value);seek(Math.max(0,Math.min(+e.target.value,choice.duration||limit.seconds)))}}/></label>
                                <label>终点<input aria-label="终点秒数" value={end} type="number" step=".01" min={0}
                                    onChange={e=>setEnd(e.target.value)}/></label>
                            </div>
                            <label>预览<input type="range" aria-label="动作预览" min={0} max={choice.duration||Math.min(limit.seconds,+end||3)}
                                step=".001" value={cursor} onChange={e=>seek(+e.target.value)}/><output>{fpsText(cursor)}</output></label>
                            <div className="capture-pair">
                                <label>循环次数<input type="number" min={1} value={loops} onChange={e=>setLoops(e.target.value)}/></label>
                                <output>{count} 帧</output>
                            </div>
                        </>}
                    <label>格式<select aria-label="录制格式" value={format} onChange={e=>setFormat(e.target.value as RecordingFormat)}>
                        {Object.entries(formats).map(([value,title])=>{
                            const reason=reasons[value as RecordingFormat];
                            return <option key={value} value={value} disabled={!!reason} title={reason}>{title}{reason?' · 不可用':''}</option>;
                        })}
                    </select></label>
                    {!issue&&(reasons.mp4||reasons.webm)&&<small className="video-reason">
                        {reasons.mp4&&reasons.webm&&reasons.mp4!==reasons.webm?'当前设备无法编码此画幅的视频，请调整尺寸、帧率或输出格式。':
                            reasons.mp4||reasons.webm}
                    </small>}
                    <RecordingDefaults settings={quality} change={patch=>change({quality:{...quality,...patch}})}/>
                    {format==='gif'&&<label><input type="checkbox" checked={repeat} onChange={e=>setRepeat(e.target.checked)}/>GIF 循环播放</label>}
                    <small>{format==='gif'?'GIF 仅支持全透明或不透明，帧间隔按厘秒取整。':format==='png'?'ZIP 包含逐帧 PNG 和时间表。':'视频不含声音和透明通道。'}
                        {format==='gif'&&quality.fps===60&&'部分播放器会放慢高帧率 GIF，可改用 30 FPS 或 PNG 序列。'}
                        上限 {limit.seconds} 秒或 {limit.bytes/1048576} MiB。</small>
                    <CaptureFields {...controls}/>
                    {quality.art&&card?.layers.warning&&<small>{card.layers.warning}</small>}
                </fieldset>
            </div>}
            {error||!result&&issue?<p role="alert">{error||issue}</p>:status&&<p role="status">{status}</p>}
            {result&&(warning||result.dropped>0)&&<p role="note">{warning}{result.dropped>0&&'丢帧 '+result.dropped+'，可降低帧率或输出尺寸。'}</p>}
            {result?resultActions:<div className="export-buttons">
                <button onClick={dismiss}>{busy?'取消录制':'关闭'}</button>{busy&&<output>{stats}</output>}{!hud&&command}
            </div>}
        </dialog>
    </>;
}

function CardStill({frame,card,plan}:{frame:CaptureFrame;card:RecordingCard;plan:CapturePlan}){
    return <CaptureStage frame={frame} plan={plan} card={card.layers} change={()=>{}}/>;
}
