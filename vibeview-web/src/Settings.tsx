import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {actions,bindingGroups,conflicts,copyButtons,defaults,groups,ids,keyLabel,keyOf,matchesBinding,modeGroup,
    modes,permitted,pointerAction,pointerKey,type Action,type BindingGroup,type BindingScope,type PointerMode} from './bindings';
import {defaultPreview,detailRates,rates,rendering,scales,strategies,type PreviewSettings} from './previewSettings';
import {usePreferences} from './usePreferences';
import type {Preferences} from './desktop';
import {Icon} from './icons';
import {defaultCapture} from './captureUi';
import {CaptureDefaults} from './CaptureOptions';
import './settings.css';

type Change=Pick<Preferences,'bindings'|'preview'|'capture'|'wheelScale'|'reverseWheel'|'vanillaLighting'>;
const sections=['键鼠操作','预览与性能','截图与录制'] as const;
const sectionIcons={'键鼠操作':'keyboard','预览与性能':'tune','截图与录制':'camera'} as const;
type Section=typeof sections[number];
type Collision={id:Action;value:string;other:Action[]};

function RenderInfo(){
    const {gallery,detail,fallback,frameMs,calls}=rendering;
    return <div className="renderer-info">
        <b>最近使用的渲染设备</b>
        {!gallery&&!detail&&<p>打开模型总览或详情后显示实际设备。</p>}
        {gallery&&<p>总览 · {gallery.label}</p>}
        {detail&&<p>详情 · {detail.label}</p>}
        {detail&&frameMs!==undefined&&<p>详情绘制间隔约 {frameMs.toFixed(1)} ms · 最近一帧 {calls} 次绘制</p>}
        {fallback&&<p role="alert">高性能模式启动失败，已使用自动选择。</p>}
        {(gallery?.software||detail?.software)&&<p role="alert">检测到软件渲染，请检查系统显卡设置和浏览器硬件加速。</p>}
    </div>;
}

export function Settings({mode,close,apply}:{mode?:PointerMode;close:()=>void;apply:(patch:Change)=>void}){
    const {settings}=usePreferences();
    const [section,select]=useState<Section>(sections[0]);
    const [draft,update]=useState<Change>(()=>({
        bindings:settings.bindings,preview:settings.preview,capture:settings.capture,wheelScale:settings.wheelScale,
        reverseWheel:settings.reverseWheel,vanillaLighting:settings.vanillaLighting,
    }));
    const {bindings,preview}=draft;
    const [query,search]=useState('');
    const [scope,chooseScope]=useState<BindingScope>(mode??'all');
    const [expanded,expand]=useState<Set<BindingGroup>>(()=>new Set([mode?modes[mode]:'视角与滚轮']));
    const [listening,listen]=useState<Action>();
    const [collision,warn]=useState<Collision>();
    const [notice,announce]=useState('');
    const dialog=useRef<HTMLDialogElement>(null);
    const body=useRef<HTMLDivElement>(null);
    const modifier=useRef('');
    const mouse=listening&&pointerAction(listening);
    const searching=!!query.trim();
    const [touch,touchPicker]=useState(false);
    useLayoutEffect(()=>{
        const node=dialog.current!;
        node.showModal();
        return ()=>node.close();
    },[]);
    useEffect(()=>{
        function stop(){listen(undefined);modifier.current=''}
        window.addEventListener('blur',stop);
        return ()=>window.removeEventListener('blur',stop);
    },[]);
    function cancel(){
        listen(undefined);warn(undefined);announce('');modifier.current='';
    }
    function patch(change:Partial<Change>){update(prev=>({...prev,...change}))}
    function change(change:Partial<PreviewSettings>){patch({preview:{...preview,...change}})}
    function assign(id:Action,value:string){
        if(!permitted(id,value)){
            announce(mouse?'请在录入按钮上按下鼠标键。':'该按键不可单独绑定，请换一个按键或组合键。');
            return;
        }
        cancel();
        const other=conflicts(bindings,id,value);
        if(other.length){warn({id,value,other});return}
        patch({bindings:{...bindings,[id]:value}});
    }
    function exchange(swap:boolean){
        if(!collision)return;
        const {id,other,value}=collision;
        const next={...bindings,[id]:value};
        for(const k of other)next[k]=swap?bindings[id]:'';
        if(other.some(k=>!permitted(k,next[k])||conflicts(next,k,next[k]).length)){
            announce('交换后仍有冲突，请重新录入。');
            return;
        }
        patch({bindings:next});
        cancel();
    }
    function restore(keys:Action[]){
        const next={...bindings};
        for(const k of keys)next[k]=defaults[k];
        const clash=keys.find(k=>conflicts(next,k,next[k]).length);
        cancel();
        if(clash){announce('请先解除占用 '+keyLabel(next[clash])+' 的其他绑定，再恢复此组。');return}
        patch({bindings:next});
    }
    function resetSection(){
        cancel();
        if(section==='预览与性能')patch({preview:defaultPreview,vanillaLighting:false});
        else if(section==='截图与录制')patch({capture:defaultCapture});
        else{
            restore(ids);
            patch({wheelScale:1,reverseWheel:false});
        }
    }
    const filtered=bindingGroups(searching?'all':scope).flatMap(title=>{
        const list:Action[]=groups[title];
        const matches=list.filter(k=>matchesBinding(title,k,bindings[k],query));
        const wheel=title==='视角与滚轮'&&'视角与滚轮 鼠标 滚轮缩放 滚轮灵敏度 反转滚轮'.includes(query.trim());
        return matches.length||wheel?[{title,list,matches,wheel}]:[];
    });
    function resetScroll(){if(body.current)body.current.scrollTop=0}
    const rateOptions=(values:number[])=>values.map(n=><option key={n} value={n}>{n?n+' FPS':'跟随屏幕'}</option>);
    return <dialog ref={dialog} aria-label="设置" className="settings-dialog" onCancel={e=>{
        e.preventDefault();
        if(listening||collision)cancel();else close();
    }} onKeyDownCapture={e=>{
        if(!listening)return;
        e.stopPropagation();
        if(e.key==='Escape'){e.preventDefault();cancel();return}
        if(touch)return;
        if(e.nativeEvent.isComposing||e.repeat)return;
        if(e.key==='Tab'){cancel();return}
        e.preventDefault();
        if(mouse)return;
        const value=keyOf(e.nativeEvent);
        if(['Shift','Control','Alt','Meta'].includes(value)){modifier.current=value;return}
        modifier.current='';
        if(value)assign(listening,value);
    }} onKeyUpCapture={e=>{
        if(!listening||mouse||!modifier.current||e.nativeEvent.isComposing)return;
        const key=keyOf(e.nativeEvent);
        if(key===modifier.current){modifier.current='';assign(listening,key)}
    }}>
        <div className="settings-title"><Icon name="settings"/><h2>设置</h2>
            <button aria-label="关闭设置" title="取消修改" onClick={close}><Icon name="close"/></button>
        </div>
        <div className="settings-layout">
        <nav aria-label="设置分组">{sections.map(name=><button key={name} aria-label={name} aria-pressed={section===name}
            onClick={()=>{cancel();select(name);resetScroll()}}><Icon name={sectionIcons[name]}/>{name}</button>)}</nav>
        <section className="settings-page" aria-label={section}>
        {section==='键鼠操作'&&<div className="binding-search">
            <select aria-label="作用范围" value={searching?'all':scope} onFocus={cancel} onChange={e=>{
                const next=e.target.value as BindingScope;
                chooseScope(next);search('');resetScroll();
                expand(new Set([next==='all'||next==='common'?'视角与滚轮':modes[next]]));
            }}>
                <option value="all">全部操作</option><option value="common">通用操作</option>
                {Object.entries(modes).map(([id,name])=><option key={id} value={id}>{name}</option>)}
            </select>
            <label><Icon name="search"/><input type="search" placeholder="搜索所有操作或键位" aria-label="搜索绑定" value={query}
                onFocus={cancel} onChange={e=>{search(e.target.value);resetScroll()}}/></label>
        </div>}
        <div className="settings-body" ref={body}>
            {section==='截图与录制'?<CaptureDefaults settings={draft.capture}
                change={change=>patch({capture:{...draft.capture,...change}})}/>:section==='预览与性能'?<>
                <h3>模型总览</h3>
                <div className="settings-grid">
                    <label>播放策略<select value={preview.strategy} onChange={e=>change({strategy:e.target.value as PreviewSettings['strategy']})}>
                        {Object.entries(strategies).map(([id,name])=><option key={id} value={id}>{name}</option>)}
                    </select></label>
                    <label>普通卡片<select disabled={preview.strategy!=='all'} value={preview.rate} onChange={e=>change({rate:+e.target.value})}>{rateOptions(rates)}</select></label>
                    <label>悬停或选中<select disabled={preview.strategy==='still'} value={preview.activeRate} onChange={e=>change({activeRate:+e.target.value})}>{rateOptions(rates)}</select></label>
                </div>
                <h3>详情视口</h3>
                <div className="settings-grid pair">
                    <label>渲染分辨率<select value={preview.scale} onChange={e=>change({scale:+e.target.value})}>
                        {scales.map(s=><option key={s} value={s}>{s*100}%</option>)}</select></label>
                    <label>绘制帧率上限<select name="detailRate" value={preview.detailRate} onChange={e=>change({detailRate:+e.target.value})}>{rateOptions(detailRates)}</select></label>
                </div>
                <small>只影响预览，截图和录制尺寸单独设置。</small>
                <div className="settings-checks">
                    <label><input type="checkbox" checked={preview.antialias} onChange={e=>change({antialias:e.target.checked})}/>抗锯齿</label>
                    <label><input type="checkbox" checked={draft.vanillaLighting} onChange={e=>patch({vanillaLighting:e.target.checked})}/>原版光照</label>
                    <label><input type="checkbox" checked={preview.speedLines} onChange={e=>change({speedLines:e.target.checked})}/>游戏速度线</label>
                    <label><input type="checkbox" checked={preview.reduceMotion} onChange={e=>change({reduceMotion:e.target.checked})}/>减少装饰动效</label>
                </div>
                <details className="settings-advanced" open={!!rendering.fallback}>
                    <summary>高级 · 显卡与性能读数</summary>
                    <label>GPU 偏好<select value={preview.gpu} onChange={e=>change({gpu:e.target.value as PreviewSettings['gpu']})}>
                        <option value="default">自动</option><option value="high-performance">优先高性能 GPU</option></select></label>
                    <small>总览和详情共用此偏好，实际设备由系统决定。</small>
                    <RenderInfo/>
                </details>
            </>:<>
                {!filtered.length&&<p>没有匹配的操作。试试「右键」「滚轮」或「播放」。</p>}
                {filtered.map(({title,list,matches,wheel})=>{
                    const open=searching||expanded.has(title);
                    const shared=title==='播放控制'?'阅览和游戏':!modeGroup(title)?'通用':'';
                    return <section className="binding-group" key={title} aria-label={title}>
                        <h3>
                            <button className="binding-toggle" aria-label={title} aria-expanded={open} disabled={searching}
                                onClick={()=>{
                                    cancel();
                                    const next=new Set(expanded);
                                    if(!next.delete(title))next.add(title);
                                    expand(next);
                                }}>
                                {!searching&&<Icon name="chevron"/>}{title}{shared&&<small>{shared}</small>}
                            </button>
                            {open&&!searching&&<>
                                {modeGroup(title)&&<button title="只同步视口鼠标，抓取和摆姿沿用平移键"
                                    aria-label={'将'+title+'鼠标用于全部模式'} onClick={()=>{
                                        cancel();
                                        patch({bindings:copyButtons(bindings,list)});
                                        announce('已同步四个模式的鼠标操作，保存后生效。');
                                    }}>同步鼠标到各模式</button>}
                                <button onClick={()=>{
                                    restore(list);
                                    if(wheel)patch({wheelScale:1,reverseWheel:false});
                                }}>恢复本组</button>
                            </>}
                        </h3>
                        {open&&<>
                            {wheel&&<div className="wheel-prefs">
                                <label>滚轮灵敏度 <output>{Math.round(draft.wheelScale*100)}%</output>
                                    <input type="range" min=".25" max="3" step=".05" value={draft.wheelScale}
                                        onFocus={cancel} onChange={e=>patch({wheelScale:+e.target.value})}/></label>
                                <label><input type="checkbox" checked={draft.reverseWheel} onFocus={cancel}
                                    onChange={e=>patch({reverseWheel:e.target.checked})}/>反转滚轮</label>
                            </div>}
                            {matches.map(id=>{
                                const name=actions[id][0],active=listening===id,pointer=pointerAction(id);
                                const label=keyLabel(bindings[id])||'未绑定';
                                return <div className="binding-row" key={id} data-custom={bindings[id]!==defaults[id]}>
                                    <span title={pointer?'鼠标':'键盘'}><Icon name={pointer?'mouse':'keyboard'}/>{name}</span>
                                    <button className="binding" aria-pressed={active} title={active?'按 Esc 取消录入':label}
                                        aria-label={'改绑'+name} onClick={e=>{
                                            if(pointer&&e.detail&&e.currentTarget.dataset.capture){delete e.currentTarget.dataset.capture;return}
                                            cancel();
                                            if(!active){
                                                touchPicker((e.nativeEvent as PointerEvent).pointerType==='touch');
                                                listen(id);
                                            }
                                        }} onContextMenu={e=>e.preventDefault()} onAuxClick={e=>e.preventDefault()}
                                        onPointerDown={e=>{
                                            delete e.currentTarget.dataset.capture;
                                            if(!pointer||!active||e.pointerType==='touch')return;
                                            e.preventDefault();
                                            e.currentTarget.dataset.capture='1';
                                            assign(id,pointerKey(e));
                                        }}>{active?(touch?'取消录入':pointer?'在此按鼠标键':'请按快捷键'):label}</button>
                                    <button aria-label={'清空'+name} title="清空" disabled={!bindings[id]} onClick={()=>assign(id,'')}><Icon name="close"/></button>
                                    <button aria-label={'恢复'+name} title="恢复默认" disabled={bindings[id]===defaults[id]}
                                        onClick={()=>assign(id,defaults[id])}><Icon name="refresh"/></button>
                                </div>;
                            })}
                        </>}
                    </section>;
                })}
            </>}
        </div>
        {listening&&(touch?<BindingPicker key={listening} id={listening} assign={value=>assign(listening,value)} cancel={cancel}/>:
            <div className="binding-conflict" role="status">
                <span>{mouse?'在录入框内按鼠标键，可同时按修饰键。':'按下新的快捷键。'}按 Esc 取消。</span>
                <button onClick={cancel}>取消录入</button>
            </div>)}
        {collision&&<div className="binding-conflict" role="alert">
            <span>{keyLabel(collision.value)} 已用于「{collision.other.map(id=>actions[id][0]).join('、')}」</span>
            {collision.other.length===1&&<button onClick={()=>exchange(true)}>交换</button>}
            <button onClick={()=>exchange(false)}>替换</button>
            <button onClick={cancel}>保留原绑定</button>
        </div>}
        {notice&&<div className="binding-conflict" role="status">{notice}</div>}
        </section>
        </div>
        <div className="settings-footer"><button onClick={resetSection}>{section==='键鼠操作'?'重置全部键鼠':'恢复本页默认'}</button><button onClick={close}>取消</button>
            <button className="accent" disabled={!!collision||!!listening} onClick={()=>{apply(draft);close()}}>保存设置</button></div>
    </dialog>;
}

// A touchscreen can prepare bindings without an external keyboard or mouse.
function BindingPicker({id,assign,cancel}:{id:Action;assign:(value:string)=>void;cancel:()=>void}){
    const modifiers=['Control','Alt','Shift','Meta'];
    const keys=pointerAction(id)?[0,1,2,3,4].map(n=>'Mouse'+n):[
        ...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split('').map(c=>'Key'+c),...'0123456789'.split('').map(c=>'Digit'+c),
        ...Array.from({length:24},(_,i)=>'F'+(i+1)),
        'Space','Shift','Control','ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown','Backspace',
        'Delete','Insert','Backquote','Backslash','BracketLeft','BracketRight','Slash','Semicolon','Quote','Comma','Period','Minus','Equal',
        ...'0123456789'.split('').map(c=>'Numpad'+c),'NumpadAdd','NumpadSubtract','NumpadMultiply','NumpadDivide','NumpadEnter','NumpadDecimal',
    ].filter(value=>permitted(id,value));
    const [key,choose]=useState(keys[0]);
    const [held,hold]=useState<string[]>([]);
    const single=modifiers.includes(key);
    const value=single?key:[...modifiers.filter(m=>held.includes(m)),key].join('+');
    return <div className="binding-conflict binding-picker">
        <span>{actions[id][0]}</span>
        <select aria-label="选择键位" value={key} onChange={e=>choose(e.target.value)}>
            {keys.map(k=><option key={k} value={k}>{keyLabel(k)}</option>)}
        </select>
        <button onClick={cancel}>取消</button>
        <button className="accent" onClick={()=>assign(value)}>确定</button>
        <div>{modifiers.map(m=><label key={m} className="check">
            <input type="checkbox" disabled={single} checked={!single&&held.includes(m)}
                onChange={e=>hold(e.target.checked?[...held,m]:held.filter(k=>k!==m))}/>{keyLabel(m)}
        </label>)}</div>
    </div>;
}
