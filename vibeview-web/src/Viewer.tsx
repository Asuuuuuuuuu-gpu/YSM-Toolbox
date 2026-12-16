import {GameControls} from './WheelPanel';
import {rest,worldToModel} from './physics';
import {SoundPanel} from './SoundPanel';
import {DiagnosticsPanel} from './DiagnosticsPanel';
import {EffectsPanel} from './EffectsPanel';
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
import {canExport,hasJolt} from './platform';
import {geometryKey,initialTarget,skinKey} from './modelDefaults';
import {shapeColors,type JoltStatus} from './jolt';
import {Viewport} from './scene';
import {CameraBall} from './CameraBall';
import {centerLook,lookLimit} from './look';
import {usePointerLook} from './usePointerLook';
import './viewport.css';
import {Icon} from './icons';
import {Backdrop} from './Backdrop';
import type {Bundle,Target} from './types';

const modes={viewer:'阅览模式',game:'游戏模式',physics:'物理模式'} as const;
type Mode=keyof typeof modes;

function displayNumber(value:number,precision:number){
    return (Math.abs(value)<.5*10**-precision?0:value).toFixed(precision);
}

interface Props extends RefreshProps {
    reveal:()=>void;
    vanillaLighting:boolean;
    changeLighting:(enabled:boolean)=>void;
    modelPath:string;
    presets:Record<string,Record<string,number>>;
    storePreset:(key:string,values?:Record<string,number>)=>void;
    bundle:Bundle;
    active:boolean;
    sourceName:string;
    origin?:number;
    navigate:(id:number)=>void;
}

export function Viewer({bundle,active,sourceName,origin,navigate,modelPath,presets,storePreset,reveal,vanillaLighting,changeLighting,...refresh}:Props){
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
    const [contrast,setContrast]=useState(false);
    const [wide,setWide]=useState(false);
    // The viewport consumes every sample. Inspector snapshots can update at
    // a lower rate without delaying input, control transitions or sound cues.
    const [state,publish]=useState(()=>runtime(initialRuntime,{type:'target',target:first}));
    const live=useRef(state);
    const dispatch=useCallback((event:Parameters<typeof runtime>[1])=>{
        live.current=runtime(live.current,event);
        publish(live.current);
    },[]);
    const {session,layers,values,overrides,variables,controllers,mainTime,duration,motion,dynamics}=state;
    const [light,setLight]=useState(15);
    const {action,time,playing,speed,loop}=session;
    const simulating=session.mode==='simulation';
    const mode:Mode=motion?'physics':simulating?'game':'viewer';
    const current=state.target;
    const player=simulating && current?.id==='player' && geo===geometryKey(current);
    const yaw=values.get('ysm.head_yaw')??0,pitch=values.get('ysm.head_pitch')??0;
    const presetKey=JSON.stringify([modelPath,current?.id]);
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
    const [speedLines,setSpeedLines]=useState(()=>!matchMedia('(prefers-reduced-motion:reduce)').matches);
    const [restart,setRestart]=useState(0);
    const travel=mode==='game' && current?.id==='player'?state.travel.offset:undefined;
    const moving=travel && (state.driver.jumped!==undefined || state.travel.tether!==rest || state.velocity.some(Boolean));
    const canPlay=!!motion || (simulating && (state.follow || state.look!==centerLook)) || state.driver.manual || !!moving || (!!physics && !physics.error) || layers.length>0 || controllers.size>0
        || (simulating && hasPlaybackScripts(current?.functions));
    const poseTime=mainLayers[0]?.controller?mainTime:time;
    const visibleActions=mainLayers.filter(layer=>visible(layer,poseTime,values)).map(layer=>layer.key);
    const mainController=(current?.kind??'player')+'.main';
    const missingController=simulating && current?.controllers?.[mainController] && !controllers.has(mainController);
    const changeWorld=useCallback((world:Surroundings)=>dispatch({type:'world',world}),[]);
    const editVariable=useCallback((name:string,value:number|null)=>dispatch({type:'edit',name,value}),[]);
    function simulate(scene:Scenario){
        dispatch({type:'simulate',scene,available:true});
    }
    function switchMode(next:Mode){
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
        setGeo(geometryKey(t));setSkin(skinKey(t,bundle.defaultTexture));
        dispatch({type:'target',target:t});
    }
    const loaded=useRef(bundle);
    useLayoutEffect(()=>{
        if(loaded.current===bundle)return;
        loaded.current=bundle;
        const target=bundle.targets.find(t=>t.id===current?.id)??initialTarget(bundle);
        if(view.current)camera.current=view.current.cameraState();
        setGeo(prev=>Object.hasOwn(target.geometry,prev)?prev:geometryKey(target));
        setSkin(prev=>skinKey(target,target.textures[prev]?prev:bundle.defaultTexture));
        setStatus('');
        dispatch({type:'reload',target});
    },[bundle,current?.id]);
    useLayoutEffect(()=>{
        if(!active)return;
        try{view.current=new Viewport(host.current!)}catch(e){setStatus('无法启动 WebGL：'+e)}
        return ()=>{
            const previous=view.current;
            if(!previous)return;
            camera.current=previous.cameraState();
            previous.dispose();
            previous.renderer.forceContextLoss();
            view.current=null;
        };
    },[active]);
    const pointer=usePointerLook(view,active && player && state.follow && playing && !exporting);
    useEffect(()=>{view.current?.enablePhysics(mode==='physics')},[active,mode]);
    useEffect(()=>{
        if(bones)try{view.current?.setGeometry(bones,cull)}catch(e){setStatus('几何读取失败：'+e)}
    },[active,bones,cull]);
    useEffect(()=>{
        setJolt({error:physics?.error});
        if(active && bones && physics && !physics.error)return view.current?.startJolt(physics,setJolt,mode==='game');
    },[active,bones,physics,mode,restart]);
    useEffect(()=>{view.current?.showGrid(grid)},[active,grid]);
    useEffect(()=>{view.current?.setVanillaLighting(vanillaLighting)},[active,vanillaLighting]);
    useEffect(()=>{view.current?.showShapes(wire)},[active,bones,physics,mode,restart,wire]);
    useEffect(()=>{view.current?.texture(texture??'').catch(e=>setStatus('贴图加载失败：'+e))},[active,texture]);
    const presented=useRef<Runtime>(undefined);
    const present=useCallback((frame:Runtime)=>{
        const viewport=view.current;
        if(!viewport)return;
        const {values,session,driver}=frame;
        const travel=mode==='game' && frame.target?.id==='player'?frame.travel.offset:undefined;
        const prone=!!travel && (driver.medium==='crawl'||driver.medium==='glide'||driver.medium==='water');
        const bodyYaw=values.get('query.body_y_rotation');
        viewport.applyEffects(frame.feedback.tints,mode==='game'?light:15);
        viewport.setMotion(frame.motion,travel,prone);
        viewport.poseFrame(frame.pose,session.age,simulating?worldToModel(frame.position,bodyYaw):undefined,
            player?{yaw:values.get('ysm.head_yaw')??0,pitch:values.get('ysm.head_pitch')??0}:undefined);
        viewport.showMovement(session.age,player && mode==='game' && session.playing && speedLines?
            worldToModel(frame.velocity,bodyYaw):undefined);
        presented.current=frame;
    },[mode,simulating,player,light,speedLines]);
    useEffect(()=>{presented.current=undefined},[active,bones,present,restart]);
    useEffect(()=>{
        // A delayed React commit must never rewind the solver to an older pose.
        if(active && presented.current!==live.current)present(live.current);
    },[active,state,present,bones,restart]);
    useEffect(()=>{view.current?.refitIfAutomatic()},[mode]);
    useEffect(()=>{if(!bones||!view.current)return;
        view.current.fit();
        if(camera.current){view.current.restoreCamera(camera.current);camera.current=undefined}},[active,bones]);
    // Game clips can change on any input tick. Keep a single animation clock
    // across those changes so takeoff and landing don't each lose a frame.
    const manualDuration=simulating?0:duration;
    useEffect(()=>{
        const viewport=view.current;
        if(!active||!playing||!canPlay||!viewport)return;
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
            remaining-=delta;
            const atEnd=frame.duration>0 && frame.session.time===frame.duration && previous.session.time!==frame.duration;
            if(remaining<=0 || atEnd || !frame.session.playing || frame.session.action!==previous.session.action ||
                frame.session.scene!==previous.session.scene || frame.feedback.sounds.length){
                publish(frame);
                remaining=1/24;
            }
        });
    },[active,playing,canPlay,manualDuration,mode,simulating,current,present,pointer]);
    const opts=(list:string[])=>list.map(k=><option key={k} value={k}>{k}</option>);
    const actionOptions=useMemo(()=>Object.keys(current?.animations??{}).sort().map(k=>
        <option key={k} value={k}>{k}</option>),[current]);
    if(!active)return null;
    return <>
      <div className="viewer-bar">
        <div className="viewer-title">
            <button onClick={()=>navigate(origin??0)}><Icon name="arrow"/>{origin?'返回总览':'起始页'}</button>
            <b title={sourceName}>{sourceName}</b>
        </div>
        <div className="modes" role="radiogroup" aria-label="工作模式">
          {(Object.keys(modes) as Mode[]).map(key=><label key={key}>
            <input type="radio" name="mode" value={key} checked={mode===key}
              disabled={key==='physics' && current?.id!=='player'}
              onChange={()=>switchMode(key)}/><Icon name={key==='viewer'?'cube':key==='game'?'game':'activity'}/>{modes[key]}
          </label>)}
        </div>
        <div className="viewer-actions">
          <RefreshButton kind="model" {...refresh}/>
          {canExport&&<button className="export-open" disabled={!bundle.source||refresh.refreshing} onClick={()=>setExporting(true)}
              aria-label="游戏外导出" title={bundle.source?'导出当前模型':'请打开模型源文件夹或 ZIP 后导出'}><Icon name="download"/><span>游戏外导出</span></button>}
        </div>
      </div>
      <div className="workspace" data-wide={wide}><section className="stage" data-mode={mode} data-contrast={contrast}>
        <Backdrop/>
        <div className="canvas" ref={host} aria-label={motion?'左键拖动模型 · 右键旋转 · 滚轮缩放':'左键平移 · 右键旋转 · 滚轮缩放'}/>
        <CameraBall view={view}/>
        {mode==='game' && current?.id==='player' && <GameControls key={refresh.revision} wheel={bundle.wheel} state={state}
            active={active&&!exporting} dispatch={dispatch}/>}
        <div className="viewport-actions" role="group" aria-label="视口工具">
            <button type="button" title="切换视口底色" aria-label="对比背景" aria-pressed={contrast} onClick={()=>setContrast(!contrast)}><Icon name="contrast"/></button>
            <button type="button" title="地面网格" aria-label="地面网格" aria-pressed={grid} onClick={()=>setGrid(!grid)}><Icon name="ground"/></button>
            <button type="button" aria-label="适应视图" title="适应视图" className="fit" onClick={()=>{if(motion)resetMotion();view.current?.fit()}}><Icon name="fit"/></button>
            <button type="button" aria-label={wide?'展开面板':'收起面板'} aria-expanded={!wide}
                title={wide?'展开面板':'收起面板'} onClick={()=>setWide(!wide)}><Icon name={wide?'expand':'sidebar'}/></button>
        </div>
        {status&&<div role="alert" className="notice">{status}</div>}
      </section><aside className="inspector" ref={inspector} hidden={wide}>
        <nav className="inspector-nav" aria-label="面板定位">
            <button type="button" onClick={()=>jumpTo('resources')}><Icon name="cube"/>模型</button>
            <button type="button" onClick={()=>jumpTo('actions-block')}><Icon name="tune"/>{mode==='viewer'?'动作':mode==='game'?'模拟':'物理'}</button>
            <button type="button" onClick={()=>jumpTo('variables')}><Icon name="debug"/>变量</button>
        </nav>
        <section className="resources"><small>模型资源{bundle?.format && ' · '+bundle.format}
            {bundle?.legacyInnerVersion && ' · 内部版本 '+bundle.legacyInnerVersion}</small>
        <button type="button" className="resources-toggle" aria-expanded={resourcesOpen}
            aria-label={resourcesOpen?'折叠模型资源':'展开模型资源'} title={resourcesOpen?'折叠模型资源':'展开模型资源'}
            onClick={()=>setResourcesOpen(!resourcesOpen)}><Icon name="chevron"/></button>
        <h2>{bundle?.name||'尚未加载'}</h2>
        <div className="resource-tools">
            <button type="button" onClick={reveal} title="打开模型所在文件夹" aria-label="打开模型所在文件夹"><Icon name="folder"/>所在文件夹</button>
            <label className="check" title="模拟 Minecraft 原版实体的双向光照，只影响模型预览">
                <input type="checkbox" checked={vanillaLighting} onChange={e=>changeLighting(e.target.checked)}/>启用原版光照
            </label>
            <label className="check" title={current?.forceCulling?'模型已声明 all_cutout，强制剔除完整方块的背面':
                '默认自动剔除不透明方块背面。勾选后，含透明贴图的完整方块也会剔除背面。仅影响预览。'}>
                <input type="checkbox" checked={cull} disabled={!!current?.forceCulling}
                    onChange={e=>setForceCulling(e.target.checked)}/>强制面剔除
            </label>
        </div>
        {bundle.warnings?.map((warning,i)=><p key={i} className="stats" role="status">{warning}</p>)}
        <div className="resource-body" hidden={!resourcesOpen}>
        {bundle.audio&&<SoundPanel key={'sound-'+current?.id+'-'+refresh.revision} audio={bundle.audio} state={state} active={active}/>}
        <div className="resource-fields">
        <label>渲染目标<select disabled={!current} value={current?.id??''} onChange={e=>selectTarget(bundle!.targets.find(t=>t.id===e.target.value)!)}>{bundle.targets.map(t=>
            <option value={t.id} key={t.id} title={t.matches?.join(', ')||t.id}>{t.matches?.length?
                (t.kind==='vehicle'?'载具':'投射物')+' · '+t.matches[0]+(t.matches.length>1?' +'+(t.matches.length-1):''):t.id}</option>)}</select></label>
        <label>几何<select disabled={!current} value={geo} onChange={e=>setGeo(e.target.value)}>{opts(Object.keys(current?.geometry??{}))}</select></label>
        <label>皮肤<select disabled={!current} value={skin} onChange={e=>setSkin(e.target.value)}>{opts(Object.keys(current?.textures??{}))}</select></label>
        </div>
        {bones&&<p className="stats">{bones.length} 根骨骼 · {bones.reduce((n,b)=>n+b.cubes.length,0)} 个立方体</p>}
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
            {current&&<p className="stats">{actionOptions.length} 个动作{parallelCount>0 && ` · 同步 ${parallelCount} 个并行动作`}</p>}</>}
        {physics&&<section className="jolt-panel">
            <div className="jolt-title"><strong>Jolt · YSM 3.0</strong>
                {jolt.world&&<label className="check"><input type="checkbox" checked={wire}
                    onChange={e=>setWire(e.target.checked)}/>显示碰撞体</label>}</div>
            {jolt.error?<><p role="alert">{jolt.error}</p>
                {!physics.error&&<button onClick={()=>setRestart(i=>i+1)}>重新启动物理</button>}</>:
             jolt.world?<><p>{(!!physics.chains || !!physics.colliders)&&<>{physics.chains} 条链 · {physics.colliders} 个碰撞体<br/></>}
                {jolt.world.dynamic.length} 根动态骨骼 · {jolt.world.bodies} 个刚体 · {jolt.world.joints} 个关节
                {!!jolt.world.distances&&<> · {jolt.world.distances} 个距离约束</>}</p>
                {wire&&<p className="jolt-key"><i style={{background:shapeColors[0]}}/>跟随骨骼<i style={{background:shapeColors[1]}}/>动态刚体</p>}
                <div className="jolt-angle">最大偏转 <span>{jolt.bone}</span><output>{displayNumber(jolt.angle??0,1)}°</output></div>
                {!!jolt.world.unanchored.length&&<p>有 {jolt.world.unanchored.length} 个未锚定的刚体</p>}</>:
                <p>正在创建物理世界…</p>}
        </section>}
        {motion&&<section className="physics-panel">
            <p>按住左键晃动模型，松手观察回弹。按住右键拖动或使用左下角旋转球调整视角。触屏可在空白处滑动旋转。下方速度使用游戏世界坐标。</p>
            {dynamics.size>0?<details>
                <summary>Molang 响应（{dynamics.size}）</summary>
                <dl>{Array.from(dynamics,([key,response])=><div key={key}>
                    <dt>{key}</dt><dd>{displayNumber(response.value,3)}</dd>
                </div>)}</dl>
            </details>:<p className="stats">当前动作尚未触发一阶或二阶响应。</p>}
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
            {current?.id==='player'&&<button type="button" className="hit-trigger" onClick={()=>dispatch({type:'hurt'})}>模拟受击
                {!!values.get('query.hurt_time')&&<small>{values.get('query.hurt_time')} 刻</small>}</button>}
            <details className="action-tracks">
                <summary>动作层 · {layers.filter(l=>l.endingAt===undefined).length}</summary>
                {layers.map(layer=><div key={layer.track!.slot+'/'+layer.track!.index}>
                    <span>{layer.track!.slot}</span>
                    <span>{layer.endingAt!==undefined?'收尾':layer.applied===false?'静音':
                        layer.track!.mode==='once'?'单次':layer.track!.mode==='hold'?'保持':'循环'}</span>
                    <code>{layer.key}</code>
                </div>)}
            </details>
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
        {current&&<DiagnosticsPanel key={'diag-'+current.id+'-'+refresh.revision} target={current} state={state}/>}
        {current&&<VariablePanel key={current.id+'-'+refresh.revision} target={current} clips={activeClips} wheel={current.id==='player'?bundle.wheel:undefined}
            preset={presets[presetKey]} save={values=>storePreset(presetKey,values)} restore={values=>dispatch({type:'preset',values})} scene={simulating?session.scene:null}
            values={values} overrides={overrides} variables={variables} controllers={controllers} onEdit={editVariable}/>}
      </aside></div>
      {motion?<footer className="motion-readout">
        <button className="accent" onClick={resetMotion}>重置物理</button>
        {['X','Y','Z'].map((axis,i)=><div key={axis}>{axis} 轴速度 <output aria-live="off">{displayNumber(state.velocity[i],2)}</output> 格/秒</div>)}
      </footer>:<footer><button disabled={!canPlay} onClick={()=>dispatch({type:'toggle',duration})}><Icon name={playing?'pause':'play'}/>{playing?'暂停':'播放'}</button>
        <output>{time.toFixed(2)}{duration>0?' / '+duration.toFixed(2):''} s</output>
        <input aria-label="时间轴" type="range" min="0" max={seekLimit||1} step=".001" value={Math.min(time,seekLimit)} disabled={!seekLimit}
            style={{backgroundSize:(seekLimit?Math.min(1,time/seekLimit)*100:0)+'% 3px'}}
            onChange={e=>dispatch({type:'seek',time:Number(e.target.value)})}/>
        <select aria-label="播放速度" value={speed} onChange={e=>dispatch({type:'speed',speed:+e.target.value})}>{[.1,.25,.5,1,1.5,2].map(v=><option key={v} value={v}>{v}×</option>)}</select>
        <label className="check"><input type="checkbox" checked={loop} disabled={!duration||!clip||simulating} onChange={e=>dispatch({type:'loop',loop:e.target.checked})}/>循环</label>
      </footer>}
      {canExport&&exporting&&bundle.source&&<ExportDialog bundle={bundle} source={bundle.source} onClose={()=>setExporting(false)}/>}
    </>
}
