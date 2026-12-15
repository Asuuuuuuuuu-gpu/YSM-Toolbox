import {useEffect} from 'react';
import {version} from '../package.json';
import {Icon,ToolboxMark} from './icons';
import {startShortcut} from './shortcuts';
import {Backdrop} from './Backdrop';
import {Portraits} from './Portraits';
import {canPickFolder,desktopLink,edition,hasModelService} from './platform';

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
    const shortcut=folder?'Control+Shift+O':'Control+O';
    return <button type="button" className={'entry entry-'+(canPickFolder?type:'folder')} onClick={open}
        aria-label={title} aria-keyshortcuts={shortcut} title={title+' · '+shortcut.replace('Control','Ctrl')}>
        <Icon name={type}/>
        <span><b>{title}</b><small>{folder?'浏览目录中的全部模型':edition?'YSM v1 / v2 或源模型 ZIP':'在独立标签页中打开'}</small></span>
        <Icon name="open"/>
    </button>;
}

export function Home({folder,file,recent,reopen,forget,active,revision}:HomeProps){
    useEffect(()=>{
        if(!active)return;
        function open(event:KeyboardEvent){
            const action=startShortcut(event);
            if(!action || document.querySelector('dialog[open]'))return;
            if(event.target instanceof HTMLElement &&
                (event.target.isContentEditable || event.target.closest('input,textarea,select')))return;
            event.preventDefault();
            if(!event.repeat)(action==='folder'?folder:file)();
        }
        window.addEventListener('keydown',open);
        return ()=>window.removeEventListener('keydown',open);
    },[active,folder,file]);

    return <section className="start">
        <div className="start-body">
            {active&&<Backdrop/>}
            {hasModelService&&<Portraits active={active} revision={revision}/>}
            <div className="intro">
                <h1 aria-label="YSM工具箱"><ToolboxMark/><span>YSM</span> 工具箱</h1>
                <div className="entry-row">
                    {canPickFolder&&<Entry type="folder" open={folder}/>}
                    <Entry type="cube" open={file}/>
                </div>
                {edition?<p className="lite-note">文件只在本机读取。<br/>v3、MXC、导出和 Jolt 请用完整版。
                    {desktopLink&&<a href={desktopLink}>查看桌面版</a>}</p>:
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
            <small className="start-version">{edition&&edition+' · '}v{version}</small>
        </div>
    </section>;
}
