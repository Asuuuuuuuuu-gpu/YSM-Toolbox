import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {MiB} from '../archive.ts';
import type {Compatibility,Loss,LossPlan} from '../exportCompatibility.ts';
import {modelJson} from '../modelJson.ts';
import {emissivePath,resourcePath} from '../effectConfig.ts';
import {animationGroups,groupKey} from './versions.ts';
import {entries,nonempty,sourceDigest,sourceTree,utf8,type Raw} from './source.ts';

export function oggProfile(data:Uint8Array){
    if(data.length<28||String.fromCharCode(...data.subarray(0,4))!=='OggS')return;
    const pos=27+data[26],head=String.fromCharCode(...data.subarray(pos,pos+8));
    if(head==='OpusHead')return 'opus';
    if(head.startsWith('\x01vorbis'))return 'vorbis';
}

export function visualLosses(source:Pick<ReturnType<typeof sourceTree>,'targets'|'props'|'origin'|'has'>):Loss[]{
    const v3:Loss[]=[];
    for(const {spec,id} of source.targets){
        if(!spec)continue;
        if(Object.hasOwn(spec,'effects'))
            v3.push({code:'effects',path:resourcePath(spec.effects),name:id,field:'effects'});
        const skins=Array.isArray(spec.texture)?spec.texture:[spec.texture];
        for(const texture of skins){
            const uv=typeof texture==='string'?texture:texture?.uv;
            if(!nonempty(uv))continue;
            const glow=emissivePath(texture,uv,source.origin||'3.0.0',source.has);
            if(glow)v3.push({code:'emissive',path:glow,name:id,field:'texture.emissive'});
        }
    }
    for(const field of ['individual_extra_player_update','individual_shadow_player_update'])
        if(Object.hasOwn(source.props,field))v3.push({code:'individualUpdate',path:'ysm.json',name:field,field});
    return v3;
}

export function inspect(data:ReadonlyMap<string,Uint8Array>):Compatibility{
    const source=sourceTree(data),{player,declared}=source;
    const mxc:Loss[]=[],v3=visualLosses(source);
    const both=(item:Loss)=>{mxc.push(item);v3.push(item)};
    if(player.physics!=null){
        const path=player.physics;
        if(!nonempty(path))throw Error('files.player.physics 需要有效的相对路径');
        const field='files.player.physics',name='';
        v3.push({code:'physics',path,name,field});
        if(source.get(path,'physics').length>10*MiB)mxc.push({code:'physicsSize',path,name,field});
    }
    if(declared)v3.push({code:'identity',path:'ysm.json',name:declared,field:'owner / name / version'});
    for(const [name,path] of entries(player.model))if(name!=='main'&&name!=='arm')
        both({code:'geometry',path,name,field:'files.player.model'});
    const files=new Map<string,number>();
    function register(path:string,mask:number){
        if(mask&&nonempty(path))files.set(path,(files.get(path)??0)|mask);
    }
    for(const [name,path] of entries(player.animation)){
        const issue:Loss={code:'group',path,name,field:'files.player.animation'};
        const canonical=groupKey(name);
        const modern=animationGroups.indexOf(name)>0;
        const legacy=animationGroups.indexOf(canonical)>0&&(canonical===name||!Object.hasOwn(player.animation,canonical));
        if(!modern)mxc.push(issue);
        if(!legacy)v3.push(issue);
        register(path,+modern+2*+legacy);
    }
    for(const t of source.targets.slice(1))register(t.spec.animation,3);
    for(const [path,mask] of files){
        const actions=source.json(path,'animation').animations;
        for(const [name,a] of Object.entries<Raw>(actions??{})){
            if(!a||typeof a!=='object')continue;
            for(const field of ['anim_time_update','start_delay','loop_delay','override_previous_animation']){
                if(field==='override_previous_animation'?typeof a[field]!=='boolean':
                    typeof a[field]!=='number'&&typeof a[field]!=='string')continue;
                const issue:Loss={code:'animation',path,name,field};
                if(mask&1)mxc.push(issue);
                if((mask&2)&&field==='anim_time_update')v3.push(issue);
            }
        }
    }
    for(const [name,path] of source.sounds){
        const bytes=source.get(path,'sound');
        const unsupported=/\.(ogg|opus|wav|mp3|flac)$/i.test(path)&&!oggProfile(bytes);
        const issue:Loss={code:'audioFormat',name,path,field:'Ogg Opus / Vorbis'};
        if(unsupported)mxc.push(issue);
        if(bytes.length>4*MiB)v3.push({code:'sound',name,path,field:'4 MiB'});
        else if(unsupported)v3.push(issue);
    }
    // Match the service's guarantee: approval covers only this exact snapshot,
    // output format and list of losses. Ignore timestamps and generated artwork.
    const hash=mxc.length||v3.length?sourceDigest([...data].map(([path,bytes])=>({path,bytes,role:'file'}))):'';
    const plan=(issues:Loss[],format:string):LossPlan=>({
        issues,confirmation:issues.length?bytesToHex(sha256(utf8.encode(hash+format+JSON.stringify(issues)))):'',
    });
    return {mxc:plan(mxc,'mxc'),v3:plan(v3,'ysm-v3')};
}

// Edits are restricted to independent in-memory copies. The original files and
// all assets not named in the verified report keep their exact bytes.
export function withoutLosses(data:ReadonlyMap<string,Uint8Array>,issues:Loss[]){
    const staged=new Map(data),changes=new Map<string,Raw>();
    for(const {code,path,name,field} of issues){
        // The legacy writer has no fields for these resources. Leave original
        // source bytes intact, including directories without a manifest.
        if(code==='effects'||code==='emissive'||code==='individualUpdate')continue;
        if(code==='sound'||code==='audioFormat'){
            staged.delete(path);
            continue;
        }
        const file=code==='animation'?path:'ysm.json';
        let root=changes.get(file);
        if(!root){
            root=modelJson(new TextDecoder().decode(data.get(file)),file).data as Raw;
            changes.set(file,root);
        }
        if(code==='animation')delete root.animations[name][field];
        if(code==='identity'){delete root.owner;delete root.name;delete root.version}
        if(code==='physics'||code==='physicsSize')delete root.files.player.physics;
        if(code==='geometry')delete root.files.player.model[name];
        if(code==='group')delete root.files.player.animation[name];
    }
    for(const [file,value] of changes)staged.set(file,utf8.encode(JSON.stringify(value)));
    return staged;
}
