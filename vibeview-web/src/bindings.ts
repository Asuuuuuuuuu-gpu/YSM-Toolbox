import {chord,keyOf,openKeys} from './shortcuts.ts';
export {keyOf};

// Two bindings conflict only when a single event can reach both actions.
const home=1,gallery=2,viewer=4,game=8,physics=16,recorder=32;
const pose=256,model=viewer|game|physics|pose,work=gallery|model,any=home|work;
export const actions={
    file:['打开模型',openKeys.file,home],folder:['选择文件夹',openKeys.folder,home],
    refresh:['刷新当前模型或列表','F5',work],next:['下一个标签','',any],previous:['上一个标签','',any],close:['关闭当前标签','',work],
    play:['播放或暂停','',viewer|game],restart:['从头播放','',viewer|game],fit:['适应视图','',model],
    axisX:['对齐 X 轴','',model],axisY:['对齐 Y 轴','',model],axisZ:['对齐 Z 轴','',model],
    reset:['重置物理','',physics],grid:['地面网格','',model],capture:['高清截图','F7',work],record:['录制窗口内开始或停止','F9',recorder],
    forward:['前进','KeyW',game],back:['后退','KeyS',game],left:['向左','KeyA',game],right:['向右','KeyD',game],
    jump:['跳跃或上升','Space',game],sneak:['潜行或下降','Shift',game],sprint:['切换疾跑','Control',game],
    sprintAlt:['切换疾跑（备用）','KeyR',game],crawl:['匍匐','KeyC',game],water:['游泳','KeyV',game],
    air:['飞行循环','KeyF',game],ground:['回到地面','KeyG',game],release:['释放输入','Escape',game],
    wheel:['展开或收起轮盘','',game],hurt:['模拟受击','',game],
    pan:['平移','Mouse0',viewer],orbit:['旋转','Mouse2',viewer],zoom:['拖动缩放','Mouse1',viewer],
    gamePan:['平移','Mouse0',game],gameOrbit:['旋转','Mouse2',game],gameZoom:['拖动缩放','Mouse1',game],
    grab:['抓取模型','Mouse0',physics],physicsOrbit:['旋转','Mouse2',physics],physicsZoom:['拖动缩放','Mouse1',physics],
    poseDrag:['拖动骨骼或平移','Mouse0',pose],poseOrbit:['旋转','Mouse2',pose],poseZoom:['拖动缩放','Mouse1',pose],
    undo:['撤销摆姿','Control+KeyZ',pose],redo:['重做摆姿','Control+KeyY',pose],
    ik:['切换 IK','',pose],labels:['显示骨骼名','',pose],
    ball:['拖动旋转球','Mouse0',64],ballReset:['双击圆环复位','Mouse0',128],
} as const;
export type Action=keyof typeof actions;
export type Bindings=Record<Action,string>;
export const ids=Object.keys(actions) as Action[];
export const modes={viewer:'阅览模式',game:'游戏模式',physics:'物理模式',pose:'姿态模式'} as const;
export type PointerMode=keyof typeof modes;
const modeButtons={
    阅览模式:['pan','orbit','zoom'],游戏模式:['gamePan','gameOrbit','gameZoom'],
    物理模式:['grab','physicsOrbit','physicsZoom'],姿态模式:['poseDrag','poseOrbit','poseZoom'],
} satisfies Record<typeof modes[PointerMode],Action[]>;
export const groups={
    视角与滚轮:['fit','ballReset','ball','axisX','axisY','axisZ','grid'],
    截图与录制快捷键:['capture','record'],
    工作区:['file','folder','refresh','previous','next','close'],
    播放控制:['play','restart'],
    阅览模式:modeButtons.阅览模式,
    游戏模式:[...modeButtons.游戏模式,'forward','back','left','right','jump','sneak','sprint','sprintAlt','crawl','water','air','ground','release','wheel','hurt'],
    物理模式:[...modeButtons.物理模式,'reset'],
    姿态模式:[...modeButtons.姿态模式,'undo','redo','ik','labels'],
} satisfies Record<string,Action[]>;
export type BindingGroup=keyof typeof groups;
export type BindingScope=PointerMode|'all'|'common';
export const groupNames=Object.keys(groups) as BindingGroup[];
export function modeGroup(group:BindingGroup):group is keyof typeof modeButtons{
    return Object.hasOwn(modeButtons,group);
}
export function bindingGroups(scope:BindingScope){
    if(scope==='all')return groupNames;
    const common=groupNames.filter(g=>!modeGroup(g)&&(g!=='播放控制'||scope!=='pose'&&scope!=='physics'));
    return scope==='common'?common:[modes[scope],...common];
}
export function matchesBinding(group:BindingGroup,id:Action,value:string,query:string){
    const target=[group,actions[id][0],keyLabel(value)||'未绑定',pointerAction(id)?'鼠标':'键盘 快捷键',
        group==='播放控制'?'阅览模式 游戏模式':'',id==='ballReset'?'适应视图 旋转球':id==='fit'?'复位':''];
    return target.join(' ').toLowerCase().includes(query.trim().toLowerCase());
}
export const defaults=Object.fromEntries(ids.map(k=>[k,actions[k][1]])) as Bindings;
export function pointerAction(id:Action){return defaults[id].startsWith('Mouse')}
export function copyButtons(bindings:Bindings,from:Action[]){
    const next={...bindings};
    const source=from.filter(pointerAction);
    for(const mode of Object.values(modeButtons))mode.forEach((id,i)=>{next[id]=bindings[source[i]]});
    return next;
}
function overlap(a:Action,b:Action){
    // Live recording leaves the active mode's commands enabled. The workspace
    // (tabs, refresh and screenshot) and the gallery remain unavailable.
    if(a==='record'||b==='record'){
        const scope=actions[a==='record'?b:a][2];
        return !!(scope&model)&&!(scope&gallery);
    }
    return !!(actions[a][2]&actions[b][2]);
}
export function conflicts(bindings:Bindings,id:Action,value:string){
    return value?ids.filter(key=>key!==id&&bindings[key]===value&&overlap(key,id)):[];
}
const labels:Record<string,string>={Control:'Ctrl',Space:'空格',Escape:'Esc',Mouse0:'左键',Mouse1:'中键',Mouse2:'右键',
    Mouse3:'侧键 1',Mouse4:'侧键 2',ArrowLeft:'←',ArrowRight:'→',ArrowUp:'↑',ArrowDown:'↓'};
export function keyLabel(value:string){
    return value.split('+').map(key=>labels[key]??key.replace(/^(Key|Digit)/,'')).join('+');
}
export function ariaKey(value:string){return value?value.replace(/\b(?:Key|Digit)([A-Z0-9])\b/g,'$1'):undefined}
export function hint(text:string,value:string){return value?text+' · '+keyLabel(value):text}
export function pointerKey(e:Pick<MouseEvent,'ctrlKey'|'altKey'|'shiftKey'|'metaKey'|'button'>){return chord(e,'Mouse'+e.button)}
export function permitted(id:Action,value:string){
    if(!value)return true;
    if(value==='Escape')return id==='release';
    if(!pointerAction(id) && (value==='Shift'||value==='Control'))
        return ['sneak','jump','forward','back','left','right','sprint','sprintAlt'].includes(id);
    const key=value.replace(/^(?:Control\+)?(?:Alt\+)?(?:Shift\+)?(?:Meta\+)?/,'');
    return pointerAction(id)?/^Mouse[0-4]$/.test(key):
        /^(Key[A-Z]|Digit\d|F(?:[1-9]|1\d|2[0-4])|Space|Escape|Arrow(Left|Right|Up|Down)|Home|End|PageUp|PageDown|Backspace|Delete|Insert|Numpad(\d|Add|Enter|Subtract|Multiply|Divide|Decimal)|Backquote|Backslash|BracketLeft|BracketRight|Slash|Semicolon|Quote|Comma|Period|Minus|Equal)$/.test(key);
}
export function readBindings(raw?:Partial<Bindings>){
    const result={...defaults};
    if(!raw||typeof raw!=='object')return result;
    for(const id of ids){
        const v=raw[id];
        if(typeof v==='string'&&permitted(id,v))result[id]=v;
    }
    // An older installation may already have assigned F7 to a workspace command.
    if(raw.capture===undefined&&conflicts(result,'capture',defaults.capture).length)result.capture='';
    // Keep valid swaps intact. Repair corrupt collisions without letting one
    // broken preference discard unrelated groups.
    // A restored default can now collide with a third key. Each pass removes
    // at least one override, so a chain of damaged bindings terminates.
    for(;;){
        // Old recorder-only shortcuts could overlap model controls. Preserve
        // the model bindings even when the user has already reassigned F9.
        if(conflicts(result,'record',result.record).length)
            result.record=conflicts(result,'record',defaults.record).length?'':defaults.record;
        const invalid=ids.filter(id=>result[id]!==defaults[id]&&conflicts(result,id,result[id]).length);
        if(!invalid.length)break;
        for(const id of invalid)result[id]=defaults[id];
    }
    return result;
}
const holds:Action[]=['sneak','jump','forward','back','left','right'];
export function gameKey(bindings:Bindings,e:KeyboardEvent){
    const value=keyOf(e);
    // Keep other movement keys usable while a remapped modifier is held.
    // Only explicit chords available in the game may override this.
    if(!value.includes('+')||ids.some(id=>(actions[id][2]&game)&&bindings[id]===value))return value;
    const keys=value.split('+');
    const base=keys.pop()!;
    if(keys.every(key=>holds.some(id=>bindings[id]===key)))return base;
    return value;
}
export function editing(target:EventTarget|null){
    return target instanceof Element && !!target.closest('input:not([type=radio],[type=checkbox]),select,textarea,[contenteditable]:not([contenteditable=false]),dialog,[role=textbox]');
}
const sliderNavigation=/^(?:Arrow(?:Left|Right|Up|Down)|Home|End|PageUp|PageDown)$/;
export function blocked(e:KeyboardEvent,scope?:'viewer'){
    if(e.defaultPrevented||e.isComposing||document.querySelector('dialog[open]'))return true;
    // Releasing a knee slider or the playback timeline keeps focus on that input.
    // Only viewer commands may pass through, never game movement or native slider keys.
    if(scope==='viewer'&&e.target instanceof Element&&e.target.matches('.pose-edit input[type=range],footer > input[type=range]'))
        return sliderNavigation.test(e.key)||sliderNavigation.test(e.code);
    return editing(e.target);
}

export function dragBindings(bindings:Bindings,mode:PointerMode){
    return mode==='game'?{pan:bindings.gamePan,orbit:bindings.gameOrbit,zoom:bindings.gameZoom}:
        mode==='physics'?{pan:bindings.grab,orbit:bindings.physicsOrbit,zoom:bindings.physicsZoom}:
        mode==='pose'?{pan:bindings.poseDrag,orbit:bindings.poseOrbit,zoom:bindings.poseZoom}:
        {pan:bindings.pan,orbit:bindings.orbit,zoom:bindings.zoom};
}
export function dragAction(bindings:ReturnType<typeof dragBindings>,e:MouseEvent){
    const keys=Object.keys(bindings) as (keyof typeof bindings)[];
    return keys.find(k=>bindings[k]===pointerKey(e))??keys.find(k=>bindings[k]==='Mouse'+e.button);
}
