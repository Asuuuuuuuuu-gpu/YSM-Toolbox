import init,{type Codec} from '../../../formats/build/codec.mjs';
import {maxBytes,MiB} from '../archive.ts';

export type Bytes=Uint8Array<ArrayBuffer>;
const memoryError=()=>Error('当前设备没有足够内存处理模型，请关闭其他标签或缩小文件。');
let loading:Promise<Codec>|undefined;

export async function codec(){
    const wasm=await (loading??=init());
    function allocate(n:number){
        const ptr=wasm._malloc(Math.max(n,1));
        if(!ptr)throw memoryError();
        return ptr;
    }
    function transform(data:Uint8Array,mode:'read'|'write'|'compress'|'decompress',limit=maxBytes):Bytes{
        const inputSize=data.byteLength;
        if(inputSize>((mode==='read'||mode==='write')?66*MiB:maxBytes))throw Error('模型文件超出格式大小限制');
        const ptr=allocate(inputSize);
        let out=0;
        try{
            wasm.HEAPU8.set(data,ptr);
            let start=ptr,n=inputSize;
            if(mode==='read'||mode==='write'){
                const offset=wasm._envelope(ptr,n,+(mode==='write'));
                if(offset===-3)throw Error('YSM v3 文件校验失败，请检查文件是否完整');
                if(offset<0)throw Error('YSM v3 容器头或压缩数据无效');
                if(mode==='write')return wasm.HEAPU8.slice(ptr,ptr+n);
                start+=offset;
                n-=offset+64;
            }
            const compress=mode==='compress';
            const bound=compress?wasm._deflateBound(n):wasm._frameSize(start,n);
            if(bound===-1)throw Error('Zstandard 数据帧无效');
            if(bound<0 || (!compress && bound>limit))throw Error('模型解压后超过允许大小');
            out=allocate(bound);
            const length=(compress?wasm._deflateFrame:wasm._inflateFrame)(start,n,out,bound);
            if(length<0 || length>bound)throw Error('Zstandard 数据帧读取或压缩失败');
            return wasm.HEAPU8.slice(out,out+length);
        }finally{
            if(out)wasm._free(out);
            wasm._free(ptr);
        }
    }
    return {
        read:(data:Uint8Array)=>transform(data,'read'),
        decompress:(data:Uint8Array,limit:number)=>transform(data,'decompress',limit),
        compress:(data:Uint8Array)=>transform(data,'compress'),
        write(payload:Uint8Array,summary:string){
            const prefix=new TextEncoder().encode('\ufeffYSGP\r\n'+summary.replace(/\r\n?|\n/g,'\r\n'));
            if(prefix.length>16*MiB || prefix.includes(0))throw Error('YSM v3 摘要无效或超过 16 MiB');
            const frame=transform(payload,'compress');
            const size=prefix.length+5+2+32+frame.length+64;
            if(size>66*MiB)throw Error('YSM v3 压缩后超过 66 MiB，请精简源模型或切换格式');
            const bytes=new Uint8Array(size);
            bytes.set(prefix);
            bytes[prefix.length+1]=3;
            bytes[prefix.length+5]=32;
            crypto.getRandomValues(bytes.subarray(prefix.length+7,prefix.length+39));
            bytes.set(frame,prefix.length+39);
            crypto.getRandomValues(bytes.subarray(-64,-8));
            return transform(bytes,'write');
        },
    };
}
export type PackedCodec=Awaited<ReturnType<typeof codec>>;
