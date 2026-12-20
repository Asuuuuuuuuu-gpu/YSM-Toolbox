import {useEffect,useId,useRef,useState,useSyncExternalStore} from 'react';
import {boneLabel,type PoseEditor} from './poseEditor';
import {jointName,PoseAdvanced} from './PoseAdvanced';
import {PoseBrowser} from './PoseBrowser';
import {kneeOutside,PoseKnee} from './PoseKnee';
import {ariaKey,hint} from './bindings';
import {Icon} from './icons';
import {usePreferences} from './usePreferences';
import './posePanel.css';

export function PoseFooter({editor:e,leave,recording}:{editor:PoseEditor;leave:()=>void;recording?:boolean}){
    useSyncExternalStore(e.subscribe,e.version);
    const {settings:{bindings}}=usePreferences();
    return <footer className="pose-footer">
        <button type="button" disabled={!e.canUndo} title={hint('撤销摆姿',bindings.undo)} onClick={()=>e.undo()}>撤销</button>
        <button type="button" disabled={!e.canRedo} title={hint('重做摆姿',bindings.redo)} onClick={()=>e.redo()}>重做</button>
        <button type="button" className="accent" disabled={recording} onClick={leave}>退出姿态</button>
    </footer>;
}

type PanelProps={editor:PoseEditor;save:()=>void;notice?:(kind:'success'|'warning'|'error',message:string)=>void};
export function PosePanel({editor:e,save,notice}:PanelProps){
    useSyncExternalStore(e.subscribe,e.version);
    const {settings:{bindings}}=usePreferences();
    const {rig,selected:link}=e;
    const angleGroup=useId();
    const [collapsed,collapse]=useState(false);
    const mapping=useRef<HTMLDivElement>(null);
    const flow=useRef<HTMLDivElement>(null);
    const edit=useRef<HTMLElement>(null);
    const search=useRef<HTMLInputElement>(null);
    const available=rig.human||[...rig.roles.keys()].some(name=>!!e.limb(name));
    const canCorrect=!rig.human||[...rig.uncertain].some(role=>rig.overrides[role]===undefined);
    const joint=link?jointName(e,link.joint):'';
    const locked=link&&e.locked.has(link.joint);
    const limb=link&&e.limb(link.joint);
    function setLimits(enabled:boolean){
        e.setLimits(enabled);
        const knee=enabled&&link&&e.knee(link.joint);
        if(knee&&limb&&kneeOutside(knee,limb))notice?.('warning','膝盖超出限角，已保留当前姿态');
    }
    function advanced(field:string){
        const details=mapping.current!.querySelector('details')!;
        details.open=true;
        const control=details.querySelector<HTMLElement>('[aria-label="'+field+'"]')!;
        control.focus({preventScroll:true});
        control.scrollIntoView({block:'center'});
    }
    useEffect(()=>{
        if(collapsed||mapping.current?.contains(document.activeElement))return;
        if(flow.current)flow.current.scrollTop=0;
        if(edit.current)edit.current.scrollTop=0;
    },[link,collapsed]);
    return <section className="pose-panel" aria-label="姿态工具">
        <div className="pose-tools">
            <button className="pose-fold" type="button" aria-label={collapsed?'展开姿态调整':'收起姿态调整'}
                title={collapsed?'展开姿态调整':'收起姿态调整'} aria-expanded={!collapsed}
                onClick={()=>collapse(value=>!value)}>
                姿态<Icon name="chevron"/>
            </button>
            <button type="button" aria-label="切换 IK" title={hint('拖动手腕或脚踝，联动上级关节',bindings.ik)}
                aria-keyshortcuts={ariaKey(bindings.ik)} aria-pressed={e.ik} onClick={()=>e.setIK(!e.ik)}>
                <Icon name="pose"/>IK<i/></button>
            <button type="button" aria-label="显示骨骼名" title={hint('在视口显示骨骼名',bindings.labels)}
                aria-keyshortcuts={ariaKey(bindings.labels)} aria-pressed={e.labels} onClick={()=>e.setLabels(!e.labels)}>
                <Icon name="tag"/>骨骼名<i/></button>
            <button type="button" className="pose-jump" aria-label="定位骨骼搜索" title="定位骨骼搜索"
                onClick={ev=>{
                    if((ev.nativeEvent as PointerEvent).pointerType!=='touch')search.current?.focus({preventScroll:true});
                    search.current?.parentElement?.scrollIntoView({block:'start'});
                }}><Icon name="search"/>骨骼树</button>
        </div>
        <div className="pose-flow" ref={flow}>
            <section className="pose-edit" hidden={collapsed} ref={edit}>
                {available&&<div className="pose-modes angle-modes" role="radiogroup" aria-label="角度模式">
                    {([true,false] as const).map(limits=><label key={String(limits)}>
                        <input type="radio" checked={e.limits===limits}
                            onChange={()=>setLimits(limits)} name={angleGroup}/>
                        <Icon name={limits?'tune':'unlocked'}/>{limits?'人体限角':'取消角度锁定'}
                    </label>)}
                </div>}
                {canCorrect&&<div className="pose-fallback">
                    {rig.human?'部分人体关节待确认':'未识别完整人体 · 自由摆姿'}
                    <button type="button" className="pose-text" onClick={()=>advanced('人体关节')}>手动指定</button>
                </div>}
                {link&&<div className="pose-selection">
                    <span title={boneLabel(link.joint)}>{joint}
                        {link.end!==undefined&&<> → {jointName(e,link.end)}</>}
                        {joint!==link.joint&&<small>{boneLabel(link.joint)}</small>}
                    </span>
                    <div>
                        <label className="check" title={'锁定'+joint+'的局部角度，仍可随上级关节移动。'}>
                            <input type="checkbox" checked={locked} aria-label="锁定角度"
                                aria-description={'锁定'+joint+'的局部角度，仍可随上级关节移动。'}
                                onChange={ev=>e.setLocked(link.joint,ev.target.checked)}/>锁定{joint.length<=3?joint:''}角度
                        </label>
                        {limb&&e.limits&&e.ik&&<button className="pose-text" type="button"
                            onClick={()=>advanced('弯曲方向')}>调整弯曲方向</button>}
                    </div>
                </div>}
                {e.locked.size>0&&<div className="pose-locked"><Icon name="lock"/>
                    <span>{e.limits?'手动锁定 '+e.locked.size+' 个关节':'限角已关，仍有 '+e.locked.size+' 个手动锁'}</span>
                    <button type="button" className="pose-text" onClick={()=>e.unlockAll()}>全部解锁</button>
                </div>}
                {link&&limb&&<PoseKnee editor={e} name={link.joint} key={link.joint}/>}
                <div className="pose-more" ref={mapping}>
                    <div className="pose-options">
                        {link&&<button type="button" aria-label="重置选中组" title="重置选中组" onClick={()=>e.reset('group')}>重置关节</button>}
                        <button type="button" onClick={()=>{e.reset('entry');notice?.('success','已恢复定格姿态')}}>恢复定格</button>
                        <button type="button" onClick={()=>e.reset('initial')}>初始姿势</button>
                    </div>
                    <PoseAdvanced editor={e} save={save}/>
                </div>
            </section>
            <PoseBrowser editor={e} searchBox={search} editCollapsed={collapsed}/>
        </div>
    </section>;
}
