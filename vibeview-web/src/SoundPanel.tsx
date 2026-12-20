import {materialize} from './desktop';
import {useEffect,useRef,useState} from 'react';
import type {Runtime} from './runtime';
import type {SoundCommand} from './feedback';
import {layerSoundScope} from './layers';
import type {SoundBank,SoundFiles} from './audio';

// Only a Blob from the selected model can supply audio. Never resolve a
// model's script arguments as a browser URL, local path or remote resource.
class SoundPlayer {
    loading=new Map<string,{scope:string}>();
    voices=new Map<string,{scope:string;audio:HTMLAudioElement;url:string}>();
    serial=0;
    release(key:string){
        this.loading.delete(key);
        const voice=this.voices.get(key);
        if(!voice)return;
        voice.audio.onended=null;
        voice.audio.onerror=null;
        voice.audio.pause();
        voice.audio.removeAttribute('src');
        URL.revokeObjectURL(voice.url);
        this.voices.delete(key);
    }
    clear(){
        this.loading.clear();
        for(const key of this.voices.keys())this.release(key);
    }
    async apply(command:SoundCommand,files:Promise<SoundFiles>,error:(message:string)=>void){
        const {op,scope,id,name,mode,volume,pitch}=command;
        if(op==='clear'){
            for(const [key,v] of this.voices)if(v.scope===scope)this.release(key);
            for(const [key,v] of this.loading)if(v.scope===scope)this.release(key);
            return;
        }
        const key=JSON.stringify([scope,id,id==='n0'?++this.serial:0]);
        if(op==='stop'){this.release(key);return}
        if(this.voices.has(key)||this.loading.has(key)){
            if(!(mode&1))return;
            this.release(key);
        }
        if(this.loading.size>=16)return;
        const token={scope};
        this.loading.set(key,token);
        let media:File;
        try{
            const bank=await files;
            if(this.loading.get(key)!==token)return;
            if(!Object.hasOwn(bank,name))throw Error('缺少本地音频 · '+name);
            media=await materialize(bank[name]);
        }catch(e){
            if(this.loading.get(key)===token){
                this.loading.delete(key);
                error(e instanceof Error?e.message:'无法读取音频 · '+name);
            }
            return;
        }
        if(this.loading.get(key)!==token)return;
        this.loading.delete(key);
        if(this.voices.size>=16)this.release(this.voices.keys().next().value!);
        const url=URL.createObjectURL(media),audio=new Audio(url);
        audio.loop=!!(mode&4);
        audio.volume=Math.min(1,volume);
        audio.preservesPitch=false;
        audio.playbackRate=Math.max(.25,Math.min(4,pitch));
        this.voices.set(key,{scope,audio,url});
        audio.onended=()=>this.release(key);
        const fail=()=>{
            if(this.voices.get(key)?.audio!==audio)return;
            this.release(key);
            error('音频未能播放 · '+name);
        };
        audio.onerror=fail;
        audio.play().catch(fail);
    }
}

export function SoundPanel({state,audio,active}:{state:Runtime;audio:SoundBank;active:boolean}){
    const [on,setOn]=useState(false);
    const [error,setError]=useState('');
    const [loading,setLoading]=useState(false);
    const [visible,setVisible]=useState(!document.hidden);
    const [player]=useState(()=>new SoundPlayer());
    const bank=useRef<Promise<SoundFiles>|undefined>(undefined);
    const pendingStart=useRef<SoundCommand[]>([]);
    const last=useRef(state.feedback);
    const {session,feedback,layers,controllers}=state;
    useEffect(()=>{
        function visibility(){setVisible(!document.hidden)}
        document.addEventListener('visibilitychange',visibility);
        return ()=>document.removeEventListener('visibilitychange',visibility);
    },[]);
    useEffect(()=>{
        if(!on || !active || !visible)return;
        const request=new AbortController();
        setLoading(true);
        const pending=audio.load(request.signal);
        bank.current=pending;
        pending.then(()=>{
            if(!request.signal.aborted)setLoading(false);
        },e=>{
            if(request.signal.aborted)return;
            setLoading(false);
            setOn(false);
            setError(e instanceof Error?e.message:'无法载入模型音效');
        });
        return ()=>{request.abort();bank.current=undefined;player.clear()};
    },[player,on,active,visible,audio]);
    useEffect(()=>{
        const fresh=last.current!==feedback;
        last.current=feedback;
        if(feedback.seek || session.mode==='static' || !active || !visible){
            player.clear();pendingStart.current=[];return;
        }
        // Manual selection samples tick zero while paused. Play its sounds on
        // the first Play, without replaying them on a subsequent resume.
        if(fresh && session.mode==='manual' && !session.playing && session.age===0){
            player.clear();
            pendingStart.current=feedback.sounds;
        }
        if(!on){
            if(session.playing)pendingStart.current=[];
            return;
        }
        const scopes=new Set(['global',...controllers.keys()]);
        for(const layer of layers)if(layer.gain===0)scopes.delete(layer.track?.slot??layer.key);
        for(const layer of layers)if(layer.gain!==0)scopes.add(layer.track?.slot??layer.key);
        if(session.mode==='manual' && layers.some(l=>l.role==='main' && l.gain!==0))scopes.add(session.action);
        for(const layer of layers)if(layer.gain!==0 && layer.applied!==false && !layer.released && layer.clip.soundEffects?.length)
            scopes.add(layerSoundScope(layer));
        for(const [key,v] of player.loading)if(!session.playing||!scopes.has(v.scope))player.release(key);
        for(const [key,v] of player.voices){
            if(!scopes.has(v.scope))player.release(key);
            else if(!session.playing)v.audio.pause();
            else if(v.audio.paused&&!v.audio.ended)v.audio.play().catch(()=>player.release(key));
        }
        if(session.playing && bank.current){
            const commands=fresh?feedback.sounds:pendingStart.current;
            pendingStart.current=[];
            for(const command of commands)
                if(command.op!=='play'||scopes.has(command.scope))player.apply(command,bank.current,setError);
        }
    },[player,on,active,visible,feedback,layers,controllers,session.mode,session.playing,session.age]);
    return <>
        <label className="check"><input type="checkbox" checked={on} onChange={e=>{setOn(e.target.checked);setError('')}}/>
            预览模型音效 · {audio.count} 个音效</label>
        {on&&loading&&<small role="status">正在载入音效…</small>}
        {error&&<small role="status">{error}</small>}
    </>;
}
