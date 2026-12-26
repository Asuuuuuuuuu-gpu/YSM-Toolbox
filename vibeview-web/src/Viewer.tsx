import {GameControls} from './WheelPanel';
import {modelLabel} from './modelLabel';
import {rest,worldToModel} from './physics';
import {SoundPanel} from './SoundPanel';
import {DiagnosticsPanel} from './DiagnosticsPanel';
import {CadencePanel,type ObserveFrame} from './CadencePanel';
import {AnimationPanel} from './AnimationPanel';
import {PartVisibilityPanel} from './PartVisibilityPanel';
import {PosePanel,PoseFooter} from './PosePanel';
import type {PoseEditor} from './poseEditor';
import {poseKey,type PosePreset} from './poseSettings';
import type {CustomLayer} from './layerSettings';
import {EffectsPanel} from './EffectsPanel';
import {VisualEffectsPanel} from './VisualEffectsPanel';
import {WorldPanel} from './WorldPanel';
import type {Surroundings} from './gameplay';
import {hasPlaybackScripts} from './expression';
import {EquipmentPanel} from './EquipmentPanel';
import {useCallback,useEffect,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {RefreshButton,type RefreshProps} from './RefreshButton';
import {scenarios,type Scenario} from './playback';
import {initialRuntime,runtime,type Runtime} from './runtime';
import {leaf} from './controller';
import {visible} from './layers';
import {VariablePanel} from './VariablePanel';
import {ExportDialog} from './ExportDialog';
import {useFeedback} from './FeedbackNotice';
import {canExport,hasJolt} from './platform';
import {geometryKey,initialTarget,skinKey} from './modelDefaults';
import {shapeColors,type JoltStatus} from './jolt';
import {Viewport} from './scene';
import {CameraBall} from './CameraBall';
import {CardRecorder} from './CardRecorder';
import {CaptureDialog,snapshot,type Snapshot} from './CaptureDialog';
import {RecordingDialog} from './RecordingDialog';
import type {Detail} from './recordingSession';
import {centerLook,lookLimit} from './look';
import {usePointerLook} from './usePointerLook';
import {ariaKey,blocked,dragBindings,hint,keyLabel,keyOf,modes} from './bindings';
import {usePreferences} from './usePreferences';
import './viewport.css';
import {Icon} from './icons';
import {Backdrop} from './Backdrop';
import type {Bundle,Target} from './types';

type Mode=keyof typeof modes;
const emptyHidden:ReadonlySet<string>=new Set();

function displayNumber(value:number,precision:number){
    return (Math.abs(value)<.5*10**-precision?0:value).toFixed(precision);
}

interface Props extends RefreshProps {
    reportMode:(mode:Mode|undefined)=>void;
    reveal:()=>void;
    vanillaLighting:boolean;
    changeLighting:(enabled:boolean)=>void;
    modelPath:string;
    presets:Record<string,Record<string,number>>;
    storeLayers:(key:string,custom:CustomLayer[])=>void;
    storePose:(key:string,preset:PosePreset)=>void;
    storePreset:(key:string,values?:Record<string,number>)=>void;
    bundle:Bundle;
    active:boolean;
    sourceName:string;
    origin?:number;
    navigate:(id:number)=>void;
}

export function Viewer({bundle,active,reportMode,sourceName,origin,navigate,modelPath,presets,storePreset,storeLayers,storePose,reveal,vanillaLighting,changeLighting,...refresh}:Props){
    const {settings,configuring,gpuFallback}=usePreferences();
    const {bindings,preview,wheelScale,reverseWheel}=settings;
    const contextKey=preview.gpu+'-'+preview.antialias;
    const host=useRef<HTMLDivElement>(null),view=useRef<Viewport|null>(null);
    const camera=useRef<ReturnType<Viewport['cameraState']>>(undefined);
    const [status,setStatus]=useState('');
    const inspector=useRef<HTMLElement>(null);
    const [resourcesOpen,setResourcesOpen]=useState(true);
    function jumpTo(section:string){
        if(section==='resources')setResourcesOpen(true);
        const item=inspector.current?.querySelector<HTMLElement>('.'+section);
        if(!item)return;
        if(item instanceof HTMLDetailsElement)item.open=true;
        item.scrollIntoView({block:'start',behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'instant':'smooth'});
    }
    const first=initialTarget(bundle);
    const [geo,setGeo]=useState(()=>geometryKey(first)),[skin,setSkin]=useState(()=>skinKey(first,bundle.defaultTexture));
    const [exporting,setExporting]=useState(false);
    const [recording,setRecording]=useState(false);
    const [capture,setCapture]=useState<Snapshot>();
    const [studio,setStudio]=useState<{source:Snapshot;detail:Detail}>();
    const [liveTake,unfreeze]=useState(false);
    const suspended=recording||!!capture||!!studio&&!liveTake;
    const screenshot=useCallback(()=>setCapture(snapshot(view.current,bundle.name||sourceName)),[bundle,sourceName]);
    const [contrast,setContrast]=useState(false);
    const [wide,setWide]=useState(false);
    const [editor,setEditor]=useState<PoseEditor>();
    const [hiddenByPart,setHiddenByPart]=useState<Record<string,ReadonlySet<string>>>({});
    const poseDefaults=useRef({ik:false,labels:false});
    // The viewport consumes every sample. Inspector snapshots can update at
    // a lower rate without delaying input, control transitions or sound cues.
    const savedLayers=(t:Target)=>settings.animationLayers[JSON.stringify([modelPath,t.id])];
    const [state,publish]=useState(()=>runtime(initialRuntime,{type:'target',target:first,custom:savedLayers(first)}));
    const live=useRef(state);
    const observe=useRef<ObserveFrame>(undefined);
    const dispatch=useCallback((event:Parameters<typeof runtime>[1])=>{
        live.current=runtime(live.current,event);
        publish(live.current);
    },[]);
    const {session,layers,values,overrides,variables,controllers,mainTime,duration,motion,dynamics}=state;
    const [light,setLight]=useState(15);
    const {action,time,playing,speed,loop}=session;
    const simulating=session.mode==='simulation';
    const mode:Mode=motion?'physics':simulating?'game':'viewer';
    const activeMode=editor?'pose':mode;
    useLayoutEffect(()=>{
        if(!active)return;
        reportMode(activeMode);
        return ()=>reportMode(undefined);
    },[active,activeMode,reportMode]);
    const drag=dragBindings(bindings,activeMode);
    const gesture=[drag.orbit&&keyLabel(drag.orbit)+'旋转',drag.pan&&keyLabel(drag.pan)+(editor?'摆姿或平移':motion?'抓取':'平移'),'滚轮缩放'].filter(Boolean).join(' · ');
    const current=state.target;
    const {notice,feedback}=useFeedback(active&&!suspended&&!configuring&&!liveTake,
        JSON.stringify([refresh.revision,current?.id,geo,activeMode]),exporting);
    const effectNotice=useRef(notice);
    effectNotice.current=notice;
    const effectsReady=useRef(false);
    useLayoutEffect(()=>setExporting(false),[active,bundle]);
    const player=simulating && current?.id==='player' && geo===geometryKey(current);
    const yaw=values.get('ysm.head_yaw')??0,pitch=values.get('ysm.head_pitch')??0;
    const presetKey=JSON.stringify([modelPath,current?.id]);
    const partKey=JSON.stringify([current?.id,geo]);
    const hiddenParts=hiddenByPart[partKey]??emptyHidden;
    const editorRef=useRef(editor);
    editorRef.current=editor;
    const partKeyRef=useRef(partKey);
    partKeyRef.current=partKey;
    const updateHidden=useCallback((key:string,next:ReadonlySet<string>)=>{
        setHiddenByPart(prev=>{
            if(!next.size){
                if(!prev[key]?.size)return prev;
                const copy={...prev};
                delete copy[key];
                return copy;
            }
            return {...prev,[key]:new Set(next)};
        });
    },[]);
    const changeParts=useCallback((next:ReadonlySet<string>)=>updateHidden(partKey,next),[partKey,updateHidden]);
    const bones=current?.geometry[geo],texture=current?.textures[skin],clip=current?.animations[action];
    const activeClips=useMemo(()=>layers.map(layer=>layer.clip),[layers]);
    const mainLayers=layers.filter(layer=>layer.role==='main');
    const seekLimit=duration || Math.max(clip?.timeline?.at(-1)?.time??0,clip?.soundEffects?.at(-1)?.time??0);
    const parallelCount=layers.filter(layer=>layer.role==='after' || layer.role==='before').length;
    const overlayCount=layers.length-mainLayers.length-parallelCount;
    const physics=hasJolt && mode!=='viewer' && geo==='main' && current?.id==='player'?current.physics:undefined;
    const [jolt,setJolt]=useState<JoltStatus>({});
    const [wire,setWire]=useState(false);
    const [grid,setGrid]=useState(true);
    const [forceCulling,setForceCulling]=useState(false);
    const cull=forceCulling || !!current?.forceCulling;
    const [speedLines,setSpeedLines]=useState(preview.speedLines);
    useEffect(()=>setSpeedLines(preview.speedLines),[preview.speedLines]);
    const [restart,setRestart]=useState(0);
    const travel=mode==='game' && current?.id==='player'?state.travel.offset:undefined;
    const moving=travel && (state.driver.jumped!==undefined || state.travel.tether!==rest || state.velocity.some(Boolean));
    const canPlay=!!motion || (simulating && (state.follow || state.look!==centerLook)) || state.driver.manual || !!moving || (!!physics && !physics.error) || layers.length>0 || controllers.size>0
        || !!state.effectFrame || (simulating && hasPlaybackScripts(current?.functions));
    const poseTime=mainLayers[0]?.controller?mainTime:time;
    const visibleActions=mainLayers.filter(layer=>visible(layer,poseTime,values)).map(layer=>layer.key);
    const mainController=(current?.kind??'player')+'.main';
    const missingController=simulating && current?.controllers?.[mainController] && !controllers.has(mainController);
    const changeWorld=useCallback((world:Surroundings)=>dispatch({type:'world',world}),[]);
    const editVariable=useCallback((name:string,value:number|null)=>dispatch({type:'edit',name,value}),[]);
    function simulate(scene:Scenario){
        dispatch({type:'simulate',scene,available:true});
    }
    const rigKey=(edit:PoseEditor)=>poseKey(modelPath,current!.id,geo,edit.rig.topology);
    function switchMode(next:Mode){
        if(next==='pose'){
            if(!view.current || !bones?.length || editor)return;
            const edit=view.current.freezePose(hiddenParts);
            const preset=settings.posePresets[rigKey(edit)];
            if(preset){
                edit.setRigMapping(preset.mapping);
                edit.setRigMode(edit.rig.human?'basic':'full');
                edit.setLimbSettings(preset.limbs);
            }
            edit.ik=poseDefaults.current.ik;
            edit.labels=poseDefaults.current.labels;
            publish(live.current);
            setEditor(edit);
            return;
        }
        if(editor){
            updateHidden(partKey,editor.hidden.model);
            poseDefaults.current={ik:editor.ik,labels:editor.labels};
            setEditor(undefined);
            if(mode===next)return;
        }
        if(next==='game')simulate('idle');
        else if(next==='physics')dispatch({type:'physics'});
        else dispatch({type:'reset'});
    }
    function resetMotion(){
        view.current?.enablePhysics(true);
        setRestart(i=>i+1);
        dispatch({type:'physics'});
    }
    function selectTarget(t:Target){
        if(editor){
            updateHidden(partKey,editor.hidden.model);
            setEditor(undefined);
        }
        poseDefaults.current={ik:false,labels:false};
        setGeo(geometryKey(t));setSkin(skinKey(t,bundle.defaultTexture));
        dispatch({type:'target',target:t,custom:savedLayers(t)});
    }
    const loaded=useRef(bundle);
    useLayoutEffect(()=>{
        if(loaded.current===bundle)return;
        loaded.current=bundle;
        const activeEditor=editorRef.current;
        const activeKey=partKeyRef.current;
        setEditor(undefined);
        setHiddenByPart(prev=>{
            const source=activeEditor?{...prev,[activeKey]:new Set(activeEditor.hidden.model)}:prev;
            const next:Record<string,ReadonlySet<string>>={};
            for(const [key,set] of Object.entries(source)){
                if(!set.size)continue;
                let tid:string|undefined,g:string|undefined;
                try{[tid,g]=JSON.parse(key)}catch{continue}
                const matched=bundle.targets.find(t=>t.id===tid);
                const nextBones=g?matched?.geometry[g]:undefined;
                if(!nextBones?.length)continue;
                const valid=new Set(nextBones.map(b=>b.name));
                const kept=new Set<string>();
                for(const name of set)if(valid.has(name))kept.add(name);
                if(kept.size)next[key]=kept;
            }
            return next;
        });
        const target=bundle.targets.find(t=>t.id===current?.id)??initialTarget(bundle);
        if(view.current)camera.current=view.current.cameraState();
        setGeo(prev=>Object.hasOwn(target.geometry,prev)?prev:geometryKey(target));
        setSkin(prev=>skinKey(target,target.textures[prev]?prev:bundle.defaultTexture));
        setStatus('');
        if(target.id!==current?.id)dispatch({type:'target',target,custom:savedLayers(target)});
        else dispatch({type:'reload',target});
    },[bundle,current?.id]);
    useLayoutEffect(()=>{
        if(!active)return;
        try{
            view.current=new Viewport(host.current!,false,preview,gpuFallback);
            setStatus('');
        }catch(e){setStatus('无法启动 WebGL：'+e)}
        return ()=>{
            const previous=view.current;
            if(!previous)return;
            camera.current=previous.cameraState();
            previous.dispose();
            previous.renderer.forceContextLoss();
            view.current=null;
        };
    },[active,contextKey]);
    const pointer=usePointerLook(view,active && !editor && player && state.follow && playing && !exporting && !suspended && !configuring,contextKey);
    useEffect(()=>{view.current?.enablePhysics(mode==='physics')},[active,contextKey,mode]);
    useEffect(()=>{view.current?.setInput(bindings,activeMode,wheelScale*(reverseWheel?-1:1))},[active,contextKey,bindings,activeMode,wheelScale,reverseWheel]);
    useEffect(()=>{view.current?.setQuality(preview.detailRate,preview.scale)},[active,contextKey,preview.detailRate,preview.scale]);
    useEffect(()=>{
        if(bones)try{view.current?.setGeometry(bones,cull)}catch(e){setStatus('几何读取失败：'+e)}
    },[active,contextKey,bones,cull]);
    useEffect(()=>{view.current?.setHiddenParts(hiddenParts)},[active,contextKey,bones,hiddenParts]);
    useEffect(()=>{
        const viewport=view.current;
        effectsReady.current=false;
        if(!viewport||!active||!current)return;
        let cancelled=false;
        const warn=(message:string)=>{if(!cancelled)effectNotice.current('warning',message)};
        viewport.setEffects(current,geo,skin,warn).then(()=>{
            if(cancelled)return;
            effectsReady.current=true;
            const latest=live.current;
            viewport.setEffectFrame(latest.effectsOff?undefined:latest.effectFrame);
        }).catch(reason=>warn(reason instanceof Error?reason.message:'特效加载失败'));
        return ()=>{cancelled=true};
    },[active,contextKey,current,geo,skin]);
    useEffect(()=>{view.current?.editPose(editor)},[active,contextKey,editor,bones]);
    useEffect(()=>{
        setJolt({error:physics?.error});
        if(active && bones && physics && !physics.error)return view.current?.startJolt(physics,setJolt,mode==='game',(frame,change)=>{
            if(live.current.feedback!==frame.feedback)return;
            live.current={...live.current,...change};
            if(!live.current.session.playing)publish(live.current);
        });
    },[active,contextKey,bones,physics,mode,restart]);
    useEffect(()=>{view.current?.showGrid(grid)},[active,contextKey,grid]);
    useEffect(()=>{view.current?.setVanillaLighting(vanillaLighting)},[active,contextKey,vanillaLighting]);
    useEffect(()=>{view.current?.showShapes(!editor && wire)},[active,contextKey,bones,physics,mode,restart,wire,editor]);
    useEffect(()=>{view.current?.texture(texture??'').catch(e=>setStatus('贴图加载失败：'+e))},[active,contextKey,texture]);
    const presented=useRef<Runtime>(undefined);
    const present=useCallback((frame:Runtime)=>{
        const viewport=view.current;
        if(!viewport)return;
        const {values,session,driver}=frame;
        const travel=mode==='game' && frame.target?.id==='player'?frame.travel.offset:undefined;
        const prone=!!travel && (driver.medium==='crawl'||driver.medium==='glide'||driver.medium==='water');
        const bodyYaw=values.get('query.body_y_rotation');
        viewport.applyEffects(frame.feedback.tints,mode==='game'?light:15);
        if(effectsReady.current)viewport.setEffectFrame(frame.effectsOff?undefined:frame.effectFrame);
        viewport.setMotion(frame.motion,travel,prone);
        viewport.poseFrame(frame.pose,session.age,simulating?worldToModel(frame.position,bodyYaw):undefined,
            player?{yaw:values.get('ysm.head_yaw')??0,pitch:values.get('ysm.head_pitch')??0}:undefined,frame);
        viewport.showMovement(session.age,!editor && player && mode==='game' && session.playing && speedLines?
            worldToModel(frame.velocity,bodyYaw):undefined);
        presented.current=frame;
    },[mode,simulating,player,light,speedLines,editor]);
    useEffect(()=>{presented.current=undefined},[active,contextKey,bones,present,physics,restart]);
    useEffect(()=>{
        // A delayed React commit must never rewind the solver to an older pose.
        if(active && presented.current!==live.current)present(live.current);
    },[active,contextKey,state,present,bones,restart]);
    useEffect(()=>{view.current?.refitIfAutomatic()},[mode]);
    useEffect(()=>{
        if(!bones||!view.current)return;
        if(camera.current){
            view.current.restoreCamera(camera.current);
            camera.current=undefined;
        }else view.current.fit('model');
    },[active,contextKey,bones]);
    // Game clips can change on any input tick. Keep a single animation clock
    // across those changes so takeoff and landing don't each lose a frame.
    const manualDuration=simulating?0:duration;
    useEffect(()=>{
        const viewport=view.current;
        if(!active||editor||configuring||suspended||!playing||!canPlay||!viewport)return;
        let remaining=0;
        return viewport.play(delta=>{
            const previous=live.current;
            if(!previous.session.playing || previous.target!==current || !!previous.motion!==(mode==='physics') ||
                (previous.session.mode==='simulation')!==simulating)return;
            const frame=runtime(previous,mode==='physics'?
                {type:'motion',delta,goal:viewport.takeDragGoal(),look:pointer.current}:
                {type:'tick',delta,duration:manualDuration,look:pointer.current});
            live.current=frame;
            present(frame);
            observe.current?.(delta,frame,viewport);
            remaining-=delta;
            const atEnd=frame.duration>0 && frame.session.time===frame.duration && previous.session.time!==frame.duration;
            if(remaining<=0 || atEnd || !frame.session.playing || frame.session.action!==previous.session.action ||
                frame.session.scene!==previous.session.scene || frame.feedback.sounds.length){
                publish(live.current);
                remaining=1/24;
            }
        });
    },[active,editor,configuring,contextKey,suspended,playing,canPlay,manualDuration,mode,simulating,current,present,pointer]);
    useEffect(()=>{
        if(!active||suspended||configuring||exporting)return;
        const commands=new Map<string,()=>void>();
        if(!refresh.refreshing&&!studio)commands.set(bindings.capture,screenshot);
        commands.set(bindings.fit,()=>{if(activeMode==='physics')resetMotion();view.current?.fit()});
        commands.set(bindings.grid,()=>setGrid(shown=>!shown));
        for(const axis of ['X','Y','Z'] as const)
            commands.set(bindings[`axis${axis}`],()=>view.current?.alignAxis(axis));
        if(activeMode==='game'&&current?.id==='player')commands.set(bindings.hurt,()=>dispatch({type:'hurt'}));
        if(editor){
            commands.set(bindings.undo,()=>editor.undo());
            commands.set(bindings.redo,()=>editor.redo());
            commands.set(bindings.ik,()=>editor.setIK(!editor.ik));
            commands.set(bindings.labels,()=>editor.setLabels(!editor.labels));
        }else if(mode==='physics')commands.set(bindings.reset,resetMotion);
        else if(canPlay){
            const toggle=()=>dispatch({type:'toggle',duration:live.current.duration});
            commands.set(bindings.play,toggle);
            commands.set(bindings.restart,()=>{dispatch({type:'seek',time:0});toggle()});
        }
        commands.delete('');
        function shortcut(e:KeyboardEvent){
            if(blocked(e,'viewer'))return;
            const action=commands.get(keyOf(e));
            if(!action)return;
            e.preventDefault();
            if(!e.repeat)action();
        }
        document.addEventListener('keydown',shortcut);
        return ()=>document.removeEventListener('keydown',shortcut);
    },[active,editor,suspended,configuring,exporting,bindings,mode,activeMode,current,canPlay,dispatch,screenshot,refresh.refreshing,studio]);
    const opts=(list:string[])=>list.map(k=><option key={k} value={k}>{k}</option>);
    const actionOptions=useMemo(()=>Object.keys(current?.animations??{}).sort().map(k=>
        <option key={k} value={k}>{k}</option>),[current]);
    if(!active)return null;
    return <>
      <div className="viewer-bar" inert={liveTake}>
        <div className="viewer-title">
            <button onClick={()=>navigate(origin??0)}><Icon name="arrow"/>{origin?'返回总览':'起始页'}</button>
            <b title={sourceName}>{sourceName}</b>
        </div>
        <div className="modes" role="radiogroup" aria-label="工作模式">
          {(Object.keys(modes) as Mode[]).map(key=><label key={key}>
            <input type="radio" name="mode" value={key} checked={activeMode===key}
              disabled={(key==='physics' && current?.id!=='player') || (key==='pose' && !bones?.length)}
              onChange={()=>switchMode(key)}/><Icon name={key==='viewer'?'cube':key==='game'?'game':key==='pose'?'pose':'activity'}/>{modes[key]}
          </label>)}
        </div>
        <div className="viewer-actions">
          <RefreshButton kind="model" {...refresh}/>
          <button className="model-refresh take-open" disabled={refresh.refreshing} onClick={()=>setRecording(true)}
              aria-label="录制选模动画" title="录制选模动画"><Icon name="record"/><span>录制选模动画</span></button>
          {canExport&&<button className="export-open" disabled={!bundle.source||refresh.refreshing} onClick={()=>setExporting(true)}
              aria-label="游戏外导出" title={bundle.source?'导出当前模型':'请打开模型源文件夹或 ZIP 后导出'}><Icon name="download"/><span>游戏外导出</span></button>}
        </div>
      </div>
      <div className="workspace" data-wide={wide}><section className="stage" data-mode={mode} data-contrast={contrast}>
        <Backdrop/>
        <div className="canvas" ref={host} aria-label={gesture}/>
        <CameraBall key={contextKey} view={view}/>
        {activeMode==='game' && current?.id==='player' && <GameControls key={refresh.revision} wheel={bundle.wheel} state={state}
            active={active&&!exporting&&!suspended&&!configuring} dispatch={dispatch}/>}
        <div className="viewport-actions" role="group" aria-label="视口工具">
            <button type="button" title="动画录制" aria-label="动画录制" aria-haspopup="dialog"
                disabled={refresh.refreshing||!!studio||!current} onClick={()=>{
                    const viewport=view.current;
                    if(!current||!viewport)return;
                    const hidden=editor?new Set(editor.hidden.model):new Set(hiddenParts);
                    setStudio({source:snapshot(viewport,bundle.name||sourceName),detail:{view:viewport,target:current,
                        geometry:geo,skin,runtime:live.current,light:mode==='game'?light:15,cull,pose:!!editor,
                        hiddenParts:hidden.size?hidden:undefined}});
                }}><Icon name="record"/></button>
            <button type="button" title={hint('高清截图',bindings.capture)} aria-label="高清截图" aria-keyshortcuts={ariaKey(bindings.capture)}
                aria-haspopup="dialog" disabled={refresh.refreshing||!!studio} onClick={screenshot}><Icon name="camera"/></button>
            <button type="button" title="切换视口底色" aria-label="对比背景" aria-pressed={contrast} onClick={()=>setContrast(!contrast)}><Icon name="contrast"/></button>
            <button type="button" title={hint('地面网格',bindings.grid)} aria-label="地面网格" aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="ground"/></button>
            <button type="button" aria-label="适应视图" title={hint('适应视图',bindings.fit)} className="fit" onClick={()=>{if(!editor && motion)resetMotion();view.current?.fit()}}><Icon name="fit"/></button>
            <button type="button" aria-label={wide?'展开面板':'收起面板'} aria-expanded={!wide}
                title={wide?'展开面板':'收起面板'} onClick={()=>setWide(!wide)}><Icon name={wide?'expand':'sidebar'}/></button>
        </div>
        {status&&<div role="alert" className="notice">{status}</div>}
        {feedback}
      </section>
      {editor&&<aside className="inspector pose-inspector" hidden={wide}>
        <PosePanel editor={editor} notice={notice} save={()=>storePose(rigKey(editor),{
            mapping:{...editor.rig.overrides},limbs:{...editor.limbSettings},
        })}/>
      </aside>}
      <aside className="inspector" ref={inspector} hidden={wide||!!editor}>
        <nav className="inspector-nav" aria-label="面板定位">
            <button type="button" onClick={()=>jumpTo('resources')}><Icon name="cube"/>模型</button>
            <button type="button" onClick={()=>jumpTo('actions-block')}><Icon name="tune"/>{mode==='viewer'?'动作':mode==='game'?'模拟':'物理'}</button>
            <button type="button" onClick={()=>jumpTo('animation-debug')}><Icon name="activity"/>调试</button>
            <button type="button" onClick={()=>jumpTo('variables')}><Icon name="debug"/>变量</button>
        </nav>
        <section className="resources" inert={liveTake}><small>模型资源{bundle?.format && ' · '+bundle.format}
            {bundle?.legacyInnerVersion && ' · 内部版本 '+bundle.legacyInnerVersion}</small>
        <button type="button" className="resources-toggle" aria-expanded={resourcesOpen}
            aria-label={resourcesOpen?'折叠模型资源':'展开模型资源'} title={resourcesOpen?'折叠模型资源':'展开模型资源'}
            onClick={()=>setResourcesOpen(!resourcesOpen)}><Icon name="chevron"/></button>
        <div className="resource-title">
            <h2 title={bundle.name}>{modelLabel(bundle.name||'')||sourceName||'尚未加载'}</h2>
            <button type="button" onClick={reveal} title="打开模型所在文件夹" aria-label="打开模型所在文件夹">
                <Icon name="folder"/>
            </button>
        </div>
        {bundle.warnings?.map((warning,i)=><p key={i} className="stats" role="status">{warning}</p>)}
        <div className="resource-body" hidden={!resourcesOpen}>
        <div className="resource-tools">
            <label className="check" title="模拟 Minecraft 原版实体的双向光照，只影响模型预览">
                <input type="checkbox" checked={vanillaLighting} onChange={e=>changeLighting(e.target.checked)}/>启用原版光照
            </label>
            <label className="check" title={current?.forceCulling?'模型已声明 force_culling（旧名 all_cutout），强制剔除完整方块的背面':
                '默认自动剔除不透明方块背面。勾选后，含透明贴图的完整方块也会剔除背面。仅影响预览。'}>
                <input type="checkbox" checked={cull} disabled={!!current?.forceCulling}
                    onChange={e=>setForceCulling(e.target.checked)}/>强制面剔除
            </label>
        </div>
        <div className="resource-fields">
        <label>渲染目标<select disabled={!current} value={current?.id??''} onChange={e=>selectTarget(bundle!.targets.find(t=>t.id===e.target.value)!)}>{bundle.targets.map(t=>
            <option value={t.id} key={t.id} title={t.matches?.join(', ')||t.id}>{t.matches?.length?
                (t.kind==='vehicle'?'载具':'投射物')+' · '+t.matches[0]+(t.matches.length>1?' +'+(t.matches.length-1):''):t.id}</option>)}</select></label>
        <label>几何<select disabled={!current} value={geo} onChange={e=>setGeo(e.target.value)}>{opts(Object.keys(current?.geometry??{}))}</select></label>
        <label>皮肤<select disabled={!current} value={skin} onChange={e=>setSkin(e.target.value)}>{opts(Object.keys(current?.textures??{}))}</select></label>
        </div>
        {bones&&<p className="stats">{bones.length} 根骨骼 · {bones.reduce((n,b)=>n+b.cubes.length,0)} 个立方体</p>}
        {bundle.audio&&<SoundPanel key={'sound-'+current?.id+'-'+refresh.revision} audio={bundle.audio} state={state} active={active&&!suspended&&!editor}/>}
        </div>
        </section>
        <section className="actions-block">
        {player&&<div className="view-options">
            <label className="check" title={`在画面中移动鼠标或轻点触屏，水平 ±${lookLimit.yaw}°，俯仰 ±${lookLimit.pitch}°`}>
                <input type="checkbox" checked={state.follow} onChange={e=>dispatch({type:'follow',enabled:e.target.checked})}/>视角跟随鼠标
            </label>
            {mode==='game'&&<label className="check" title="移动时显示方向和速度，停止或暂停时隐藏">
                <input type="checkbox" checked={speedLines} onChange={e=>setSpeedLines(e.target.checked)}/>速度线
            </label>}
            {state.follow&&<div className="look-angles">
                <span title="ysm.head_yaw · query.head_x_rotation">水平 {displayNumber(yaw,1)}°</span>
                <span title="ysm.head_pitch · query.head_y_rotation">俯仰 {displayNumber(pitch,1)}°</span>
            </div>}
        </div>}
        {mode==='viewer'&&<><label>动画点播<select disabled={!current} value={action}
            onChange={e=>dispatch({type:'manual',action:e.target.value,clip:current?.animations[e.target.value]})}>
            <option value="">静态姿势</option>{actionOptions}</select></label>
            {current&&<p className="stats">{actionOptions.length} 个动作{parallelCount>0 && ` · 同步 ${parallelCount} 个并行动作`}</p>}
            {current&&state.effectFrame&&<VisualEffectsPanel key={current.id} target={current} state={state} dispatch={dispatch}/>}</>}
        {physics&&<section className="jolt-panel">
            <div className="jolt-title"><strong>Jolt · YSM 3.0</strong>
                {jolt.world&&<label className="check"><input type="checkbox" checked={wire}
                    onChange={e=>setWire(e.target.checked)}/>显示碰撞体</label>}</div>
            {jolt.error?<><p role="alert">{jolt.error}</p>
                {!physics.error&&<button onClick={()=>setRestart(i=>i+1)}>重新启动物理</button>}</>:
             jolt.world?<><p>{(!!physics.chains || !!physics.colliders)&&<>{physics.chains} 条链 · {physics.colliders} 个碰撞体<br/></>}
                {jolt.world.dynamic.length} 根动态骨骼 · {jolt.world.bodies} 个刚体 · {jolt.world.joints} 个关节
                {!!jolt.world.distances&&<> · {jolt.world.distances} 个距离约束</>}
                {!!jolt.world.sources?.length&&<> · {jolt.world.sources.length} 个表达式参数</>}</p>
                {wire&&<p className="jolt-key"><i style={{background:shapeColors[0]}}/>跟随骨骼<i style={{background:shapeColors[1]}}/>动态刚体</p>}
                <div className="jolt-angle">最大偏转 <span>{jolt.bone}</span><output>{displayNumber(jolt.angle??0,1)}°</output></div>
                {!!jolt.world.unanchored.length&&<p>有 {jolt.world.unanchored.length} 个未锚定的刚体</p>}</>:
                <p>正在创建物理世界…</p>}
        </section>}
        {motion&&dynamics.size>0&&<section className="physics-panel">
            <details>
                <summary>Molang 响应（{dynamics.size}）</summary>
                <dl>{Array.from(dynamics,([key,response])=><div key={key}>
                    <dt>{key}</dt><dd>{displayNumber(response.value,3)}</dd>
                </div>)}</dl>
            </details>
        </section>}
        {mode==='game'&&<section className="simulation">
            <label>模拟场景<select value={session.scene} onChange={e=>simulate(e.target.value as Scenario)}>
                {Object.entries(scenarios).map(([key,preset])=><option key={key} value={key}>{preset.label}</option>)}
            </select></label><p className="stats" role="status">{missingController?mainController+' 缺少初始状态':
                visibleActions.length?visibleActions.join(' + '):action&&!clip?'模型缺少 '+action:'当前状态无主动作'}
                {parallelCount>0 && ` · ${parallelCount} 个并行动作`}
                {overlayCount>0 && ` · ${overlayCount} 个叠加动作`}
                {!layers.length && '，显示静态姿势'}</p>
            {current?.id==='player' && session.scene==='elytra_fly' && !state.equipment.items.chest &&
                <p className="stats">飞行期间临时装备鞘翅</p>}
            {current?.id==='player'&&<button type="button" className="hit-trigger" title={hint('模拟受击',bindings.hurt)} onClick={()=>dispatch({type:'hurt'})}>模拟受击
                {!!values.get('query.hurt_time')&&<small>{values.get('query.hurt_time')} 刻</small>}</button>}
            {current?.id==='player'&&<EquipmentPanel value={state.equipment} onChange={equipment=>dispatch({type:'equipment',equipment})}/>}
            {controllers.size>0&&<div className="controller-states">{[...controllers.values()].map(root=>{
                const active=leaf(root);
                return <p className="stats" key={root.name}>{active.name} · {active.state}</p>;
            })}</div>}
        </section>}
        {mode==='game'&&current?.id==='player'&&<EffectsPanel world={state.game.world} change={changeWorld}/>}
        {mode==='game'&&<WorldPanel key={'world-'+current?.id} kind={current?.kind} world={state.game.world} change={changeWorld}/>}
        {mode==='game'&&<label>预览光照 · {light}<input type="range" min={0} max={15} value={light} onChange={e=>setLight(Number(e.target.value))}/></label>}
        </section>
        {bones&&bones.length>0&&<PartVisibilityPanel key={partKey} bones={bones} hidden={hiddenParts}
            onChange={changeParts}/>}
        {current&&<AnimationPanel key={presetKey} state={state} target={current} dispatch={dispatch}
            saved={savedLayers(current)} save={items=>storeLayers(presetKey,items)}/>}
        {current&&<CadencePanel key={JSON.stringify([current.id,refresh.revision,geo,mode,restart])} state={state}
            bones={bones} jolt={jolt} running={playing&&canPlay&&!editor&&!configuring&&!suspended&&!wide} observe={observe}/>}
        {current&&<DiagnosticsPanel key={'diag-'+current.id+'-'+refresh.revision} target={current} state={state}/>}
        {current&&<VariablePanel key={current.id+'-'+refresh.revision} target={current} clips={activeClips} sources={physics?jolt.world?.sources:undefined}
            wheel={current.id==='player'?bundle.wheel:undefined}
            preset={presets[presetKey]} save={values=>storePreset(presetKey,values)} restore={values=>dispatch({type:'preset',values})} scene={simulating?session.scene:null}
            values={values} overrides={overrides} variables={variables} controllers={controllers} onEdit={editVariable}/>}
      </aside></div>
      {editor?<PoseFooter editor={editor} leave={()=>switchMode(mode)} recording={liveTake}/>:motion?<footer className="motion-readout">
        <button className="accent" title={hint('重置物理',bindings.reset)} onClick={resetMotion}>重置物理</button>
        {['X','Y','Z'].map((axis,i)=><div key={axis}>{axis} 轴速度 <output aria-live="off">{displayNumber(state.velocity[i],2)}</output> 格/秒</div>)}
      </footer>:<footer className="playback-dock"><button title={hint(playing?'暂停':'播放',bindings.play)} disabled={!canPlay} onClick={()=>dispatch({type:'toggle',duration})}><Icon name={playing?'pause':'play'}/>{playing?'暂停':'播放'}</button>
        <output>{time.toFixed(2)}{duration>0?' / '+duration.toFixed(2):''} s</output>
        <input aria-label="时间轴" type="range" min="0" max={seekLimit||1} step=".001" value={Math.min(time,seekLimit)} disabled={!seekLimit}
            style={{backgroundSize:(seekLimit?Math.min(1,time/seekLimit)*100:0)+'% 3px'}}
            onChange={e=>dispatch({type:'seek',time:Number(e.target.value)})}/>
        <select aria-label="播放速度" value={speed} onChange={e=>dispatch({type:'speed',speed:+e.target.value})}>{[.1,.25,.5,1,1.5,2].map(v=><option key={v} value={v}>{v}×</option>)}</select>
        <label className="check"><input type="checkbox" checked={loop} disabled={!duration||(!clip&&!state.effectFrame)||!!state.soloEffect||simulating} onChange={e=>dispatch({type:'loop',loop:e.target.checked})}/>循环</label>
      </footer>}
      {recording&&<CardRecorder bundle={bundle} initialLighting={vanillaLighting} close={()=>setRecording(false)}/>}
      {capture&&<CaptureDialog source={capture} close={()=>setCapture(undefined)}/>}
      {studio&&<RecordingDialog {...studio} lighting={vanillaLighting} unfreeze={unfreeze} close={()=>{setStudio(undefined);unfreeze(false)}}/>}
      {canExport&&exporting&&bundle.source&&<ExportDialog bundle={bundle} source={bundle.source} notice={notice} onClose={()=>setExporting(false)}/>}
    </>
}
