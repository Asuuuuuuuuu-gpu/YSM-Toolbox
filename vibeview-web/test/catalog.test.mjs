import assert from 'node:assert/strict';
import test from 'node:test';
import {Group,Vector3} from 'three';
import {catalogCamera} from '../src/catalogCamera.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {catalogActions,catalogLabel,CatalogPreview} from '../src/catalog.ts';
import {cardFileName,cardSampler,cardSeek,cardSequence,cardSource,cardTiming} from '../src/catalogTake.ts';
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

test('player controllers and GUI actions never borrow first-person arm clips, regardless of file order',async()=>{
    const json=data=>new File([JSON.stringify(data)],'fixture.json');
    for(const group of ['fp_arm','fp.arm']){
        const animation={main:'body.json',arm:'arm.json',[group]:'first.json'};
        const files=new Map([
            ['ysm.json',json({properties:{preview_animation:'card'},files:{player:{
                animation:group==='fp_arm'?animation:Object.fromEntries(Object.entries(animation).reverse()),
                animation_controllers:['ctrl.json'],
            }}})],
            ['body.json',json({animations:{card:{loop:true},idle:{loop:true},
                parallel2:{loop:true,bones:{Alt:{scale:'v.roaming.style == 1'}}}}})],
            ['arm.json',json({animations:{sleeve:{loop:true,bones:{Cuff:{scale:0}}}}})],
            ['first.json',json({animations:{parallel2:{loop:true},parallel7:{loop:true},hover:{},sleeve:{},other:{}}})],
            ['ctrl.json',json({animation_controllers:{'player.parallel_0':{
                states:{default:{animations:['parallel2','sleeve','other',group+'/other']}},
            }}})],
        ]);
        const bundle=await readFiles(files),model=bundle.targets[0];
        const source=cardSource(bundle);
        assert.equal(source.actions.hover,'');
        assert.equal(catalogActions(model,'other').base,'main/idle');
        assert.equal(catalogActions(model,group+'/other').base,'main/idle');
        const loaded=runtime(initialRuntime,{type:'target',target:model});
        const game=runtime(loaded,{type:'simulate',scene:'idle',available:true});
        const preview=new CatalogPreview(model,source.actions);
        for(const state of [preview.sample(0,true,false),cardSampler(source,'base')(0),game]){
            assert.deepEqual(state.pose.bones.get('Alt').scale,[0,0,0]);
            assert.deepEqual(state.pose.bones.get('Cuff').scale,[0,0,0]);
            assert(!state.layers.some(l=>l.key.startsWith(group+'/')));
        }
        const action=group+'/parallel2';
        const manual=runtime(loaded,{type:'manual',action,clip:model.animations[action]});
        assert.deepEqual(manual.layers.map(l=>l.key),[action]);
    }
});

test('a bare wheel checkbox controls visibility without initializing other variables or defeating ??',async()=>{
    const forms=[{type:'checkbox',value:'variable.mask'},{type:'range',value:'v.size'},
        {type:'checkbox',value:'v.other > 0'}];
    const bundle=await readFiles(new Map([
        ['ysm.json',new File([JSON.stringify({properties:{extra_animation_buttons:[{id:'view',config_forms:forms}]},
            files:{player:{animation:{main:'main.json'}}}})],'ysm.json')],
        ['main.json',new File([JSON.stringify({animations:{idle:{loop:true},pre_parallel0:{loop:true,bones:{
            Face:{scale:'(v.mask)'},Fallback:{scale:'v.mask ?? 2'},Body:{scale:'v.size'},Other:{scale:'v.other'},
        }}}})],'main.json')],
    ]));
    const model=bundle.targets[0],action='main/idle';
    const loaded=runtime(initialRuntime,{type:'target',target:model});
    const game=runtime(loaded,{type:'simulate',scene:'idle',available:true});
    const manual=runtime(loaded,{type:'manual',action,clip:model.animations[action]});
    const check=({pose,values})=>{
        assert.deepEqual(pose.bones.get('Face').scale,[0,0,0]);
        assert.deepEqual(pose.bones.get('Fallback').scale,[2,2,2]);
        assert(!pose.bones.has('Body') && !pose.bones.has('Other'));
        assert(!values.has('v.mask') && !values.has('v.size'));
    };
    check(cardSampler(cardSource(bundle),'base')(0));
    for(const state of [game,manual]){
        check(state);
        const on=runtime(state,state===game?{type:'config',program:bundle.wheel.buttons[0].forms[0].write,value:1}:
            {type:'edit',name:'v.mask',value:1});
        assert.deepEqual(on.pose.bones.get('Face').scale,[1,1,1]);
        check(runtime(on,{type:'edit',name:'v.mask',value:null}));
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

test('a single catalog take starts on its own clock with the card layers, fallback and GUI angle',()=>{
    const source=cardSource({name:'Test',targets:[target],previewAnimation:'GUI',catalog:{disableRotation:true}});
    assert.deepEqual(source.choices.map(c=>[c.id,c.key,c.seconds]),[
        ['base','show/GUI',4],['hover','main/hover',.5],['fade','main/hover_fadeout',.5],['focus','main/focus',4],
    ]);
    const base=cardSampler(source,'base'),hover=cardSampler(source,'hover');
    const first=base(0);
    assert.equal(first.values.get('query.body_y_rotation'),180);
    assert.deepEqual(first.layers.map(x=>x.key),['main/pre_parallel0','show/GUI','main/parallel0']);
    assert.equal(hover(0).hover,'main/hover');
    assert.equal(cardSampler(source,'fade')(0).hover,'main/hover_fadeout');
    assert.equal(cardSampler(source,'focus')(0).focus,'main/focus');
    assert(!base(.1).values.has('v.h'));
    assert.equal(cardSampler(source,'base')(0).age,0);
    const idle=cardSource({targets:[{animations:{'main/idle':clip({},0)}}]});
    assert.deepEqual(idle.choices.map(c=>[c.id,c.key,c.seconds]),[['base','main/idle',3]]);
    assert.equal(cardFileName('a/b:*','focus'),'a_b__-选中.gif');
});

test('card scrubbing advances a distant timeline directly, yields during short warm-up and aborts stale seeks',async()=>{
    const motion=clip({position:frame('query.anim_time',0,0)},2400);
    motion.timeline=[{time:1100,programs:['v.mid=(v.mid??0)+1;']},{time:2400,programs:['v.done=1;']}];
    const source=cardSource({targets:[{animations:{'main/idle':motion}}]});
    const sample=cardSeek(source,'base',60);
    const signal=new AbortController().signal;
    const end=await sample(2400,0,signal);
    assert.equal(end.age,2400);
    assert.equal(end.values.get('v.mid'),1);
    assert.equal(end.values.get('v.done'),1);
    const stale=new AbortController();
    const task=sample(3,0,stale.signal);
    stale.abort();
    const first=await sample(0,1,signal);
    await assert.rejects(task,{name:'AbortError'});
    assert.equal(first.age,0);
    assert(!first.values.has('v.done'));
    assert.equal((await sample(.75,1,signal)).age,.75);
    await assert.rejects(sample(Infinity,1,signal),/时间无效/);
});
test('GIF timing rounds boundaries without a duplicate last frame or accumulating 24/30 fps drift',()=>{
    assert.equal(cardTiming(.75,20).count,15);
    for(const seconds of [.01,.25,.75,1,3.23,30])for(const fps of [12,20,24,30]){
        const {count,step,delay}=cardTiming(seconds,fps);
        const delays=Array.from({length:count},(_,i)=>delay(i));
        assert(delays.every(value=>value>0 && value%10===0));
        assert.equal(delays.reduce((a,b)=>a+b),Math.round(seconds*1000));
        assert((count-1)*step<seconds);
    }
    for(const value of [0,-1,Infinity,NaN])assert.throws(()=>cardTiming(value,20));
});

test('holding samples the true endpoint, repeats keep their own clock and fade retains its last pose',()=>{
    const source=cardSource({targets:[target],previewAnimation:'GUI'});
    const timing=cardTiming(4,20);
    const held=cardSequence(source,'base',timing,false);
    held(0);
    assert.equal(held(timing.count-1).age,4);
    const repeat=cardSequence(source,'hover',timing,true);
    repeat(0);
    assert.equal(repeat(10).age,0);
    const fade=cardSequence(source,'fade',timing,false);
    fade(0);
    const last=fade(12);
    assert.equal(last.hover,'main/hover_fadeout');
    assert.equal(fade(50),last);
});

function timedTake(duration){
    const animations={};
    for(const name of ['idle','hover','hover_fadeout','focus']){
        const action=clip({position:frame('query.anim_time',0,0)},duration);
        action.timeline=[{time:0,programs:[`v.${name}_start=(v.${name}_start??0)+1;`]},
            {time:duration,programs:[`v.${name}_end=(v.${name}_end??0)+1;`]}];
        animations['main/'+name]=action;
    }
    return cardSource({targets:[{id:'player',animations}]});
}
for(const {id,key} of timedTake(.1).choices)test('one-frame held GIF samples the endpoint of '+id,()=>{
    const source=timedTake(.1),timing=cardTiming(.1,12);
    assert.equal(timing.count,1);
    const held=cardSequence(source,id,timing,false);
    const end=held(0);
    assert.equal(end.age,.1);
    assert.equal(end.layers.find(l=>l.key===key).track.entered,0);
    assert.equal(end.values.get('v.'+key.slice(5)+'_start'),1);
    assert.equal(end.values.get('v.'+key.slice(5)+'_end'),1);
    assert.equal(held(0),end);
    const loop=cardSequence(source,id,timing,true)(0);
    assert.equal(loop.age,0);
    assert(!loop.values.has('v.'+key.slice(5)+'_end'));
});

test('fade renders its event at the true endpoint once and freezes, loops use a fresh falling edge',()=>{
    const source=timedTake(.75),timing=cardTiming(1.5,20);
    const held=cardSequence(source,'fade',timing,false);
    const frames=Array.from({length:timing.count},(_,i)=>held(i));
    const end=frames.at(-1);
    assert.equal(end.age,.75);
    assert.equal(end.hover,'main/hover_fadeout');
    assert.equal(end.values.get('v.hover_fadeout_end'),1);
    assert.equal(end.values.get('v.hover_fadeout_start'),1);
    assert.equal(end.pose.bones.get('Head').position[0],.75);
    assert.equal(end,frames[15]);
    const loop=cardSequence(source,'fade',timing,true);
    for(let i=0;i<timing.count;i++){
        const frame=loop(i);
        assert.equal(frame.values.get('v.hover_fadeout_start'),1);
        assert(!frame.values.has('v.hover_fadeout_end'));
        assert(Math.abs(frame.age-(i%15)/20)<1e-9);
    }
});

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
