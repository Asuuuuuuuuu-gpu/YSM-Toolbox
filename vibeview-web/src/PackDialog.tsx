import {useRef,useState} from 'react';
import {saveOutput,size,useExportDialog} from './exportShared';
import {exportError,outputNotice} from './exportFeedback';
import type {Notice} from './FeedbackNotice';
import {desktop} from './desktop';
import {platform} from './platform';
import type {Entry} from './library';
import {packCover,type ModelPack,type PackManifest} from './modelPack';
import {packFilename,writePack} from './packWriter';
import {PackArt} from './PackArt';

interface PackDialogProps {entries:Entry[];name:string;pack?:ModelPack;close:()=>void;notice?:Notice}
export function PackDialog({entries,name,pack,close,notice}:PackDialogProps){
    const {dialog,dismiss,pending,run,status,setStatus}=useExportDialog(close,'已取消打包',{notice});
    const [title,setTitle]=useState(pack?.manifest.name??name.replace(/\.(zip|7z)$/i,''));
    const [description,setDescription]=useState(pack?.manifest.description??'');
    const [locales,setLocales]=useState(()=>Object.entries(pack?.manifest.lang??{}).map(([code,value])=>
        ({code,name:value.name??'',description:value.description??''})));
    const [cover,setCover]=useState(pack?.cover);
    const [chosen,setChosen]=useState(()=>new Set(entries));
    const picker=useRef<HTMLInputElement>(null);
    const filename=packFilename(title);
    function clear(){setStatus('');notice?.()}
    function failed(reason:unknown,fallback:string){
        setStatus(reason instanceof Error?reason.message:String(reason));
        notice?.('error',exportError(reason,fallback));
    }
    function pick(file:File){
        void run(async signal=>{
            const png=await packCover(file,signal);
            const image=await createImageBitmap(png).catch(()=>{throw Error('无法解码 PNG 封面')});
            image.close();
            signal.throwIfAborted();
            setCover(png);
            setStatus('');
        },reason=>failed(reason,'无法使用此封面，请检查 PNG 图片'));
    }
    function save(){
        void run(async signal=>{
            const manifest:PackManifest={name:title.trim(),description:description.trim()};
            const lang:NonNullable<PackManifest['lang']>=Object.create(null);
            for(const row of locales){
                const code=row.code.toLowerCase().trim().replaceAll('-','_');
                const name=row.name.trim(),description=row.description.trim();
                if(!name&&!description)continue;
                if(!/^[a-z]{2,4}(_[a-z0-9]+)*$/.test(code))throw Error('请填写语言代码，例如 zh_cn');
                if(lang[code])throw Error('语言代码重复 · '+code);
                lang[code]={...(name && {name}),...(description && {description})};
            }
            if(Object.keys(lang).length)manifest.lang=lang;
            setStatus('正在打包…');
            const archive=await writePack(entries.filter(e=>chosen.has(e)),manifest,cover,signal,
                (done,total)=>setStatus('正在打包 · '+done+' / '+total));
            const {message,state}=await saveOutput(archive,filename,signal);
            if(signal.aborted)return;
            setStatus(state==='cancelled'?message:message+' · '+size(archive.size));
            outputNotice(notice,state,'模型包');
        },reason=>failed(reason,'模型包导出失败，请查看详情'));
    }
    return <dialog {...dialog} className="export-dialog pack-dialog" aria-label="制作模型包">
        <h3>制作模型包</h3>
        <fieldset disabled={pending} onChange={clear}>
            <div className="export-options">
                <div>
                    <label>默认名称<input value={title} maxLength={180} onChange={e=>setTitle(e.target.value)}/></label>
                    <label>默认描述<textarea rows={3} placeholder="可选" value={description} onChange={e=>setDescription(e.target.value)}/></label>
                </div>
                <div className="pack-image">
                    <button type="button" onClick={()=>picker.current?.click()} aria-label="选择 PNG 封面" title="PNG · 建议 52∶90">
                        <PackArt cover={cover}/>
                    </button>
                    <input type="file" hidden accept="image/png" ref={picker} onChange={e=>{
                        const f=e.target.files?.[0];e.target.value='';if(f)pick(f);
                    }}/>
                    <button type="button" onClick={()=>{clear();cover?setCover(undefined):picker.current?.click()}}>
                        {cover?'移除封面':'添加封面'}</button>
                </div>
            </div>
            <details><summary>多语言名称与描述 · {locales.length}</summary>
                {locales.map((row,i)=><div key={i} className="pack-locale">
                    {(['code','name','description'] as const).map(field=><input key={field}
                        aria-label={{code:'语言代码',name:'翻译名称',description:'翻译描述'}[field]}
                        placeholder={{code:'zh_cn',name:'名称',description:'描述'}[field]} value={row[field]}
                        onChange={e=>setLocales(locales.map(x=>x===row?{...x,[field]:e.target.value}:x))}/>)}
                    <button onClick={()=>{clear();setLocales(locales.filter(x=>x!==row))}}>移除</button>
                </div>)}
                <button onClick={()=>{clear();setLocales([...locales,{code:locales.length?'':'zh_cn',name:'',description:''}])}}>添加语言</button>
            </details>
            <div className="pack-select"><strong>已选 {chosen.size} / {entries.length} 项</strong>
                <button onClick={()=>{clear();setChosen(new Set(chosen.size===entries.length?[]:entries))}}>{chosen.size===entries.length?'清空':'全选'}</button></div>
            <div className="pack-list">{entries.map(item=><label key={item.path} title={item.path}>
                <input type="checkbox" checked={chosen.has(item)} onChange={()=>{
                    const next=new Set(chosen);if(next.has(item))next.delete(item);else next.add(item);setChosen(next);
                }}/><span>{item.label}</span><small>{item.kind} · {size(item.bytes)}</small>
            </label>)}</div>
        </fieldset>
        <p className="stats">保留文件夹层级和原始模型文件。源模型将包含目录内的资源，分享前请确认内容。</p>
        {status&&<p role="status">{status}</p>}
        <div className="export-buttons"><button onClick={dismiss}>{pending?'取消':'关闭'}</button>
            <button className="accent" disabled={pending||!chosen.size||!filename} title={filename} onClick={save}>
                {platform==='android'||desktop?'保存 ZIP':'下载 ZIP'}</button></div>
    </dialog>
}
