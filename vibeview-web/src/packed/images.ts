import {zlibSync} from 'fflate';
import type {V3Image} from './v3Records.ts';

export const imageFormats=['','RGBA','PNG','JPEG','WEBP','AVIF'];
const asString=(data:Uint8Array,i:number,n:number)=>String.fromCharCode(...data.subarray(i,i+n));

export function base64(bytes:Uint8Array){
    let text='';
    // Chunk on a multiple of three to keep padding at the end only.
    for(let i=0;i<bytes.length;i+=24576)text+=btoa(String.fromCharCode(...bytes.subarray(i,i+24576)));
    return text;
}

export function unbase64(s:string){
    const raw=atob(s),data=new Uint8Array(raw.length);
    for(let i=0;i<raw.length;i++)data[i]=raw.charCodeAt(i);
    return data;
}

const pngHeader=Uint8Array.of(137,80,78,71,13,10,26,10);
function dimensions(bytes:Uint8Array){
    const view=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
    if(bytes.length>=33&&pngHeader.every((b,i)=>bytes[i]===b)&&asString(bytes,12,4)==='IHDR'){
        for(let i=8;i+12<=bytes.length;i+=12+view.getUint32(i)){
            const type=asString(bytes,i+4,4);
            if(type==='acTL')throw Error('不支持动态 PNG 贴图');
            if(type==='IDAT')return [2,view.getUint32(16),view.getUint32(20)];
        }
    }else if(bytes[0]===255&&bytes[1]===216){
        for(let i=2;i+9<=bytes.length&&bytes[i]===255;){
            const code=bytes[i+1];
            if(code===255){i++;continue}
            if(code===218||code===217)break;
            if(code>=192 && code<208 && code!==196 && code!==200 && code!==204)
                return [3,view.getUint16(i+7),view.getUint16(i+5)];
            i+=2+view.getUint16(i+2);
        }
    }else if(bytes.length>=25 && asString(bytes,0,4)==='RIFF' && asString(bytes,8,4)==='WEBP'){
        switch(asString(bytes,12,4)){
            case 'VP8 ':if(bytes.length>=30)return [4,view.getUint16(26,true)&16383,view.getUint16(28,true)&16383];break;
            case 'VP8L':{
                const packed=view.getUint32(21,true);
                return [4,(packed&16383)+1,((packed>>>14)&16383)+1];
            }
            case 'VP8X':
                if(bytes[20]&2)throw Error('不支持动态 WebP 贴图');
                if(bytes.length>=30)return [4,1+view.getUint16(24,true)+bytes[26]*65536,1+view.getUint16(27,true)+bytes[29]*65536];
        }
    }else if(asString(bytes,4,4)==='ftyp' && asString(bytes,8,4)==='avif'){
        // ispe inside meta/iprp/ipco is the spatial extent of the still image.
        function extent(start:number,end:number,depth:number):number[]|undefined{
            for(let i=start;i+8<=end;){
                const size=view.getUint32(i),tag=asString(bytes,i+4,4);
                if(size<8||size>end-i)return;
                if(tag==='ispe'&&size>=20)return [5,view.getUint32(i+12),view.getUint32(i+16)];
                if(depth<4 && ['meta','iprp','ipco'].includes(tag)){
                    const value=extent(i+(tag==='meta'?12:8),i+size,depth+1);
                    if(value)return value;
                }
                i+=size;
            }
        }
        const size=extent(0,bytes.length,0);
        if(size)return size;
    }
    throw Error('图片不完整或编码不受支持，需要静态 PNG、JPEG、WebP 或 AVIF');
}

export function textureDimensions(width:number,height:number){
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1||width>16384||height>16384||
        width*height>16_777_216)throw new RangeError('贴图单边需为 1 至 16384 像素，单张面积最多 16777216 像素');
}
export function imageInfo(bytes:Uint8Array):V3Image{
    const [encoding,width,height]=dimensions(bytes);
    textureDimensions(width,height);
    return {bytes,width,height,encoding,frames:1};
}

const crcTable=Uint32Array.from({length:256},(_,i)=>{
    for(let j=0;j<8;j++)i=(i>>>1)^(i&1?0xedb88320:0);
    return i;
});

// Pre-v23 textures are tightly packed RGBA8. Encode in a worker without
// a canvas so alpha, including the RGB of transparent pixels, is preserved.
export function png(width:number,height:number,rgba:Uint8Array){
    textureDimensions(width,height);
    if(rgba.length!==width*height*4)throw Error('RGBA 像素数与贴图尺寸不符');
    const pitch=width*4,lines=new Uint8Array(height*(pitch+1));
    for(let row=0;row<height;row++)lines.set(rgba.subarray(row*pitch,(row+1)*pitch),row*(pitch+1)+1);
    const header=new Uint8Array(13),info=new DataView(header.buffer);
    info.setUint32(0,width);info.setUint32(4,height);
    header.set([8,6],8);
    const data=zlibSync(lines,{level:2});
    const out=new Uint8Array(data.length+57),view=new DataView(out.buffer);
    out.set(pngHeader);
    let next=8;
    function block(name:string,bytes:Uint8Array){
        view.setUint32(next,bytes.length);
        out.set(new TextEncoder().encode(name),next+4);
        out.set(bytes,next+8);
        let crc=0xffffffff;
        for(let i=next+4;i<next+8+bytes.length;i++)crc=crcTable[(crc^out[i])&255]^(crc>>>8);
        view.setUint32(next+8+bytes.length,~crc);
        next+=12+bytes.length;
    }
    block('IHDR',header);block('IDAT',data);block('IEND',new Uint8Array());
    return out;
}

export function imageUrl({width,height,encoding,bytes,frames}:V3Image){
    if(frames!==1)throw Error('模型贴图必须是静态图片');
    if(encoding===1)return 'data:image/png;base64,'+base64(png(width,height,bytes));
    const info=imageInfo(bytes);
    if(info.width!==width||info.height!==height||info.encoding!==encoding)throw Error('贴图尺寸或编码与描述不符');
    return 'data:image/'+imageFormats[encoding].toLowerCase()+';base64,'+base64(bytes);
}
