import {useEffect,useRef,useState} from 'react';
import {Icon} from './icons';
import {usePreferences} from './usePreferences';
import {ariaKey,hint} from './bindings';

export interface RefreshProps {
    refresh:()=>void;
    refreshing?:boolean;
    revision?:number;
}

export function RefreshButton({kind,refresh,refreshing=false,revision=0}:RefreshProps & {kind:'model'|'library'}){
    const label=kind==='model'?'刷新模型':'刷新列表';
    const key=usePreferences().settings.bindings.refresh;
    const [done,setDone]=useState(false);
    const last=useRef(revision);
    useEffect(()=>{
        if(revision===last.current)return;
        last.current=revision;
        setDone(true);
        const timer=setTimeout(()=>setDone(false),1400);
        return ()=>clearTimeout(timer);
    },[revision]);
    return <button type="button" className={kind+'-refresh'} aria-label={label} title={hint(label,key)}
        aria-keyshortcuts={ariaKey(key)} aria-busy={refreshing} disabled={refreshing} onClick={refresh}>
        <Icon name="refresh"/><span aria-live="polite">{refreshing?'刷新中…':done?'已刷新':label}</span>
    </button>;
}
