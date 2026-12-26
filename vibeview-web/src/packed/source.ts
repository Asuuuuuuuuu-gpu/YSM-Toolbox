import {blake3} from '@noble/hashes/blake3.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import {maxBytes,validateSource} from '../archive.ts';
import {modelJson} from '../modelJson.ts';
import {legacyManifest,renderTargets} from '../sourceLayout.ts';

export const utf8=new TextEncoder();
const decoder=new TextDecoder('utf-8',{fatal:true});
export type Raw=Record<string,any>;
export const stem=(path:string)=>path.slice(path.lastIndexOf('/')+1).replace(/\.[^.]*$/,'');
export const nonempty=(value:unknown):value is string=>typeof value==='string'&&!!value.trim();
export const entries=(obj?:Raw):[string,string][]=>Object.entries(obj??{}).map(([k,v])=>[k,String(v??'')]);

function identifier(m:Raw){
    if(!['owner','name','version'].some(k=>Object.hasOwn(m,k)))return;
    for(const name of [m.owner,m.name]){
        if(typeof name!=='string'||!/^[a-zA-Z_-][a-zA-Z0-9_-]{0,31}$/.test(name))
            throw Error('ysm.json 中 owner 和 name 需要同时声明，各限 1 至 32 位英文、数字、下划线或连字符，开头不能是数字');
    }
    const id=m.owner+'/'+m.name;
    if(!Object.hasOwn(m,'version'))return id;
    const version=m.version;
    if(typeof version!=='string'||version.length>128||
        !/^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)(?:-[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?(?:\+[\da-zA-Z-]+(?:\.[\da-zA-Z-]+)*)?$/.test(version))
        throw Error('ysm.json 中 version 需要是语义化版本号，如 1.0.0');
    return id+'@'+version;
}

function compare(a:Uint8Array,b:Uint8Array){
    for(let i=0;i<Math.min(a.length,b.length);i++)if(a[i]!==b[i])return a[i]-b[i];
    return a.length-b.length;
}

// ModelHashCanonicalizer keys on both the role and UTF-8 path. The calculated
// identity must not depend on enumeration order, timestamps or re-encoded JSON.
export function sourceDigest(data:Iterable<{role:string;path:string;bytes:Uint8Array}>){
    const hash=blake3.create();
    const write=(n:number)=>hash.update(Uint8Array.of(n,n>>>8,n>>>16,n>>>24));
    const records=Array.from(data,({role,path,bytes})=>({role:utf8.encode(role),path:utf8.encode(path),bytes}));
    records.sort((a,b)=>compare(a.role,b.role)||compare(a.path,b.path));
    write(records.length);
    for(const {role,path,bytes} of records){
        write(role.length);hash.update(role);
        write(path.length);hash.update(path);
        write(bytes.length);write(0);hash.update(bytes);
    }
    return bytesToHex(hash.digest());
}

// Sort all files first, then descend into child directories in name order.
function fileOrder(a:string,b:string){
    const x=a.split('/'),y=b.split('/');
    for(let i=0;i<Math.min(x.length,y.length);i++){
        const order=+(i<x.length-1)-+(i<y.length-1);
        if(order)return order;
        if(x[i]!==y[i])return x[i]<y[i]?-1:1;
    }
    return x.length-y.length;
}

export async function loadSource(files:ReadonlyMap<string,File>,signal?:AbortSignal){
    validateSource(files);
    const data=new Map<string,Uint8Array>();
    for(const [path,file] of files){
        signal?.throwIfAborted();
        data.set(path,new Uint8Array(await file.arrayBuffer()));
    }
    signal?.throwIfAborted();
    return data;
}

export function sourceTree(data:ReadonlyMap<string,Uint8Array>){
    const records=new Map<string,{role:string;path:string;bytes:Uint8Array}>();
    let total=0;
    function get(path:string,role:string){
        if(!nonempty(path))throw Error('清单中缺少 '+role+' 文件路径');
        const bytes=data.get(path);
        if(!bytes)throw Error('找不到清单引用的文件 '+path);
        const key=role+'\0'+path;
        if(!records.has(key)){
            if((total+=bytes.length)>maxBytes)throw Error('模型引用的资源合计超过 256 MiB');
            records.set(key,{role,path,bytes});
        }
        return bytes;
    }
    function text(path:string,role:string){
        const bytes=get(path,role);
        try{return decoder.decode(bytes)}
        catch{throw Error(path+' 需要使用 UTF-8 编码')}
    }
    function json(path:string,role:string){
        return modelJson(text(path,role),path).data as Raw;
    }
    function folder(path:string,extension:string){
        const prefix=path.replaceAll('\\','/').replace(/^\/+|\/+$/g,'')+'/';
        return [...data.keys()].filter(p=>p.startsWith(prefix)&&p.toLowerCase().endsWith(extension))
            .sort(fileOrder).map(p=>[p.slice(prefix.length).replace(/\.[^./]*$/,''),p] as const);
    }
    const manifest=data.has('ysm.json')?json('ysm.json','manifest'):
        legacyManifest(data,data.has('info.json')?json('info.json','info'):undefined);
    const files:Raw=manifest.files??{},player:Raw=files.player??{},props:Raw=manifest.properties??{};
    const targets=renderTargets(files,false);
    const declared=identifier(manifest);
    const origin=String(props.origin_ver??props.originVer??'').trim();
    const soundFolder=[files.sound_path,player.sound_path].find(nonempty)??'sounds';
    return {
        get,text,json,manifest,player,props,declared,origin,targets,has:(path:string)=>data.has(path),
        sounds:folder(soundFolder,''),
        functions:folder(nonempty(files.function_path)?files.function_path:'functions','.molang'),
        languages:folder(nonempty(files.language_path)?files.language_path:'lang','.json'),
        digest:()=>sourceDigest(records.values()),
    };
}
export type Source=ReturnType<typeof sourceTree>;
