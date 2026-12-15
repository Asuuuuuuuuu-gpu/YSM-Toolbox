import {test} from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {inspectPacked,compilePacked} from '../src/packed/produce.ts';
import {v3Origin,originName} from '../src/packed/versions.ts';

const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
function fixture({version,customTime=false}={}){
    const files=new Map();
    const set=(name,value)=>files.set(name,new File([JSON.stringify(value)],name));
    set('ysm.json',{spec:2,metadata:{name:'示例'},properties:{
        preview_animation:'turn',disable_preview_rotation:true,origin_ver:version
    },files:{player:{
        model:{main:'model.json',arm:'model.json'},texture:[{uv:'image.png'}],
        animation:{main:'movement.json'}
    }}});
    set('model.json',{format_version:'1.12.0','minecraft:geometry':[{
        description:{identifier:'geometry.demo',texture_width:16,texture_height:16},
        bones:[{name:'Base',pivot:[2,0,1]},
            {name:'Axis',parent:'Base',pivot:[0,2,0],cubes:[{origin:[-2,0,-2],size:[4,6,4],uv:[0,0]}]}]
    }]});
    set('movement.json',{animations:{turn:{loop:true,animation_length:1,
        anim_time_update:customTime?'query.anim_time + 0.01':undefined,
        bones:{Axis:{rotation:{0:[0,0,0],1:[0,30,0]}},Base:{scale:[1,1,1]}}}}});
    files.set('image.png',new File([pixel],'image.png',{type:'image/png'}));
    return files;
}

test('v3 selects a behavior level separately from the file version',()=>{
    assert.equal(v3Origin(),v3Origin('2.6.5'));
    assert.equal(v3Origin(),31);
    assert.equal(originName(v3Origin()),'2.6.0');
    assert.equal(v3Origin('2.7.0'),32);
    assert.equal(v3Origin('3.0.0'),33);
    assert.throws(()=>v3Origin('unrecognized'));
});

test('a format and source change invalidates prior loss confirmation',async()=>{
    const files=fixture({customTime:true});
    const {mxc,v3}=await inspectPacked({action:'inspect',files});
    assert.equal(mxc.issues.length,1);
    assert.equal(v3.issues[0].field,'anim_time_update');
    assert.notEqual(v3.confirmation,mxc.confirmation);
    const job={action:'compile',files,format:'ysm-v3'};
    assert.deepEqual((await compilePacked({...job,confirmation:mxc.confirmation})).review.v3,v3);
    files.set('note.txt',new File(['changed'],'note.txt'));
    const next=await compilePacked({...job,confirmation:v3.confirmation});
    assert.notEqual(next.review.v3.confirmation,v3.confirmation);
    assert.match(await files.get('movement.json').text(),/anim_time_update/);
});

// JS-only development checkouts may not have the generated WebAssembly modules.
// All three application builds require them and exercise this full round trip.
const available=['codec','programs','sound'].every(name=>existsSync(new URL('../../formats/build/'+name+'.mjs',import.meta.url)));
for(const format of ['mxc','ysm-v3'])test(format+' portable compiler, integrity and preview',{
    skip:available?false:'Run node tools/build-shared.mjs first'
},async()=>{
    const {readPacked}=await import('../src/packed/portable.ts');
    for(const version of [undefined,'3.0.0']){
        const files=fixture({version,customTime:!!version});
        const source=await files.get('movement.json').text();
        const report=await inspectPacked({action:'inspect',files});
        const {confirmation}=format==='mxc'?report.mxc:report.v3;
        const {file,warnings}=await compilePacked({action:'compile',files,format,confirmation,preview:files.get('image.png')});
        assert.equal(warnings,0);
        const reopen=blob=>readPacked({action:'read',file:new File([blob],'example.'+(format==='mxc'?'mxc':'ysm')),format});
        const {bundle}=await reopen(file);
        const player=bundle.targets[0];
        assert.equal(bundle.previewAnimation,'turn');
        assert.equal(bundle.catalog.disableRotation,true);
        assert.equal(player.originVersion,version??(format==='mxc'?'3.0.0':'2.6.0'));
        if(format==='ysm-v3')assert.equal(bundle.legacyInnerVersion,32);
        assert.equal(player.geometry.main.find(b=>b.name==='Axis').parent,'Base');
        assert.equal(player.geometry.main.find(b=>b.name==='Axis').cubes.length,1);
        assert.deepEqual(Object.keys(player.animations['main/turn'].bones).sort(),['Axis','Base']);
        assert.equal(player.animations['main/turn'].bones.Axis.rotation.length,2);
        assert.equal(await files.get('movement.json').text(),source);
        const bytes=new Uint8Array(await file.arrayBuffer());
        await assert.rejects(reopen(bytes.subarray(0,bytes.length-32)));
    }
});
