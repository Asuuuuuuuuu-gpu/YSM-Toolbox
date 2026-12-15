import {itemId,kinds,resource,words,type Equipment,type Item,type Slot} from './molangHost.ts';
import {scenarios,type Scenario} from './playback.ts';
import type {Layer,Track} from './layers';
import type {Clip,Target} from './types';

export type Relation={id:string;tags:string;health?:number;maxHealth?:number;speed?:number;vertical?:number};
export interface Surroundings {
    owner?:Relation;
    effects?:string;
    inGround?:boolean;
    fire?:boolean;
    vehicle?:Relation;
    passenger?:Relation;
    blocks?:string;
    weather?:'clear'|'rain'|'thunder';
    dimension?:'overworld'|'the_nether'|'the_end';
    biome?:string;
    mods?:string;
    curios?:string;
    time?:number;
}
export interface GameInput {
    world:Surroundings;
    handAt:number;
    hitAt?:number;
    swingId:number;
    hitId:number;
    extra?:{key:string;serial:number};
    extraSerial?:number;
}
export const defaultGame:GameInput={world:{},handAt:0,swingId:0,hitId:0};

export function related(world:Surroundings,role:string){
    const relation=role==='vehicle'?world.vehicle:role==='passenger'?world.passenger:undefined;
    return relation?.id.trim() && (relation.health??20)>0?relation:undefined;
}

const controls=[...Object.keys(scenarios),'attacked'];
// Same ordering as AnimationRegister and ControllerPredicateBuiltins.
// A view-only physics drag changes query velocities without reclassifying
// the player as walking, turning, jumping or swimming.
export function classify(inputs:Map<string,number>,overrides:ReadonlyMap<string,number>,scene:Scenario,
    game:GameInput,gear:Equipment,age:number,physics=false){
    const hurt=game.hitAt===undefined?0:Math.max(0,10-Math.floor((age-game.hitAt)*20+1e-6));
    const since=Math.max(0,age-game.handAt);
    const item=gear.items[gear.hand],using=!!inputs.get('query.is_using_item');
    const duration=using?(kinds(item).some(s=>s==='eat'||s==='drink')?1.6:3600):0;
    const riding=!!related(game.world,'vehicle');
    inputs.set('query.is_riding',+riding).set('query.has_rider',+!!related(game.world,'passenger'));
    inputs.set('query.hurt_time',hurt).set('ysm.hurt_time',hurt)
        .set('ysm.swing_time',gear.action==='swing'?Math.floor(since*20):0)
        .set('query.item_in_use_duration',using?Math.min(duration,since):0)
        .set('query.item_max_use_duration',duration)
        .set('query.item_remaining_use_duration',Math.max(0,duration-since));
    const get=(name:string)=>overrides.get(name)??inputs.get(name)??0;
    const q=(key:string)=>get('query.'+key);
    const grounded=q('is_on_ground'),wet=q('is_in_water');
    const moving=Math.abs(q('ground_speed'))>.05;
    const vertical=q('vertical_speed');
    const forced=controls.find(name=>overrides.get('ctrl.'+name));
    let name:string;
    if(riding)name='';
    else if(forced)name=forced;
    else if(physics)name='idle';
    else if(!q('is_alive')||q('is_dead')||q('health')<=0)name='death';
    else if(scene==='riptide')name='riptide';
    else if(q('is_sleeping'))name='sleep';
    else if(q('is_swimming'))name='swim';
    else if(scene==='climb'||scene==='climbing')name=moving?'climb':'climbing';
    else if(scene.startsWith('ladder_'))name=vertical>0?'ladder_up':vertical<0?'ladder_down':'ladder_stillness';
    else if(scene==='fly')name='fly';
    else if(q('is_gliding'))name='elytra_fly';
    else if(wet && !grounded)name='swim_stand';
    else if(q('hurt_time')>0)name='attacked';
    else if(!grounded && !wet)name='jump';
    else if(q('is_sneaking'))name=moving?'sneak':'sneaking';
    else if(q('is_sprinting'))name='run';
    else name=moving?'walk':'idle';
    // The client exposes the player's interpolated elytra angles in degrees.
    // These are the stationary targets. Users can override each axis.
    const glide=q('is_gliding'),sneak=q('is_sneaking');
    const drop=vertical<0?1-Math.pow(-vertical/(Math.hypot(q('ground_speed'),vertical)||1),1.5):1;
    inputs.set('ysm.elytra_rot_x',glide?15+5*drop:sneak?40:15).set('ysm.elytra_rot_y',sneak&&!glide?5:0)
        .set('ysm.elytra_rot_z',glide?-15-75*drop:sneak?-45:-15);
    for(const control of controls)inputs.set('ctrl.'+control,+(name===control));
    return name;
}

type Mode=Track['mode'];
export interface Choice {
    key:string;
    mode?:Mode;
    blend?:number;
    paused?:boolean;
    request?:string;
}

function fileLoop(version?:string){
    // ModelOriginVersion.FILE_HAND_LOOP corresponds to 2.4.2-snapshot-32.
    if(!version)return true;
    const match=/^(\d+)\.(\d+)(?:\.(\d+))?(?:-snapshot-(\d+))?/.exec(String(version));
    if(!match)return true;
    const [,major,minor,patch='0',snapshot]=match;
    if(+major!==2)return +major>2;
    if(+minor!==4)return +minor>4;
    if(+patch!==2)return +patch>2;
    return !snapshot || +snapshot>=32;
}
export function clipMode(clip:Clip):Mode{return clip.loop?'loop':clip.hold?'hold':'once'}

function tagged(aliases:Map<string,string>,prefix:string,item:Relation|Item){
    const byId=aliases.get(prefix+'$'+resource(item.id.trim()));
    if(byId)return byId;
    if(item.tags){
        const tags=words(item.tags).map(s=>resource(s.replace(/^#/,'')));
        // Tag priority is the animation declaration order, not the order
        // in which the tester entered the item's tags.
        for(const [name,key] of aliases){
            if(name.startsWith(prefix+'#') && tags.includes(resource(name.slice(prefix.length+1))))return key;
        }
    }
    return '';
}

function handKey(aliases:Map<string,string>,prefix:string,item:Item|undefined){
    if(itemId(item)==='minecraft:air')return aliases.get(prefix+':empty')??'';
    const key=item && tagged(aliases,prefix,item);
    if(key)return key;
    const types=kinds(item);
    const usage=['eat','drink','block','spyglass','toot_horn','brush'];
    for(const type of [...types.filter(t=>!usage.includes(t)),...types.filter(t=>usage.includes(t))]){
        if(type==='none')continue;
        const key=aliases.get(prefix+':'+type);
        if(key)return key;
    }
    return '';
}

export function gameplayChoice(slot:string,target:Target,aliases:Map<string,string>,gear:Equipment,
    game:GameInput,inputs:ReadonlyMap<string,number>,prior?:Layer):Choice{
    const name=slot.slice('player.'.length);
    const select=(key:string,mode:Mode='loop',blend=0,request?:string):Choice=>({key,mode,blend,request});
    const stop=select('');
    if(name==='vehicle'||name==='passenger'){
        const entity=related(game.world,name);
        if(!entity)return stop;
        let key=tagged(aliases,name,entity);
        if(!key && name==='vehicle'){
            const id=resource(entity.id.trim());
            const action=id==='minecraft:pig'?'ride_pig':/:(?:horse|mule|donkey|strider|camel)$/.test(id)?'ride':
                /(?:_|:)(?:boat|raft)$/.test(id)?'boat':'sit';
            key=aliases.get(action)??'';
        }
        return select(key,'loop',name==='vehicle'?.1:0);
    }
    if(name.startsWith('armor_')){
        const body=name.slice(6) as Slot;
        const item=gear.items[body];
        if(!item || itemId(item)==='minecraft:air')return stop;
        return select(tagged(aliases,body,item)||aliases.get(body+':default')||'');
    }
    const hand=name==='hold_offhand'?'offhand':name==='hold_mainhand'?'mainhand':gear.hand;
    const swing=!!inputs.get('ysm.is_swinging'),use=!!inputs.get('query.is_using_item');
    const sleep=!!inputs.get('query.is_sleeping');
    const item=gear.items[hand];
    const compatible=(key:string,mode:Mode,blend:number,request:string)=>{
        const clip=target.animations[key];
        return select(key,clip && fileLoop(target.originVersion)?clipMode(clip):mode,blend,request);
    };
    if(name==='hold_mainhand'||name==='hold_offhand'){
        if(hand===gear.hand && (swing || use))return prior && prior.endingAt===undefined
            ?{key:prior.key,mode:prior.track!.mode,paused:true,request:prior.track!.request}:stop;
        const special=item?.charged && itemId(item)==='minecraft:crossbow'?':charged_crossbow':
            hand==='mainhand' && item?.fishing?':fishing':'';
        const key=special?aliases.get(name+special)??'':handKey(aliases,name,item);
        return compatible(key,'loop',.1,itemId(item));
    }
    if(name==='use' && use && !sleep){
        const prefix='use_'+hand;
        const key=handKey(aliases,prefix,item)||aliases.get(prefix)||'';
        return compatible(key,'loop',.1,hand+':'+itemId(item)+':'+game.handAt);
    }
    if(name==='swing'){
        if(!swing || sleep)return prior && prior.endingAt===undefined
            ?select(prior.key,prior.track!.mode,0,prior.track!.request):stop;
        const prefix=hand==='mainhand'?'swing':'swing_offhand';
        const key=handKey(aliases,prefix,item)||aliases.get(hand==='mainhand'?'swing_hand':prefix)||'';
        return compatible(key,'once',0,hand+':'+game.swingId);
    }
    return stop;
}
