import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import './feedback.css';

type Kind='success'|'warning'|'error';
type Message={kind:Kind;text:string;start:number;duration:number};
export type Notice=(...args:[]|[kind:Kind,text:string])=>void;

// Each viewer or library owns its feedback. A late result from an old
// dialog, tab, model or mode must not update the current surface.
export function useFeedback(active:boolean,scope:string,modal:boolean){
    const [message,setMessage]=useState<Message>();
    const owner=useRef<Notice>(undefined);
    const notice:Notice=useCallback<Notice>((...args)=>{
        if(owner.current!==notice)return;
        if(!args.length){setMessage(undefined);return}
        const [kind,text]=args;
        const start=performance.now();
        setMessage(old=>old?.kind===kind&&old.text===text&&start<old.start+old.duration?
            old:{kind,text,start,duration:kind==='success'?1500:5200});
    },[active,scope,modal]);
    useLayoutEffect(()=>{
        if(active)owner.current=notice;
        return ()=>{owner.current=undefined};
    },[active,notice]);
    useLayoutEffect(()=>setMessage(undefined),[active,scope]);
    useLayoutEffect(()=>{if(modal)setMessage(undefined)},[modal]);
    // Closing a dialog moves its current message into the viewport. It
    // neither restarts the timer nor replays results that already expired.
    useLayoutEffect(()=>{
        if(!message)return;
        const end=message.start+message.duration;
        const clear=()=>setMessage(old=>old===message?undefined:old);
        const resumed=()=>{if(performance.now()>=end)clear()};
        const timer=window.setTimeout(clear,Math.max(0,Math.ceil(end-performance.now())));
        document.addEventListener('visibilitychange',resumed);
        return ()=>{window.clearTimeout(timer);document.removeEventListener('visibilitychange',resumed)};
    },[message]);
    return {notice,feedback:<Feedback message={message} modal={modal}/>};
}

function Feedback({message,modal}:{message?:Message;modal:boolean}){
    const anchor=useRef<HTMLDivElement>(null);
    const [dialog,setDialog]=useState<HTMLDialogElement|null>(null);
    const layer=useRef<HTMLDivElement>(null);
    const bar=useRef<HTMLDivElement>(null);
    useLayoutEffect(()=>{
        const panel=anchor.current?.closest('[role=tabpanel]');
        setDialog(modal?panel?.querySelector<HTMLDialogElement>('dialog.export-dialog')??null:null);
    },[modal]);
    // showModal places the dialog above its inert page. A portal into that
    // same dialog keeps the notice readable without stealing focus. Use the
    // real viewport origin when space permits, or the gap above a phone sheet.
    useLayoutEffect(()=>{
        const slot=anchor.current,el=layer.current;
        if(!dialog||!slot||!el)return;
        const place=()=>{
            const box=slot.getBoundingClientRect();
            const width=dialog.getBoundingClientRect().left-box.left-12;
            el.dataset.above=String(width<178);
            el.style.left=box.left+'px';
            el.style.top=box.top+'px';
            el.style.width=Math.max(0,Math.min(width,box.width))+'px';
        };
        place();
        const observer=new ResizeObserver(place);
        observer.observe(dialog);
        observer.observe(slot);
        window.addEventListener('resize',place);
        return ()=>{observer.disconnect();window.removeEventListener('resize',place)};
    },[dialog]);
    // The document timeline and performance.now use the same time origin.
    // Re-parenting the message on dialog close preserves the original deadline.
    useLayoutEffect(()=>{
        if(!message||!bar.current)return;
        const animation=bar.current.animate({transform:['scaleX(1)','scaleX(0)']},
            {duration:message.duration,easing:'linear',fill:'both'});
        animation.startTime=message.start;
        return ()=>animation.cancel();
    },[message,modal,dialog]);
    const note=message&&<div className="feedback-note" data-kind={message.kind}>
        <span>{message.text}</span>
        <div className="feedback-track" aria-hidden="true"><div ref={bar}/></div>
    </div>;
    const live=message?.kind==='error'?'assertive':'polite';
    return <div ref={anchor} className="feedback-slot" aria-live={live} aria-atomic="true">
        {!modal&&note}
        {modal&&dialog&&createPortal(<div className="feedback-layer" ref={layer} aria-live={live} aria-atomic="true">{note}</div>,dialog)}
    </div>;
}
