import type {Feedback} from './feedback';
import {Euler,Matrix4,Quaternion,Vector3} from 'three';
import type {Surroundings} from './gameplay';
import type {EntityLink} from './world';
import type {Bone,ModelFunctions,Target} from './types';
import type {BonePose} from './layers';
import {parentBone} from './boneHierarchy.ts';

export const slots={mainhand:'主手',offhand:'副手',head:'头部',chest:'胸部',legs:'腿部',feet:'脚部'} as const;
export type Slot=keyof typeof slots;
export interface Item {id:string;tags:string;kind:string;enchants?:string;charged?:boolean;fishing?:boolean}
export interface Equipment {
    items:Partial<Record<Slot,Item>>;
    action:'hold'|'use'|'swing';
    hand:'mainhand'|'offhand';
}
export const emptyEquipment:Equipment={items:{},action:'hold',hand:'mainhand'};
export interface Host {
    target?:Target;
    effectTime?:number;
    historicalInstructions?:boolean;
    feedback?:Feedback;
    targetId?:string;
    checkboxVariables?:ReadonlySet<string>;
    world?:Surroundings;
    functions?:ModelFunctions;
    equipment:Equipment;
    bones:ReadonlyMap<string,Bone>;
    previous:ReadonlyMap<string,BonePose>;
    random:()=>number;
}
export type Datum=number|string|EntityLink|readonly (Datum|undefined)[]|Map<string,number|string>;
export type Variables=Map<string,Datum>;
export type Inputs=ReadonlyMap<string,number> & {host?:Host;objects?:ReadonlyMap<string,Datum>};
export function overlay<T extends Map<string,number>>(values:T,variables:ReadonlyMap<string,Datum>,overrides?:ReadonlyMap<string,number>){
    for(const [name,value] of variables){
        if(typeof value==='number')values.set(name,value);
        else values.delete(name);
    }
    if(overrides)for(const [name,value] of overrides)values.set(name,value);
    return Object.assign(values,{objects:variables});
}
export function copyInputs(values:Inputs){
    return Object.assign(new Map(values),{host:values.host,objects:values.objects});
}
export function sameValues<T extends Datum>(a:ReadonlyMap<string,T>,b:ReadonlyMap<string,T>){
    if(a.size!==b.size)return false;
    for(const [name,value] of a)if(b.get(name)!==value)return false;
    return true;
}

// Each evaluation owns a stream. Repainting the same sampled pose must
// not roll a new idle animation or consume another player's random state.
export function randomStream(time:number){
    let seed=(Math.floor(time*1e6)^0x6a09e667)>>>0;
    return ()=>{
        seed=(Math.imul(seed,1664525)+1013904223)>>>0;
        return seed/4294967296;
    };
}

export function resource(value:string){
    return value.includes(':')?value:'minecraft:'+value;
}
export function itemId(item?:Item){
    const id=item?.id.trim();
    return id?resource(id):'minecraft:air';
}
function has(item?:Item){return itemId(item)!=='minecraft:air'}
const signals:Record<Slot,string>={mainhand:'has_mainhand',offhand:'has_offhand',head:'has_helmet',
    chest:'has_chest_plate',legs:'has_leggings',feet:'has_boots'};

export function applyEquipment(inputs:Map<string,number>,gear:Equipment){
    for(const name of Object.keys(slots) as Slot[])inputs.set('ysm.'+signals[name],+has(gear.items[name]));
    const active=has(gear.items[gear.hand]);
    inputs.set('ysm.has_elytra',+(itemId(gear.items.chest)==='minecraft:elytra'));
    inputs.set('query.is_using_item',+(active && gear.action==='use'));
    inputs.set('ysm.swinging_arm',+(gear.hand==='offhand'));
    inputs.set('ysm.is_swinging',+(gear.action==='swing'));
    inputs.set('query.is_eating',+(active && gear.action==='use' && kinds(gear.items[gear.hand]).includes('eat')));
    inputs.set('ysm.is_fishing',+!!gear.items.mainhand?.fishing);
    for(const hand of ['mainhand','offhand'] as const)inputs.set('ysm.'+hand+'_charged_crossbow',+!!gear.items[hand]?.charged);
}

export function words(list?:string){return list?.split(/[,，\s]+/).filter(Boolean)??[]}
export function kinds(item?:Item){
    const result=words(item?.kind);
    if(result.length || !itemId(item).startsWith('minecraft:'))return result;
    const id=itemId(item).slice(10);
    const tool=/(?:^|_)(sword|axe|pickaxe|shovel|hoe)$/.exec(id);
    if(tool)return [tool[1]];
    if(id==='shield')return ['shield','block'];
    if(id==='trident')return ['spear'];
    if(id==='potion')return ['drink'];
    if(id==='apple'||id==='bread'||id==='golden_apple')return ['eat'];
    if(id==='splash_potion'||id==='lingering_potion')return ['throwable_potion'];
    return ['fishing_rod','bow','crossbow','spyglass','brush'].includes(id)?[id]:[];
}

export const itemCalls=new Set(['ctrl.armor','ctrl.hold','ctrl.use','ctrl.swing',
    'query.is_item_name_any','query.equipped_item_any_tag','query.equipped_item_all_tags','ysm.equipped_enchantment_level']);
export function itemQuery(state:Inputs,name:string,args:string[]){
    const slot=args[0].toLowerCase() as Slot;
    if(!Object.hasOwn(slots,slot))return;
    const item=state.host?.equipment?.items[slot];
    const id=itemId(item),empty=id==='minecraft:air';
    const hasTag=(s:string)=>!empty && words(item?.tags).some(tag=>resource(tag.replace(/^#/,''))===resource(s));
    if(name==='ysm.equipped_enchantment_level'){
        if(empty)return 0;
        const levels=new Map(words(item?.enchants).map(s=>{
            const [id,level='1']=s.split('=');
            return [resource(id),Math.max(0,Math.trunc(Number(level))||0)] as const;
        }));
        return args.slice(1).reduce((sum,id)=>sum+(levels.get(resource(id))??0),0);
    }
    if(name==='query.is_item_name_any')return +(!empty && args.slice(1).some(arg=>resource(arg)===id));
    if(name==='query.equipped_item_any_tag')return +args.slice(1).some(hasTag);
    if(name==='query.equipped_item_all_tags')return +args.slice(1).every(hasTag);
    const armor=slot!=='mainhand' && slot!=='offhand';
    if((name==='ctrl.armor')!==armor)return;
    if(name==='ctrl.use' && (!state.get('query.is_using_item') || state.get('query.is_sleeping')))return 0;
    if(name==='ctrl.swing' && (!state.get('ysm.is_swinging') || state.get('query.is_sleeping')))return 0;
    const filter=args[1];
    if(filter==='empty')return +empty;
    const value=filter.slice(1);
    if(!value)return 0;
    switch(filter[0]){
        case '$':return +(id===value);
        case '#':return +hasTag(value);
        case ':':return +(!armor && !empty && kinds(item).includes(value));
        default:return 0;
    }
}

// ModelBuiltins reads the last committed (pre-physics) bone at this point.
export function boneQuery(host:Host|undefined,query:string,name:string,axis:number){
    const bone=host?.bones.get(name),pose=host?.previous.get(name);
    if(query==='ysm.bone_pivot_abs'){
        if(!host || !bone)return 0;
        const pivot=absolutePivot(host,bone);
        return pivot[axis];
    }
    if(!bone && !pose)return query==='ysm.bone_rot'?0:undefined;
    if(query==='ysm.bone_pos')return pose?.position[axis]??0;
    if(query==='ysm.bone_scale')return pose?.scale[axis]??1;
    return (pose?.rotation[axis]??0)+(bone?.rotation[axis]??0)*(axis===2?1:-1)*180/Math.PI;
}

// Match the pre-physics pose in Viewport.applyPose. Cache a hierarchy walk
// per completed sample, outside the WebGL renderer and the current mixer.
const pivotCache=new WeakMap<Host,Map<string,number[]>>();
function absolutePivot(host:Host,bone:Bone){
    let cache=pivotCache.get(host);
    if(!cache){cache=new Map();pivotCache.set(host,cache)}
    const cached=cache.get(bone.name);
    if(cached)return cached;
    const point=new Vector3();
    const rotation=new Quaternion(),matrix=new Matrix4();
    const seen=new Set<string>(),radians=Math.PI/180;
    let current:Bone|undefined=bone;
    while(current && !seen.has(current.name)){
        seen.add(current.name);
        const parent:Bone|undefined=parentBone(host.bones,current);
        const pivot=current.pivot,base=parent?.pivot??[0,0,0];
        const pose=host.previous.get(current.name);
        const [x,y,z]=pose?.position??[0,0,0];
        const [a,b,c]=pose?.rotation??[0,0,0];
        const bind=current.rotation;
        const offset=new Vector3(pivot[0]-base[0]-x/16,pivot[1]-base[1]+y/16,pivot[2]-base[2]+z/16);
        rotation.setFromEuler(new Euler((bind[0]||0)-a*radians,(bind[1]||0)-b*radians,(bind[2]||0)+c*radians,'ZYX'));
        matrix.compose(offset,rotation,new Vector3().fromArray(pose?.scale??[1,1,1]));
        point.applyMatrix4(matrix);
        current=parent;
    }
    const result=[-point.x*16,point.y*16,point.z*16].map(n=>Number.isFinite(n) && n!==0?n:0);
    cache.set(bone.name,result);
    return result;
}
