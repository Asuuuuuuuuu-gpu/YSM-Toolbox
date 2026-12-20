import {useEffect, useRef, useState} from 'react';
import {Icon} from './icons';

const interval=7000;
const motion='(prefers-reduced-motion: reduce)';
const path=(name:string)=>'/portraits/'+encodeURIComponent(name);
const sequence=(n:number)=>String(n).padStart(2,'0');

export function PortraitGuide({refresh}:{refresh:()=>void}){
    const dialog=useRef<HTMLDialogElement>(null);
    return <>
        <button className="art-guide" type="button" aria-label="首页立绘" title="首页立绘" aria-haspopup="dialog"
            onClick={()=>dialog.current?.showModal()}><Icon name="image"/><span className="rail-caption">首页立绘</span></button>
        <dialog className="art-help" aria-labelledby="art-title" ref={dialog}>
            <form method="dialog">
                <h2 id="art-title">首页立绘</h2>
                <button aria-label="关闭说明" className="art-close"><Icon name="close"/></button>
                <p>打开工具箱安装目录，将立绘放到这个文件夹中。</p>
                <code>web\portraits</code>
                <p>支持 PNG、WebP 和 JPG。透明背景的竖图效果最佳。文件名以 01、02、03 开头即可指定顺序。</p>
                <p>一张图会静态展示，多张图每 7 秒切换一次。开启系统的减少动态效果选项后，可手动开始轮播。</p>
                <button className="art-reload" onClick={refresh}><Icon name="refresh"/>重新读取立绘</button>
            </form>
        </dialog>
    </>;
}

export function Portraits({active,revision}:{active:boolean;revision:number}){
    const [names,setNames]=useState<string[]>([]);
    const [requested,setRequested]=useState('');
    const [shown,setShown]=useState('');
    const [leaving,setLeaving]=useState('');
    const [visible,setVisible]=useState(!document.hidden);
    const [playing,setPlaying]=useState(()=>!matchMedia(motion).matches);
    const [loading,setLoading]=useState(true);
    const [version,setVersion]=useState(0);
    const index=names.indexOf(shown);
    const count=names.length;
    const current=names.includes(requested)?requested:names[0];
    useEffect(()=>{
        const media=matchMedia(motion);
        const visibility=()=>setVisible(!document.hidden);
        const preference=()=>setPlaying(!media.matches);
        document.addEventListener('visibilitychange',visibility);
        media.addEventListener('change',preference);
        return ()=>{
            document.removeEventListener('visibilitychange',visibility);
            media.removeEventListener('change',preference);
        };
    },[]);
    useEffect(()=>{
        if(!active)return;
        const controller=new AbortController();
        const {signal}=controller;
        setLoading(true);
        // Re-read when returning home, without forgetting the last visible image.
        fetch('/portraits/index.json',{cache:'no-store',signal})
            .then(r=>r.ok?r.json():[])
            .then((list:unknown)=>{
                if(signal.aborted)return;
                const files=Array.isArray(list)?list.filter((s):s is string=>
                    typeof s==='string' && /^[^\\/:]+\.(png|webp|jpe?g)$/i.test(s)):[];
                // Only refresh image URLs after discovery, never for files that just disappeared.
                setNames([...new Set(files)]);
                setVersion(revision);
                setLeaving('');
                setShown(old=>files.includes(old)?old:'');
            })
            .catch(()=>{if(!signal.aborted){setNames([]);setShown('')}})
            .finally(()=>{if(!signal.aborted)setLoading(false)});
        return ()=>controller.abort();
    },[active,revision]);
    useEffect(()=>{
        if(!active || !visible || !playing || loading || count<2 || index<0 || current!==shown)return;
        const timeout=setTimeout(()=>setRequested(names[(index+1)%count]),interval);
        return ()=>clearTimeout(timeout);
    },[active,visible,playing,loading,names,count,index,current,shown]);
    useEffect(()=>{
        if(!leaving)return;
        const timeout=setTimeout(()=>setLeaving(''),550);
        return ()=>clearTimeout(timeout);
    },[leaving]);
    // A quick reversal may go back to an already decoded outgoing frame.
    useEffect(()=>{
        if(leaving && current===leaving){
            setLeaving(shown);
            setShown(leaving);
        }
    },[current,leaving,shown]);
    function shift(n:number){
        setRequested(names[(names.indexOf(current)+count+n)%count]);
    }
    // Keep the previous frame underneath until the next image has decoded.
    // Skip unreadable files without leaving a broken-image icon or a retry loop.
    const frames=[...new Set([leaving,shown,current].filter(Boolean))];
    return <div className="art-stage" data-ready={!loading} data-art={!!shown}>
        <div className="art-frames" aria-hidden="true">
            {frames.map(file=><img key={version+':'+file} className={file===shown?'displayed':''}
                alt="" draggable="false" src={path(file)+'?v='+version}
                onLoad={()=>{
                    if(file===current && shown!==file){
                        setLeaving(shown);
                        setShown(file);
                    }
                }}
                onError={()=>{
                    if(file===current)setRequested(count>1?names[(names.indexOf(file)+1)%count]:'');
                    setNames(old=>old.filter(name=>name!==file));
                    setShown(old=>old===file?'':old);
                }}/>)}
        </div>
        {count>1&&index>=0&&<div className="art-controls" role="group" aria-label="立绘轮播">
            <button type="button" aria-label="上一张立绘" onClick={()=>shift(-1)}><Icon name="arrow"/></button>
            <span aria-label={'第 '+(index+1)+' 张，共 '+count+' 张'}><b>{sequence(index+1)}</b> / {sequence(count)}</span>
            <button type="button" aria-label="下一张立绘" onClick={()=>shift(1)}><Icon name="arrow"/></button>
            <button type="button" aria-label={playing?'暂停轮播':'播放轮播'} onClick={()=>setPlaying(!playing)}>
                <Icon name={playing?'pause':'play'}/>
            </button>
        </div>}
    </div>;
}
