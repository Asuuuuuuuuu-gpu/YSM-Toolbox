export interface CustomLayer {
    kind:'clip'|'controller';
    side:'before'|'after';
    name:string;
    allowDuplicate?:boolean;
}
export type LayerPresets=Record<string,CustomLayer[]>;

export const customSlot=(item:CustomLayer)=>'debug/'+item.kind+'/'+item.name;

// Saved data consists of source names and ordering only. Runtime evaluations,
// manual states, mutes and weights never cross the model session boundary.
export function readCustom(value:unknown):CustomLayer[]{
    if(!Array.isArray(value))return [];
    const result:CustomLayer[]=[],seen=new Set<string>();
    for(const item of value){
        if(!item || (item.kind!=='clip' && item.kind!=='controller') ||
            (item.side!=='before' && item.side!=='after') ||
            typeof item.name!=='string' || !item.name || item.name.length>2048)continue;
        const id=customSlot(item);
        if(seen.has(id))continue;
        seen.add(id);
        result.push({side:item.side,kind:item.kind,name:item.name,...(item.kind==='clip' && item.allowDuplicate===true?{allowDuplicate:true}:{})});
        if(result.length>=64)break;
    }
    return result.sort((a,b)=>a.side===b.side?0:a.side==='before'?-1:1);
}
export function replaceCustom(all:LayerPresets,key:string,custom:CustomLayer[]):LayerPresets{
    const others=Object.entries(all).filter(([id])=>id!==key);
    const valid=readCustom(custom);
    return Object.fromEntries(valid.length?[[key,valid],...others.slice(0,79)]:others);
}
