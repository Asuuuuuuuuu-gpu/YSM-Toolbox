import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import type {RecordingResult} from './recordEncoder';

export function RecordingPlayback({result}:{result:RecordingResult}){
    const video=result.extension==='webm'||result.extension==='mp4';
    const [loop,setLoop]=useState(true);
    const [playing,play]=useState(false);
    const [index,seek]=useState(0);
    const [error,setError]=useState('');
    const image=useRef<HTMLImageElement>(null);
    const movie=useRef<HTMLVideoElement>(null);
    useEffect(()=>{
        if(!video)return;
        const url=URL.createObjectURL(result.file);
        movie.current!.src=url;
        return ()=>URL.revokeObjectURL(url);
    },[video,result]);
    useEffect(()=>{
        if(video)return;
        let closed=false,url='',timer=0;
        const started=performance.now();
        void result.preview(index).then(async file=>{
            if(closed||!image.current)return;
            image.current.src=url=URL.createObjectURL(file);
            await image.current.decode();
            if(!playing||closed)return;
            const delay=(result.times[index+1]??result.duration)-result.times[index];
            timer=window.setTimeout(()=>{
                if(index+1<result.frames)seek(index+1);
                else if(loop)seek(0);
                else play(false);
            },Math.max(0,1000*delay-(performance.now()-started)));
        }).catch(()=>{if(!closed){play(false);setError('无法预览这一帧，仍可保存文件')}});
        return ()=>{closed=true;clearTimeout(timer);if(url)URL.revokeObjectURL(url)};
    },[result,index,loop,playing,video]);
    return <>
        <div className="capture-result">{video?
            <video ref={movie} aria-label="录制预览" playsInline controls loop={loop}
                onError={()=>setError('当前设备无法回放视频，仍可保存文件')}/>:
            <img alt="录制预览" ref={image}/>}</div>
        {error&&<p role="alert">{error}</p>}
        <div className="replay-controls">
            {!video&&<>
                <button aria-label={playing?'暂停回放':'播放回放'} disabled={result.frames===1} onClick={()=>{
                    if(!playing&&index===result.frames-1)seek(0);
                    play(!playing);
                }}><Icon name={playing?'pause':'play'}/></button>
                <input type="range" min={0} max={result.frames-1} aria-label="回放进度" value={index} disabled={result.frames===1}
                    onChange={e=>{play(false);seek(+e.target.value)}}/>
                <output>{index+1} / {result.frames}</output>
            </>}
            <label><input type="checkbox" checked={loop} onChange={e=>setLoop(e.target.checked)}/>循环回放</label>
        </div>
    </>;
}
