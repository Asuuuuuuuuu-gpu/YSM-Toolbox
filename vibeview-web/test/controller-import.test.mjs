import assert from 'node:assert/strict';
import test from 'node:test';
import {strToU8,zipSync} from 'fflate';
import {openFile,readFiles,previewSkin} from '../src/raw.ts';

test('folder and ZIP use player geometry scales and the same multiline boundaries as the compiled model',async()=>{
    const model=(width,height)=>({'minecraft:geometry':[{description:{ysm_width_scale:width,ysm_height_scale:height},bones:[]}]});
    const lines=['v.ready ? {','v.hit=1;','};'];
    const src={
        'main.geo.json':model(.42,1.12),'arm.geo.json':model(3,4),'boat.geo.json':model(5,6),
        'idle.json':{animations:{idle:{timeline:{'0':lines,'1':'v.single=2;'}}}},
        'ctrl.json':{animation_controllers:{'player.main':{states:{default:{on_entry:lines,on_exit:['v.hit=0;']}}}}}
    };
    async function read(properties,zipped=false){
        const files={player:{model:{main:'main.geo.json',arm:'arm.geo.json'},animation:{main:'idle.json'},animation_controllers:['ctrl.json']},
            vehicles:{'minecraft:boat':{model:'boat.geo.json'}}};
        const entries=Object.entries({...src,'ysm.json':{files,properties}}).map(([name,data])=>[name,strToU8(JSON.stringify(data))]);
        return zipped?openFile(new File([zipSync(Object.fromEntries(entries))],'test.zip')):
            readFiles(new Map(entries.map(([name,bytes])=>[name,new File([bytes],name)])));
    }
    for(const zipped of [false,true]){
        const {catalog,targets}=await read({merge_multiline_expr:true,width_scale:.7},zipped);
        assert.equal(catalog.widthScale,.42);
        assert.equal(catalog.heightScale,1.12);
        const state=targets[0].controllers['player.main'].states.default;
        assert.deepEqual(state.onEntry,[lines.join('\n')]);
        assert.deepEqual(state.onExit,['v.hit=0;']);
        assert.deepEqual(targets[0].animations['main/idle'].timeline,[
            {time:0,programs:[lines.join('\n')+'\n']},{time:1,programs:['v.single=2;']}
        ]);
    }
    const {catalog,targets}=await read({width_scale:.55,height_scale:1.6});
    assert.equal(catalog.widthScale,.55);
    assert.equal(catalog.heightScale,1.6);
    assert.deepEqual(targets[0].controllers['player.main'].states.default.onEntry,lines);
    assert.deepEqual(targets[0].animations['main/idle'].timeline[0].programs,lines);
});

test('folder and ZIP preserve controller names, ordered predicates, scripts and blend curves',async()=>{
    const source={
        'fox/ysm.json':{files:{player:{animation_controllers:['controllers/main.json','parallel.json']}}},
        'fox/controllers/main.json':{animation_controllers:{'player.main':{
            initial_state:'start',
            states:{
                start:{
                    animations:['idle',{'look':'query.is_sneaking'},{hidden:false}],
                    transitions:[{walk:'q.ground_speed > 0'},{run:true}],
                    on_entry:['v.x=1;','v.y=2;'],on_exit:['v.x=0;'],
                    blend_transition:{'0.25':0,'0.0':1,'0.15':0.6}
                },
                walk:{blend_transition:0.2},run:{}
            }
        }}},
        'fox/parallel.json':{animation_controllers:{'player.pre_parallel_0':{states:{default:{}}}}}
    };
    const archive=Object.fromEntries(Object.entries(source).map(([path,data])=>[path,strToU8(JSON.stringify(data))]));
    const files=new Map(Object.entries(archive).map(([path,data])=>[path,new File([data],path)]));
    const folder=await readFiles(files);
    const zipped=await openFile(new File([zipSync(archive)],'fox.zip'));
    assert.deepEqual(zipped.targets,folder.targets);
    const {controllers}=folder.targets[0];
    assert.equal(controllers['player.pre_parallel_0'].initialState,'default');
    const main=controllers['player.main'];
    assert.equal(main.initialState,'start');
    assert.equal(main.states.walk.blendTransition,0.2);
    assert.deepEqual(main.states.start,{
        animations:[{name:'idle'},{name:'look',condition:'query.is_sneaking'},{name:'hidden',condition:0}],
        transitions:[{target:'walk',condition:'q.ground_speed > 0'},{target:'run',condition:1}],
        onEntry:['v.x=1;','v.y=2;'],onExit:['v.x=0;'],
        blendTransition:0.25,blendPoints:[{time:0,value:1},{time:0.15,value:0.6},{time:0.25,value:0}]
    });
});

test('array and map replacement targets have separate roles, match IDs, controllers and historical arrow support',async()=>{
    const m={files:{player:{},projectiles:[{match:['minecraft:arrow'],controller:'a.json'},
        {match:[]},{match:['minecraft:fishing_bobber']}],arrow:{},vehicles:{'minecraft:boat':{match:['minecraft:oak_boat']}}}};
    const src=new Map([['ysm.json',new File([JSON.stringify(m)],'ysm.json')],
        ['a.json',new File(['{"animation_controllers":{"projectile.main":{"states":{"default":{}}}}}'],'a.json')]]);
    const {targets}=await readFiles(src);
    assert.deepEqual(targets.map(t=>t.id),['player','projectile/0000','projectile/0002','projectile/0003','vehicle/0000']);
    assert.deepEqual(targets.map(t=>t.kind),['player','projectile','projectile','projectile','vehicle']);
    assert.deepEqual(targets[1].matches,['minecraft:arrow']);
    assert.equal(targets[1].controllers['projectile.main'].initialState,'default');
    assert.deepEqual(targets[3].matches,['minecraft:arrow']);
    assert.deepEqual(targets[4].matches,['minecraft:oak_boat','minecraft:boat']);
});

test('single replacement textures use the same default key as packaged render targets',async t=>{
    const reader=globalThis.FileReader;
    globalThis.FileReader=class {readAsDataURL(blob){this.result='data:'+blob.name;this.onload()}};
    t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader});
    const spec={files:{player:{texture:['skin.png']},arrow:{texture:{uv:'arrow.png'}},vehicles:{boat:{texture:'boat.png'}}}};
    const src=new Map([['ysm.json',new File([JSON.stringify(spec)],'ysm.json')]]);
    for(const path of ['skin.png','arrow.png','boat.png'])src.set(path,new File(['png'],path));
    const {targets}=await readFiles(src);
    assert.deepEqual(targets.map(t=>Object.entries(t.textures)),[
        [['skin','data:skin.png']],[['default','data:arrow.png']],[['default','data:boat.png']]
    ]);
});

test('a missing single skin can only borrow one unused sibling of the declared size without changing sources',async()=>{
    const buf=new ArrayBuffer(24),v=new DataView(buf);
    for(const [offset,x] of [[0,0x89504e47],[4,0x0d0a1a0a],[12,0x49484452],[16,512],[20,256]])v.setUint32(offset,x);
    const file=new File([buf],'texture.png'),key='textures/texture.png',other='textures/arrow.png';
    const src=new Map([[key,file],[other,file],['textures/gui/background.png',file]]);
    const find=(size,used=[other])=>previewSkin(src,new Set(used),'textures/default.png',size);
    assert.equal((await find([512,256])).path,key);
    assert.equal(await find([512,512]),undefined);
    assert.equal(await find([512,256],[]),undefined);
    assert.equal(await find([512,256],[key,other]),undefined);
    assert.equal(src.has('textures/default.png'),false);
    src.set(key,new File(['bad'],'texture.png'));
    assert.equal(await find([512,256]),undefined);
});
