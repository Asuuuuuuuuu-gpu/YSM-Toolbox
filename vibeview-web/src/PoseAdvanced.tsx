import {useState} from 'react';
import {boneLabel,type PoseEditor} from './poseEditor';
import {rigLabels,type RigRole} from './poseRig';

type Props={editor:PoseEditor;save:()=>void};
const roles=Object.keys(rigLabels) as RigRole[];

export function jointName(e:PoseEditor,name:string){
    const role=e.rig.roles.get(name);
    return role&&e.rigMode!=='full'?rigLabels[role]:boneLabel(name);
}

// Commit once at the end of editing. Typing a sign, a decimal or a second
// digit must not create extra undo steps or write incomplete values.
function Degrees({label,angle,min=-180,max=180,disabled,commit}:{
    label:string;angle:number;min?:number;max?:number;disabled?:boolean;commit:(angle:number)=>void;
}){
    const [draft,edit]=useState<string>();
    return <label>{label}
        <input type="number" aria-label={label} disabled={disabled} min={min} max={max} step="any"
            value={draft??Math.round(angle*10)/10} onChange={ev=>edit(ev.target.value)}
            onKeyDown={ev=>{
                if(ev.key==='Enter'){ev.preventDefault();ev.currentTarget.blur()}
                if(ev.key==='Escape'){ev.preventDefault();edit(undefined)}
            }}
            onBlur={ev=>{
                const value=ev.currentTarget.valueAsNumber;
                if(draft!==undefined&&Number.isFinite(value))commit(Math.max(min,Math.min(max,value)));
                edit(undefined);
            }}/>
    </label>;
}

function JointSettings({editor:e,save}:Props){
    const link=e.selected!,name=link.joint;
    const options=e.limb(name);
    const ends=e.visibleChildren.get(name)??e.children.get(name)??[];
    const role=e.rig.roles.get(name);
    const arm=role&&/Shoulder|Elbow|Wrist/.test(role);
    return <>
        <label>操作组
            <select aria-label="操作组" value={name} onChange={ev=>e.choose(ev.target.value)}>
                {e.hierarchy.map(({name})=><option value={name} key={name}>{boneLabel(name)}</option>)}
            </select>
        </label>
        {ends.length>1&&<label>分支端点
            <select aria-label="分支端点" value={link.end??''} onChange={ev=>e.select({joint:name,end:ev.target.value||undefined})}>
                <option value="">末端手柄</option>
                {ends.filter(end=>end&&(e.rigMode!=='full'||e.nodes.get(end)!.position.lengthSq()>1e-8))
                    .map(end=><option key={end} value={end}>{jointName(e,end)}</option>)}
            </select>
        </label>}
        {e.ik&&<>
            <label>IK 链起点
                <select aria-label="IK 链起点" value={e.anchor??''} onChange={ev=>e.setAnchor(ev.target.value||undefined)}>
                    <option value="">自动</option>
                    {e.ancestors(name).filter(Boolean).map(key=><option key={key} value={key}>{jointName(e,key)}</option>)}
                </select>
            </label>
            <p className="pose-chain">{e.chain(link).map(k=>jointName(e,k)).join(' → ')}</p>
        </>}
        <div className="pose-header"><b>局部角度</b><span>度 · ZYX</span></div>
        <div className="pose-fields">
            {e.angles(name).map((angle,index)=><Degrees key={index} angle={angle} label={'XYZ'[index]+' 轴'}
                disabled={e.locked.has(name)} commit={v=>e.setAngle(name,index as 0|1|2,v)}/>)}
        </div>
        {options&&<>
            <div className="pose-header"><b>{arm?'手臂':'腿部'}限角</b>
                <button type="button" onClick={()=>{e.resetLimb(name);save()}}>恢复默认</button>
            </div>
            <p className="stats">{e.limits?(arm?'肘':'膝')+'弯曲方向以度为单位，调整后再拖动。':'开启人体限角后可调整。'}</p>
            <div className="pose-fields">
                {([['pole','弯曲方向',-180,180],['min','最小弯曲',0,175],['max','最大弯曲',0,175],
                    ['cone',arm?'肩部摆动':'髋部摆动',0,180],['twist',arm?'上臂扭转':'大腿扭转',0,180]] as const)
                    .map(([key,label,min,max])=><Degrees key={key} angle={options[key]} label={label} min={min}
                        max={max} disabled={!e.limits} commit={v=>{e.configureLimb(name,{[key]:v});save()}}/>)}
            </div>
        </>}
    </>;
}

export function PoseAdvanced({editor:e,save}:Props){
    const rig=e.rig;
    const [slot,setSlot]=useState<{name?:string;role:RigRole}>();
    const selected=e.selected?.joint;
    const role=slot&&slot.name===selected?slot.role:(selected&&rig.roles.get(selected)||'leftShoulder');
    const manual=rig.overrides[role];
    function assign(value?:string){
        const next={...rig.overrides};
        if(value===undefined)delete next[role];
        else{
            for(const other of roles)if(next[other]===value)delete next[other];
            next[role]=value;
        }
        e.setRigMapping(next);
        save();
    }
    return <details className="tool-details pose-advanced">
        <summary aria-label="高级设置">高级</summary>
        {e.selected?<JointSettings key={e.selected.joint} editor={e} save={save}/>:
            <p className="stats">选中关节可微调角度，开启 IK 可指定起点。</p>}
        <div className="pose-header"><b>人体指派</b>
            <button type="button" disabled={!Object.keys(rig.overrides).length}
                onClick={()=>{e.setRigMapping({});save()}}>恢复自动</button>
        </div>
        <label>人体关节
            <select aria-label="人体关节" value={role} onChange={ev=>setSlot({name:selected,role:ev.target.value as RigRole})}>
                {roles.map(key=><option value={key} key={key}>
                    {rigLabels[key]} · {rig.mapping[key]??'未识别'}{rig.overrides[key]!==undefined?'（手动）':rig.uncertain.has(key)?'（待确认）':''}
                </option>)}
            </select>
        </label>
        <label>对应骨骼
            <select aria-label="对应骨骼" value={manual??''} onChange={ev=>assign(ev.target.value||undefined)}>
                <option value="">自动识别</option>
                {e.hierarchy.filter(item=>item.name).map(({name})=>
                    <option key={name} value={name}>{name}</option>)}
            </select>
        </label>
        <p className="stats">请按肩、肘、腕或髋、膝、踝依次指派。仅在本机记住此模型的指派和肢体限角。</p>
    </details>;
}
