import {countdowns,frameRates,ratios,resolutions,type CaptureSettings,type Ratio} from './captureUi';

type Props={settings:CaptureSettings;change:(patch:Partial<CaptureSettings>)=>void};

export function CaptureQuality({settings,change,card=false}:{card?:boolean}&Props){
    function check(key:'antialias'|'grid'|'effects'|'art'|'names'|'transparent',name:string){
        return <label><input type="checkbox" checked={settings[key]}
            onChange={e=>change({[key]:e.target.checked})}/>{name}</label>;
    }
    return <div className="settings-checks capture-checks">
        {check('antialias','抗锯齿')}
        {card?<>{check('art','背景与边框')}{check('names','模型名称')}</>:<>
            {check('transparent','透明背景')}
            {!settings.transparent&&<>
                <label>底色<input type="color" value={settings.color} onChange={e=>change({color:e.target.value})}/></label>
                {check('grid','地面网格')}
            </>}
            {check('effects','保留速度线')}
        </>}
    </div>;
}

export function RecordingDefaults({settings,change}:Props){
    return <div className="capture-pair">
        <label>帧率<select aria-label="录制帧率" value={settings.fps} onChange={e=>change({fps:+e.target.value})}>
            {frameRates.map(n=><option key={n} value={n}>{n} FPS</option>)}
        </select></label>
        <label>倒计时<select aria-label="倒计时" value={settings.countdown} onChange={e=>change({countdown:+e.target.value})}>
            {countdowns.map(n=><option key={n} value={n}>{n?n+' 秒':'关闭'}</option>)}
        </select></label>
    </div>;
}

export function CaptureDefaults({settings,change}:Props){
    return <>
        <h3>输出画面</h3>
        <div className="settings-grid pair">
            <label>默认画幅<select value={settings.ratio} onChange={e=>change({ratio:e.target.value as Ratio})}>
                {Object.entries(ratios).map(([key,label])=><option key={key} value={key}>{label}</option>)}
            </select></label>
            <label>输出尺寸<select value={settings.resolution} onChange={e=>change({resolution:+e.target.value})}>
                {resolutions.map(n=><option key={n} value={n}>{n}p</option>)}
            </select></label>
        </div>
        <small>尺寸按短边计算。自由画幅默认使用整个视口。</small>
        <CaptureQuality settings={settings} change={change}/>
        <h3>动画录制</h3>
        <RecordingDefaults settings={settings} change={change}/>
        <details className="settings-advanced">
            <summary>选模卡片</summary>
            <small>固定 52∶90，尺寸按高度计算。关闭背景与边框可导出透明底。</small>
            <div className="settings-checks">
                <label><input type="checkbox" checked={settings.art} onChange={e=>change({art:e.target.checked})}/>背景与边框</label>
                <label><input type="checkbox" checked={settings.names} onChange={e=>change({names:e.target.checked})}/>模型名称</label>
            </div>
        </details>
    </>;
}
