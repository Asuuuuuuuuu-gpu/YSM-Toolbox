import assert from 'node:assert/strict';
import test from 'node:test';
import {Group,Vector3} from 'three';
import {catalogCamera} from '../src/catalogCamera.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {catalogActions,catalogLabel,CatalogPreview} from '../src/catalog.ts';
import {mixBoneSamples,sampleLayers} from '../src/layers.ts';
import {readFiles} from '../src/raw.ts';

const frame=(...pre)=>[{time:0,pre,post:[],smooth:false}];

test('MXC fallback image uses the full GUI canvas and the normal preview angle',()=>{
    const model=new Group();
    const settings={widthScale:.60,heightScale:.75,disableRotation:true};
    const camera=catalogCamera(model,settings,'thumbnail');
    const card=catalogCamera(new Group(),{...settings,disableRotation:false});
    assert.deepEqual(model.scale.toArray(),[.60,.75,.60]);
    assert.equal(camera.right-camera.left,52/30);
    assert.equal(camera.top,65/30);
    assert.equal(camera.bottom,-25/30);
    assert.deepEqual(camera.position.toArray(),card.position.toArray());
    assert.notEqual(camera.bottom,card.bottom);
});

test('a missing neck accessory never hides AllHead, and real bones are matched case-sensitively',()=>{
    const track={scale:frame('ysm.has_chest_plate ? 1 : 0')};
    const animations={
        'main/idle':{duration:1,loop:true,bones:{Head:{rotation:frame(5,0,0)}}},
        'main/parallel1':{duration:1,loop:true,bones:{neck:track,head:track}},
    };
    for(const hasAccessory of [false,true]){
        const names=['Root','AllHead','Head',...(hasAccessory?['neck']:[])];
        const model={id:'player',animations,geometry:{main:names.map(name=>({name,rotation:[0,0,0]}))}};
        const preview=new CatalogPreview(model,catalogActions(model));
        const loaded=runtime(initialRuntime,{type:'target',target:model});
        const selected=runtime(loaded,{type:'manual',action:'main/idle',clip:animations['main/idle']});
        const game=runtime(loaded,{type:'simulate',scene:'idle',available:true});
        for(const {pose} of [preview.sample(0,false,false),preview.sample(.5,false,false),selected,game]){
            assert(!pose.bones.has('AllHead'));
            assert(!pose.bones.has('head'));
            assert.deepEqual(pose.bones.get('Head').scale,[1,1,1]);
            assert.deepEqual(pose.bones.get('neck')?.scale,hasAccessory?[0,0,0]:undefined);
        }
    }
});

test('roaming visibility starts at zero in catalog, manual and game and can be restored',()=>{
    const animations={
        'main/idle':{duration:1,loop:true,bones:{Root:{scale:frame(1)}}},
        'main/parallel0':{duration:1,loop:true,bones:{
            Root:{scale:frame('(v.roaming.hl)<1?1:0')},Fox_Doll:{scale:frame('(v.roaming.hl)')},
            Size:{scale:frame('v.size')},
        }},
    };
    const model={id:'player',animations};
    const preview=new CatalogPreview(model,catalogActions(model));
    const loaded=runtime(initialRuntime,{type:'target',target:model});
    const selected=runtime(loaded,{type:'manual',action:'main/idle',clip:animations['main/idle']});
    const game=runtime(loaded,{type:'simulate',scene:'idle',available:true});
    const check=({pose},on)=>{
        assert.deepEqual(pose.bones.get('Root').scale,Array(3).fill(1-on));
        assert.deepEqual(pose.bones.get('Fox_Doll').scale,Array(3).fill(on));
        assert(!pose.bones.has('Size'));
    };
    check(preview.sample(0,false,false),0);
    for(const state of [selected,game]){
        check(state,0);
        const changed=runtime(state,{type:'edit',name:'roaming.hl',value:1});
        check(changed,1);
        check(runtime(changed,{type:'edit',name:'roaming.hl',value:null}),0);
        assert(!state.overrides.has('roaming.hl'));
    }
});

test('card projection matches GUI pose order, author compensation and the front view switch',()=>{
    for(const disableRotation of [false,true]){
        const model=new Group();
        const camera=catalogCamera(model,{disableRotation,widthScale:.65,heightScale:.8});
        model.updateMatrixWorld();
        const pitch=(disableRotation?0:-10)*Math.PI/180;
        const yaw=(disableRotation?0:-20)*Math.PI/180;
        const screen=point=>{
            const p=point.clone().applyMatrix4(model.matrixWorld).project(camera);
            return [(p.x+1)*26,(1-p.y)*35];
        };
        for(const point of [new Vector3(),new Vector3(.7,2.1,-.8),new Vector3(-.4,.3,1)]){
            const gui=point.clone().multiply(new Vector3(.65,.8,.65));
            gui.y+=.01;
            gui.applyAxisAngle(new Vector3(0,1,0),yaw).applyAxisAngle(new Vector3(1,0,0),pitch);
            const [x,y]=screen(point);
            assert(Math.abs(x-(26-30*gui.x))<1e-6);
            assert(Math.abs(y-(65+(disableRotation?5.5:0)-30*gui.y))<1e-6);
        }
        // A frame authored with inverse yaw must have a level upper edge.
        const edge=new Vector3(1,0,0).applyAxisAngle(new Vector3(0,1,0),-yaw);
        assert(Math.abs(screen(edge)[1]-screen(edge.negate())[1])<1e-6);
    }
});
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
