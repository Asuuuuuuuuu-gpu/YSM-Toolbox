import test from 'node:test';
import assert from 'node:assert/strict';
import {strToU8,zipSync} from 'fflate';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {fromHandle,refreshedEntries,refreshedModel,scanSource} from '../src/sources.ts';
import {modelTitle} from '../src/modelLabel.ts';
import {readEntry,single} from '../src/library.ts';

const clip={duration:1,loop:true,bones:{}};
const target={id:'player',animations:{'main/idle':clip,'main/climb':clip,'main/climbing':clip}};
const loaded=()=>runtime(initialRuntime,{type:'target',target});
const reload=(s,replacement)=>runtime(s,{type:'reload',target:replacement});

test('opening and refreshing a ZIP use the same plain tab title and keep the authored metadata',async()=>{
    const signal=new AbortController().signal;
    const path='04 Rossi.zip',name='§6终末地\n§c<Rossi>',author='§a作者';
    const metadata={name,authors:[{name:author}]};
    const archive=label=>new File([zipSync({'ysm.json':strToU8(JSON.stringify({
        metadata:{...metadata,name:label},files:{player:{}}
    }))})],path);
    const first=single(archive(name)),bundle=await readEntry(first);
    const initial=modelTitle(bundle.name,first.label);
    assert.equal(initial,'终末地 <Rossi>');
    for(const [raw,expected] of [[name,initial],['终末地 <Rossi>',initial],['§A终末地   §C<Rossi>',initial],
        [' §r§0 ',path],['§6另一角色','另一角色']]){
        const files=new Map([[path,archive(raw)]]);
        const entries=await refreshedEntries(files,undefined,signal);
        const refreshed=await refreshedModel(entries,path,signal);
        assert.equal(refreshed.title,expected);
        assert.equal(refreshed.bundle.name,raw);
        assert.deepEqual(refreshed.bundle.authors,[author]);
        assert.equal(refreshed.entry.path,path);
    }
    assert.equal(bundle.name,name);
    assert.equal(modelTitle(undefined,'§d目录名'),'目录名');
    assert.equal(modelTitle(' \t ','§0'),'模型');
});

test('reload rebinds manual playback to the edited clip, clamps a paused seek and clears removed actions',()=>{
    let s=runtime(loaded(),{type:'manual',action:'main/idle',clip});
    s=runtime(s,{type:'speed',speed:.5});
    s=runtime(s,{type:'loop',loop:false});
    s=runtime(s,{type:'seek',time:.8});
    const short={...clip,duration:.35};
    const edited=reload(s,{...target,animations:{'main/idle':short}});
    assert.equal(edited.layers[0].clip,short);
    assert.equal(edited.session.time,.35);
    assert.equal(edited.session.speed,.5);
    assert.equal(edited.session.loop,false);
    assert.equal(edited.session.playing,false);
    const playing=reload(runtime(s,{type:'toggle',duration:1}),{...target});
    assert.equal(playing.session.playing,true);
    assert.equal(playing.session.time,.8);
    assert.equal(reload(s,{...target,animations:{}}).session.mode,'static');
});

test('reload keeps explicit game settings and crawl, drops held input and stale state, and resets physics safely',()=>{
    let s=runtime(loaded(),{type:'simulate',scene:'idle',available:true});
    s=runtime(s,{type:'edit',name:'v.size',value:1.3});
    s=runtime(s,{type:'world',world:{weather:'rain'}});
    s=runtime(s,{type:'control',medium:'crawl'});
    s=runtime(s,{type:'control',keys:['KeyW']});
    const changed={...target};
    const next=reload({...s,variables:new Map([['v.old',42]])},changed);
    assert.equal(next.target,changed);
    assert.equal(next.session.scene,'climbing');
    assert.equal(next.values.get('ctrl.climbing'),1);
    assert.equal(next.overrides.get('v.size'),1.3);
    assert.equal(next.game.world.weather,'rain');
    assert.equal(next.variables.has('v.old'),false);
    assert.deepEqual(next.driver.keys,[]);
    assert.equal(reload(runtime(s,{type:'pause'}),changed).session.playing,false);
    const drag=runtime(runtime(s,{type:'physics'}),{type:'motion',delta:.08,goal:[2,3,4]});
    assert.deepEqual(reload(drag,changed).motion.position,[0,0,0]);
    const other=reload(s,{...target,id:'vehicle'});
    assert.equal(other.session.mode,'static');
    assert.equal(other.overrides.size,0);
});

test('refresh reads only the selected tree and rematerializes same-name file snapshots',async()=>{
    const reads=[];
    let current='first';
    const file=name=>({kind:'file',name,async getFile(){reads.push(name);return new File([current],name)}});
    const folder=(name,...children)=>({kind:'directory',name,async *values(){yield* children}});
    const source=fromHandle(folder('模型',folder('狐',file('ysm.json')),folder('狐2',file('other')),file('backup.zip')));
    const controller=new AbortController();
    for(const value of ['first','later']){
        current=value;
        const {files}=await scanSource(source,controller.signal,()=>{},'模型/狐');
        assert.equal(await files.get('模型/狐/ysm.json').text(),value);
    }
    assert.deepEqual(reads,['ysm.json','ysm.json']);
    controller.abort();
    await assert.rejects(scanSource(source,controller.signal,()=>{}),{name:'AbortError'});
});

test('an archive refresh resolves by the original member path, including when only one member remains',async()=>{
    const archive='本地/合集.zip',signal=new AbortController().signal;
    const input=(...names)=>new Map([[archive,new File([zipSync(Object.fromEntries(names.map(name=>
        [name+'/ysm.json',strToU8('{"files":{"player":{}}}')])) )],'合集.zip')]]);
    const before=await refreshedEntries(input('甲','乙'),archive,signal);
    const remaining=await refreshedEntries(input('乙'),archive,signal);
    assert.equal(before.length,2);
    assert.deepEqual(remaining.map(e=>e.path),[archive+'/乙']);
    await assert.rejects(refreshedModel(remaining,archive+'/甲',signal),/原模型/);
    await assert.rejects(refreshedEntries(new Map(),archive,signal),/原压缩包/);
});
