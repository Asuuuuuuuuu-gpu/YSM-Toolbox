import {resource,words,type Inputs,type Datum} from './molangHost.ts';
import {related,type Relation,type Surroundings} from './gameplay.ts';

interface Sample {id:string;tags:string[]}
interface Index {
    blocks:Map<string,Sample>;
    curios:Map<string,Sample[]>;
    mods:Map<string,string>;
    effects:Map<string,number>;
}
const empty:Surroundings={};
export function effects(world:Surroundings){return index(world).effects as ReadonlyMap<string,number>}
const cache=new WeakMap<Surroundings,Index>();
const air={id:'minecraft:air',tags:['minecraft:replaceable','minecraft:air']};
const ground={id:'minecraft:stone',tags:['minecraft:base_stone_overworld']};
function tag(value:string){return resource(value.replace(/^#/,''))}
function pairs(value?:string){
    return words(value).map(pair=>pair.split('=',2));
}
function sample(id:string,tags:string[]){
    return {id:resource(id),tags:tags.map(tag)};
}
function index(world:Surroundings){
    const cached=cache.get(world);
    if(cached)return cached;
    const blocks=new Map<string,Sample>(),curios=new Map<string,Sample[]>();
    for(const line of world.blocks?.split(/\r?\n/)??[]){
        const [x,y,z,id,...tags]=words(line);
        if(!id || ![x,y,z].every(s=>/^-?\d+$/.test(s)))continue;
        const block=sample(id,tags);
        if(block.id==='minecraft:air')block.tags.push(...air.tags);
        blocks.set([+x,+y,+z].join(','),block);
    }
    for(const line of world.curios?.split(/\r?\n/)??[]){
        const [slot,id,...tags]=words(line);
        if(!id)continue;
        const items=curios.get(slot)??[];
        items.push(sample(id,tags));
        curios.set(slot,items);
    }
    const mods=new Map(pairs(world.mods).map(([id,v])=>[id,v||'1']));
    const effects=new Map(pairs(world.effects).map(([id,v])=>[resource(id),Math.max(0,Math.trunc(Number(v??1))||0)]));
    const result={blocks,curios,mods,effects};
    cache.set(world,result);
    return result;
}

export function worldInputs(inputs:Map<string,number>,world:Surroundings=empty,day:number,delta:number){
    const yaw=inputs.get('query.body_y_rotation')??0;
    const facing=[3,4,2,5][(Math.floor(yaw/90+.5)%4+4)%4];
    const weather=world.weather==='thunder'?2:world.weather==='rain'?1:0;
    const alive=Number(!!related(world,'vehicle'))+Number(!!related(world,'passenger'));
    inputs.set('query.time_stamp',day).set('query.time_of_day',((day+6000)/24000)%1)
        .set('query.moon_phase',((Math.floor(day/24000)%8)+8)%8).set('query.delta_time',delta)
        .set('query.actor_count',1+alive).set('query.cardinal_facing_2d',facing)
        .set('query.is_in_water_or_rain',+(!!weather || !!inputs.get('query.is_in_water')))
        .set('query.walk_distance',inputs.get('query.modified_distance_moved')??0);
    for(const [name,n] of Object.entries({
        weather,sky_light:world.dimension==='the_nether'?0:15,block_light:0,
        is_open_air:world.dimension==='the_nether'?0:1,air_supply:300,frozen_ticks:0,
        is_sneak:inputs.get('query.is_sneaking')??0,is_sleep:inputs.get('query.is_sleeping')??0,
        is_passenger:inputs.get('query.is_riding')??0,swinging:inputs.get('ysm.is_swinging')??0,
        attack_time:(inputs.get('ysm.swing_time')??0)/6,time_delta:delta,
        fps:delta>0?Math.max(1,Math.round(1/delta)):60,
        on_ladder:+!!(inputs.get('ctrl.ladder_up')||inputs.get('ctrl.ladder_down')||inputs.get('ctrl.ladder_stillness')),
        is_riptide:inputs.get('ctrl.riptide')??0,xxa:-(inputs.get('ysm.input_horizontal')??0) || 0,zza:inputs.get('ysm.input_vertical')??0,
        is_maid:0,first_person_mod_hide:0,arrow_count:0,stinger_count:0,armor_value:0,
    }))inputs.set('ysm.'+name,n);
}

export const worldCalls=new Map<string,readonly [number,number]>([
    ['ysm.relative_block_name',[3,3]],['ysm.relative_block_name_any',[4,Infinity]],
    ['query.relative_block_has_any_tag',[4,Infinity]],['query.relative_block_has_all_tags',[4,Infinity]],
    ['query.biome_has_any_tag',[1,Infinity]],['query.biome_has_all_tags',[1,Infinity]],
    ['ysm.has_any_curios',[1,Infinity]],['ysm.has_any_curios_with_all_tags',[2,Infinity]],
    ['ysm.has_any_curios_with_any_tag',[2,Infinity]],['ysm.mod_version',[1,1]],
    ['ysm.effect_level',[1,Infinity]],['ctrl.ride',[2,3]],
    ['ysm.dimension_name',[0,0]],['ysm.entity_type',[0,0]],['ysm.projectile_owner',[0,0]],
]);

function matches(tags:string[],name:string,filters:string[]){
    const has=(s:string)=>tags.includes(tag(s));
    return name.endsWith('all_tags')?filters.every(has):filters.some(has);
}
export interface EntityLink {entity:'owner';id:string}
const owners=new WeakMap<Surroundings,EntityLink>();
function ownerLink(world:Surroundings){
    const owner=world.owner;
    if(!owner?.id)return;
    let link=owners.get(world);
    if(!link){link={entity:'owner',id:owner.id};owners.set(world,link)}
    return link;
}
export function isEntity(value?:Datum):value is EntityLink{
    return typeof value==='object' && 'entity' in value;
}
export function lookupSubject(values:Inputs,value:Datum|undefined){
    const owner=values.host?.world?.owner;
    if(isEntity(value) && value.id===owner?.id)return owner;
}
export function subjectValue(subject:Relation,name:string){
    switch(name){
        case 'ysm.entity_type':return resource(subject.id)==='minecraft:player'?'player':resource(subject.id);
        case 'ysm.is_player':return +(resource(subject.id)==='minecraft:player');
        case 'query.health':return subject.health??20;
        case 'query.max_health':return subject.maxHealth??20;
        case 'query.is_alive':return +((subject.health??20)>0);
        case 'ysm.ground_speed2':
        case 'query.ground_speed':return subject.speed??0;
        case 'query.vertical_speed':return subject.vertical??0;
        case 'query.is_on_ground':return +!(subject.vertical??0);
    }
}

export function worldQuery(values:Inputs,name:string,args:(Datum|undefined)[],subject?:Relation){
    const world=values.host?.world??empty;
    if(name==='ysm.entity_type'){
        const id=values.host?.targetId;
        return !id || id==='player'?'player':id;
    }
    if(name==='ysm.projectile_owner')return subject?undefined:ownerLink(world);
    if(name==='ysm.dimension_name')return resource(world.dimension??'overworld');
    const {blocks,mods,curios,effects}=index(world);
    if(name.includes('relative_block')){
        const coords=args.slice(0,3);
        if(coords.some(v=>typeof v!=='number'||Math.abs(v)>5))
            return name==='ysm.relative_block_name'?'':undefined;
        // Round(entity + delta - .5), relative to the current integer cell.
        const [x,y,z]=coords.map((n,axis)=>{
            const pos=values.get('query.position('+axis+')')??0;
            return Math.floor(pos+Number(n))-Math.floor(pos);
        });
        const block=blocks.get([x,y,z].join(','))??(y<0?ground:air);
        if(name==='ysm.relative_block_name')return block.id;
        const filters=args.slice(3);
        if(!filters.every(s=>typeof s==='string'))return;
        if(name==='ysm.relative_block_name_any')return +filters.some(s=>resource(s)===block.id);
        return +matches(block.tags,name,filters);
    }
    const filters=name==='ctrl.ride'?args.slice(0,2):args;
    if(!filters.every(v=>typeof v==='string'))return;
    const [first,...rest]=filters;
    if(name==='ysm.mod_version')return mods.get(first)??'';
    if(name==='ysm.effect_level')return filters.reduce((sum,id)=>sum+(effects.get(resource(id))??0),0);
    if(name.startsWith('query.biome_'))return +matches(words(world.biome).map(tag),name,filters);
    if(name==='ctrl.ride'){
        const item=related(world,first),filter=rest[0];
        if(!item || !filter)return 0;
        if(filter.startsWith('$'))return +(resource(item.id)===filter.slice(1));
        return +(filter.startsWith('#') && words(item.tags).map(tag).includes(tag(filter)));
    }
    if(name.startsWith('ysm.has_any_curios')){
        if(!first)return;
        return +(curios.get(first)??[]).some(item=>name==='ysm.has_any_curios'
            ?!rest.length||rest.some(id=>resource(id)===item.id):matches(item.tags,name,rest));
    }
}
