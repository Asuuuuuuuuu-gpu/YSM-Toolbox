/// <reference types="vite/client" />
import {useEffect} from 'react';
import {Icon,ToolboxMark} from './icons';
import {startShortcut} from './shortcuts';
import {ariaKey,hint} from './bindings';
import {usePreferences} from './usePreferences';
import {Backdrop} from './Backdrop';
import {Portraits} from './Portraits';
import {desktopLink,edition,hasModelService} from './platform';

declare const __TOOLBOX_VERSION__:string;

type HomeProps={
    active:boolean;
    revision:number;
    folder:()=>void;
    file:()=>void;
    recent:string[];
    reopen:(path:string)=>void;
    forget:(path:string)=>void;
};

function Entry({type,open}:{type:'folder'|'cube';open:()=>void}){
    const folder=type==='folder';
    const title=folder?'选择文件夹':edition?'打开模型':'选择模型';
    const shortcut=usePreferences().settings.bindings[folder?'folder':'file'];
    return <button type="button" className={'entry entry-'+type} onClick={open}
        aria-label={title} aria-keyshortcuts={ariaKey(shortcut)} title={hint(title,shortcut)}>
        <Icon name={type}/>
        <span><b>{title}</b><small>{folder?'浏览目录中的全部模型':edition?'YSM、MXC、ZIP 或 7Z':'在独立标签页中打开'}</small></span>
        <Icon name="open"/>
    </button>;
}

export function Home({folder,file,recent,reopen,forget,active,revision}:HomeProps){
    const {bindings}=usePreferences().settings;
    useEffect(()=>{
        if(!active)return;
        function open(event:KeyboardEvent){
            const action=startShortcut(event,bindings);
            if(!action || document.querySelector('dialog[open]'))return;
            if(event.target instanceof HTMLElement &&
                (event.target.isContentEditable || event.target.closest('input,textarea,select')))return;
            event.preventDefault();
            if(!event.repeat)(action==='folder'?folder:file)();
        }
        window.addEventListener('keydown',open);
        return ()=>window.removeEventListener('keydown',open);
    },[active,folder,file,bindings]);

    return <section className="start">
        <div className="start-body">
            {active&&<Backdrop/>}
            {hasModelService&&<Portraits active={active} revision={revision}/>}
            <div className="intro">
                <h1 aria-label="YSM工具箱"><ToolboxMark/><span>YSM</span> 工具箱</h1>
                <div className="entry-row">
                    <Entry type="folder" open={folder}/>
                    <Entry type="cube" open={file}/>
                </div>
                {edition?<p className="lite-note">{desktopLink?<a href={desktopLink}>查看桌面版</a>:'文件仅在本机处理'}</p>:
                    <p className="drop-hint"><Icon name="upload"/>或将文件夹或模型拖入窗口</p>}
                {recent.length>0&&<div className="recent-folders">
                    <h2><Icon name="history"/>最近的目录</h2>
                    <div className="recent-list">
                        {recent.map(path=><div key={path}>
                            <button onClick={()=>reopen(path)} title={path}>
                                <Icon name="folder"/><span>{path.split(/[\\/]/).at(-1)||path}</span><em>{path}</em>
                            </button>
                            <button onClick={()=>forget(path)} title="从记录移除" aria-label={'从记录移除 '+path}><Icon name="close"/></button>
                        </div>)}
                    </div>
                </div>}
            </div>
            <small className="start-version">{edition&&edition+' · '}v{__TOOLBOX_VERSION__}{import.meta.env.VITE_BUILD_SUFFIX}</small>
        </div>
    </section>;
}
