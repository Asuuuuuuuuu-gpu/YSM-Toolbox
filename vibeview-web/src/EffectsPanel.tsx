import {memo,useState} from 'react';
import {vanillaEffects,effectId,updateEffect} from './presets';
import type {Surroundings} from './gameplay';
import {effects} from './world';

export const EffectsPanel=memo(function EffectsPanel({world,change}:{world:Surroundings;change:(w:Surroundings)=>void}){
    const [id,setId]=useState('minecraft:speed');
    const [level,setLevel]=useState('1');
    const selected=effectId(id);
    const list=effects(world);
    const update=(key:string,n:number|null)=>change({...world,effects:updateEffect(list,key,n)});
    const allowed=selected && Number.isInteger(Number(level)) && Number(level)>0 && Number(level)<=256;
    return <details className="tool-details effect-list">
        <summary>药水效果 · {list.size}</summary>
        <form onSubmit={e=>{e.preventDefault();if(allowed)update(selected,+level)}}>
            <label>原版效果<select value={selected?.startsWith('minecraft:')&&Object.hasOwn(vanillaEffects,selected.slice(10))?selected:''}
                onChange={e=>setId(e.target.value)}>
                <option value="">自定义效果</option>
                {Object.entries(vanillaEffects).map(([name,title])=><option key={name} value={'minecraft:'+name}>{title}</option>)}
            </select></label>
            <label>效果 ID<input value={id} onChange={e=>setId(e.target.value)} placeholder="例 mod:custom_effect"/></label>
            <div className="effect-add"><label>效果等级<input type="number" min="1" max="256" value={level} onChange={e=>setLevel(e.target.value)}/></label>
                <button type="submit" disabled={!allowed}>{selected&&list.has(selected)?'更新效果':'添加效果'}</button></div>
            {id && !selected && <p className="stats">可输入原版中文名或小写命名空间 ID。</p>}
        </form>
        {[...list].map(([key,n])=>{
            const name=key.startsWith('minecraft:')?vanillaEffects[key.slice(10)]??key:key;
            return <div className="effect-row" key={key}>
                <label title={key}>{name}<input type="number" aria-label={name+'等级'} min="1" max="256" value={n} onChange={e=>update(key,+e.target.value)}/></label>
                <button type="button" aria-label={'移除'+name} onClick={()=>update(key,null)}>移除</button>
            </div>;
        })}
        {!!list.size&&<button type="button" onClick={()=>change({...world,effects:''})}>清空效果</button>}
        <p className="stats">持续生效，直到移除。模型可通过 ysm.effect_level 读取等级。速度、缓慢、跳跃提升和缓降也会影响移动模拟。</p>
    </details>;
});
