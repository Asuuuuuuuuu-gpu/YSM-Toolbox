import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {emptyEquipment} from '../src/molangHost.ts';
import {evaluateNumber} from '../src/expression.ts';

const clip=(options={})=>({bones:{},loop:true,duration:1,...options});
const tick=(state,delta)=>runtime(state,{type:'tick',delta,duration:state.duration});
const scene=(state,scene)=>runtime(state,{type:'simulate',scene,available:true});
const gear=(state,items,action='hold',hand='mainhand')=>runtime(state,{type:'equipment',equipment:{items,action,hand}});
const layer=(state,slot)=>state.layers.find(l=>l.track.slot==='player.'+slot && l.endingAt===undefined);
const item=(id,kind='',tags='')=>({id,kind,tags});
function start(keys=[],extra={}){
    const animations=Object.fromEntries(['idle',...keys].map(k=>['main/'+k,clip()]));
    const target={id:'player',animations,...extra};
    return scene(runtime(initialRuntime,{type:'target',target}),'idle');
}

test('hold chooses ID before tag, then classification, and armor uses the same priority',()=>{
    const init=start(['hold_mainhand:empty','hold_mainhand:sword','hold_mainhand#mod:one','hold_mainhand#mod:two',
        'hold_mainhand$minecraft:iron_sword','hold_offhand:shield','feet:default','chest#mod:armor','chest$minecraft:elytra']);
    assert.equal(layer(init,'hold_mainhand').key,'main/hold_mainhand:empty');
    const items={mainhand:item('iron_sword','','mod:two, mod:one'),offhand:item('shield'),feet:item('boots'),
        chest:{...item('elytra','','mod:armor'),enchants:'minecraft:mending=1,unbreaking=3'}};
    const equipped=gear(init,items);
    assert.equal(layer(equipped,'hold_mainhand').key,'main/hold_mainhand$minecraft:iron_sword');
    assert.equal(layer(equipped,'hold_offhand').key,'main/hold_offhand:shield');
    assert.equal(layer(equipped,'armor_chest').key,'main/chest$minecraft:elytra');
    assert.equal(layer(equipped,'armor_feet').key,'main/feet:default');
    assert.equal(evaluateNumber("ysm.equipped_enchantment_level('chest','mending','unbreaking')",0,equipped.values),4);
    assert.equal(layer(gear(equipped,{mainhand:item('x','sword','mod:two mod:one')}),'hold_mainhand').key,'main/hold_mainhand#mod:one');
    assert.equal(layer(gear(equipped,{mainhand:item('diamond_sword')}),'hold_mainhand').key,'main/hold_mainhand:sword');
    assert.equal(runtime(equipped,{type:'target',target:equipped.target}).equipment,emptyEquipment);
});

test('use mutes the same hand without losing its timeline or restarting the hold on release',()=>{
    const hold=clip({timeline:[{time:.2,programs:['v.used=v.used+1;']}]});
    const startWithGear=start([],{animations:{'main/idle':clip(),'main/hold_mainhand:eat':hold,
        'main/hold_offhand:shield':clip(),'main/use_mainhand:eat':clip()}});
    const items={mainhand:item('apple'),offhand:item('shield')};
    const idle=tick(gear(startWithGear,items),.15);
    const use=tick(gear(idle,items,'use'),.2);
    assert.equal(layer(use,'hold_mainhand').applied,false);
    assert.equal(layer(use,'hold_offhand').applied,true);
    assert.equal(use.variables.get('v.used'),1);
    assert.equal(layer(use,'use').key,'main/use_mainhand:eat');
    const release=gear(use,items);
    assert.equal(layer(release,'hold_mainhand').applied,true);
    assert.equal(layer(release,'hold_mainhand').track,layer(idle,'hold_mainhand').track);
    assert.equal(layer(release,'use'),undefined);
    assert.equal(tick(release,.3).variables.get('v.used'),1);
});

test('new hand clips use their file mode while pre-2.4.2-snapshot-32 swings play once',()=>{
    const files={'main/idle':clip(),'main/swing:sword':clip({duration:.1}),'main/swing_hand':clip({loop:false})};
    const items={mainhand:item('iron_sword')};
    const old=gear(start([],{originVersion:'2.4.2-snapshot-21',animations:files}),items,'swing');
    assert.equal(layer(old,'swing').track.mode,'once');
    const ended=tick(tick(old,.12),.05);
    assert.equal(layer(ended,'swing'),undefined);
    assert.equal(layer(gear(ended,items,'swing'),'swing').track.entered,ended.clock);
    const modern=gear(start([],{originVersion:'2.4.2-snapshot-32',animations:files}),items,'swing');
    assert.equal(layer(modern,'swing').track.mode,'loop');
    const empty=gear(start([],{animations:files}),{},'swing');
    assert.equal(layer(empty,'swing').key,'main/swing_hand');
    assert.equal(tick(empty,.4).equipment.action,'hold');
});

test('hurt interrupts ground motion, expires after ten ticks and loses to swimming and death',()=>{
    const init=start(['attacked','walk','swim','death','sleep','climb','climbing','riptide']);
    const hit=runtime(scene(init,'walk'),{type:'hurt'});
    assert.equal(hit.session.action,'main/attacked');
    assert.equal(hit.values.get('ctrl.walk'),0);
    assert.equal(hit.values.get('query.hurt_time'),10);
    assert.equal(layer(hit,'main').track.mode,'once');
    const repeated=runtime(tick(hit,.25),{type:'hurt'});
    assert.notEqual(layer(repeated,'main').track,layer(hit,'main').track);
    assert.equal(tick(hit,.5).session.action,'main/walk');
    for(const key of ['swim','death','sleep','climb','climbing','riptide'])
        assert.equal(scene(hit,key).session.action,'main/'+key);
    assert.equal(scene(hit,'death').session.loop,false);
    const physical=runtime(init,{type:'physics'});
    const dragged=runtime(physical,{type:'motion',goal:[1,2,3],delta:.02});
    assert.equal(dragged.values.get('ctrl.idle'),1);
    assert.equal(dragged.values.get('query.yaw_speed'),0);
});

test('riding suppresses normal main motion and distinguishes vehicle from passenger',()=>{
    const init=start(['vehicle#mod:mounts','passenger$mod:bird','boat','sit']);
    const ride=runtime(init,{type:'world',world:{vehicle:{id:'mod:pony',tags:'mod:mounts'},passenger:{id:'mod:bird',tags:''}}});
    assert.equal(layer(ride,'main'),undefined);
    assert.equal(layer(ride,'vehicle').key,'main/vehicle#mod:mounts');
    assert.equal(layer(ride,'passenger').key,'main/passenger$mod:bird');
    assert.equal(ride.values.get('query.is_riding'),1);
    const boat=runtime(ride,{type:'world',world:{vehicle:{id:'minecraft:boat',tags:''}}});
    assert.equal(layer(boat,'vehicle').key,'main/boat');
    assert.equal(layer(runtime(boat,{type:'world',world:{}}),'main').key,'main/idle');
});
