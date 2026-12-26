import {useMemo,useState} from 'react';
import {effectChoices,resolvePreview} from './effectPreview';
import type {Runtime,runtime} from './runtime';
import type {Target} from './types';
import './visualEffects.css';

interface Props {
    target:Target;
    state:Runtime;
    dispatch:(event:Parameters<typeof runtime>[1])=>void;
}

export function VisualEffectsPanel({target,state,dispatch}:Props){
    const action=(state.beforeSolo??state).session.action;
    const choices=useMemo(()=>effectChoices(target,action),[target,action]);
    const [selected,setSelected]=useState<{name:string;command?:string}>();
    const [unavailable,setUnavailable]=useState<typeof choices[number]>();
    const solo=state.soloEffect;
    // Prioritizing the active clip can reorder the same effects.
    const key=solo??selected;
    const match=key&&choices.find(({preview})=>preview.name===key.name&&preview.command===key.command);
    const option=match || choices.find(choice=>choice.trigger) || choices[0];
    function related(){
        const key=option.trigger?.action;
        if(!key)return;
        setUnavailable(undefined);
        const clip=target.animations[key];
        dispatch({type:'effects',enabled:true});
        dispatch({type:'manual',action:key,clip});
        dispatch({type:'toggle',duration:clip.duration});
    }
    function preview(choice=option){
        const effect=resolvePreview(state,choice.preview);
        setUnavailable(effect?undefined:choice);
        if(effect)dispatch({type:'previewEffect',effect});
    }
    return <details className="tool-details visual-effects">
        <summary>特效</summary>
        <label className="check"><input type="checkbox" checked={!state.effectsOff}
            onChange={e=>dispatch({type:'effects',enabled:e.target.checked})}/>显示特效</label>
        {option&&<>
            <div className="tool-switch">
                <button type="button" aria-pressed={!solo} onClick={()=>{setUnavailable(undefined);dispatch({type:'previewEffect'})}}>跟随动画</button>
                <button type="button" aria-pressed={!!solo} onClick={()=>preview()}>单独试看</button>
            </div>
            <div className="visual-selection">
                <select aria-label="特效项目" value={choices.indexOf(option)} title={option.label} onChange={e=>{
                    const index=Number(e.target.value);
                    const {name,command}=choices[index].preview;
                    setSelected({name,command});
                    setUnavailable(undefined);
                    if(solo)preview(choices[index]);
                }}>
                    {choices.map(({label},i)=><option value={i} key={i}>{label}</option>)}
                </select>
                {solo?<button type="button" onClick={()=>preview()}>重播</button>:option.trigger&&
                    <button type="button" title={option.trigger.action+' · '+option.trigger.at+' s'} onClick={related}>播放关联动作</button>}
            </div>
            {unavailable&&choices.includes(unavailable)&&<p role="status">当前条件未触发 {unavailable.label}</p>}
        </>}
    </details>;
}
