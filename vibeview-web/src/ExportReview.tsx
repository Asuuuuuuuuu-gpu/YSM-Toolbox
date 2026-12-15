import {alternative,formatNames,planFor,type Loss,type ReviewItem} from './exportCompatibility';
import type {ExportFormat} from './exportModel';
import {Icon} from './icons';

export function FormatOptions(){
    return <>
        <option value="mxc">.mxc · YSM 3.0</option>
        <option value="ysm-v3">.ysm · v3 编译模型（内部版本 32）</option>
        <option value="ysm-v2">.ysm · v2 源文件包</option>
        <option value="ysm-v1">.ysm · v1 源文件包</option>
    </>;
}

const descriptions:Record<string,[string,string]>={
    physics:['新版物理 · Jolt','动态骨骼、碰撞体和关节不再参与物理模拟。'],
    physicsSize:['Jolt 物理配置超过 10 MiB','保留动画，移除整份物理配置。可改用源文件包保留原始配置。'],
    identity:['自定义模型标识','将改用生成的哈希标识，重新导入时可能被识别为其他模型。'],
    geometry:['额外的玩家几何','将移除此几何入口，保留主模型和手臂。'],
    group:['不受支持或重名的动画组','将移除整个组，引用该组的动作可能无法播放。'],
    sound:['超过 4 MiB 的音效','将跳过列出的音频文件，调用它们时不会发声。'],
    audioFormat:['不兼容的音频编码','编译模型只支持 Ogg Opus 和 Vorbis，列出的音效将被省略。'],
    anim_time_update:['动画时间表达式','动作和关键帧保留，播放时间将按默认规则推进。'],
    start_delay:['开始延迟','动作可能会提前开始。'],
    loop_delay:['循环延迟','循环之间不再等待指定的时间。'],
    override_previous_animation:['动画覆盖设置','该动作将使用默认的叠加规则。']
};

function LossList({issues}:{issues:Loss[]}){
    const groups=new Map<string,Loss[]>();
    for(const item of issues){
        const key=item.code==='animation'?item.field:item.code;
        if(!groups.has(key))groups.set(key,[]);
        groups.get(key)!.push(item);
    }
    return <>{Array.from(groups,([key,rows])=>{
        const [title,description]=descriptions[key]??[key,'此项不会写入导出文件。'];
        const animation=rows[0].code==='animation';
        return <div className="loss-group" key={key}>
            <strong>{title}{animation&&<code>{key}</code>}</strong>
            <p>{description}</p>
            {rows.map(({path,name},i)=><div className="loss-path" key={i}>
                {name&&<bdi>{name}</bdi>}{name&&' · '}<bdi>{path}</bdi>
            </div>)}
        </div>;
    })}</>;
}

interface ReviewProps {
    items:ReviewItem[];
    format:ExportFormat;
}
interface SwitchProps extends ReviewProps {
    change:(format:ExportFormat)=>void;
    disabled:boolean;
}
export function FormatSwitch({items,format,change,disabled}:SwitchProps){
    const next=alternative(items,format);
    const batch=items[0]?.model!==undefined;
    return <button type="button" className="accent switch-format" disabled={disabled} onClick={()=>change(next)}>
        {batch?'全部改用':'改用'} {formatNames[next]} <Icon name="arrow"/>
    </button>;
}

export function ExportReview({items,format}:ReviewProps){
    const affected=items.filter(item=>planFor(item.report,format)?.issues.length);
    if(!affected.length)return null;
    const count=affected.reduce((sum,item)=>sum+planFor(item.report,format)!.issues.length,0);
    const batch=affected[0].model!==undefined;
    return <section className="export-review" aria-label="导出兼容性" aria-live="polite">
        <div className="review-heading">
            <Icon name="warning"/>
            <strong>{formatNames[format]} 无法保留 {count} 项内容</strong>
            {batch&&<small>涉及 {affected.length} 个模型</small>}
        </div>
        <div className="loss-list" tabIndex={0} aria-label="不兼容内容">
            {affected.map(({report,model},i)=><div className="loss-model" key={i}>
                {model&&<div className="loss-model-name">{model}</div>}
                <LossList issues={planFor(report,format)!.issues}/>
            </div>)}
        </div>
        <p>舍弃这些内容继续导出，还是切换格式？源模型不会改动。</p>
    </section>;
}
