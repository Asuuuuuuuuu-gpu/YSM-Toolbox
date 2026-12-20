// Offline integration test. Reuse upstream's generated Ogg test signals and
// a small geometry assembled in memory. Nothing is added to the release.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {join,resolve} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {soundFiles} from '../src/audio.ts';
import {pixel,withPreview} from './preview.mjs';
import {compareReaders} from './reader-parity.mjs';

export function fixture(path=fileURLToPath(new URL('../../../YesSteveModel/src/verification/test/resources/audio-fixtures/',import.meta.url))){
    const json=value=>strToU8(JSON.stringify(value));
    const geometry=json({'format_version':'1.12.0','minecraft:geometry':[{
        description:{identifier:'geometry.audio',texture_width:16,texture_height:16,ysm_width_scale:.46,ysm_height_scale:.9},
        bones:[{name:'root',pivot:[0,0,0],cubes:[{origin:[-2,0,-2],size:[4,12,4],uv:[0,0]}]},
            {name:'mask',parent:'root',pivot:[0,0,0]}]
    }]});
    const media=readFileSync(join(path,'opus-long.ogg'));
    const entries={
        'model/ysm.json':json({spec:2,metadata:{name:'声音回归'},properties:{
            preview_animation:'idle',thumbnail:'test.png',height_scale:1.25,merge_multiline_expr:true,
            extra_animation_buttons:[{id:'view',name:'显示',config_forms:[{type:'checkbox',title:'遮罩',value:'v.mask'}]}]
        },files:{player:{model:{main:'test.json',arm:'test.json'},texture:['test.png'],
            animation:{main:'anim.json'},animation_controllers:['ctrl.json']}}}),
        'model/test.json':geometry,
        'model/test.png':pixel,
        'model/anim.json':json({animations:{idle:{animation_length:3,loop:true,bones:{root:{position:[0,0,0]},mask:{scale:'v.mask'}},
            timeline:{'0':['v.ready ? {','v.hit=1;','};']},
            sound_effects:{'0':{effect:'bell'},'0.25':[{effect:'alias'},{effect:'nested/提示'}]}}}}),
        'model/ctrl.json':json({animation_controllers:{'player.main':{initial_state:'start',states:{
            start:{animations:['idle'],sound_effects:[{effect:'nested/提示'},{effect:'bell'}],
                on_entry:['v.ready=1;'],transitions:[{moving:'q.ground_speed>0.1'}]},
            moving:{animations:['idle'],blend_transition:.15,on_entry:['v.moved=1;'],on_exit:['v.moved=0;'],
                transitions:[{start:'q.ground_speed<=0.1'}]}
        }}}}),
        'model/sounds/bell.ogg':media,
        'model/sounds/alias.ogg':media,
        'model/sounds/nested/提示.ogg':readFileSync(join(path,'vorbis-mono.ogg'))
    };
    return zipSync(entries,{level:1});
}

export async function check(call,body,visit,compile){
    const formats=compile?['ysm-v3','mxc']:['ysm-v1','ysm-v2','ysm-v3','mxc'];
    for(const format of formats){
        const response=compile?await compile(format):await call('export/'+format,body);
        const data=Buffer.from(await response.arrayBuffer());
        const bundle=await (await call('normalize',data)).json();
        if(format==='ysm-v1'||format==='ysm-v2'){
            const local=await compareReaders(call,data,bundle);
            assert.deepEqual(local.targets[0].checkboxVariables,new Set(['v.mask']));
        }
        const {animations,controllers}=bundle.targets[0];
        assert.equal(bundle.soundCount,3,format);
        assert.equal(bundle.catalog.heightScale,1.25);
        assert(Math.abs(bundle.catalog.widthScale-.46)<1e-6);
        assert.equal(animations['main/idle'].timeline[0].programs.length,1);
        assert.deepEqual(animations['main/idle'].soundEffects,[
            {time:0,effect:'bell'},{time:.25,effect:'alias'},{time:.25,effect:'nested/提示'}]);
        assert.deepEqual(controllers['player.main'].states.start.soundEffects,['nested/提示','bell']);
        const sounds=soundFiles(await (await call('audio',data)).formData(),bundle.soundCount);
        assert.deepEqual(Object.keys(sounds).sort(),['alias','bell','nested/提示']);
        for(const file of Object.values(sounds)){
            const bytes=Buffer.from(await file.arrayBuffer());
            assert.equal(bytes.toString('ascii',0,4),'OggS');
            assert(bytes.includes('OpusHead'));
        }
        assert(sounds.bell.size>57344,'expected multiple Opus chunks');
        if(format==='mxc')assert.equal(sounds.bell,sounds.alias);
        if(visit)await visit(format,data);
        console.log(format,'passed',sounds.bell.size,'bytes, 3 names, sound frames, controller entry, multiline, width/height');
    }
}
if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url)
    await withPreview(call=>check(call,fixture(process.argv[2])));
