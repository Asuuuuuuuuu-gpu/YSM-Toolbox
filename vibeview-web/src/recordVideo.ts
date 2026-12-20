// A single silent video track. WebCodecs provides the compressed samples.
// Both containers use the accepted timestamps, including gaps in a live take.
export type VideoSample={time:number;key:boolean;data:Blob};
const u8=(...bytes:number[])=>new Uint8Array(bytes);
const u16=(n:number)=>u8(n>>>8,n);
const u32=(n:number)=>u8(n>>>24,n>>>16,n>>>8,n);
const pad=(count:number)=>new Uint8Array(count);
const bytes=(...parts:BlobPart[])=>new Blob(parts);

function mp4(samples:VideoSample[],width:number,height:number,end:number,avc:Uint8Array<ArrayBuffer>){
    const box=(tag:string,...parts:BlobPart[])=>{
        const data=bytes(...parts);
        return bytes(u32(8+data.size),tag,data);
    };
    const full=(tag:string,flags:number,...parts:BlobPart[])=>box(tag,u32(flags),...parts);
    const header=box('ftyp','isom',u32(512),'isomiso2avc1mp41');
    const matrix=bytes(u32(65536),pad(12),u32(65536),pad(12),u32(0x40000000));
    const timing=bytes(pad(8),u32(1000000),u32(end));
    const movie=full('mvhd',0,timing,u32(65536),u16(256),pad(10),matrix,pad(24),u32(2));
    const track=full('tkhd',7,pad(8),u32(1),pad(4),u32(end),pad(16),matrix,u32(width*65536),u32(height*65536));
    const media=full('mdhd',0,timing,u16(0x55c4),pad(2));
    const handler=full('hdlr',0,pad(4),'vide',pad(12),'Video\0');
    const info=full('vmhd',1,pad(8));
    const reference=box('dinf',full('dref',0,u32(1),full('url ',1)));
    const avc1=box('avc1',pad(6),u16(1),pad(16),u16(width),u16(height),u32(72*65536),u32(72*65536),
        pad(4),u16(1),pad(32),u16(24),u16(65535),box('avcC',avc));
    const n=samples.length,keys:number[]=[];
    const times=new DataView(new ArrayBuffer(n*8)),sizes=new DataView(new ArrayBuffer(n*4));
    samples.forEach(({key,time,data},i)=>{
        if(key)keys.push(i+1);
        times.setUint32(i*8,1);
        times.setUint32(i*8+4,(samples[i+1]?.time??end)-time);
        sizes.setUint32(i*4,data.size);
    });
    // The encoder uses baseline AVC in presentation order. There are no
    // composition offsets. The media payload is one contiguous chunk.
    const table=box('stbl',full('stsd',0,u32(1),avc1),full('stts',0,u32(n),times.buffer),
        full('stss',0,u32(keys.length),...keys.map(u32)),full('stsc',0,u32(1),u32(1),u32(n),u32(1)),
        full('stsz',0,u32(0),u32(n),sizes.buffer),full('stco',0,u32(1),u32(header.size+8)));
    const minf=box('minf',info,reference,table);
    const metadata=box('moov',movie,box('trak',track,box('mdia',media,handler,minf)));
    const payload=box('mdat',...samples.map(s=>s.data));
    return new Blob([header,payload,metadata],{type:'video/mp4'});
}

// EBML size VINT. A reserved all-ones payload means unknown length.
function size(n:number){
    if(n<127)return u8(128+n);
    if(n<16383)return u16(16384+n);
    if(n<0xfffffff)return u32(0x10000000+n);
    throw Error('WebM 文件过大');
}
function element(id:number,...parts:BlobPart[]){
    const tag=id>0xffffff?u32(id):id>0xffff?u32(id).slice(1):id>255?u16(id):u8(id);
    const data=bytes(...parts);
    return bytes(tag,size(data.size),data);
}
function webm(samples:VideoSample[],width:number,height:number,end:number){
    const e=element;
    const header=e(0x1a45dfa3,e(0x4286,u8(1)),e(0x42f7,u8(1)),e(0x42f2,u8(4)),e(0x42f3,u8(8)),
        e(0x4282,'webm'),e(0x4287,u8(4)),e(0x4285,u8(2)));
    const duration=new DataView(new ArrayBuffer(8));
    duration.setFloat64(0,end);
    const info=e(0x1549a966,e(0x2ad7b1,u16(1000)),e(0x4489,duration.buffer),e(0x4d80,'YSM-Tools'),e(0x5741,'YSM-Tools'));
    const tracks=e(0x1654ae6b,e(0xae,e(0xd7,u8(1)),e(0x73c5,u8(1)),e(0x83,u8(1)),
        e(0x86,'V_VP8'),e(0xe0,e(0xb0,u16(width)),e(0xba,u16(height)))));
    // One timestamp per cluster, so the 16-bit relative block offset can
    // never overflow after a long pause. Keyframe cues enable seeking.
    let offset=0;
    const points:{time:number;position:number}[]=[];
    const clusters=samples.map(({time,data,key},i)=>{
        if(key)points.push({time,position:offset});
        const block=e(0xa1,u8(129,0,0,0),data);
        const length=e(0x9b,u32((samples[i+1]?.time??end)-time));
        const reference=key?pad(0):e(0xfb,u32(samples[i-1].time-time));
        const cluster=e(0x1f43b675,e(0xe7,u32(time)),e(0xa0,block,length,reference));
        offset+=cluster.size;
        return cluster;
    });
    const cues=(base:number)=>e(0x1c53bb6b,...points.map(({time,position})=>
        e(0xbb,e(0xb3,u32(time)),e(0xb7,e(0xf7,u8(1)),e(0xf1,u32(base+position))))));
    const index=cues(info.size+tracks.size+cues(0).size);
    return new Blob([header,e(0x18538067,info,tracks,index,...clusters)],{type:'video/webm'});
}

export function videoConfig(mp4:boolean,width:number,height:number,fps:number):VideoEncoderConfig{
    const blocks=Math.ceil(width/16)*Math.ceil(height/16);
    const level=blocks<=8192 && blocks*fps<=245760?'28':blocks<=8704 && blocks*fps<=522240?'2a':'34';
    const bitrate=Math.round(Math.min(32e6,Math.max(250e3,width*height*fps*.14)));
    return {codec:mp4?'avc1.4200'+level:'vp8',width,height,framerate:fps,bitrate,
        latencyMode:'realtime',...(mp4?{avc:{format:'avc'}}:{})};
}

export function videoWriter(config:VideoEncoderConfig,signal:AbortSignal){
    const samples:VideoSample[]=[];
    const h264=!!config.avc;
    let problem:Error|undefined,avc:Uint8Array<ArrayBuffer>|undefined;
    const encoder=new VideoEncoder({
        error:e=>{problem=e},
        output(chunk,metadata){
            const description=metadata?.decoderConfig?.description;
            if(description && !avc)avc=ArrayBuffer.isView(description)
                ?new Uint8Array(description.buffer,description.byteOffset,description.byteLength).slice()
                :new Uint8Array(description).slice();
            const data=new Uint8Array(chunk.byteLength);
            chunk.copyTo(data);
            samples.push({time:chunk.timestamp,key:chunk.type==='key',data:new Blob([data])});
        }
    });
    try{encoder.configure(config)}catch(error){encoder.close();throw error}
    let lastKey=-Infinity;
    return {
        async write(canvas:HTMLCanvasElement,time:number){
            const timestamp=Math.round(time*1e6);
            const frame=new VideoFrame(canvas,{timestamp,alpha:'discard'});
            const count=samples.length;
            try{encoder.encode(frame,{keyFrame:timestamp-lastKey>=1e6})}finally{frame.close()}
            // Drain each accepted frame. The queue outside the encoder bounds
            // the uncompressed surfaces, even with a slow software codec.
            await encoder.flush();
            signal.throwIfAborted();
            if(problem)throw problem;
            const sample=samples[count];
            if(!sample || samples.length!==count+1 || sample.time!==timestamp || (!count&&!sample.key))
                throw Error('视频编码器未按时间顺序输出完整画面，请换用 PNG 序列');
            if(sample.key)lastKey=timestamp;
            return sample.data;
        },
        discardLast(){samples.pop()},
        finish(duration:number){
            const {width,height}=config;
            const end=Math.round(duration*1e6);
            if(h264 && !avc)throw Error('系统未提供 H.264 格式信息，请换用 WebM 或 PNG 序列');
            return h264?mp4(samples,width,height,end,avc!):webm(samples,width,height,end);
        },
        close(){
            if(encoder.state!=='closed')encoder.close();
            samples.length=0;
        }
    };
}
