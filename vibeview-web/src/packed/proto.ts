// Small adapter for the field types in the upstream mixel proto3 schemas.
// Submessages are decoded on demand. Keeping the original slices also allows
// default-animation hashes to be checked without reserializing a clip.
import {Reader,Writer} from './binary.ts';

const decode=new TextDecoder('utf8',{fatal:true,ignoreBOM:true});
type FieldValue=Uint8Array|number;
const empty=new Uint8Array(0);
const bad=()=>Error('MXC 数据字段无效或超过限制');
export class Message{
    private fields=new Map<number,FieldValue[]>();
    raw:Uint8Array;
    constructor(data:Uint8Array=empty){
        this.raw=data;
        const r=new Reader(data);
        let total=0;
        while(r.cursor<data.length){
            const tag=r.uint(),key=tag>>>3;
            if(!key||++total>250000)throw bad();
            let value:FieldValue;
            switch(tag&7){
                case 0:
                    {
                        const raw=r.long();
                        // Negative protobuf int32 (effect parameters) uses ten-byte
                        // sign extension. Keep rejecting arbitrary oversized integers.
                        value=Number(raw>=0xffffffff80000000n?BigInt.asIntN(32,raw):raw);
                    }
                    if(!Number.isSafeInteger(value))throw bad();
                    break;
                case 1:r.take(8);continue;
                case 2:value=r.bytes();break;
                case 5:value=r.float();break;
                default:throw bad();
            }
            const row=this.fields.get(key);
            if(row)row.push(value);
            else this.fields.set(key,[value]);
        }
    }
    has(k:number){return this.fields.has(k)}
    num(k:number,fallback=0){
        const value=this.fields.get(k)?.at(-1)??fallback;
        if(typeof value!=='number')throw bad();
        return value;
    }
    bytes(k:number){
        const data=this.fields.get(k)?.at(-1)??empty;
        if(typeof data==='number')throw bad();
        return data;
    }
    text(k:number,fallback=''){return this.has(k)?decode.decode(this.bytes(k)):fallback}
    msg(k:number){return new Message(this.bytes(k))}
    all(k:number):Uint8Array[]{
        const row=this.fields.get(k)??[];
        if(row.some(v=>typeof v==='number'))throw bad();
        return row as Uint8Array[];
    }
    strings(k:number){return this.all(k).map(v=>decode.decode(v))}
    many(k:number){return this.all(k).map(v=>new Message(v))}
    entries(k:number):[string,Message][]{
        return this.many(k).map(row=>[row.text(1),row.msg(2)]);
    }
    numbers(k:number,float=false){
        const out:number[]=[];
        for(const field of this.fields.get(k)??[]){
            if(typeof field==='number')out.push(field);
            else {
                const r=new Reader(field);
                while(r.cursor<field.length){
                    if(out.length>=1000000)throw bad();
                    out.push(float?r.float():r.uint());
                }
            }
        }
        return out;
    }
}

export class Proto{
    private w=new Writer();
    finish(){return this.w.finish()}
    num(k:number,value:number,required=false){
        if(value||required){
            this.w.uint(k*8);
            if(value>0xffffffff)this.w.long(BigInt(value));
            else this.w.uint(value);
        }
        return this;
    }
    int32(k:number,n:number){
        this.w.uint(k*8);
        this.w.long(BigInt.asUintN(64,BigInt(n)));
        return this;
    }
    float(k:number,n:number,required=false){
        if(n!==0||required){this.w.uint(k*8+5);this.w.float(n)}
        return this;
    }
    text(k:number,s:string,required=false){
        if(s||required){this.w.uint(k*8+2);this.w.string(s)}
        return this;
    }
    add(k:number,value:Uint8Array|Proto){
        this.w.uint(k*8+2);
        this.w.bytes(value instanceof Proto?value.finish():value);
        return this;
    }
    pair(k:number,name:string,value:Uint8Array|Proto){
        return this.add(k,new Proto().text(1,name,true).add(2,value));
    }
    strings(k:number,entries:[string,string][],map=false){
        for(const [key,value] of entries)this.add(k,new Proto().text(1,key,map).text(2,value,map));
        return this;
    }
    numbers(k:number,ns:number[]){
        if(ns.length){
            const w=new Writer();
            for(const n of ns)w.uint(n);
            this.add(k,w.finish());
        }
        return this;
    }
    floats(k:number,ns:number[]){
        if(ns.length){
            const w=new Writer();
            for(const n of ns)w.float(n);
            this.add(k,w.finish());
        }
        return this;
    }
}
