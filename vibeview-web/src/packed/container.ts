// mixel/character uses a little-endian table followed by a verification block.
// Check every logical chunk, including media that is not displayed by the UI.
import {blake3} from '@noble/hashes/blake3.js';
import {MiB,maxBytes} from '../archive.ts';
import {Reader,Writer} from './binary.ts';
import type {PackedCodec} from './codec.ts';
import {utf8} from './source.ts';

const head=utf8.encode('\ufeffYSGP2\n\n'),version='0.1.2-unstable',schema='mixel/character';
const sizeLimit=128*MiB,summaryLimit=16*1024;
const equal=(a:Uint8Array,b:Uint8Array)=>a.length===b.length&&a.every((n,i)=>n===b[i]);
const invalid=(message:string)=>Error('MXC '+message);
const tooBig=()=>invalid('文件超过 128 MiB 或解压后超过 256 MiB');

function readAscii(r:Reader,fixed?:number){
    const data=r.raw(fixed??r.byte());
    const end=fixed?data.indexOf(0):-1;
    const value=end<0?data:data.subarray(0,end);
    if(value.some(b=>!b||b>127))throw invalid('表中存在无效字符');
    return String.fromCharCode(...value);
}

function ascii(w:Writer,s:string,fixed?:number){
    if(!/^[\x01-\x7f]*$/.test(s)||s.length>(fixed??255))throw invalid('标识符无效');
    if(!fixed)w.byte(s.length);
    w.raw(utf8.encode(s));
    if(fixed)w.raw(new Uint8Array(fixed-s.length));
}

export type Chunk={data:Uint8Array;encoding:string;decoded:number};
export function openContainer(input:Uint8Array,c:PackedCodec){
    if(input.length>sizeLimit)throw tooBig();
    const r=new Reader(input);
    if(!equal(r.raw(head.length),head))throw invalid('文件头无效');
    const end=input.indexOf(0,r.cursor);
    if(end<0||end-r.cursor>summaryLimit)throw invalid('摘要无效');
    r.cursor=end+1;
    const header=r.short();
    if(header<64)throw invalid('文件头不完整');
    const ver=r.byte()+'.'+r.short()+'.'+r.short()+'-'+readAscii(r,13);
    if(ver!==version)throw invalid('尚不支持容器版本 '+ver);
    if(readAscii(r,32)!==schema)throw invalid('不是角色模型');
    const propertyCount=r.short(),chunkCount=r.short(),propertiesSize=r.fixed(),tableSize=r.fixed();
    if(propertyCount>32767||chunkCount>32767||chunkCount<2)throw invalid('数据表大小无效');
    r.take(header-64);
    const props=new Map<number,string>();
    const fields=new Reader(r.raw(propertiesSize));
    for(let i=0;i<propertyCount;i++){
        const k=fields.short();
        if(k>32767||props.has(k))throw invalid('属性编号无效');
        props.set(k,readAscii(fields));
    }
    fields.end();
    if(props.get(0)!==version)throw invalid('不支持的模型版本 '+(props.get(0)??''));
    const table=new Reader(r.raw(tableSize)),prefix=input.subarray(0,r.cursor);
    const chunks=new Map<string,Chunk>();
    let total=0;
    for(let i=0;i<chunkCount;i++){
        const name=readAscii(table),encoding=readAscii(table);
        const length=table.fixed(),decoded=table.fixed(),flags=table.fixed(),shift=table.byte(),hash=table.raw(32);
        if(shift>8||!name||chunks.has(name))throw invalid('区块表无效');
        const align=1<<shift;
        r.take((align-r.cursor%align)%align);
        const stored=r.raw(length);
        if(!i){
            if(name!=='verification'||encoding!=='BLAKE3'||flags||shift||decoded||hash.some(b=>b!==0)||
                length<34||length!==34+stored[32]+256*stored[33]||!equal(blake3(prefix),stored.subarray(0,32)))
                throw invalid('文件头校验失败');
            continue;
        }
        if(name==='verification')throw invalid('校验区块重复');
        if((total+=encoding==='zstd'?decoded:length)>maxBytes)throw tooBig();
        const data=encoding==='zstd'?c.decompress(stored,decoded):stored;
        if((encoding==='zstd'&&data.length!==decoded)||!equal(blake3(data),hash))throw invalid('数据校验失败 · '+name);
        chunks.set(name,{data,encoding,decoded});
    }
    table.end();
    r.end();
    const get=(name:string)=>{
        const chunk=chunks.get(name);
        if(!chunk)throw invalid('缺少数据 · '+name);
        return chunk;
    };
    const blob=(i:number)=>get('blob-'+i);
    return {modelId:props.get(2),manifest:get('manifest').data,blob,chunks};
}

export function newContainer(c:PackedCodec){
    const blobs:Chunk[]=[],images=new Map<string,Chunk>();
    let total=0;
    function add(data:Uint8Array,encoding='',decoded=0){
        if((total+=data.length)>maxBytes)throw tooBig();
        blobs.push({data,encoding,decoded});
        return blobs.length;
    }
    function finish(manifest:Uint8Array,id:string,name:string){
        const summary=utf8.encode(name);
        if(summary.length>summaryLimit||summary.includes(0))throw invalid('摘要无效或超过 16 KiB');
        const props=new Writer(),table=new Writer(),header=new Writer();
        const attributes=new Map([[0,version],[2,id],[1,'YSM Toolbox'],[3,'(unsigned)']]);
        for(const [k,v] of attributes){props.short(k);ascii(props,v)}
        const chunks=new Map([['manifest',{data:manifest,encoding:'',decoded:0}],...images]);
        blobs.forEach((b,i)=>chunks.set('blob-'+(i+1),b));
        if(chunks.size>=32767)throw invalid('区块数量超过限制');
        const stored:Uint8Array[]=[];
        function row(type:string,encoding:string,n:number,decoded:number,hash:Uint8Array){
            ascii(table,type);ascii(table,encoding);
            table.fixed(n);table.fixed(decoded);table.fixed(0);table.byte(0);table.raw(hash);
        }
        row('verification','BLAKE3',34,0,new Uint8Array(32));
        let length=34;
        for(const [key,{data,encoding,decoded}] of chunks){
            const compress=encoding==='zstd';
            const value=compress?c.compress(data):data;
            if((length+=value.length)>sizeLimit)throw tooBig();
            row(key,encoding,value.length,compress?data.length:decoded,blake3(data));
            stored.push(value);
        }
        header.raw(head);header.raw(summary);header.byte(0);
        header.short(64);header.byte(0);header.short(1);header.short(2);
        ascii(header,'unstable',13);ascii(header,schema,32);
        header.short(attributes.size);header.short(chunks.size+1);
        header.fixed(props.finish().length);header.fixed(table.finish().length);
        header.raw(props.finish());header.raw(table.finish());
        const prefix=header.finish();
        if(length+prefix.length>sizeLimit)throw tooBig();
        const file=new Writer(length+prefix.length);
        file.raw(prefix);file.raw(blake3(prefix));file.short(0);
        for(const item of stored)file.raw(item);
        return file.finish();
    }
    return {images,add,finish};
}
export type Container=ReturnType<typeof openContainer>;
