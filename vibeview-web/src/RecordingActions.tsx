import {useLayoutEffect,useRef,useState} from 'react';
import {protectRecording} from './desktop';
import {saveOutput} from './exportShared';
import {Icon} from './icons';

function useProtection(active:boolean){
    useLayoutEffect(()=>{
        if(!active)return;
        const guard=(e:BeforeUnloadEvent)=>{e.preventDefault();e.returnValue=true};
        const protect=()=>protectRecording(true);
        const release=()=>protectRecording(false);
        window.addEventListener('beforeunload',guard);
        window.addEventListener('pagehide',release);
        window.addEventListener('pageshow',protect);
        protect();
        return ()=>{
            window.removeEventListener('beforeunload',guard);
            window.removeEventListener('pagehide',release);
            window.removeEventListener('pageshow',protect);
            release();
        };
    },[active]);
}

type Options={
    recording:boolean;
    file?:Blob;
    filename:string;
    close:()=>void;
    retake:()=>void;
    exitLabel?:string;
};

// Both recording dialogs own an irreplaceable result. Only an acknowledged
// write or explicit confirmation clears the guard. A download can be cancelled
// in the host after link.click() returns, without any notification to the page.
export function useRecordingActions({recording,file,filename,close,retake,exitLabel='放弃'}:Options){
    const [state,setState]=useState<'pending'|'saved'|'requested'>('pending');
    const [notice,setNotice]=useState<{text:string;failed?:boolean}>();
    const [discard,confirmDiscard]=useState<'close'|'retake'>();
    const [saving,setSaving]=useState(false);
    const request=useRef<AbortController>(undefined);
    const saved=state==='saved';
    const unsaved=recording||!!file&&!saved;
    useProtection(unsaved);
    useLayoutEffect(()=>()=>{request.current?.abort()},[]);
    function reset(){
        confirmDiscard(undefined);
        setState('pending');setNotice(undefined);
        retake();
    }
    function cancel(){
        if(request.current){request.current.abort();return}
        if(discard){confirmDiscard(undefined);return}
        if(!saved)confirmDiscard('close');
        else close();
    }
    useLayoutEffect(()=>{
        if(!file)return;
        // After repeated dismissals the native dialog cancel event can be
        // non-cancellable. Handle Esc before the browser requests a close.
        const escape=(e:KeyboardEvent)=>{
            if(e.key!=='Escape'||e.defaultPrevented||e.isComposing)return;
            e.preventDefault();e.stopPropagation();
            if(!e.repeat)cancel();
        };
        document.addEventListener('keydown',escape,true);
        return ()=>document.removeEventListener('keydown',escape,true);
    });
    async function save(){
        if(!file||request.current)return;
        const controller=request.current=new AbortController();
        setNotice(undefined);setSaving(true);
        try{
            const output=await saveOutput(file,filename,controller.signal);
            if(!saved&&output.state!=='cancelled')setState(output.state);
            if(saved||output.state!=='requested')setNotice({text:output.message});
        }catch(error){
            // Android may report an incomplete file on cancellation after
            // choosing a destination. Do not mask that error as a clean abort.
            if(controller.signal.aborted&&error===controller.signal.reason)setNotice({text:'已取消保存'});
            else setNotice({text:error instanceof Error?error.message:String(error),failed:true});
        }finally{request.current=undefined;setSaving(false)}
    }
    const format=filename.slice(filename.lastIndexOf('.')+1).toUpperCase();
    const actions=<>
        {notice&&<p role={notice.failed?'alert':'status'}>{notice.text}</p>}
        {!saving&&!discard&&state==='requested'&&<p className="download-confirm" role="status">
            已请求下载，请确认文件已保存。
            <button onClick={()=>{setState('saved');setNotice({text:'已确认保存'})}}>我已保存</button>
        </p>}
        <div className="export-buttons">
            {discard?<><small>{discard==='retake'?'放弃本次录制并重录？':'放弃未保存的录制？'}</small>
                <button onClick={cancel}>返回</button><button onClick={discard==='retake'?reset:close}>确认放弃</button></>:
                <><button onClick={cancel}>{saving?'取消保存':saved?'关闭':exitLabel}</button>
                    <button disabled={saving} onClick={()=>saved?reset():confirmDiscard('retake')}>重新录制</button>
                    <button disabled={saving} className="accent" onClick={save}><Icon name="download"/>
                        {state==='requested'?'重新下载':'保存 '+format}</button></>}
        </div>
    </>;
    return {unsaved,actions,cancel};
}
