import {itemId,type Equipment,type Item,type Slot} from './molangHost.ts';

export const vanillaEffects:Record<string,string>={
    speed:'速度',slowness:'缓慢',haste:'急迫',mining_fatigue:'挖掘疲劳',strength:'力量',instant_health:'瞬间治疗',
    instant_damage:'瞬间伤害',jump_boost:'跳跃提升',nausea:'反胃',regeneration:'生命恢复',resistance:'抗性提升',
    fire_resistance:'防火',water_breathing:'水下呼吸',invisibility:'隐身',blindness:'失明',night_vision:'夜视',
    hunger:'饥饿',weakness:'虚弱',poison:'中毒',wither:'凋零',health_boost:'生命提升',absorption:'伤害吸收',
    saturation:'饱和',glowing:'发光',levitation:'飘浮',luck:'幸运',unluck:'霉运',slow_falling:'缓降',
    conduit_power:'潮涌能量',dolphins_grace:'海豚的恩惠',bad_omen:'不祥之兆',hero_of_the_village:'村庄英雄',darkness:'黑暗',
};
export function effectId(text:string){
    const raw=text.trim().toLowerCase();
    const match=Object.entries(vanillaEffects).find(([,name])=>name===raw);
    if(match)return 'minecraft:'+match[0];
    if(!/^(?:[a-z0-9_.-]+:)?[a-z0-9_./-]+$/.test(raw))return;
    return raw.includes(':')?raw:'minecraft:'+raw;
}
export function updateEffect(current:ReadonlyMap<string,number>,id:string,level:number|null){
    const out=new Map(current);
    if(level===null)out.delete(id);
    else out.set(id,Math.min(256,Math.max(1,Math.trunc(level)||1)));
    return [...out].map(([key,n])=>key+'='+n).join(', ');
}

const swords={wooden:'木',stone:'石',iron:'铁',golden:'金',diamond:'钻石',netherite:'下界合金'};
const materials={leather:'皮革',chainmail:'锁链',iron:'铁',golden:'金',diamond:'钻石',netherite:'下界合金'};
const armor={
    head:['helmet','头盔'],chest:['chestplate','胸甲'],legs:['leggings','护腿'],feet:['boots','靴子'],
};
export const armorSlots=Object.keys(armor) as (keyof typeof armor)[];
export const sets={generic:'通用',...materials};
export function armorItem(slot:keyof typeof armor,material:string):Item{
    const [part]=armor[slot];
    return {id:(material==='generic'?'toolbox:':'minecraft:')+material+'_'+part,kind:'armor',tags:'forge:armors/'+part+'s, forge:armors'};
}
export function suit(gear:Equipment,material:keyof typeof sets){
    const items={...gear.items};
    for(const slot of armorSlots)items[slot]=armorItem(slot,material);
    return {...gear,items};
}
export function itemPresets(slot:Slot):Record<string,Item>{
    const entries:Record<string,Item>={};
    if(slot==='mainhand'||slot==='offhand'){
        entries['通用剑']={id:'toolbox:generic_sword',kind:'sword',tags:'minecraft:swords'};
        for(const [id,prefix] of Object.entries(swords))entries[prefix+'剑']={id:'minecraft:'+id+'_sword',kind:'sword',tags:'minecraft:swords'};
        for(const [key,id] of Object.entries({弓:'bow',弩:'crossbow',三叉戟:'trident',盾牌:'shield',药水:'potion',钓鱼竿:'fishing_rod',苹果:'apple',望远镜:'spyglass'}))
            entries[key]={id:'minecraft:'+id,kind:'',tags:''};
    }else{
        for(const [id,name] of Object.entries(sets))entries[name+armor[slot][1]]=armorItem(slot,id);
        if(slot==='head')entries['海龟壳']=armorItem(slot,'turtle');
        if(slot==='chest')entries['鞘翅']={id:'minecraft:elytra',kind:'',tags:''};
    }
    return entries;
}
const defense:Record<string,number[]>={
    leather:[1,3,2,1],chainmail:[2,5,4,1],iron:[2,6,5,2],golden:[2,5,3,1],diamond:[3,8,6,3],netherite:[3,8,6,3],turtle:[2,0,0,0]
};
export function armorPoints(gear:Equipment){
    return armorSlots.reduce((sum,slot,i)=>{
        const id=itemId(gear.items[slot]);
        const material=id.split(':')[1].split('_')[0];
        return sum+(id==='minecraft:'+material+'_'+armor[slot][0]?defense[material]?.[i]??0:0);
    },0);
}
