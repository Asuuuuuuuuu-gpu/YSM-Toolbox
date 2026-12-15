import test from 'node:test';
import assert from 'node:assert/strict';
import {armorPoints,armorSlots,sets,suit,itemPresets,updateEffect,effectId,vanillaEffects} from '../src/presets.ts';
import {effects} from '../src/world.ts';
import {emptyEquipment} from '../src/molangHost.ts';

test('both hands support six sword tiers and general sword, each armor slot supports all materials',()=>{
    for(const slot of ['mainhand','offhand'])assert.equal(Object.values(itemPresets(slot)).filter(i=>i.kind==='sword').length,7);
    for(const set of Object.keys(sets)){
        const gear=suit(emptyEquipment,set);
        for(const slot of armorSlots)assert.ok(Object.values(itemPresets(slot)).some(item=>item.id===gear.items[slot].id));
        if(set==='netherite'||set==='diamond')assert.equal(armorPoints(gear),20);
        if(set==='iron')assert.equal(armorPoints(gear),15);
    }
    assert.equal(itemPresets('chest')['鞘翅'].id,'minecraft:elytra');
    assert.deepEqual(emptyEquipment.items,{});
});
test('all 1.20.1 effects and custom namespaced IDs round-trip, deduplicate, clamp and clear',()=>{
    assert.equal(Object.keys(vanillaEffects).length,33);
    let world={};
    for(const [id,label] of Object.entries(vanillaEffects)){
        assert.equal(effectId(label),'minecraft:'+id);
        world={effects:updateEffect(effects(world),effectId(id),2)};
    }
    assert.equal(effects(world).size,33);
    assert.equal(effectId('MOD:example.test'),'mod:example.test');
    assert.equal(effectId('mod:missing name'),undefined);
    world={effects:updateEffect(effects(world),'mod:example.test',999)};
    assert.equal(effects(world).get('mod:example.test'),256);
    assert.equal(effects({effects:updateEffect(effects(world),'minecraft:speed',null)}).size,33);
});
