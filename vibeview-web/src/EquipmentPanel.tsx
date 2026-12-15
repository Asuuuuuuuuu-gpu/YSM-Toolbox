import {itemPresets,sets,suit} from './presets';
import {useState} from 'react';
import {slots,emptyEquipment,type Equipment,type Item,type Slot} from './molangHost';

const empty:Item={id:'',kind:'',tags:''};
const examples:Record<string,Item>={
    铁剑:{id:'minecraft:iron_sword',kind:'sword',tags:'minecraft:swords'},
    盾牌:{id:'minecraft:shield',kind:'shield, block',tags:''},
    苹果:{id:'minecraft:apple',kind:'eat',tags:''},
    钓竿:{id:'minecraft:fishing_rod',kind:'fishing_rod',tags:''},
    望远镜:{id:'minecraft:spyglass',kind:'spyglass',tags:''},
    扳手:{id:'create:wrench',kind:'',tags:''},
};
interface Props {value:Equipment;onChange:(gear:Equipment)=>void}

export function EquipmentPanel({value,onChange}:Props){
    const [show,setShow]=useState(false);
    const [slot,setSlot]=useState<Slot>('mainhand');
    const item=value.items[slot]??empty;
    const presets=itemPresets(slot);
    const hand=slot==='mainhand' || slot==='offhand';
    const update=(next:Item)=>onChange({...value,items:{...value.items,[slot]:next}});
    return <div className="equipment">
        <button type="button" aria-expanded={show} onClick={()=>setShow(!show)}>
            模拟装备 <span>{show?'−':'＋'}</span>
        </button>
        {show&&<>
            <label>装备栏位<select value={slot} onChange={e=>setSlot(e.target.value as Slot)}>
                {Object.entries(slots).map(([key,label])=><option key={key} value={key}>
                    {label}{value.items[key as Slot]?.id?' · 已装备':''}
                </option>)}
            </select></label>
            <label>装备预设<select value={Object.keys(presets).find(name=>presets[name].id===item.id)??''}
                onChange={e=>update(presets[e.target.value]??empty)}>
                <option value="">{item.id?'自定义物品':'空栏位'}</option>
                {Object.keys(presets).map(name=><option key={name}>{name}</option>)}
            </select></label>
            {!hand&&<label>整套盔甲<select value="" onChange={e=>onChange(suit(value,e.target.value as keyof typeof sets))}>
                <option value="" disabled>一键装备四件</option>
                {Object.entries(sets).map(([id,name])=><option key={id} value={id}>{name}套装</option>)}
            </select></label>}
            <div className="gear-presets">
                {hand && <button type="button" onClick={()=>update(presets["通用剑"])}>通用剑</button>}
                {hand && Object.entries(examples).map(([label,example])=>
                    <button type="button" key={label} onClick={()=>update(example)}>{label}</button>)}
                {slot==='chest'&&<button type="button" onClick={()=>update({...empty,id:'minecraft:elytra'})}>鞘翅</button>}
                <button type="button" onClick={()=>update(empty)}>清空栏位</button>
            </div>
            <label>物品 ID<input placeholder="留空表示空栏位" value={item.id} onChange={e=>update({...item,id:e.target.value})}/></label>
            <label>物品标签<input placeholder="minecraft:swords" value={item.tags} onChange={e=>update({...item,tags:e.target.value})}/></label>
            <label>附魔等级<input placeholder="mending=1, unbreaking=3" value={item.enchants??''} onChange={e=>update({...item,enchants:e.target.value})}/></label>
            {hand&&<>
                <label>物品分类或用途<input placeholder="sword、eat 等" value={item.kind} onChange={e=>update({...item,kind:e.target.value})}/></label>
                {slot==='mainhand' && item.id.endsWith('fishing_rod')&&<label className="check"><input type="checkbox" checked={!!item.fishing} onChange={e=>update({...item,fishing:e.target.checked})}/>正在钓鱼</label>}
                {item.id.endsWith('crossbow')&&<label className="check"><input type="checkbox" checked={!!item.charged} onChange={e=>update({...item,charged:e.target.checked})}/>已蓄力</label>}
                <label>手部动作<select value={value.hand===slot?value.action:'hold'}
                    onChange={e=>onChange({...value,hand:slot,action:e.target.value as Equipment['action']})}>
                    <option value="hold">持有</option><option value="use">使用</option><option value="swing">挥动</option>
                </select></label>
                <button type="button" onClick={()=>onChange({...value,hand:slot,action:'swing'})}>挥动一次</button>
            </>}
            <p className="stats">动作依次匹配物品 ID、标签、分类和用途。可用逗号分隔。视口显示角色动作，手持物品本身暂不绘制。</p>
            <button type="button" onClick={()=>onChange(emptyEquipment)}>重置全部装备</button>
        </>}
    </div>;
}
