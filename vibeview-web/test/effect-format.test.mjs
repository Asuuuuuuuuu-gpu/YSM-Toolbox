import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {zipSync} from 'fflate';
import {openFile,readFiles} from '../src/raw.ts';
import {writeLegacyArchive} from '../src/legacyWriter.ts';
import {readLegacyArchive} from '../src/legacyArchive.ts';
import {compilePacked,inspectPacked} from '../src/packed/produce.ts';
import {textureDimensions,png} from '../src/packed/images.ts';
import {writeExport} from '../src/exportModel.ts';
import {clip} from '../src/packed/playback.ts';

const pixel=png(1,1,Uint8Array.of(246,124,43,255));
test('packed clip endpoints keep the same tick boundary for poses, visual actions and sound',()=>{
    const t=clip({name:'end',duration:16,loop:0,bones:[{name:'tip',position:[],scale:[],
        rotation:[{time:16,pre:[1,2,3],easing:0}]}],timeline:[{time:16,programs:["ysm.fx_pulse('a',0.6);"]}],
        soundEffects:[{time:16,effect:'bell'}]});
    assert.deepEqual([t.duration,t.bones.tip.rotation[0].time,t.timeline[0].time,t.soundEffects[0].time],
        [.8,.8,.8,.8]);
    const fractional=clip({name:'v3',duration:16.25,loop:0,bones:[],
        timeline:[{time:15.75,programs:["v.i=1;"]}],soundEffects:[{time:16.125,effect:'chime'}]});
    assert.deepEqual([fractional.duration,fractional.timeline[0].time,fractional.soundEffects[0].time],
        [16.25/20,15.75/20,16.125/20]);
});
const put=(files,name,data)=>files.set(name,new File([data],name));
const json=(files,name,data)=>put(files,name,JSON.stringify(data));
function sample(origin='3.0.0',explicit=false){
    const files=new Map();
    const player={model:{main:'mesh.json',arm:'mesh.json'},texture:[explicit?{uv:'skin.png',emissive:'light.png'}:'skin.png'],
        effects:'data/vfx.json',animation:{main:'clip.json'}};
    json(files,'ysm.json',{properties:{origin_ver:origin,force_culling:true,individual_extra_player_update:true,
        individual_shadow_player_update:false},files:{player}});
    json(files,'mesh.json',{'minecraft:geometry':[{description:{identifier:'geometry.point',texture_width:1,texture_height:1},
        bones:[{name:'tip',pivot:[0,0,0],cubes:[{origin:[0,0,0],size:[1,1,1],uv:[0,0]}]}]}]});
    json(files,'clip.json',{animations:{idle:{animation_length:2,loop:true,timeline:{'.5':"ysm.fx_pulse('flare', 0.2);"}}}});
    json(files,'data/vfx.json',{textures:{nav:'map.png'},bone_groups:{tip:5},effects:[
        {name:'flare',star:{points:[{bone:'tip'}],shape:'horizontal',length:{dynamic:'32 * ysm.fx_progress()'}}},
        {name:'prism',active:'1',distortion:{bones:['tip'],flow_texture_key:'nav',effect_scale:0}},
        {name:'tint',active:'1',screen:{composite:'shaders/tint.frag',
            parameters:[{name:'level',type:'INT',default:-4},{name:'enabled',type:'bool',default:false}]}}
    ]});
    put(files,'shaders/tint.frag','// byte-for-byte preservation test\n');
    for(const path of ['skin.png','map.png',explicit?'light.png':'skin_e.png'])put(files,path,pixel);
    return files;
}
test('raw folders, ZIP and source containers retain per-target FX, script text and exact source bytes',async()=>{
    const files=sample(),zip={};
    for(const [k,f] of files)zip['nested/'+k]=new Uint8Array(await f.arrayBuffer());
    const [target]=(await readFiles(files)).targets;
    assert(target.forceCulling&&target.emissive.skin.startsWith('data:image/png;'));
    assert.equal(target.effects.bone_groups.tip,5);
    assert.equal(target.effects.effects[0].shape,'HORIZONTAL');
    assert.deepEqual(target.effects.effects[0].parameters[0].dynamic,['32 * ysm.fx_progress()']);
    assert.deepEqual((await openFile(new File([zipSync(zip)],'vfx.zip'))).targets[0],target);
    for(const version of [1,2]){
        const body=await writeLegacyArchive({version,files});
        const archive=await readLegacyArchive(body);
        for(const [path,original] of files)assert.deepEqual(await archive.files.get(path).arrayBuffer(),await original.arrayBuffer());
        const model=await openFile(new File([body],'vfx.ysm'));
        assert.deepEqual(model.targets[0],target);
        assert.equal(model.source,undefined);
    }
});
test('service-only desktop fallback refuses visual field loss before contacting the legacy host',async t=>{
    const fetch=t.mock.method(globalThis,'fetch',()=>assert.fail('legacy export service contacted'));
    for(const format of ['mxc','ysm-v3']){
        for(const files of [sample(),json(sample(),'ysm.json',{files:{player:{texture:'skin.png'}}})])
            await assert.rejects(writeExport({files},{format,name:'fx',signal:new AbortController().signal}),/旧版模型服务/);
    }
    assert.equal(fetch.mock.callCount(),0);
});
test('automatic emissive discovery uses the release major and an explicit path works on older releases',async()=>{
    for(const version of ['2.6.5','2.5.0','nonsense','3 bad'])assert.equal((await readFiles(sample(version))).targets[0].emissive,undefined);
    for(const version of ['3.0.0','3.0.0-rc1','10.0.0+42'])assert((await readFiles(sample(version))).targets[0].emissive.skin);
    assert((await readFiles(sample('2.5.0',true))).targets[0].emissive.skin);
    const files=sample('3.0.0',true);
    files.delete('light.png');
    await assert.rejects(readFiles(files),/light\.png/);
});
test('effect paths, bone bindings, shader budgets, duplicate keys and texture size limits are enforced',async()=>{
    const invalid=async(body,pattern)=>assert.rejects(readFiles(json(sample(),'data/vfx.json',{effects:[{name:'a',...body}]})),pattern);
    for(const path of ['../other','https://example.invalid/x','C:/a','/a','a\\z'])
        await invalid({screen:{composite:path}},/模型内路径/);
    await invalid({star:{points:Array.from({length:33},()=>({bone:'tip'}))}},/星芒点数/);
    await invalid({fresnel:{bones:['tip2']}},/main 骨骼/);
    await invalid({screen:{temp2:'x',composite:'y'}},/前置/);
    await invalid({screen:{composite:'x',textures:[{slot:4}]}},/slot/);
    await assert.rejects(readFiles(put(sample(),'data/vfx.json','{"effects":[],"effects":[]}')),/重复字段/);
    await assert.rejects(readFiles(put(sample(),'shaders/tint.frag','x'.repeat(65537))),/65536/);
    assert.doesNotThrow(()=>textureDimensions(16384,1024));
    assert.throws(()=>textureDimensions(16385,1),/16384/);
    assert.throws(()=>textureDimensions(4097,4096),/16777216/);
});
test('YSM v3 requires confirmation before dropping effect, emissive and display update fields',async()=>{
    const files=sample();
    const review=await inspectPacked({action:'inspect',files});
    assert.deepEqual(review.mxc.issues,[]);
    assert.deepEqual(review.v3.issues.map(i=>i.code),['effects','emissive','individualUpdate','individualUpdate']);
    const job={action:'compile',files,format:'ysm-v3'};
    assert.deepEqual((await compilePacked(job)).review,review);
    put(files,'shaders/tint.frag','// changed');
    assert.notEqual((await compilePacked({...job,confirmation:review.v3.confirmation})).review.v3.confirmation,review.v3.confirmation);
});
const available=['codec','programs'].every(n=>existsSync(new URL('../../formats/build/'+n+'.mjs',import.meta.url)));
test('MXC retains effect images, references, action programs, negative INT and explicitly present zero fields',{
    skip:available?false:'requires local shared format modules'
},async()=>{
    const files=sample();
    const {readPacked}=await import('../src/packed/portable.ts');
    const result=await compilePacked({action:'compile',files,format:'mxc',preview:files.get('skin.png')});
    assert.equal(result.warnings,0);
    const {bundle}=await readPacked({action:'read',file:new File([result.file],'fx.mxc'),format:'mxc'});
    const [t]=bundle.targets;
    assert(t.individualExtraPlayerUpdate&&t.forceCulling);
    assert.equal(t.individualShadowPlayerUpdate,false);
    assert.equal(t.emissive.skin,t.textures.skin);
    assert.equal(t.effects.textures.nav,t.textures.skin);
    assert.equal(t.effects.snippets['shaders/tint.frag'],await files.get('shaders/tint.frag').text());
    const [flare,prism,tint]=t.effects.effects;
    assert.equal(prism.effect_scale,0);
    assert.equal(flare.parameters[0].dynamic.length,1);
    assert.deepEqual(tint.parameters.map(p=>p.default),[[-4],[0]]);
    assert.match(t.animations['main/idle'].timeline[0].programs[0],/^ysm\.fx_pulse\('flare',0\.2\);$/);
});
