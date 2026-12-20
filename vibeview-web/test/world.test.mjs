import assert from 'node:assert/strict';
import test from 'node:test';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {execute,evaluateNumber,inspectExpression} from '../src/expression.ts';
import {readFiles} from '../src/raw.ts';
import {runInstructions} from '../src/timeline.ts';
import {worldInputs} from '../src/world.ts';

const empty={duration:1,loop:true,bones:{}};
function load(kind='player',keys=['idle','walk'],functions){
    const animations=Object.fromEntries(keys.map(k=>['main/'+k,empty]));
    const target={kind,id:kind==='player'?'player':'minecraft:test',functions,animations};
    return runtime(runtime(initialRuntime,{type:'target',target}),{type:'simulate',available:true,scene:'idle'});
}
const set=(s,world)=>runtime(s,{type:'world',world});
const read=(s,source)=>evaluateNumber(source,0,s.values);

test('block sampling follows the relative cell, tag and ±5 range rules',()=>{
    const s=set(load(),{blocks:'0 1 1 stone #mineable/pickaxe, parent\n1 0 1 diamond_ore #diamond_ores'});
    assert.equal(read(s,"ysm.relative_block_name(0,1.5,1)=='minecraft:stone'"),1);
    assert.equal(read(s,"ysm.relative_block_name_any(0,1.5,1,'dirt','stone')"),1);
    assert.equal(read(s,"q.relative_block_has_all_tags(0,1.5,1,'mineable/pickaxe','minecraft:parent')"),1);
    assert.equal(read(s,"q.relative_block_has_any_tag(1,0,1,'diamond_ores')"),1);
    assert.equal(read(s,"q.relative_block_has_any_tag(1,0,-1,'minecraft:replaceable')"),1);
    assert.equal(read(s,"q.relative_block_has_any_tag(1,0,-6,'replaceable')??77"),77);
    assert.equal(read(s,"ysm.relative_block_name(0,0,6)==''"),1);
});

test('world, Curios, enchantments and mod versions are isolated per preview',()=>{
    const init=load();
    const world={time:48000,dimension:'the_end',weather:'thunder',biome:'minecraft:is_end mod:barren',
        mods:'create=0.5.1, curios=5.4',effects:'speed=3,haste=2',
        curios:'head create:goggles #create:vision #other\nhead mod:helmet'};
    const s=set(init,world);
    for(const expr of ["ysm.mod_version('create')=='0.5.1'","ysm.mod_version('absent')==''",
        "ysm.has_any_curios('head','create:goggles')","ysm.has_any_curios('head')",
        "ysm.has_any_curios_with_all_tags('head','create:vision','other')",
        "ysm.dimension_name=='minecraft:the_end'","q.biome_has_all_tags('is_end','mod:barren')",
        "ysm.effect_level('speed','minecraft:haste')==5",'ysm.weather==2','query.moon_phase==2','q.is_in_water_or_rain']){
        assert.equal(read(s,expr),1,expr);
        assert.equal(inspectExpression(expr).supported,true,expr);
    }
    assert.equal(read(init,"ysm.has_any_curios('head')"),0);
    assert.equal(read(init,'ysm.weather'),0);
    assert.equal(read(set(s,{vehicle:{id:'horse',tags:'mod:mounts'}}),"ctrl.ride('vehicle','#mod:mounts')"),1);
    for(const [yaw,result] of [[0,3],[90,4],[180,2],[270,5],[-90,5]]){
        const inputs=new Map([['query.body_y_rotation',yaw]]);
        worldInputs(inputs,{},0,0);
        assert.equal(inputs.get('query.cardinal_facing_2d'),result);
    }
});

test('owner arrow switches the query subject only, skips missing targets, preserves return and permissions',()=>{
    const base=load('projectile',['air','ground','fire','water'],{measure:'return q.health+args[0];'});
    const s=set(base,{owner:{id:'minecraft:player',tags:'',health:7,speed:2.5}});
    assert.equal(read(s,"ysm.projectile_owner->fn.measure(1)+q.health"),28);
    assert.equal(read(s,"t.e=ysm.projectile_owner;return t.e->q.ground_speed;"),2.5);
    assert.equal(read(s,"ysm.projectile_owner->{return q.health;};return 10;"),7);
    assert.equal(read(base,"ysm.projectile_owner->q.health??4"),4);
    const variables=new Map();
    runInstructions(["ysm.projectile_owner->{v.bad=1;};v.next=2;"],0,variables,base.values);
    assert.deepEqual(Object.fromEntries(variables),{'v.next':2});
    assert.equal(base.session.action,'main/air');
    assert.equal(set(s,{inGround:true}).session.action,'main/ground');
    assert.equal(set(s,{inGround:true,fire:true}).session.action,'main/fire');
    assert.equal(runtime(set(s,{fire:true}),{type:'simulate',scene:'swim',available:true}).session.action,'main/water');
});

test('absolute pivot uses parent rotation and translation from the last completed sample',()=>{
    const host={bones:new Map([['p',{name:'p',parent:'',pivot:[0,1,0],rotation:[0,0,0]}],
        ['c',{name:'c',parent:'p',pivot:[1,1,0],rotation:[0,0,0]}]]),
        previous:new Map([['p',{rotation:[0,0,90],position:[2,3,0],scale:[1,1,1]}]])};
    const values=Object.assign(new Map(),{host});
    assert.ok(Math.abs(execute("ysm.bone_pivot_abs('c').x",0,values,false)-2)<1e-10);
    assert.equal(execute("ysm.bone_pivot_abs('c').y",0,values,false),35);
    assert.equal(execute("ysm.bone_pivot_abs('missing').z",0,values,false),0);
});

test('an unnamed child must not move the root in absolute pivot queries',()=>{
    const bones=new Map([['body',{name:'body',parent:'',pivot:[0,1,0],rotation:[0,0,0]}],
        ['',{name:'',parent:'body',pivot:[0,2,0],rotation:[0,0,0]}]]);
    const previous=new Map([['',{rotation:[0,0,0],position:[7,9,11],scale:[1,1,1]}]]);
    const values=Object.assign(new Map(),{host:{bones,previous}});
    assert.equal(execute("ysm.bone_pivot_abs('body').y",0,values,false),16);
});

test('target roles survive raw import, vehicle has main, movement and passenger layers',async()=>{
    const manifest={properties:{origin_ver:'2.3.0'},files:{player:{},vehicles:{boat:{}},projectiles:{test:{}}}};
    const bundle=await readFiles(new Map([['ysm.json',new File([JSON.stringify(manifest)],'ysm.json')]]));
    assert.deepEqual(bundle.targets.map(t=>t.kind),['player','projectile','vehicle']);
    assert.equal(bundle.targets[1].originVersion,'2.3.0');
    const base=load('vehicle',['ground','water','fly','idle','forward','has_ride','not_ride']);
    assert.deepEqual(base.layers.map(l=>l.key),['main/ground','main/idle','main/not_ride']);
    const ride=set(base,{passenger:{id:'minecraft:player',tags:''}});
    assert.deepEqual(runtime(ride,{type:'simulate',scene:'walk',available:true}).layers.map(l=>l.key),
        ['main/ground','main/forward','main/has_ride']);
});
