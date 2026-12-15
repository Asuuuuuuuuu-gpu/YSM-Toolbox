// Run the upstream historical V3 fixtures through the actual Java importer
// and the preview's manual, state-entry and state-exit scheduling paths.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {withPreview} from './v3-probe.mjs';
import {readFiles,openFile} from '../src/raw.ts';
import {strToU8,zipSync} from 'fflate';

const root=process.argv[2]??fileURLToPath(new URL('../../../YesSteveModel/src/verification/test/resources/molang-instruction-fixtures/',import.meta.url));
// Node provides File, but not the browser FileReader used for preview PNGs.
globalThis.FileReader??=class{
    async readAsDataURL(blob){
        this.result='data:image/png;base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();
    }
};
function evaluate(target,id,kind){
    const state=target.controllers['controller.animation.fixture'].states[id];
    const action='main/animation.fixture.'+id,clip=target.animations[action];
    const empty={animations:[],transitions:[],onEntry:[],onExit:[]};
    // Use a recognized player slot, without changing the imported programs.
    const main={initialState:'start',states:{start:{...empty,transitions:[{target:'end',condition:1}],
        onEntry:kind==='entry'?state.onEntry:[],onExit:kind==='exit'?state.onExit:[]},end:empty}};
    const selected=runtime(initialRuntime,{type:'target',target:{...target,controllers:{'player.main':main}}});
    const result=runtime(selected,kind==='timeline'?{type:'manual',action,clip}:{type:'simulate',scene:'idle',available:true});
    const values=result.variables;
    if(id==='chain')return 100*(values.get('v.a')??0)+10*(values.get('v.b')??0)+(values.get('v.c')??0);
    if(id==='sum')return values.get('v.x')??7;
    return id==='round_trip'?(values.get('v.text')==='模型'?10:0)+(values.get('v.count')??0):values.get('v.x')??0;
}

function input(old,merge){
    const animations={},states={};
    for(const [id,lines] of Object.entries({
        boundary:['v.x=1','-2;'],returning:['return 1;','v.x=2;'],bad:['v.x=1; v.bad=; v.x=2;'],
        branch:['0 ? {','v.x=2;','}'],sum:['v.x=1 +','2;'],chain:['v.c=4; v.a=v.b=(v.c=v.c+1);'],
        empty:[],quoted_note:["'note: ysm.bone_rot('LeftM1').x';"],quoted_write:["'intro'; v.x=1; 'end';"],
        broken_prefix:["'a' + ; v.x=1; 'tail';"]
    })){
        animations['animation.fixture.'+id]={animation_length:1,timeline:{'0':lines}};
        states[id]={on_entry:lines,on_exit:lines};
    }
    const json=value=>strToU8(JSON.stringify(value));
    return {
        'model/ysm.json':json({metadata:{name:'指令对照'},properties:{origin_ver:old?'2.7.0':'3.0.0',
            thumbnail:'preview.png',merge_multiline_expr:merge},files:{player:{model:{main:'main.json',arm:'main.json'},
            animation:{main:'a.json'},animation_controllers:['ctrl.json'],texture:['preview.png']}}}),
        'model/preview.png':Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),
        'model/main.json':json({'format_version':'1.12.0','minecraft:geometry':[{description:{
            identifier:'geometry.script',texture_width:16,texture_height:16},
            bones:[{name:'root',pivot:[0,0,0],cubes:[{origin:[-1,0,-1],size:[2,2,2],uv:[0,0]}]}]}]}),
        'model/a.json':json({animations}),
        'model/ctrl.json':json({animation_controllers:{'controller.animation.fixture':{initial_state:'boundary',states}}})
    };
}

await withPreview(async call=>{
    const mismatches=[];
    let total=0;
    function compare(name,target,expected){
        for(const [id,value] of Object.entries(expected))for(const kind of ['timeline','entry','exit']){
            const actual=evaluate(target,id,kind);
            total++;
            if(actual!==value)mismatches.push([name,id,kind,actual,value]);
        }
    }
    for(const name of ['v31-origin32-multi','v32-origin32-single','v32-origin32-multi','v32-origin33-single','v32-origin33-multi']){
        const bundle=await (await call('normalize',readFileSync(join(root,name+'.ysm')))).json();
        const target={...bundle.targets[0],originVersion:bundle.originVersion,functions:bundle.functions};
        const old=name.includes('origin32'),single=name.endsWith('single');
        assert.equal(bundle.originVersion,old?'2.7.0':'3.0.0');
        const expected={boundary:single?-1:1,returning:old&&!single?2:0,bad:old?0:2,
            round_trip:12,empty:0,quoted_note:0,quoted_write:1};
        compare(name,target,expected);
    }
    console.log('historical V3 instructions',total-mismatches.length,'/',total,JSON.stringify(mismatches));
    const original=total;
    for(const old of [true,false])for(const merge of [true,false]){
        const data=input(old,merge),body=zipSync(data);
        const files=new Map(Object.entries(data).map(([name,bytes])=>[name,new File([bytes],name)]));
        const expected={boundary:merge?-1:1,returning:old&&!merge?2:0,bad:old?0:2,branch:old&&!merge?2:0,
            sum:merge?3:7,chain:555,empty:0,quoted_note:0,quoted_write:1,broken_prefix:old?0:1};
        const prefix=(old?'2.7 ':'3.0 ')+(merge?'merged ':'segmented ');
        compare(prefix+'folder',(await readFiles(files)).targets[0],expected);
        compare(prefix+'ZIP',(await openFile(new File([body],'sample.zip'))).targets[0],expected);
        for(const format of ['ysm-v1','ysm-v2','ysm-v3','mxc']){
            const bytes=await (await call('export/'+format,body)).arrayBuffer();
            const bundle=await (await call('normalize',bytes)).json();
            assert.equal(bundle.originVersion,old?'2.7.0':'3.0.0');
            compare(prefix+format,{...bundle.targets[0],originVersion:bundle.originVersion},expected);
        }
    }
    console.log('cross-format comparisons',total-original,'total mismatches',mismatches.length,JSON.stringify(mismatches.slice(0,18)));
    assert.equal(mismatches.length,0);
});
