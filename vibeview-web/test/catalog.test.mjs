import assert from 'node:assert/strict';
import test from 'node:test';
import {catalogActions,catalogLabel,CatalogPreview} from '../src/catalog.ts';
import {mixBoneSamples,sampleLayers} from '../src/layers.ts';
import {readFiles} from '../src/raw.ts';

const frame=(...pre)=>[{time:0,pre,post:[],smooth:false}];
const clip=(tracks={},duration=4,script)=>({
    duration,loop:false,hold:true,bones:{Head:tracks},
    timeline:script?[{time:0,programs:[script]}]:[],
});
const target={animations:{
    'main/idle':clip({position:frame(100,0,0)}),
    'show/GUI':clip({position:frame('query.anim_time','v.gui','query.life_time')},4,'v.count=(v.count??0)+1;'),
    'main/pre_parallel0':clip({},4,'v.gui=ysm.rendering_in_inventory;'),
    'main/parallel0':clip({rotation:frame(0,0,3)}),
    'main/hover':clip({rotation:frame('query.anim_time',5,0)},.5,'v.h=(v.h??0)+1;'),
    'main/hover_fadeout':clip({rotation:frame(-10,0,0)},.5),
    'main/focus':clip({scale:frame('1+query.anim_time')}),
}};
const create=()=>new CatalogPreview(target,catalogActions(target,'GUI'),true);

test('names on catalog art consume Minecraft color and style codes without printing or measuring them',()=>{
    const label=catalogLabel('\u00a77\u00a7l-Eku-\u00a7dRiru\u00a7r模型');
    assert.equal(label.text,'-Eku-Riru模型');
    assert.deepEqual(label.parts,[
        {text:'-Eku-',style:{color:'#aaaaaa',fontWeight:700}},
        {text:'Riru',style:{color:'#ff55ff'}},
        {text:'模型',style:{}},
    ]);
});

test('card translations use the model language directory without renaming the original',async()=>{
    const manifest=JSON.stringify({metadata:{name:'Original'},files:{language_path:'./labels/',player:{}}});
    const files=new Map([
        ['ysm.json',new File([manifest],'ysm.json')],
        ['labels/en_us.json',new File(['{"metadata.name":"English"}'],'en_us.json')],
        ['labels/zh_cn.json',new File(['{"metadata.name":"默认模型"}'],'zh_cn.json')],
    ]);
    const model=await readFiles(files);
    assert.equal(model.catalog.displayName,'默认模型');
    assert.equal(model.name,'Original');
    files.set('labels/zh_cn.json',new File(['{'],'zh_cn.json'));
    assert.equal((await readFiles(files)).catalog.displayName,undefined);
    files.delete('labels/zh_cn.json');
    assert.equal((await readFiles(files)).catalog.displayName,'English');
});

function pose(state) {
    const result={rotation:[0,0,0],position:[0,0,0],scale:[1,1,1]};
    mixBoneSamples(result,sampleLayers(state.layers,state.time,state.age,state.values),state.values,'Head');
    return result;
}

test('catalog resolves the manifest action across files and preserves the declared camera settings',async()=>{
    const files=new Map([
        ['dir/ysm.json',new File([JSON.stringify({
            properties:{preview_animation:'GUI',disable_preview_rotation:true,width_scale:.65,height_scale:.8},
            files:{player:{animation:{show:'ui.json'}}},
        })],'ysm.json')],
        ['dir/ui.json',new File([JSON.stringify({animations:{GUI:{animation_length:1,bones:{}}}})],'ui.json')],
    ]);
    const model=await readFiles(files);
    assert.equal(catalogActions(model.targets[0],model.previewAnimation).base,'show/GUI');
    assert.equal(model.catalog.disableRotation,true);
    assert.equal(model.catalog.widthScale,.65);
    assert.equal(model.catalog.heightScale,.8);
    assert.equal(catalogActions(target,' main/idle ').base,'main/idle');
    assert.equal(catalogActions(target,'missing').base,'main/idle');
    assert.equal(catalogActions({animations:{}}).base,'');
});

test('preview, hover, focus and parallel actions have independent clocks and share only this card’s variables',()=>{
    const card=create();
    const first=card.sample(0,false,false);
    assert.deepEqual(first.layers.map(l=>l.key),['main/pre_parallel0','show/GUI','main/parallel0']);
    assert.equal(first.values.get('query.body_y_rotation'),180);
    assert.equal(first.values.get('v.count'),1);
    assert.deepEqual(pose(card.sample(1,true,false)).position,[1,1,1]);
    assert.deepEqual(pose(card.sample(.125,true,true)).rotation,[.125,5,3]);
    const active=card.sample(.125,true,true);
    assert.deepEqual(pose(active),{position:[1.25,1,1.25],rotation:[.25,5,3],scale:[1.125,1.125,1.125]});
    const repeat=card.sample(.375,true,true);
    assert.equal(repeat.values.get('v.h'),2);
    assert.equal(repeat.values.get('v.count'),1);
    assert.deepEqual(pose(repeat).rotation,[.125,5,3]);
    assert(!create().sample(0,false,false).values.has('v.h'));
});

test('leaving plays fadeout once, re-entry interrupts it, and the preview clock never restarts',()=>{
    const card=create();
    card.sample(0,false,false);
    card.sample(1,true,false);
    const fading=card.sample(.5,false,true);
    assert.equal(fading.hover,'main/hover_fadeout');
    assert.equal(fading.focus,'main/focus');
    assert.deepEqual(pose(fading).rotation,[-10,0,3]);
    assert.equal(card.sample(.1,true,false).hover,'main/hover');
    card.sample(.4,false,false);
    const done=card.sample(.5,false,false);
    assert.equal(done.hover,undefined);
    assert.equal(done.focus,undefined);
    assert.deepEqual(pose(done).position,[2.5,1,2.5]);
    const loop=card.sample(2,false,false);
    assert.equal(loop.values.get('v.count'),2);
    assert.deepEqual(pose(loop).position,[.5,1,4.5]);
});

test('preview and hover clocks each show the authored last pose at their own boundary',()=>{
    const card=create();
    card.sample(0,false,false);
    card.sample(3.5,true,false);
    const end=card.sample(.5,true,false);
    assert.deepEqual(pose(end).position,[4,1,4]);
    assert.deepEqual(pose(end).rotation,[.5,5,3]);
    assert.equal(end.values.get('v.h'),1);
    const next=card.sample(.25,true,false);
    assert.deepEqual(pose(next).position,[.25,1,4.25]);
    assert.deepEqual(pose(next).rotation,[.25,5,3]);
    assert.equal(next.values.get('v.h'),2);
});

test('overshooting a fadeout processes its last event without restarting it',()=>{
    const fade=clip({},.5,'v.starts=(v.starts??0)+1;');
    fade.timeline.push({time:.5,programs:['v.ends=(v.ends??0)+1;']});
    const custom={animations:{...target.animations,'main/hover_fadeout':fade}};
    const card=new CatalogPreview(custom,catalogActions(custom,'GUI'));
    card.sample(0,true,false);
    card.sample(.1,false,false);
    const done=card.sample(.55,false,false);
    assert.equal(done.hover,undefined);
    assert.equal(done.values.get('v.starts'),1);
    assert.equal(done.values.get('v.ends'),1);
});
