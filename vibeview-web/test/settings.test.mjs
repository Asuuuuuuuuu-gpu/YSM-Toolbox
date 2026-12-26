import test from 'node:test';
import assert from 'node:assert/strict';
import {actions,ariaKey,bindingGroups,conflicts,copyButtons,defaults,dragAction,dragBindings,gameKey,groups,ids,
    keyLabel,keyOf,matchesBinding,modes,permitted,pointerAction,readBindings} from '../src/bindings.ts';
import {poseKey,replacePosePreset} from '../src/poseSettings.ts';
import {defaultSettings,loadPreferences,preferences,savePreferences} from '../src/desktop.ts';
import {defaultPreview,gpuLabel,nextDraw} from '../src/previewSettings.ts';
import {defaultCapture,readCapture} from '../src/captureUi.ts';
import {startShortcut} from '../src/shortcuts.ts';
import {observeCadence} from '../src/cadence.ts';

test('sample, paint, changed Molang values and solver replies have independent clocks',()=>{
    for(const samples of [60,120,300]){
        const meter=observeCadence();
        let rates;
        for(let i=0;i<=samples;i++){
            const read=hz=>Math.floor(i*hz/samples);
            rates=meter.sample(1/samples,read(30),read(20),read(24));
        }
        for(const [key,value] of Object.entries({updates:samples,draws:30,frameMs:1000/30,results:20,changes:24}))
            assert(Math.abs(rates[key]-value)<1e-6,key);
        meter.reset();
        assert.equal(meter.sample(.1,99,undefined,0),undefined);
        assert.equal(meter.sample(.5,0,undefined,0),undefined);
        assert.equal(meter.sample(1,1,undefined,0).changes,0);
        assert.equal(meter.sample(1,2,undefined,undefined).changes,undefined);
    }
});

test('old preferences preserve presets and receive a non-conflicting keyboard, mouse and preview configuration',()=>{
    const next=preferences({presets:{mine:{'v.x':10}},theme:'night',libraryLayout:2,pageSize:8});
    assert.equal(next.presets.mine['v.x'],10);
    assert.equal(next.pageSize,8);
    assert.deepEqual(next.preview,defaultPreview);
    assert.deepEqual(next.capture,defaultCapture);
    assert.deepEqual(next.bindings,defaults);
    assert.deepEqual(Object.values(groups).flat().sort(),ids.slice().sort());
    for(const id of ids){
        assert(permitted(id,defaults[id]),id);
        assert.deepEqual(conflicts(defaults,id,defaults[id]),[],id);
    }
    const bad=preferences({wheelScale:Infinity,bindings:{pan:'Shift',file:42,air:'KeyG',record:'F8'},
        preview:{strategy:'constructor',rate:1,activeRate:Infinity,scale:9,gpu:'slow',antialias:0}});
    assert.deepEqual(bad.preview,defaultPreview);
    assert.equal(bad.wheelScale,1);
    assert.equal(bad.bindings.air,'KeyF');
    assert.equal(bad.bindings.record,'F8');
    assert.equal(bad.bindings.pan,'Mouse2');
});
test('migration respects an existing assignment of F7 and validates capture independently of preview',()=>{
    const previous=preferences({bindings:{grid:'F7',record:'F8',poseOrbit:'Mouse1',poseZoom:'Mouse2'}});
    assert.equal(previous.bindings.capture,'');
    assert.equal(previous.bindings.grid,'F7');
    assert.equal(previous.bindings.record,'F8');
    assert.equal(previous.bindings.poseOrbit,'Mouse1');
    assert.equal(previous.bindings.poseDrag,'Mouse0');
    assert.equal(previous.bindings.poseZoom,'Mouse2');
    const capture={...defaultCapture,ratio:'9:16',resolution:1440,fps:60,countdown:3,transparent:false,grid:true};
    const migrated=preferences({...previous,capture});
    assert.deepEqual(migrated.capture,capture);
    assert.deepEqual(migrated.preview,defaultPreview);
    assert.deepEqual(readCapture({ratio:'__proto__',color:'#x',resolution:-1,countdown:9,fps:90,art:'no'}),defaultCapture);
});
test('commands conflict within a mode and legitimate swaps round-trip, even with missing scan codes',()=>{
    assert.deepEqual(conflicts(defaults,'jump','KeyW'),['forward']);
    assert.deepEqual(conflicts(defaults,'reset','KeyW'),[]);
    assert.deepEqual(conflicts(defaults,'record','KeyW'),['forward']);
    const bindings=readBindings({jump:'KeyW',forward:'Space',file:'Alt+KeyP',air:'',record:'Control+F8'});
    assert.equal(bindings.jump,'KeyW');
    assert.equal(bindings.forward,'Space');
    assert.equal(bindings.air,'');
    assert.equal(keyLabel(bindings.record),'Ctrl+F8');
    assert.equal(ariaKey(defaults.folder),'Control+Shift+O');
    assert.equal(startShortcut({code:'',altKey:true,key:'p'},bindings),'file');
    assert.equal(keyOf({code:'ShiftRight',key:'Shift',shiftKey:true}),'Shift');
    assert.equal(keyOf({code:'Unidentified',key:'R',shiftKey:true,ctrlKey:true}),'Control+Shift+KeyR');
    assert(!permitted('jump','Control+Mouse1'));
    assert(!permitted('zoom','KeyZ'));
    assert(!permitted('gamePan','Mouse5'));
    assert(!permitted('record','Escape'));
    assert.equal(keyOf({code:'Unidentified',key:'3',location:0}),'Digit3');
    assert.equal(keyOf({code:'',key:'3',location:3}),'Numpad3');
});
test('migration removes chained conflicts without clearing unrelated rebindings in the same mode',()=>{
    const b=readBindings({forward:'KeyS',left:'KeyW',right:'KeyA',air:'KeyK',record:'KeyK'});
    assert.deepEqual(b,{...defaults,air:'KeyK'});
});
test('live recording and mode commands overlap in both directions, but workspace commands are suspended',()=>{
    for(const id of ['jump','forward','play','restart','fit','grid','axisX','axisY','axisZ','reset','wheel','hurt','ik','undo','redo','labels']){
        const bindings={...defaults,[id]:'F8'};
        assert.deepEqual(conflicts(bindings,'record','F8'),[id]);
        assert.deepEqual(conflicts(bindings,id,'F9'),['record']);
        assert.deepEqual(readBindings({...bindings,record:'F8'}),bindings);
    }
    for(const id of ['refresh','capture','previous','next','close','file','folder']){
        const bindings={...defaults,[id]:'F9'};
        assert.deepEqual(conflicts(bindings,'record','F9'),[]);
        assert.deepEqual(readBindings(bindings),bindings);
    }
    assert.deepEqual(readBindings({record:'Space'}),defaults);
    for(const [raw,expected] of [
        [{jump:'F9'},{jump:'F9',record:''}],
        [{jump:'F9',record:'KeyW'},{jump:'F9',record:''}],
        [{jump:'F9',record:'Space'},{jump:'F9',record:'Space'}],
        [{jump:'',record:'Space'},{jump:'',record:'Space'}],
        [{record:'',reset:'Space'},{record:'',reset:'Space'}],
        [{record:'Space',reset:'Space'},{reset:'Space'}],
    ]){
        const b=readBindings(raw);
        assert.deepEqual(b,{...defaults,...expected});
        for(const key of ids)assert.deepEqual(conflicts(b,key,b[key]),[]);
        assert.deepEqual(readBindings(b),b);
    }
});
test('held movement modifiers yield to game-specific chords only',()=>{
    const pressing={code:'KeyW',shiftKey:true};
    const b=readBindings({record:'Shift+KeyW',reset:'Shift+KeyW'});
    assert.equal(gameKey(b,pressing),'KeyW');
    assert.equal(gameKey({...b,grid:'Shift+KeyW'},pressing),'Shift+KeyW');
    assert.equal(gameKey(defaults,{code:'KeyC',ctrlKey:true}),'Control+KeyC');
    const swapped=readBindings({sprint:'Shift',jump:'Control',sneak:'Space'});
    assert.equal(gameKey(swapped,{code:'KeyD',ctrlKey:true}),'KeyD');
    assert.equal(gameKey(swapped,{code:'KeyD',ctrlKey:true,altKey:true}),'Control+Alt+KeyD');
});
test('legacy pointer defaults migrate per mode until pointerLayout is recorded',async t=>{
    const legacyBindings={
        ...defaults,
        pan:'Mouse0',orbit:'Mouse2',
        gamePan:'Mouse0',gameOrbit:'Mouse2',
        grab:'Mouse0',physicsOrbit:'Mouse2',
        poseDrag:'Mouse0',poseOrbit:'Mouse2',
    };
    const snapshot={...legacyBindings};
    for(const pointerLayout of [undefined,0,1]){
        const migrated=preferences({pointerLayout,bindings:legacyBindings});
        assert.deepEqual(migrated.bindings,defaults);
        assert.equal(migrated.pointerLayout,2);
        assert.deepEqual(preferences(migrated),migrated);
    }
    assert.deepEqual(legacyBindings,snapshot);

    const swappedAndLegacy=preferences({bindings:{
        ...legacyBindings,
        pan:'Mouse2',orbit:'Mouse0',
    }}).bindings;
    assert.deepEqual(swappedAndLegacy,defaults);

    const customized=preferences({pointerLayout:1,bindings:{
        pan:'Mouse0',orbit:'Mouse2',
        gamePan:'Mouse2',gameOrbit:'Mouse0',
        grab:'Mouse3',physicsOrbit:'Mouse2',
        poseDrag:'Mouse0',poseOrbit:'Alt+Mouse4',
    }}).bindings;
    assert.equal(customized.pan,'Mouse2');
    assert.equal(customized.orbit,'Mouse0');
    assert.equal(customized.gamePan,'Mouse2');
    assert.equal(customized.gameOrbit,'Mouse0');
    assert.equal(customized.grab,'Mouse3');
    assert.equal(customized.physicsOrbit,'Mouse2');
    assert.equal(customized.poseDrag,'Mouse0');
    assert.equal(customized.poseOrbit,'Alt+Mouse4');
    const partial=preferences({pointerLayout:1,bindings:{
        pan:'Mouse1',zoom:'Mouse0',gamePan:'Mouse2',physicsOrbit:'Mouse0',poseDrag:'',
    }}).bindings;
    assert.deepEqual(dragBindings(partial,'viewer'),{pan:'Mouse1',orbit:'Mouse2',zoom:'Mouse0'});
    assert.deepEqual(dragBindings(partial,'game'),dragBindings(defaults,'game'));
    assert.deepEqual(dragBindings(partial,'physics'),dragBindings(defaults,'physics'));
    assert.deepEqual(dragBindings(partial,'pose'),{pan:'',orbit:'Mouse2',zoom:'Mouse1'});
    const alreadySwapped=preferences({pointerLayout:1,bindings:{
        pan:'Mouse1',zoom:'Mouse2',poseOrbit:'Mouse1',poseZoom:'Mouse0',
    }}).bindings;
    assert.deepEqual(dragBindings(alreadySwapped,'viewer'),{pan:'Mouse1',orbit:'Mouse0',zoom:'Mouse2'});
    assert.deepEqual(dragBindings(alreadySwapped,'pose'),{pan:'Mouse2',orbit:'Mouse1',zoom:'Mouse0'});

    const explicitRevert=preferences({pointerLayout:2,bindings:{
        pan:'Mouse0',orbit:'Mouse2',
        poseDrag:'Mouse0',poseOrbit:'Mouse2',
    }}).bindings;
    assert.equal(explicitRevert.pan,'Mouse0');
    assert.equal(explicitRevert.orbit,'Mouse2');
    assert.equal(explicitRevert.poseDrag,'Mouse0');
    assert.equal(explicitRevert.poseOrbit,'Mouse2');
    assert.equal(explicitRevert.gamePan,'Mouse2');
    assert.equal(explicitRevert.gameOrbit,'Mouse0');

    const saved=new Map();
    const before=Object.getOwnPropertyDescriptor(globalThis,'localStorage');
    Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
        getItem:key=>saved.get(key),setItem:(key,value)=>saved.set(key,value)
    }});
    t.after(()=>{
        if(before)Object.defineProperty(globalThis,'localStorage',before);
        else delete globalThis.localStorage;
    });
    await savePreferences({...defaultSettings,bindings:{...defaults,pan:'Mouse0',orbit:'Mouse2'}});
    const rawStored=JSON.parse(saved.get('ysm-toolbox'));
    assert.equal(rawStored.libraryLayout,2);
    assert.equal(rawStored.pointerLayout,2);
    const reloaded=await loadPreferences();
    assert.equal(reloaded.bindings.pan,'Mouse0');
    assert.equal(reloaded.bindings.orbit,'Mouse2');
    for(const pointerLayout of [1,2,3]){
        saved.set('ysm-toolbox',JSON.stringify({pointerLayout,bindings:legacyBindings}));
        const migrated=await loadPreferences();
        await savePreferences({...migrated,theme:'night'});
        const stored=JSON.parse(saved.get('ysm-toolbox'));
        assert.equal(stored.pointerLayout,Math.max(2,pointerLayout));
        assert.deepEqual(stored.bindings,pointerLayout<2?defaults:legacyBindings);
        assert.deepEqual((await loadPreferences()).bindings,stored.bindings);
    }
});
test('pointer mappings stay local to their mode and explicit modifier gestures win over defaults',()=>{
    const b=readBindings({grab:'Mouse0',physicsOrbit:'Mouse2',gameZoom:'Alt+Mouse4',gamePan:'Shift+Mouse0'});
    assert.equal(dragAction(dragBindings(b,'physics'),{button:0}),'pan');
    assert.equal(dragAction(dragBindings(b,'physics'),{button:2,ctrlKey:true}),'orbit');
    assert.equal(dragAction(dragBindings(b,'viewer'),{button:0,shiftKey:true}),'orbit');
    assert.equal(dragAction(dragBindings(b,'game'),{button:0,shiftKey:true}),'pan');
    assert.equal(dragAction(dragBindings(b,'game'),{button:0}),'orbit');
    assert.equal(dragAction(dragBindings(b,'game'),{button:4,altKey:true}),'zoom');
    assert.equal(dragAction(dragBindings(b,'game'),{button:4}),undefined);
    assert.equal(actions.grab[0],'抓取模型');
});
test('GPU clues distinguish software renderers from unavailable adapter data without assuming the preference was honored',()=>{
    const context=label=>({getExtension:()=>({UNMASKED_RENDERER_WEBGL:1}),getParameter:()=>label});
    assert.equal(gpuLabel(context('ANGLE (Google, Vulkan SwiftShader Device)')).software,true);
    assert.equal(gpuLabel(context('ANGLE (Intel, D3D11)')).software,false);
    assert.equal(gpuLabel({getExtension(){throw new Error()}}).label,'未知');
    assert.equal(gpuLabel({getExtension:()=>null}).label,'未知');
});
test('mode groups mix keyboard and mouse while syncing only the three viewport buttons',()=>{
    const saved=readBindings({ik:'KeyW',reset:'KeyW',gamePan:'Shift+Mouse2',gameZoom:'Alt+Mouse0',
        ball:'Mouse3',record:'F8',gameOrbit:'Mouse1',forward:'KeyJ'});
    assert(!bindingGroups('pose').includes('播放控制'));
    assert(bindingGroups('game').includes('播放控制'));
    for(const [mode,group] of Object.entries(modes)){
        assert.equal(bindingGroups(mode)[0],group);
        assert(bindingGroups(mode).includes('视角与滚轮'));
        assert(!bindingGroups('common').includes(group));
        assert.equal(groups[group].filter(pointerAction).length,3);
    }
    assert(matchesBinding('姿态模式','poseOrbit',defaults.poseOrbit,'左键'));
    assert(matchesBinding('姿态模式','poseDrag',defaults.poseDrag,'右键'));
    assert(matchesBinding('姿态模式','undo',defaults.undo,'ctrl+Z'));
    assert(matchesBinding('游戏模式','gamePan',saved.gamePan,'鼠标'));
    const next=copyButtons(saved,groups.游戏模式);
    for(const mode of Object.keys(modes))assert.deepEqual(dragBindings(next,mode),dragBindings(saved,'game'));
    for(const key of ids.filter(id=>!pointerAction(id)||groups.视角与滚轮.includes(id)))assert.equal(next[key],saved[key]);
    assert.deepEqual(readBindings(next),next);
});
test('manual assignments and limb settings are isolated by path, target, geometry and bind topology',()=>{
    const parts=['web/test.zip','player','main','17-a1'];
    const key=poseKey(...parts);
    const preset={mapping:{leftElbow:'arm_2'},limbs:{leftShoulder:{min:3,max:141,pole:-30,cone:150,twist:70}}};
    const next=replacePosePreset({},key,preset);
    const restored=preferences(JSON.parse(JSON.stringify({posePresets:next})));
    assert.deepEqual(restored.posePresets[key],preset);
    for(const index of [0,1,2,3]){
        const different=parts.slice();
        different[index]+='-2';
        assert.equal(restored.posePresets[poseKey(...different)],undefined);
    }
    const malformed={mapping:{...preset.mapping,rightWrist:1,unknown:'x'},limbs:{...preset.limbs,
        leftHip:{...preset.limbs.leftShoulder,min:160},rightHip:null}};
    assert.deepEqual(preferences({posePresets:{[key]:malformed}}).posePresets,next);
    assert.deepEqual(replacePosePreset(next,key,{mapping:{},limbs:{}}),{});
    let recent=next;
    for(let i=0;i<84;i++)recent=replacePosePreset(recent,poseKey(String(i),...parts.slice(1)),preset);
    assert.equal(Object.keys(recent).length,80);
    assert(!recent[key]);
    assert.deepEqual(preferences({}).posePresets,{});
});
test('display rate limiting keeps fractional refresh intervals and recovers without a burst after idle',()=>{
    for(const rate of [24,30,60]){
        let deadline=0,draws=0;
        for(let i=0;i<1440;i++){
            const time=1+i*1000/144;
            if(time+.5>=deadline){draws++;deadline=nextDraw(time,deadline,rate)}
        }
        assert.equal(draws,10*rate);
        assert.equal(nextDraw(12000,deadline,rate),12000+1000/rate);
    }
});
