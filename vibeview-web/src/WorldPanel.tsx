import {memo,useState} from 'react';
import type {Relation,Surroundings} from './gameplay';
import type {Target} from './types';

interface Props {
    world:Surroundings;
    kind:Target['kind'];
    change:(world:Surroundings)=>void;
}
const modes=['环境','实体','模组'] as const;
const examples={
    '前方石墙':'0 1 1 minecraft:stone\n0 2 1 minecraft:stone',
    '钻石矿':'1 0 1 minecraft:diamond_ore #minecraft:diamond_ores',
    '营火':'0 0 0 minecraft:campfire',
};
const relations={vehicle:'坐骑',passenger:'乘客',owner:'所属实体'} as const;
function RelationInput({role,value,change}:{role:keyof typeof relations;value?:Relation;change:(v:Relation)=>void}){
    const title=relations[role];
    const set=(patch:Partial<Relation>)=>change({id:'',tags:'',...value,...patch});
    return <fieldset>
        <legend>{title}</legend>
        <label>{title} ID<input placeholder="留空表示无关联实体" value={value?.id??''} onChange={e=>set({id:e.target.value})}/></label>
        {value?.id && (role==='owner'?<div className="field-pair">
            <label>生命值<input type="number" value={value.health??20} onChange={e=>set({health:Number(e.target.value)})}/></label>
            <label>地面速度<input type="number" step=".1" value={value.speed??0} onChange={e=>set({speed:Number(e.target.value)})}/></label>
        </div>:<label>{title}标签<input placeholder="以逗号分隔" value={value.tags} onChange={e=>set({tags:e.target.value})}/></label>)}
    </fieldset>;
}

export const WorldPanel=memo(function WorldPanel({world,change,kind}:Props){
    const [mode,setMode]=useState<typeof modes[number]>('环境');
    const set=(patch:Partial<Surroundings>)=>change({...world,...patch});
    return <details className="world-panel tool-details">
        <summary>模拟环境</summary>
        <div className="tool-switch">{modes.map(m=><button type="button" key={m} aria-pressed={mode===m} onClick={()=>setMode(m)}>{m}</button>)}</div>
        {mode==='环境'&&<>
            <div className="field-pair">
                <label>维度<select value={world.dimension??'overworld'} onChange={e=>set({dimension:e.target.value as Surroundings['dimension']})}>
                    <option value="overworld">主世界</option><option value="the_nether">下界</option><option value="the_end">末地</option>
                </select></label>
                <label>天气<select value={world.weather??'clear'} onChange={e=>set({weather:e.target.value as Surroundings['weather']})}>
                    <option value="clear">晴朗</option><option value="rain">降雨</option><option value="thunder">雷暴</option>
                </select></label>
            </div>
            <label>起始世界时间（刻）<input type="number" min="0" value={world.time??0}
                onChange={e=>set({time:Math.max(0,Math.floor(Number(e.target.value)))})}/></label>
            <label>群系标签<input placeholder="minecraft:is_forest" value={world.biome??''} onChange={e=>set({biome:e.target.value})}/></label>
            <label>相对方块<textarea rows={3} placeholder="0 1 1 minecraft:stone" value={world.blocks??''} onChange={e=>set({blocks:e.target.value})}/></label>
            <div className="gear-presets">{Object.entries(examples).map(([name,blocks])=><button type="button" key={name}
                onClick={()=>set({blocks})}>{name}</button>)}
                <button type="button" onClick={()=>set({blocks:''})}>清空</button>
            </div>
            <p className="stats">每行填写 X Y Z、方块 ID 和可选标签。查询范围为各轴 ±5 格，预设会替换上方内容。未填写的位置默认地面以下为石头，其余为空气。</p>
        </>}
        {mode==='实体'&&<>
            {kind==='projectile'&&<>
                <label className="check"><input type="checkbox" checked={!!world.inGround} onChange={e=>set({inGround:e.target.checked})}/>已落地</label>
                <label className="check"><input type="checkbox" checked={!!world.fire} onChange={e=>set({fire:e.target.checked})}/>燃烧中</label>
            </>}
            <div className="gear-presets">
                {kind==='projectile'?<button type="button" onClick={()=>set({owner:{id:'minecraft:player',tags:''}})}>玩家所属</button>:
                    <><button type="button" onClick={()=>set({vehicle:{id:'minecraft:horse',tags:''}})}>骑马</button>
                    <button type="button" onClick={()=>set({vehicle:{id:'minecraft:boat',tags:''}})}>乘船</button></>}
                <button type="button" onClick={()=>set({owner:undefined,vehicle:undefined,passenger:undefined})}>解除关联</button>
            </div>
            {(kind==='projectile'?['owner'] as const:kind==='vehicle'?['passenger'] as const:['vehicle','passenger'] as const)
                .map(role=><RelationInput key={role} role={role} value={world[role]} change={value=>set({[role]:value})}/>)}
            {kind && kind!=='player' && <label>状态效果<input placeholder="speed=2, strength=1" value={world.effects??''} onChange={e=>set({effects:e.target.value})}/></label>}
        </>}
        {mode==='模组'&&<>
            <label>模组版本<input placeholder="create=0.5.1, curios=5" value={world.mods??''} onChange={e=>set({mods:e.target.value})}/></label>
            <label>Curios 饰品<textarea rows={3} placeholder="head create:goggles" value={world.curios??''} onChange={e=>set({curios:e.target.value})}/></label>
            <p className="stats">每行填写槽位名、物品 ID 和可选标签。只模拟模型查询，不加载外部模组。</p>
        </>}
        <button type="button" onClick={()=>change({})}>重置模拟环境</button>
    </details>;
});
