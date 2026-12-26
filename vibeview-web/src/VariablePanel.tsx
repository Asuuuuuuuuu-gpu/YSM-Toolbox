import {memo,useMemo,useState} from 'react';
import {evaluateNumber,inspectExpression,symbols} from './expression';
import {effectInputs,parameterInputs} from './parameterInputs';
import type {Datum} from './molangHost';
import {instructionSymbols} from './timeline';
import {historicalInstructions} from './molangParser';
import type {Controllers,Cursor} from './controller';
import type {Scenario} from './playback';
import {wheelSymbols} from './wheel';
import type {Clip,ControllerState,Target,Wheel} from './types';
import type {WorldInfo} from './physicsBackend';

interface Props {
    target:Target;
    wheel?:Wheel;
    preset?:Record<string,number>;
    save:(values?:Record<string,number>)=>void;
    restore:(values:Record<string,number>)=>void;
    clips:Clip[];
    sources?:WorldInfo['sources'];
    scene:Scenario|null;
    values:ReadonlyMap<string,number>;
    overrides:ReadonlyMap<string,number>;
    variables:ReadonlyMap<string,Datum>;
    controllers:Controllers;
    onEdit:(name:string,value:number|null)=>void;
}

function inspect(clips:Clip[],states:ControllerState[],target:Target,all=false) {
    const files=target.functions;
    const historical=historicalInstructions(target.originVersion);
    const tracks=symbols(clips,files);
    const names=new Set(tracks.names);
    let unsupported=tracks.unsupported;
    function collect(result:ReturnType<typeof instructionSymbols>) {
        result.names.forEach(name=>names.add(name));
        unsupported+=result.unsupported;
    }
    for(const clip of clips)for(const frame of clip.timeline??[])collect(instructionSymbols(frame.programs,files,historical));
    for(const state of states){
        collect(instructionSymbols(state.onEntry,files,historical));
        collect(instructionSymbols(state.onExit,files,historical));
        for(const {condition} of [...state.animations,...state.transitions]){
            if(condition===undefined)continue;
            const info=inspectExpression(condition,files);
            info.names.forEach(name=>names.add(name));
            if(!info.supported)unsupported++;
        }
    }
    if(files)for(const [name,body] of Object.entries(files)){
        if(all || name.includes('@'))collect(instructionSymbols([body],files));
    }
    return {names:[...names].sort(),unsupported};
}

function scriptLabel(value:Datum|undefined){
    if(typeof value==='string')return "'"+value+"'";
    if(value && typeof value==='object' && 'entity' in value)return value.id;
    if(value instanceof Map)return '结构体 · '+value.size+' 个字段';
    if(Array.isArray(value))return '数组 · '+value.length+' 项';
    return String(value);
}

function activeStates(controllers:Controllers) {
    const result:ControllerState[]=[];
    for(const root of controllers.values()){
        for(let cursor:Cursor|undefined=root;cursor;cursor=cursor.child)result.push(cursor.data);
    }
    return result;
}

export const VariablePanel=memo(function VariablePanel({target,clips,scene,values,overrides,variables,controllers,onEdit,wheel,preset,save,restore,sources}:Props) {
    const [scope,setScope]=useState('active');
    const [filter,setFilter]=useState('');
    const [open,setOpen]=useState(false);
    const physics=useMemo(()=>{
        if(!open||!sources?.length)return;
        const result=parameterInputs(sources.map(s=>s.value),target.functions);
        if(result.names.length||result.unsupported)return result;
    },[open,sources,target]);
    const effects=useMemo(()=>open?effectInputs(target):undefined,[open,target]);
    const selectedScope=scope==='environment'&&!scene||scope==='physics'&&!physics||scope==='effects'&&!effects?'active':scope;
    const wheelNames=useMemo(()=>open?wheelSymbols(wheel,target.functions):[],[open,wheel,target]);
    const inventory=useMemo(()=>{
        if(!open || selectedScope!=='all')return;
        const result=inspect(Object.values(target.animations),Object.values(target.controllers??{}).flatMap(c=>Object.values(c.states)),target,true);
        return {...result,names:[...new Set([...result.names,...wheelNames])].sort()};
    },[open,selectedScope,target,wheelNames]);
    const active=useMemo(()=>open&&selectedScope==='active'?inspect(clips,activeStates(controllers),target):undefined,
        [open,selectedScope,clips,controllers,target]);
    const custom=useMemo(()=>Object.fromEntries([...overrides].filter(([name])=>/^(v|roaming)\./.test(name))),[overrides]);
    const count=Object.keys(custom).length;
    const result=useMemo(()=>{
        if(inventory||active)return (inventory??active)!;
        if(selectedScope==='physics'&&physics)return physics;
        if(selectedScope==='effects'&&effects)return effects;
        const keys=!open?[]:selectedScope==='wheel'?wheelNames:
            selectedScope==='environment'?[...values.keys()].filter(name=>/^(query|ctrl|ysm)\./.test(name)):
            selectedScope==='written'?[...variables.keys()]:[...overrides.keys()];
        return {names:keys.sort(),unsupported:0};
    },[active,inventory,open,selectedScope,wheelNames,values,variables,overrides,physics,effects]);
    const names=result.names.filter(name=>name.includes(filter.trim().toLowerCase()));
    return <details className="variables" open={open} onToggle={e=>setOpen(e.currentTarget.open)}>
        <summary>变量调试</summary>
        {open&&<>
            <label>调试范围<select value={selectedScope} onChange={e=>setScope(e.target.value)}>
                <option value="active">{scene?'当前模拟动作层':'当前动作'}</option><option value="all">全部动作和控制器</option>
                {wheelNames.length>0&&<option value="wheel">轮盘配置变量</option>}
                {physics&&<option value="physics">物理参数输入</option>}
                {effects&&<option value="effects">特效参数输入</option>}
                <option value="written">脚本已写入的变量</option>
                <option value="manual">手动覆盖（{overrides.size}）</option>
                {scene&&<option value="environment">模拟场景的环境输入</option>}
            </select></label>
            <div className="gear-presets variable-actions">
                <button type="button" disabled={!count||count>300} onClick={()=>save(custom)}>保存预设</button>
                <button type="button" disabled={!preset} onClick={()=>preset&&restore(preset)}>应用预设</button>
                <button type="button" disabled={!count} onClick={()=>restore({})}>清除自定义覆盖</button>
                {preset&&<button type="button" onClick={()=>save()}>删除预设</button>}
            </div>
            <p className="stats">{count>300?'最多可保存 300 个变量。':'手动设置 '+count+' 个自定义变量。'}
                {preset?'已存 '+Object.keys(preset).length+' 个，按需应用。':'仅保存当前模型的自定义变量和轮盘设置。'}</p>
            <label>查找变量<input type="search" value={filter} onChange={e=>setFilter(e.target.value)}/></label>
            <p className="stats">匹配 {names.length} / {result.names.length} 个可调输入</p>
            {names.map(name=><div className="variable" key={name}>
                <label>{name}<input type="number" step="any" placeholder={name.startsWith('roaming.')?'默认 0':
                    /^query\.(any_animation|all_animations)_finished$/.test(name)?'自动':'未定义'} value={values.get(name)??(name.includes('(')?evaluateNumber(name,0,values):undefined)??''}
                    onChange={e=>{if(e.target.validity.badInput)return;
                        if(e.target.value==='')onEdit(name,null);
                        else if(Number.isFinite(e.target.valueAsNumber))onEdit(name,e.target.valueAsNumber)}}/></label>
                {overrides.has(name)&&<button aria-label={'恢复 '+name} onClick={()=>onEdit(name,null)}>恢复</button>}
                {variables.has(name) && (overrides.has(name) || typeof variables.get(name)!=='number') &&
                    <span className="stats">当前脚本值 {scriptLabel(variables.get(name))}</span>}
            </div>)}
            {result.unsupported>0&&<p className="stats">有 {result.unsupported} 项表达式或指令暂未支持</p>}
        </>}
    </details>;
});
