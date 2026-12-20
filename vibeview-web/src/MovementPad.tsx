import {useEffect,useRef,useState,type KeyboardEvent as ReactKeyEvent,type MouseEvent,type PointerEvent} from 'react';
import type {ControlEvent,Driver,Key,Medium} from './travel';
import type {Point} from './physics';
import {scenarios,type Scenario} from './playback';
import {useJoystick} from './useJoystick';
import {shortcutCode} from './shortcuts';
import {ariaKey,blocked,editing,gameKey,hint,keyLabel,type Action} from './bindings';
import {usePreferences} from './usePreferences';

const touchLayout=matchMedia('(pointer: coarse), (max-width: 700px)');
type ModeKey=Exclude<Medium,'glide'>;
const modes={ground:'地面',water:'游泳',air:'飞行',crawl:'匍匐'} satisfies Record<ModeKey,string>;
const media=Object.keys(modes) as ModeKey[];
const movement={KeyW:'forward',KeyA:'left',KeyS:'back',KeyD:'right',Space:'jump',ShiftLeft:'sneak'} as const;
const keys=Object.keys(movement) as (keyof typeof movement)[];
interface Props {
    driver:Driver;scene:Scenario;velocity:Point;active:boolean;wheelOpen:boolean;
    dispatch:(event:ControlEvent)=>void;
}

// A second finger may not generate a click while the first is dragging.
// Handle each pointer directly, leaving click activation to keyboard and AT.
function press(action:()=>void){
    return {
        onPointerDown(e:PointerEvent<HTMLButtonElement>){
            if(e.button!==0)return;
            e.preventDefault();
            action();
        },
        onClick(e:MouseEvent){if(e.detail===0)action()}
    };
}

export function MovementPad({driver,scene,velocity,active,wheelOpen,dispatch}:Props){
    const {bindings}=usePreferences().settings;
    const label=(action:Action)=>keyLabel(bindings[action])||'—';
    const [touch,setTouch]=useState(touchLayout.matches);
    const enabled=active && !(touch && wheelOpen);
    const joystick=useJoystick(dispatch);
    const [locked,setLocked]=useState(false);
    useEffect(()=>{
        const changed=()=>setTouch(touchLayout.matches);
        touchLayout.addEventListener('change',changed);
        return ()=>touchLayout.removeEventListener('change',changed);
    },[]);
    const [folded,setFolded]=useState(false);
    const held=useRef(new Map<string,Key>());
    const current=useRef(driver);
    current.current=driver;
    function send(){
        const next=Array.from(new Set(held.current.values()));
        dispatch({type:'control',keys:next});
    }
    function release(id:string){
        if(held.current.delete(id))send();
    }
    function changeMedium(medium:Medium){
        // A locked crouch or a still-held jump must not turn into a vertical
        // movement when changing medium. Physical keys have their own entries.
        let changed=false;
        for(const id of held.current.keys()){
            if(id==='lock' || id.startsWith('pointer') || id.startsWith('button')){
                held.current.delete(id);
                changed=true;
            }
        }
        if(changed){setLocked(false);send()}
        dispatch({type:'control',medium});
    }
    function toggleSprint(){
        if(held.current.has('lock')){setLocked(false);release('lock')}
        dispatch({type:'control',sprint:!current.current.sprint});
    }
    function toggleSneak(){
        if(locked){setLocked(false);release('lock');return}
        if(driver.medium!=='ground')changeMedium('ground');
        if(driver.sprint)dispatch({type:'control',sprint:false});
        held.current.set('lock','ShiftLeft');
        setLocked(true);
        send();
    }
    function clear(){
        joystick.stop();
        setLocked(false);
        if(!held.current.size)return;
        held.current.clear();
        send();
    }
    useEffect(()=>{
        if(!enabled)return;
        let ctrlTap='';
        const cancelTap=()=>{ctrlTap=''};
        const resetKeys=()=>{cancelTap();clear()};
        const down=(e:KeyboardEvent)=>{
            const code=shortcutCode(e);
            if(ctrlTap && code!==ctrlTap)ctrlTap='';
            if(blocked(e))return;
            if(code==='Space' && e.target instanceof HTMLElement && e.target.matches('button:focus-visible,input[type=checkbox]:focus-visible'))return;
            const value=gameKey(bindings,e);
            if(!value)return;
            if(value===bindings.release){e.preventDefault();clear();return}
            if(value===bindings.sprint || value===bindings.sprintAlt){
                if(value==='Control'||value==='Shift'){if(!e.repeat)ctrlTap=code}
                else{e.preventDefault();if(!e.repeat)toggleSprint()}
                return;
            }
            const medium=media.find(m=>bindings[m]===value);
            if(medium){
                e.preventDefault();
                if(!e.repeat)changeMedium(medium);
                return;
            }
            const key=keys.find(k=>bindings[movement[k]]===value);
            if(!key)return;
            e.preventDefault();
            if(e.repeat||held.current.has(code))return;
            held.current.set(code,key);
            send();
        };
        const up=(e:KeyboardEvent)=>{
            const code=shortcutCode(e);
            if(code===ctrlTap && ctrlTap){
                ctrlTap='';
                if(!blocked(e) && !e.altKey && !e.metaKey)toggleSprint();
            }
            release(code);
        };
        const focus=(event:FocusEvent)=>{if(editing(event.target))resetKeys()};
        document.addEventListener('keydown',down);
        window.addEventListener('keyup',up);
        window.addEventListener('pointerdown',cancelTap,true);
        window.addEventListener('blur',resetKeys);
        if(touch)window.addEventListener('resize',resetKeys);
        document.addEventListener('visibilitychange',resetKeys);
        document.addEventListener('focusin',focus);
        return ()=>{
            document.removeEventListener('keydown',down);
            window.removeEventListener('keyup',up);
            window.removeEventListener('pointerdown',cancelTap,true);
            window.removeEventListener('blur',resetKeys);
            window.removeEventListener('resize',resetKeys);
            document.removeEventListener('visibilitychange',resetKeys);
            document.removeEventListener('focusin',focus);
            clear();
        };
    },[enabled,touch,dispatch,bindings]);
    const stop=()=>{clear();dispatch({type:'control',reset:true})};
    const releasePointer=(e:PointerEvent)=>release('pointer'+e.pointerId);
    const hold=(key:Key)=>({
        'aria-pressed':driver.keys.includes(key) || key==='ShiftLeft'&&driver.keys.includes('ShiftRight'),
        onPointerDown(e:PointerEvent<HTMLButtonElement>){
            if(e.button!==0 || !enabled)return;
            e.preventDefault();
            e.currentTarget.setPointerCapture(e.pointerId);
            held.current.set('pointer'+e.pointerId,key);
            send();
        },
        onKeyDown(e:ReactKeyEvent){
            const code=shortcutCode(e);
            if(code!=='Space' && code!=='Enter')return;
            e.preventDefault();
            if(e.repeat || !enabled)return;
            held.current.set('button'+key,key);
            send();
        },
        onKeyUp(e:ReactKeyEvent){
            const code=shortcutCode(e);
            if(code==='Space' || code==='Enter')release('button'+key);
        },
        onBlur:()=>release('button'+key),
        onPointerUp:releasePointer,onPointerCancel:releasePointer,onLostPointerCapture:releasePointer
    });
    const {medium}=driver;
    const water=medium==='water',air=medium==='air'||medium==='glide';
    const up=water?'上浮':air?'上升':'跳跃';
    const down=water?'下潜':air?'下降':touch?'下蹲':'潜行';
    const modeProps=(key:ModeKey)=>({
        'aria-pressed':key==='air'?air:medium===key,
        'aria-keyshortcuts':ariaKey(bindings[key]),
        title:hint(key==='air'?'创造飞行 → 鞘翅飞行 → 地面':modes[key],bindings[key])
    });
    const modeLabel=(key:ModeKey)=>{
        if(key!=='air'||!air)return modes[key];
        if(touch)return medium==='glide'?'鞘翅':'创造';
        return medium==='glide'?scenarios.elytra_fly.label:scenarios.fly.label;
    };
    if(touch){
        if(!enabled)return null;
        const [right,forward]=driver.stick??[0,0];
        return <section className="movement-pad touch-pad" aria-label="移动控制"
            data-scene={scene} data-vx={velocity[0]} data-vy={velocity[1]} data-vz={velocity[2]}
            onContextMenu={e=>e.preventDefault()}>
            <div className="touch-stick" role="group" aria-label="移动摇杆" data-moving={!!driver.stick}
                {...joystick.handlers}>
                <svg viewBox="0 0 100 100" aria-hidden="true">
                    <path d="m45 13 5-4 5 4m0 74-5 4-5-4M13 45l-4 5 4 5m74 0 4-5-4-5"/>
                </svg>
                <span className="touch-stick-thumb" style={{transform:'translate('+right*75+'%,'+(-forward*75)+'%)'}}/>
            </div>
            <div className="touch-vertical">
                <button type="button" className="touch-down" {...hold('ShiftLeft')} title={'按住'+down}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M5 6l5 5 5-5M4 16h12"/></svg>{down}
                </button>
                <button type="button" className="touch-up" {...hold('Space')}>
                    <svg viewBox="0 0 20 20" aria-hidden="true"><path d="M4 9l6-6 6 6M10 3v11M5 18h10"/></svg>{up}
                </button>
            </div>
            <div className="touch-toggles">
                <button type="button" aria-pressed={driver.sprint} {...press(toggleSprint)}>疾跑</button>
                <button type="button" aria-pressed={locked} {...press(toggleSneak)}>潜行</button>
                {(['crawl','air','water'] as const).map(key=><button key={key} type="button" {...modeProps(key)}
                    {...press(()=>changeMedium(key))}>{modeLabel(key)}</button>)}
                <button type="button" className="touch-stop" aria-label="停止移动" title="停止移动并回到地面" {...press(stop)}>
                    <svg viewBox="0 0 16 16" aria-hidden="true"><rect x="3" y="3" width="10" height="10"/></svg>
                    <span>停止</span>
                </button>
            </div>
        </section>;
    }
    const button=(key:keyof typeof movement,action?:string)=>(
        <button key={key} type="button" className={'move-'+key} {...hold(key)} title={label(movement[key])}
            aria-keyshortcuts={ariaKey(bindings[movement[key]])}><kbd>{label(movement[key])}</kbd>{action}</button>
    );
    return <section className="movement-pad" aria-label="移动控制">
        <div className="movement-status">
            <button className="movement-title" type="button" aria-expanded={!folded}
                title={folded?'展开按键提示':'收起按键提示'} aria-label="按键提示" onClick={()=>setFolded(!folded)}>
                <svg viewBox="0 0 20 16" width="15" height="13" stroke="currentColor" strokeWidth="1.3" fill="none" aria-hidden="true">
                    <rect x="1" y="2" width="18" height="12" rx="2"/><path d="M4 5.5h2m2 0h2m2 0h2m-10 3h2m2 0h2m2 0h2m-8 3h8"/>
                </svg>{scenarios[scene].label} <span>{folded?'＋':'−'}</span>
            </button>
            {!folded&&<div className="travel-speed">{velocity.map((speed,i)=><span key={i}>{'XYZ'[i]} <output>{Math.abs(speed)<.005?'0.00':speed.toFixed(2)}</output></span>)} 格/秒</div>}
        </div>
        {!folded&&<>
            <div className="movement-keys">
                <span className="directions">{button('KeyW')}{button('KeyA')}{button('KeyS')}{button('KeyD')} 移动</span>
                {button('Space',up)}
                {button('ShiftLeft',down)}
                <button type="button" className="sprint" title={hint('切换疾跑',[bindings.sprint,bindings.sprintAlt].filter(Boolean).map(keyLabel).join(' 或 '))} aria-pressed={driver.sprint}
                    onClick={e=>{e.currentTarget.blur();toggleSprint()}}><kbd>{label(bindings.sprint?'sprint':'sprintAlt')}</kbd>疾跑</button>
            </div>
            <div className="movement-modes">
                {media.map(key=><button key={key} type="button" {...modeProps(key)}
                    onClick={e=>{e.currentTarget.blur();changeMedium(key)}}>
                    <kbd>{label(key)}</kbd>{modeLabel(key)}
                </button>)}
                <button className="stop-movement" type="button" onClick={stop}>停止移动</button>
            </div>
        </>}
    </section>;
}
