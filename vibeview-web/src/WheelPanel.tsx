import {useEffect,useMemo,useState,type Dispatch} from 'react';
import {blocked,hint,keyOf} from './bindings';
import {usePreferences} from './usePreferences';
import {wheelCells} from './wheelLayout';
import {MovementPad} from './MovementPad';
import {inspectExpression} from './expression';
import type {Runtime,runtime} from './runtime';
import type {Wheel,WheelForm,WheelButton,Value} from './types';
import {formVariable,label,limits,radioIndex,readForm,readWheel,resolveExtra,snap,wheelPage} from './wheel';

interface Session {state:Runtime;dispatch:Dispatch<Parameters<typeof runtime>[1]>}
function Gear(){
    return <svg width="16" height="16" viewBox="0 0 20 20" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
        <circle cx="10" cy="10" r="5.8"/><circle cx="10" cy="10" r="2"/>
        {[0,45,90,135,180,225,270,315].map(a=><path key={a} transform={'rotate('+a+' 10 10)'} d="M10 4V1"/>)}
    </svg>
}
function Control({state,dispatch,form}:{form:WheelForm}&Session){
    const {min,max,step}=limits(form);
    const number=readForm(form,state);
    const name=formVariable(form);
    const title=label(form.title)||name||form.type;
    const canWrite=(prog:Value|undefined)=>typeof prog==='string' && inspectExpression(prog,state.target?.functions).supported;
    const change=(n:number)=>form.write!==undefined && dispatch({type:'config',program:form.write,value:n});
    const enabled=canWrite(form.write);
    const selected=form.type==='radio'?radioIndex(form,number):-1;
    return <div className="wheel-control" title={form.description}>
        <div className="field-caption">
            <strong>{title}</strong>
            {form.type==='range'&&<output>{number===undefined?'未定义':Number(number.toPrecision(6))}</output>}
            {form.type==='checkbox'&&<input type="checkbox" aria-label={title} checked={!!number} disabled={!enabled} onChange={e=>change(+e.target.checked)}/>}
        </div>
        {form.type==='range'&&<>
            <input type="range" aria-label={title} min={min} max={max} step={step} disabled={!enabled}
                value={number??Math.max(min,Math.min(1,max))} onChange={e=>change(snap(form,+e.target.value))}/>
            <div className="range-notes"><span>{min}</span><span>步长 {step}</span><span>{max}</span></div>
        </>}
        {form.type==='radio'?<div className="wheel-options" role="group" aria-label={title}>
            {form.labels.map(({name,action},i)=><button type="button" key={i} disabled={!canWrite(action)}
                aria-pressed={i===selected}
                onClick={()=>dispatch({type:'config',program:action})}>{label(name)}</button>)}
        </div>:!enabled&&<p>该设置无法写入，已保留原值。</p>}
        {form.description && form.description!==form.title && <p>{label(form.description)}</p>}
        {name&&<div className="form-variable"><code>{name}</code>
            {state.overrides.has(name)&&<button type="button" aria-label={'还原 '+title+' · '+name} onClick={()=>dispatch({type:'edit',name,value:null})}>还原</button>}</div>}
    </div>
}
type Item=ReturnType<typeof wheelPage>['items'][number];
interface Level {id:string;name:string;page:number}
const root:Level={id:'',name:'根目录',page:0};
const standard=readWheel({});

export function GameControls({wheel=standard,state,dispatch,active}:Session&{wheel?:Wheel;active:boolean}){
    const [open,setOpen]=useState(false);
    const key=usePreferences().settings.bindings.wheel;
    useEffect(()=>{
        if(!active||!key)return;
        function toggle(e:KeyboardEvent){
            if(blocked(e)||keyOf(e)!==key)return;
            e.preventDefault();
            if(!e.repeat)setOpen(value=>!value);
        }
        document.addEventListener('keydown',toggle);
        return ()=>document.removeEventListener('keydown',toggle);
    },[active,key]);
    return <>
        <WheelPanel wheel={wheel} state={state} dispatch={dispatch} open={open} setOpen={setOpen}/>
        <MovementPad driver={state.driver} scene={state.session.scene} velocity={state.velocity}
            active={active} wheelOpen={open} dispatch={dispatch}/>
    </>;
}

function WheelPanel({wheel,state,dispatch,open,setOpen}:Session&{wheel:Wheel;open:boolean;setOpen:(open:boolean)=>void}){
    const key=usePreferences().settings.bindings.wheel;
    const [levels,setLevels]=useState<Level[]>([root]);
    const [config,setConfig]=useState<WheelButton>();
    const [hover,setHover]=useState<Item>();
    const [notice,setNotice]=useState('');
    const current=levels.at(-1)!;
    const {items,page,pages}=useMemo(()=>wheelPage(wheel,levels.slice(1).map(l=>l.id),current.page),[wheel,levels,current.page]);
    const target=state.target!;
    const extra=state.game.extra;
    const track=state.layers.find(l=>l.track?.slot==='player.cap' && !l.released);
    function back(){
        setNotice('');setHover(undefined);
        if(config)setConfig(undefined);
        else if(levels.length>1)setLevels(levels.slice(0,-1));
        else setOpen(false);
    }
    function turn(n:number){
        setHover(undefined);setNotice('');
        setLevels([...levels.slice(0,-1),{...current,page:n}]);
    }
    function select(item:Item){
        setNotice('');setHover(undefined);
        if(item.back)return back();
        if(item.folder){
            if(levels.length>5){setNotice('分类已达到五层');return}
            setLevels([...levels,{id:item.folder.id,name:item.name,page:0}]);
            return;
        }
        if(item.key.startsWith('#')){setNotice('找不到分类 '+item.key);return}
        if(!resolveExtra(target,item.key)){
            if(item.config)setConfig(item.config);
            else setNotice('未找到动作 '+item.key);
            return;
        }
        dispatch({type:'extra',key:item.key});
    }
    return <div className={'wheel-pane'+(open?' open':'')} onKeyDown={e=>{
        if(open&&e.key==='Escape'){e.preventDefault();back()}
    }}>
        <button type="button" className="wheel-launch" aria-expanded={open} aria-label="动画轮盘" title={hint(open?'收起动画轮盘':'展开动画轮盘',key)}
            onClick={()=>{setHover(undefined);setOpen(!open)}}>
            {open?<svg viewBox="0 0 24 24" width="17" height="17" aria-hidden="true" stroke="currentColor" strokeWidth="1.8">
                <path d="M5 5l14 14M19 5 5 19"/>
            </svg>:<><svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" stroke="currentColor" strokeWidth="1.5" fill="none">
                <path d="M12 1 19.8 4.2 23 12 19.8 19.8 12 23 4.2 19.8 1 12 4.2 4.2Z M12 8.6 14.4 9.6 15.4 12 14.4 14.4 12 15.4 9.6 14.4 8.6 12 9.6 9.6Z"/>
                {wheelCells.map((_,i)=><path key={i} transform={'rotate('+i*45+' 12 12)'} d="M12 1v7.6"/>)}
            </svg>动画轮盘 {extra&&<i/>}<span>＋</span></>}
        </button>
        {open&&<section className="wheel-sheet" aria-label="动画轮盘面板">
            <div className="wheel-head">
                {(levels.length>1||config)&&<button onClick={back} type="button" aria-label="返回上一级">←</button>}
                <strong title={[...levels.map(l=>l.name),...(config?[label(config.name)||config.id]:[])].join(' / ')}>
                    {config?label(config.name)||config.id:current.name}
                </strong>
                {!config && <div><button type="button" disabled={page===0} aria-label="轮盘上一页" onClick={()=>turn(page-1)}>‹</button>
                    <span>{page+1} / {pages}</span><button type="button" disabled={page===pages-1} aria-label="轮盘下一页" onClick={()=>turn(page+1)}>›</button></div>}
            </div>
            {config?<div className="wheel-forms">
                {config.forms.map((form,i)=><Control key={i} state={state} form={form} dispatch={dispatch}/>)}
                {!config.forms.length&&<p>此按钮没有配置项</p>}
            </div>:<>
                <div className="wheel-disc" role="group" aria-label="八边形动作轮盘" onMouseLeave={()=>setHover(undefined)}>
                    {wheelCells.map((style,i)=>{
                        const item=items[i];
                        if(!item)return <div key={i} style={style} aria-hidden="true" className="wheel-cell absent"/>;
                        const active=!!extra && resolveExtra(target,item.key)===extra.key;
                        return <div className={'wheel-cell'+(active?' chosen':'')} key={i} style={style}
                            onMouseEnter={()=>setHover(item)} onMouseLeave={()=>setHover(undefined)}>
                            <div className="wheel-content">
                                <button type="button" className="wheel-item" title={item.name+' · '+item.key}
                                    aria-label={item.name} aria-pressed={active}
                                    onFocus={()=>setHover(item)} onBlur={()=>setHover(undefined)} onClick={()=>select(item)}>
                                    <span>{item.name}</span>{item.folder&&<b>进入 ›</b>}{item.back&&<b>返回</b>}
                                </button>
                                {item.config&&<button type="button" className="wheel-gear"
                                    aria-label={'配置 '+item.name} title={'配置 '+item.name}
                                    onClick={()=>{setConfig(item.config);setNotice('');setHover(undefined)}}><Gear/></button>}
                            </div>
                        </div>
                    })}
                    <button className="wheel-center" type="button" title="停止轮盘动作" onClick={()=>dispatch({type:'extra'})} disabled={!extra}>
                        <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><rect x="2" y="2" width="12" height="12" rx="2" fill="currentColor"/></svg>
                        停止
                    </button>
                </div>
                {!extra&&<div className="wheel-note">{notice||(hover?hover.name+' · '+hover.key:items.some(i=>i.config)?'点击动作播放，齿轮打开配置':'选择动作或进入分类')}</div>}
            </>}
            {extra&&<div className="wheel-current"><i/><span title={notice||(track?.key??extra.key)}>{notice||(track?.key??extra.key)}</span>
                <button type="button" onClick={()=>dispatch({type:'extra'})}>停止动作</button></div>}
        </section>}
    </div>;
}
