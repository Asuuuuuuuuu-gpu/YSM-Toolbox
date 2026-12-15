import {maxBytes} from '../archive.ts';
import type {Bytes} from './codec.ts';

const encoder=new TextEncoder(),decoder=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true});
const invalid=(message:string)=>Error('模型二进制数据错误 · '+message);

export class Reader {
    view:DataView;
    cursor=0;
    private entries=0;

    constructor(data:Uint8Array){
        if(data.byteLength>maxBytes)throw invalid('数据超过 256 MiB');
        this.view=new DataView(data.buffer,data.byteOffset,data.byteLength);
    }

    take(n:number){
        const start=this.cursor;
        if(n<0||n>this.view.byteLength-start)throw invalid('数据不完整，偏移 '+start);
        this.cursor+=n;
        return start;
    }

    byte(){return this.view.getUint8(this.take(1))}
    short(){return this.view.getUint16(this.take(2),true)}
    fixed(){return this.view.getUint32(this.take(4),true)}
    float(){return this.view.getFloat32(this.take(4),true)}
    flag(){
        const n=this.byte();
        if(n>1)throw invalid('布尔字段无效，偏移 '+(this.cursor-1));
        return !!n;
    }
    uint(){
        let value=0;
        for(let bit=0;bit<=28;bit+=7){
            const b=this.byte();
            if(bit===28 && b>15)break;
            value|=(b&127)<<bit;
            if(b<128)return value>>>0;
        }
        throw invalid('整数溢出');
    }
    long(){
        let value=0n;
        for(let bit=0n;bit<=63n;bit+=7n){
            const b=this.byte();
            if(bit===63n && b>1)break;
            value|=BigInt(b&127)<<bit;
            if(b<128)return value;
        }
        throw invalid('时间戳溢出');
    }
    raw(n:number){
        const start=this.take(n);
        return new Uint8Array(this.view.buffer,this.view.byteOffset+start,n);
    }
    bytes(){return this.raw(this.uint())}
    string(){return decoder.decode(this.bytes())}
    count(){
        const n=this.uint();
        // Each element consumes at least one byte. Bound the number of JS objects too.
        this.entries+=n;
        if(n>this.view.byteLength-this.cursor || this.entries>3_000_000)throw invalid('列表长度无效或超过限制');
        return n;
    }
    end(){
        if(this.cursor!==this.view.byteLength)throw invalid('模型末尾多出 '+(this.view.byteLength-this.cursor)+' 字节');
    }
}

export class Writer {
    private data:Bytes;
    private view:DataView;
    private size=0;

    constructor(initial=128){
        this.data=new Uint8Array(initial);
        this.view=new DataView(this.data.buffer);
    }

    private reserve(n:number){
        const start=this.size,total=start+n;
        if(total>maxBytes)throw invalid('模型数据超过 256 MiB');
        if(total>this.data.length){
            const out=new Uint8Array(Math.min(maxBytes,Math.max(total,2*this.data.length)));
            out.set(this.data);
            this.data=out;
            this.view=new DataView(out.buffer);
        }
        this.size=total;
        return start;
    }
    fixed(n:number){const p=this.reserve(4);this.view.setUint32(p,n,true)}
    short(n:number){const p=this.reserve(2);this.view.setUint16(p,n,true)}
    float(n:number){const p=this.reserve(4);this.view.setFloat32(p,n,true)}
    byte(n:number){const p=this.reserve(1);this.data[p]=n}
    uint(n:number){
        if(!Number.isInteger(n)||n<0||n>0xffffffff)throw invalid('长度或编号无效');
        while(n>127){this.byte((n&127)|128);n>>>=7}
        this.byte(n);
    }
    long(n:bigint){
        if(n<0n||n>0xffffffffffffffffn)throw invalid('时间戳无效');
        while(n>127n){this.byte(Number(n&127n)|128);n>>=7n}
        this.byte(Number(n));
    }
    raw(b:Uint8Array){const p=this.reserve(b.length);this.data.set(b,p)}
    bytes(b:Uint8Array){this.uint(b.length);this.raw(b)}
    string(s:string){this.bytes(encoder.encode(s))}
    finish(){return this.data.subarray(0,this.size)}
}

// Keep the wire order in one place for reading and writing. Never use file-supplied
// keys as object properties. Repeated or integer-like keys must retain their order.
export type Field<T>={read:(r:Reader)=>T;write:(w:Writer,t:T)=>void};
export type Parsed<F>=F extends Field<infer T>?T:never;
export const str:Field<string>={read:r=>r.string(),write:(w,v)=>w.string(v)};
export const bytes:Field<Uint8Array>={read:r=>r.bytes(),write:(w,v)=>w.bytes(v)};
export const flag:Field<boolean>={read:r=>r.flag(),write:(w,v)=>w.byte(+v)};
export const uint:Field<number>={read:r=>r.uint(),write:(w,v)=>w.uint(v)};
export const long:Field<bigint>={read:r=>r.long(),write:(w,v)=>w.long(v)};
export const float:Field<number>={read:r=>r.float(),write:(w,v)=>w.float(v)};

export function struct<S extends Record<string,Field<any>>>(schema:S):Field<{[P in keyof S]:Parsed<S[P]>}>{
    const keys=Object.keys(schema) as (keyof S)[];
    return {
        read(r){
            const result={} as {[P in keyof S]:Parsed<S[P]>};
            for(const k of keys)result[k]=schema[k].read(r);
            return result;
        },
        write(w,t){for(const k of keys)schema[k].write(w,t[k])},
    };
}
export function list<T>(entry:Field<T>,size?:number):Field<T[]>{
    return {
        read(r){
            const n=size??r.count(),items:T[]=[];
            for(let i=0;i<n;i++)items.push(entry.read(r));
            return items;
        },
        write(w,items){
            if(size===undefined)w.uint(items.length);
            else if(items.length!==size)throw invalid('向量维度无效');
            for(const item of items)entry.write(w,item);
        },
    };
}
export function pairs<K,V>(key:Field<K>,value:Field<V>):Field<[K,V][]>{
    return list<[K,V]>({
        read:r=>[key.read(r),value.read(r)],
        write(w,[k,v]){key.write(w,k);value.write(w,v)},
    });
}
export function optional<T>(field:Field<T>):Field<T|undefined>{
    return {
        read:r=>r.flag()?field.read(r):undefined,
        write(w,value){w.byte(+(value!==undefined));if(value!==undefined)field.write(w,value)},
    };
}
export function when<T>(enabled:boolean,field:Field<T>,fallback:T):Field<T>{
    return enabled?field:{read:()=>fallback,write:()=>{}};
}
