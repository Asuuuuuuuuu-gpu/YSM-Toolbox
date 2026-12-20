// The Java baseline must come directly from /normalize, never from openFile.
// Compare semantic values, not the spelling of a decompiled Molang program or
// deduplicated vertex indices. Stop at the first differing field and frame.
import assert from 'node:assert/strict';
import {catalogActions,CatalogPreview} from '../src/catalog.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {bindCheckboxes,openFile} from '../src/raw.ts';
import {soundFiles} from '../src/audio.ts';

const keys=value=>Object.keys(value??{}).sort();
const record=map=>Object.fromEntries(map);
function equal(a,b,path){
    if(a===b)return;
    if(typeof a==='number' && typeof b==='number' && Math.abs(a-b)<1e-5)return;
    if(a && b && typeof a==='object' && typeof b==='object' && Array.isArray(a)===Array.isArray(b)){
        for(const key of new Set([...Object.keys(a),...Object.keys(b)]))equal(a[key],b[key],path+'.'+key);
        return;
    }
    assert.fail(path+' · shared '+JSON.stringify(a)?.slice(0,96)+' / native '+JSON.stringify(b)?.slice(0,96));
}
function geometry(bones,other,path){
    const byName=list=>Object.fromEntries(list.map(b=>[b.name,b]));
    const vertices=c=>c.pi.map((p,i)=>[...c.pos.slice(p*3,p*3+3),...c.uv.slice(c.ui[i]*2,c.ui[i]*2+2)]);
    const right=byName(other);
    assert.equal(bones.length,other.length,path);
    assert.deepEqual(keys(byName(bones)),keys(right),path);
    for(const bone of bones){
        const ref=right[bone.name],id=path+'.'+bone.name;
        for(const field of ['parent','pivot','rotation'])equal(bone[field],ref[field],id+'.'+field);
        equal(bone.cubes.map(vertices),ref.cubes.map(vertices),id+'.faces');
    }
}

function snapshot(state){
    const cursor=c=>c && [c.name,c.state,c.startedAt,cursor(c.child)];
    return {
        controllers:record([...state.controllers].map(([key,c])=>[key,cursor(c)])),
        layers:state.layers.map(l=>[l.key,l.applied,l.endingAt,l.weight,l.track?.blend]),
        variables:record(state.variables),sounds:state.feedback.sounds,pose:record(state.pose.bones)
    };
}
export function comparePlayback(left,right,id){
    let states=[left,right].map(target=>runtime(initialRuntime,{type:'target',target}));
    const seen=new Set();
    let frames=0,commands=0;
    for(const scene of ['idle','walk','run','jump','fly','elytra_fly','idle']){
        for(let i=0;i<22;i++){
            states=states.map(s=>runtime(s,i?{type:'tick',delta:1/20,duration:s.duration}:{type:'simulate',scene,available:true}));
            const [a,b]=states.map(snapshot);
            equal(a,b,id+'.'+scene+'['+frames+']');
            for(const c of Object.values(a.controllers))seen.add(c[0]+':'+c[1]);
            commands+=a.sounds.length;
            frames++;
        }
    }
    return {frames,states:seen.size,commands};
}

function compareCatalog(first,second){
    const previews=[first,second].map(bundle=>{
        const target=bundle.targets.find(t=>t.id==='player');
        return new CatalogPreview(target,catalogActions(target,bundle.previewAnimation),bundle.catalog?.disableRotation);
    });
    for(let i=0;i<32;i++){
        const [a,b]=previews.map(p=>p.sample(.05,i>=6&&i<22,i>=12&&i<20));
        equal([a.hover,a.focus,record(a.pose.bones)],[b.hover,b.focus,record(b.pose.bones)],'catalog['+i+']');
    }
}

export async function compareReaders(call,packed,desktop){
    const local=await openFile(new File([packed],'test.ysm'));
    assert(!('source' in local));
    const names=b=>b.targets.map(t=>t.id).sort();
    assert.deepEqual(names(local),names(desktop));
    for(const key of ['name','authors','previewAnimation','defaultTexture'])equal(local[key],desktop[key],key);
    for(const key of ['disableRotation','displayName','widthScale','heightScale'])
        equal(local.catalog?.[key],desktop.catalog?.[key],'catalog.'+key);
    // Bind only the wheel metadata decoded by the independent Java reader.
    const native=bindCheckboxes({...desktop,targets:desktop.targets.map(t=>({...t,functions:desktop.functions,originVersion:desktop.originVersion}))});
    let trace;
    for(const target of local.targets){
        const other=native.targets.find(t=>t.id===target.id);
        const id=target.id;
        assert.deepEqual(target.checkboxVariables,other.checkboxVariables,id+'.checkboxVariables');
        for(const key of ['animations','geometry','textures','controllers','functions'])
            assert.deepEqual(keys(target[key]),keys(other[key]),id+'.'+key);
        for(const key of ['kind','matches','forceCulling','originVersion'])
            equal(target[key],other[key],id+'.'+key);
        for(const [name,bones] of Object.entries(target.geometry))geometry(bones,other.geometry[name],id+'.geometry.'+name);
        for(const [name,clip] of Object.entries(target.animations)){
            const rhs=other.animations[name],path=id+'.'+name;
            equal(clip.duration,rhs.duration,path+'.duration');
            equal(!!clip.loop,!!rhs.loop,path+'.loop');
            equal(!!clip.hold,!!rhs.hold,path+'.hold');
            assert.deepEqual(keys(clip.bones),keys(rhs.bones),path+'.tracks');
            equal(clip.soundEffects??[],rhs.soundEffects??[],path+'.sound');
        }
        if(id==='player')trace=comparePlayback(target,other,id);
    }
    compareCatalog(local,native);
    // The service transcodes Vorbis to Opus. Browser playback is tested separately.
    const audio=desktop.soundCount?soundFiles(await (await call('audio',packed)).formData(),desktop.soundCount):{};
    const bank=await local.audio?.load(new AbortController().signal);
    assert.deepEqual(keys(bank),keys(audio),'sound names');
    console.log(local.format,'shared/native',names(local).length,'targets',keys(audio).length,'sounds',trace);
    return local;
}
