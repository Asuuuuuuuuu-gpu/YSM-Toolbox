import {useMemo,useState} from 'react';
import {customSlot,debugSources,layerId,missingSource,type CustomLayer} from './animationDebug';
import {layerElapsed,localTime,type Layer} from './layers';
import type {runtime,Runtime} from './runtime';
import type {Target} from './types';
import {ControllerPanel} from './ControllerPanel';
import './animationPanel.css';

export interface DebugProps {
    state:Runtime;
    target:Target;
    dispatch:(event:Parameters<typeof runtime>[1])=>void;
}
interface Props extends DebugProps {
    saved?:CustomLayer[];
    save:(custom:CustomLayer[])=>void;
}
const roleNames={before:'前置',after:'后置',main:'主动作',overlay:'覆盖'};
const modes={once:'单次',hold:'保持',loop:'循环'};
const tabs=['自定义','动作层','控制器'] as const;
const none:CustomLayer[]=[];

function LayerPicker({state,target,dispatch,save,saved=none}:Props){
    const [kind,setKind]=useState<CustomLayer['kind']>('clip');
    const [filter,search]=useState('');
    const [choice,pick]=useState('');
    const options=useMemo(()=>kind==='clip'?Object.keys(target.animations).sort():debugSources(target),[kind,target]);
    const matches=useMemo(()=>{
        const terms=filter.toLowerCase().trim().split(/\s+/);
        return options.filter(key=>terms.every(t=>key.toLowerCase().includes(t)));
    },[options,filter]);
    const name=matches.includes(choice)?choice:matches[0]??'';
    const items=state.debug?.custom??none;
    const existing=items.find(i=>i.name===name && i.kind===kind);
    const same=JSON.stringify(items)===JSON.stringify(saved);
    const change=(custom:CustomLayer[])=>dispatch({type:'layers',custom});
    function move(index:number,delta:number){
        const next=items.slice();
        next.splice(index+delta,0,...next.splice(index,1));
        change(next);
    }
    function update(item:CustomLayer,patch:Partial<CustomLayer>){
        change(items.map(v=>v===item?{...v,...patch}:v));
    }
    return <>
        <div className="tool-switch">
            <button type="button" aria-pressed={kind==='clip'} onClick={()=>{setKind('clip');search('')}}>直接动作</button>
            <button type="button" aria-pressed={kind==='controller'} onClick={()=>{setKind('controller');search('')}}>运行控制器</button>
        </div>
        <label className="layer-search">
            <input type="search" placeholder={kind==='clip'?'搜索动画组 / 动作名':'搜索控制器名称'} aria-label="搜索并行层"
                value={filter} onChange={e=>search(e.target.value)}/>
            <span>{matches.length} / {options.length}</span>
        </label>
        {name?<><select aria-label="并行层来源" value={name} onChange={e=>pick(e.target.value)}>
            {matches.map(k=><option key={k} value={k}>{k}</option>)}
        </select>
        <code className="layer-key">{name}</code></>:<p>没有匹配的{kind==='clip'?'动作':'控制器'}。</p>}
        <div className="debug-buttons">
            {kind==='clip'&&<button type="button" disabled={!name} title="切换到阅览模式并点播"
                onClick={()=>dispatch({type:'manual',action:name,clip:target.animations[name]})}>点播</button>}
            {(['before','after'] as const).map(side=><button key={side} type="button" disabled={!name || !!existing || items.length>=64}
                onClick={()=>change([...items,{kind,name,side}])}>加入{roleNames[side]}</button>)}
        </div>
        <p className="stats">{existing?'该来源已加入。':items.length>=64?'已达到 64 个自定义层。':
            kind==='clip'?'直接采样动作。后置层叠加旋转，其他通道按顺序覆盖。':'执行状态逻辑和脚本，按控制器规则混合动作。'}</p>
        {state.session.mode==='static'&&<p className="debug-tip">选择点播动作或进入游戏后开始运行。</p>}
        {items.map((item,index)=>{
            const id=customSlot(item);
            const warning=missingSource(target,item)?'引用失效':state.skipped?.get(id);
            return <section key={id} className="debug-item" data-source={item.name}>
                <div className="debug-caption"><b>{roleNames[item.side]} · {item.kind==='clip'?'动作':'控制器'}</b>
                    <div className="debug-buttons">
                        <button type="button" aria-label="上移" disabled={items[index-1]?.side!==item.side} onClick={()=>move(index,-1)}>↑</button>
                        <button type="button" aria-label="下移" disabled={items[index+1]?.side!==item.side} onClick={()=>move(index,1)}>↓</button>
                    </div></div>
                <code>{item.name}</code>
                {warning&&<p className="debug-warning">已跳过 · {warning}</p>}
                <div className="debug-buttons">
                    <button type="button" onClick={()=>update(item,{side:item.side==='before'?'after':'before'})}>
                        移到{item.side==='before'?'后置':'前置'}</button>
                    {item.kind==='clip'&&(warning && warning!=='引用失效' || item.allowDuplicate)&&
                        <button type="button" aria-pressed={!!item.allowDuplicate}
                            onClick={()=>update(item,{allowDuplicate:!item.allowDuplicate})}>允许重复</button>}
                    <button type="button" onClick={()=>change(items.filter(i=>i!==item))}>移除</button>
                </div>
            </section>;
        })}
        <div className="debug-buttons">
            <button type="button" disabled={same} onClick={()=>save(items)}>{same && items.length?'配置已保存':'保存测试配置'}</button>
            <button type="button" disabled={same} onClick={()=>change(saved)}>还原配置</button>
        </div>
        <p className="stats">仅保存当前模型和渲染目标的自定义层。移除全部后保存可清除配置。</p>
    </>;
}

function PlayerRow({state,dispatch,layer,index}:DebugProps & {layer:Layer;index:number}){
    const track=layer.track!,id=layerId(layer),level=state.debug?.mix.get(id);
    const slot=track.slot,source=state.debug?.custom.find(item=>customSlot(item)===slot);
    const time=localTime(layer,layerElapsed(layer,0,state.clock));
    const label=layer.applied===false?'条件关闭':layer.gain===0?'已静音':layer.endingAt!==undefined?'收尾':modes[track.mode];
    const additive=layer.role==='after' && !layer.controller && state.clock-track.entered>=track.blend && layer.endingAt===undefined;
    const weight=(layer.weight??1)*(layer.gain??1);
    return <section className="debug-item player-row" data-source={layer.key} data-muted={layer.gain===0 || layer.applied===false}>
        <div className="debug-caption"><b>{index+1} · {roleNames[layer.role]} · {additive?'旋转叠加':'通道覆盖'}</b><span>{label}</span></div>
        <code>{source?'自定义 · '+(source.kind==='clip'?'直接动作':source.name):slot}
            {layer.controller && layer.controller!==(source?.name??slot)?' → '+layer.controller:''}</code>
        <code className="layer-key">{layer.key}</code>
        <p>{time.toFixed(2)}{layer.clip.duration>0?' / '+layer.clip.duration.toFixed(2):''} s · 权重 {weight.toFixed(2)}</p>
        <div className="debug-buttons">
            <button type="button" aria-pressed={!!level?.mute} onClick={()=>dispatch({type:'mix',id,patch:{mute:!level?.mute}})}>静音</button>
            <button type="button" aria-pressed={!!level?.solo} onClick={()=>dispatch({type:'mix',id,patch:{solo:!level?.solo}})}>独播</button>
            <button type="button" disabled={!level} onClick={()=>dispatch({type:'mix',id,patch:{mute:false,solo:false,weight:1}})}>复位</button>
        </div>
        <label className="debug-gain">倍率
            <input type="range" min="0" max="2" step=".05" value={level?.weight??1} aria-label="权重倍率"
                onChange={e=>dispatch({type:'mix',id,patch:{weight:+e.target.value}})}/>
            <output>{(level?.weight??1).toFixed(2)}×</output>
        </label>
    </section>;
}

export function AnimationPanel(props:Props){
    const {state,target,dispatch}=props;
    const [open,setOpen]=useState(false);
    const [view,select]=useState<typeof tabs[number]>('自定义');
    const count=state.layers.filter(l=>l.endingAt===undefined && l.applied!==false && l.gain!==0).length;
    const issues=state.skipped?.size??state.debug?.custom.filter(item=>missingSource(target,item)).length??0;
    const locks=state.debug?.locks.size??0;
    return <details className="tool-details animation-debug" onToggle={e=>setOpen(e.currentTarget.open)}>
        <summary>动画调试 · {count} 层{locks>0?' · 锁定 '+locks:''}{issues>0?' · 跳过 '+issues:''}</summary>
        {open&&<>
            <div className="tool-switch debug-sections">{tabs.map(tab=>
                <button key={tab} type="button" aria-pressed={view===tab} onClick={()=>select(tab)}>{tab}</button>)}</div>
            {view==='自定义'&&<LayerPicker {...props}/>}
            {view==='动作层'&&<>
                <div className="debug-caption"><b>求值顺序</b>
                    <button type="button" disabled={!state.debug?.mix.size} onClick={()=>dispatch({type:'mix'})}>还原混音</button></div>
                <p className="stats">{state.layers.length?'静音和独播保留脚本、时间轴及自动跳转。':'当前没有播放中的动作。'}</p>
                {state.layers.map((layer,index)=><PlayerRow key={layerId(layer)} {...props} layer={layer} index={index}/>)}
            </>}
            {view==='控制器'&&<ControllerPanel {...props}/>}
            <button className="debug-reset" type="button" disabled={!state.debug && !state.controllers.size}
                title="清除本次调试改动并从头播放，保留已保存的配置"
                onClick={()=>dispatch({type:'resetDebug'})}>重置本次调试</button>
        </>}
    </details>;
}
