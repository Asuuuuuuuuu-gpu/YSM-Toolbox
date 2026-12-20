import {gifWriter,pngArchive,pngFrame,timedGif} from './recordImages.ts';
import {videoConfig,videoWriter} from './recordVideo.ts';

export type RecordingFormat='gif'|'png'|'webm'|'mp4';
export interface EncoderOptions {
    format:RecordingFormat;width:number;height:number;fps:number;transparent:boolean;loop:boolean;
}
export interface RecordingResult {
    file:Blob;extension:string;frames:number;duration:number;dropped:number;times:number[];
    preview:(index:number)=>Promise<Blob>;
    dispose:()=>void;
}
export interface RecordingEncoder {
    readonly frames:number;readonly encoded:number;readonly duration:number;
    readonly dropped:number;readonly full:boolean;readonly error?:Error;
    write:(canvas:HTMLCanvasElement,time:number)=>Promise<void>;
    offer:(draw:()=>HTMLCanvasElement,time:number)=>boolean;
    finish:(seconds:number)=>Promise<RecordingResult>;
}
const MiB=1024*1024;
const lowMemory=()=>((globalThis.navigator as Navigator & {deviceMemory?:number})?.deviceMemory??8)<=4;
export function recordingLimits({format,fps}:EncoderOptions){
    const gif=format==='gif';
    const seconds=gif?60:180;
    const bytes=(gif?96:192)*MiB/(lowMemory()?2:1);
    return {seconds,bytes,frames:seconds*fps};
}
export async function recordingSupport({format,width,height,fps,transparent}:EncoderOptions):Promise<string|undefined>{
    if(![width,height,fps].every(n=>Number.isSafeInteger(n)&&n>0) || fps>60)return '请检查分辨率和帧率';
    const pixels=lowMemory()?4*MiB:8*MiB;
    if(width>4096||height>4096||width*height>pixels)return '录制画幅过大，请选择较小的输出尺寸';
    if(format==='gif'||format==='png')return;
    if(transparent)return '视频输出不保留透明度，请选择纯色背景或改用 PNG 序列';
    if(width%2||height%2)return '视频宽高须为偶数，请调整输出尺寸';
    const avc=format==='mp4';
    const message='当前设备不支持此尺寸或帧率的 '+(avc?'MP4（H.264）':'WebM（VP8）')+'，可调整画质或改用 PNG 序列';
    if(typeof VideoEncoder==='undefined'||typeof VideoFrame==='undefined')return message;
    try{
        const config=videoConfig(avc,width,height,fps);
        if(!(await VideoEncoder.isConfigSupported(config)).supported)return message;
        const mime=avc?'video/mp4; codecs="'+config.codec+'"':'video/webm; codecs="vp8"';
        if(!document.createElement('video').canPlayType(mime))return message;
    }catch{return message}
}

export async function createRecordingEncoder(options:EncoderOptions,signal:AbortSignal):Promise<RecordingEncoder>{
    signal.throwIfAborted();
    const reason=await recordingSupport(options);
    signal.throwIfAborted();
    if(reason)throw Error(reason);
    const {width,height,fps,format,transparent,loop}=options;
    const limit=recordingLimits(options);
    const raw=width*height*4;
    const capacity=lowMemory() || raw>16*MiB?1:2;
    const gif=format==='gif'?await gifWriter(transparent,loop,signal):undefined;
    if(signal.aborted){gif?.close();signal.throwIfAborted()}
    const zip=format==='png'?pngArchive():undefined;
    const video=gif||zip?undefined:videoWriter(videoConfig(format==='mp4',width,height,fps),signal);
    const images:Blob[]=[],times:number[]=[];
    const pending=new Set<HTMLCanvasElement>();
    let tail=Promise.resolve();
    let dropped=0,accepted=0,bytes=0,latest=0;
    let closed=false,finishing=false,saturated=false,error:Error|undefined;
    function release(){
        if(closed)return;
        closed=true;
        signal.removeEventListener('abort',cancel);
        for(const canvas of pending)canvas.width=0;
        pending.clear();
        video?.close();gif?.close();zip?.close();
    }
    function cancel(){
        release();
        images.length=0;
    }
    signal.addEventListener('abort',cancel,{once:true});
    function fail(cause:unknown){
        error??=cause instanceof Error?cause:Error(String(cause));
        cancel();
    }
    function check(){
        signal.throwIfAborted();
        if(error)throw error;
        if(closed)throw Error('录制已结束');
    }
    function full(){
        return saturated||accepted>=limit.frames||latest>=limit.seconds;
    }
    async function encode(canvas:HTMLCanvasElement,time:number){
        try{
            check();
            if(saturated){dropped++;return}
            if(canvas.width!==width||canvas.height!==height)throw Error('录制尺寸发生变化，请重新取景');
            const blob=video?await video.write(canvas,time):gif?await gif.write(canvas,!times.length):await pngFrame(canvas);
            check();
            // Reserve space for ZIP records, video sample tables and final
            // timestamps. Never throw away a completed take at the byte cap.
            const overhead=4096+(times.length+1)*256;
            if(bytes+blob.size+overhead>limit.bytes){
                video?.discardLast();
                if(!times.length)throw Error('单帧超出录制上限，请降低分辨率');
                saturated=true;dropped++;return;
            }
            if(zip)await zip.append(blob,times.length,signal);
            check();
            bytes+=blob.size;
            times.push(time);
            if(!video)images.push(blob);
        }catch(e){fail(e)}
        finally{pending.delete(canvas);canvas.width=0}
    }
    function accept(draw:()=>HTMLCanvasElement,time:number){
        check();
        if(finishing)throw Error('录制正在结束');
        if(!Number.isFinite(time)||time<0)throw Error('录制时间无效');
        if(time>=limit.seconds){saturated=true;return false}
        if(full()||pending.size>=capacity||accepted && Math.round(time*1e6)<=Math.round(latest*1e6)){
            dropped++;return false;
        }
        const canvas=draw();
        latest=accepted?time:0;
        accepted++;
        const stamp=latest;
        pending.add(canvas);
        tail=tail.then(()=>encode(canvas,stamp));
        return true;
    }
    return {
        get frames(){return accepted},
        get encoded(){return times.length},
        get dropped(){return dropped},
        get duration(){return accepted?Math.min(limit.seconds,latest+1/fps):0},
        get full(){return full()},
        get error(){return error},
        async write(canvas,time){
            // Offline sampling waits for compression before advancing the clock.
            let accepted=false;
            try{
                await tail;
                accepted=accept(()=>canvas,time);
                if(!accepted && !full())throw Error('请按递增时间写入单动画画面');
                await tail;
                check();
            }finally{if(!accepted)canvas.width=0}
        },
        offer(draw,time){
            // Live capture tests the queue before readback, then copies the
            // current completed frame synchronously. No delayed re-render.
            try{return accept(draw,time)}catch(e){fail(e);return false}
        },
        async finish(seconds){
            check();
            if(finishing)throw Error('录制正在结束');
            finishing=true;
            try{
                await tail;
                check();
                const frames=times.length;
                if(!frames)throw Error('尚未录到画面');
                const last=times[frames-1];
                const duration=Math.min(limit.seconds,Number.isFinite(seconds)&&seconds>last+1e-6?seconds:last+1/fps);
                const animation=gif?await timedGif(images,times,duration,loop):undefined;
                check();
                const file=video?video.finish(duration):zip?zip.finish(times,duration,fps,dropped):animation!.file;
                if(file.size>limit.bytes)throw Error('文件过大，请降低分辨率或缩短录制');
                return {
                    file,extension:zip?'zip':format,frames,duration,dropped,times,
                    async preview(index){
                        if(video)throw Error('视频请使用播放器预览');
                        if(!Number.isInteger(index)||!images[index])throw Error('该帧已不可用');
                        return animation?animation.preview(index):images[index];
                    },
                    dispose(){images.length=0}
                };
            }catch(e){cancel();throw e}
            finally{release()}
        }
    };
}
