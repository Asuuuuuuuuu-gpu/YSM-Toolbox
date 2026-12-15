import {blake3} from '@noble/hashes/blake3.js';
import {bytesToHex} from '@noble/hashes/utils.js';
import init,{type AudioCodec} from '../../../formats/build/sound.mjs';
import {oggProfile} from './inspect.ts';
import {Proto} from './proto.ts';
import type {Source} from './source.ts';

function convert(codec:AudioCodec,data:Uint8Array,serial:number,add:(bytes:Uint8Array)=>number){
    const ptr=codec._malloc(data.length);
    if(!ptr)throw Error('音频编码内存不足');
    try{
        codec.HEAPU8.set(data,ptr);
        const count=codec._normalize(ptr,data.length,serial);
        if(count<2)throw Error(codec.UTF8ToString(codec._audio_error())||'无效的音频数据');
        function read(i:number){
            const p=codec._part(i);
            return codec.HEAPU8.slice(p,p+codec._part_size(i));
        }
        const first=read(0),channels=codec._channels(),frames=codec._frames(),ids:number[]=[];
        for(let i=1;i<count;i++)ids.push(add(read(i)));
        return (name:string)=>new Proto().text(1,name).text(2,'OGG_OPUS').num(3,channels)
            .num(4,48000).num(5,frames).add(6,first).numbers(7,ids);
    }finally{
        codec._release_audio();
        codec._free(ptr);
    }
}

export async function writeSounds(source:Source,add:(bytes:Uint8Array)=>number,common:Proto){
    const groups=new Map<string,ReturnType<typeof convert>>(),entries=new Map<string,Proto>();
    let codec:AudioCodec|undefined;
    for(const [name,path] of source.sounds){
        const bytes=source.get(path,'sound');
        if(!oggProfile(bytes))continue;
        if(entries.has(name))throw Error('同名音效 · '+name);
        const hash=blake3(bytes),id=bytesToHex(hash);
        let group=groups.get(id);
        if(!group){
            codec??=await init();
            try{
                group=convert(codec,bytes,new DataView(hash.buffer,hash.byteOffset).getUint32(0),add);
            }catch(e){throw Error('音频编码失败 · '+path+' · '+(e as Error).message)}
            groups.set(id,group);
        }
        entries.set(name,group(name));
    }
    for(const key of [...entries.keys()].sort())common.add(1,entries.get(key)!);
}
