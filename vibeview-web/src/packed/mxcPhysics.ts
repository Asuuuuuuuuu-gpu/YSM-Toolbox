import {MiB} from '../archive.ts';
import type {Target} from '../types';
import {base64} from './images.ts';
import {Message,Proto} from './proto.ts';

const limit=10*MiB;
const tooLarge=()=>Error('MXC 物理定义超过 10 MiB');
const badEntry=()=>Error('MXC 物理定义仅支持 player 下唯一的 main 键');

// Both current ModelData schemas use map<string, PhysicsModel>. Only the
// inner PhysicsModel crosses the Jolt bridge, in either direction.
export function writePhysics(model:Proto,definition:Uint8Array){
    if(definition.length>limit)throw tooLarge();
    model.pair(4,'main',definition);
}

function legacyGravity(bytes:Uint8Array){
    // Older toolbox exports wrote PhysicsModel directly. Its field 1 is
    // a Vec3, possibly with axes omitted when driven by a parameter.
    if(bytes.length%5)return false;
    for(let i=0;i<bytes.length;i+=5)if(![13,21,29].includes(bytes[i]))return false;
    return true;
}

function legacyBody(bytes:Uint8Array){
    // A rigid body's required mode is a varint. In a keyless map entry the
    // same field is a nested message, which num() rejects.
    try{return [0,1,2].includes(new Message(bytes).num(2,-1))}
    catch{return false}
}

export function readPhysics(model:Message,player=true):Uint8Array|undefined{
    const parts=model.all(4);
    if(!parts.length)return;
    if(!player)throw badEntry();
    // Leave room for the map entry around a maximum-size definition.
    const total=parts.reduce((sum,p)=>sum+p.length,0);
    if(total>limit+64)throw tooLarge();
    let bytes=parts[0];
    if(parts.length>1){
        // Legacy optional messages may be split over multiple occurrences.
        bytes=new Uint8Array(total);
        let offset=0;
        for(const part of parts){bytes.set(part,offset);offset+=part.length}
    }
    const row=new Message(bytes),keys=row.all(1),values=row.all(2);
    if(keys.some(k=>!legacyGravity(k))){
        if(parts.length!==1||keys.length!==1||keys[0].length!==4||row.text(1)!=='main'||values.length!==1)
            throw badEntry();
        bytes=values[0];
    }else if(values.length){
        if(!legacyBody(values[0]))throw badEntry();
    }else if(!keys.length&&bytes.length&&!row.has(3)&&!row.has(4)&&!row.has(5))throw badEntry();
    if(bytes.length>limit)throw tooLarge();
    return bytes;
}

export function previewPhysics(model:Message,player:boolean,hasMain:boolean):Target['physics']{
    try{
        const bytes=readPhysics(model,player);
        if(!bytes)return;
        if(!hasMain)throw Error('缺少 main 几何');
        return {compiled:base64(bytes)};
    }catch(e){
        return {error:'物理配置读取失败 · '+(e instanceof Error?e.message:String(e))};
    }
}
