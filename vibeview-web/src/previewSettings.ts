export const strategies={all:'全部播放',interactive:'仅悬停或选中',still:'静态预览'};
export const rates=[5,10,15,20,24,30,60];
export const detailRates=[0,24,30,60,90,120,144];
export const scales=[.5,.75,1,1.25,1.5,2];
export interface PreviewSettings {
    strategy:keyof typeof strategies;
    rate:number;
    activeRate:number;
    detailRate:number;
    scale:number;
    gpu:'default'|'high-performance';
    antialias:boolean;
    reduceMotion:boolean;
    speedLines:boolean;
}
export const defaultPreview:PreviewSettings={
    strategy:'all',rate:15,activeRate:30,detailRate:0,scale:1,gpu:'default',antialias:true,reduceMotion:false,
    speedLines:typeof matchMedia==='undefined'||!matchMedia('(prefers-reduced-motion:reduce)').matches,
};
export function readPreview(raw?:Partial<PreviewSettings>):PreviewSettings{
    const pick=(v:unknown,values:number[],fallback:number)=>typeof v==='number'&&values.includes(v)?v:fallback;
    return {
        strategy:typeof raw?.strategy==='string'&&Object.hasOwn(strategies,raw.strategy)?raw.strategy:'all',
        rate:pick(raw?.rate,rates,15),activeRate:pick(raw?.activeRate,rates,30),
        detailRate:pick(raw?.detailRate,detailRates,0),scale:pick(raw?.scale,scales,1),
        gpu:raw?.gpu==='high-performance'?raw.gpu:'default',
        antialias:raw?.antialias!==false,reduceMotion:raw?.reduceMotion===true,
        speedLines:typeof raw?.speedLines==='boolean'?raw.speedLines:defaultPreview.speedLines,
    };
}

// Only the rendering path is throttled. Advance the next deadline from the
// previous one to avoid losing a frame on every fractional refresh interval.
export function nextDraw(now:number,deadline:number,rate:number){
    if(!rate)return now;
    const step=1000/rate;
    return deadline>0 && now-deadline<step?deadline+step:now+step;
}

export function gpuLabel(gl:WebGLRenderingContext|WebGL2RenderingContext){
    try{
        const ext=gl.getExtension('WEBGL_debug_renderer_info');
        const label=ext && gl.getParameter(ext.UNMASKED_RENDERER_WEBGL);
        if(typeof label==='string'&&label.trim()){
            const software=/swiftshader|llvmpipe|softpipe|software|microsoft basic render|\bwarp\b/i.test(label);
            return {label,software};
        }
    }catch{/* A browser may intentionally withhold the adapter name. */}
    return {label:'未知',software:false};
}

// Kept in memory only. Never persist a device name or query a dummy canvas.
export const rendering:{gallery?:ReturnType<typeof gpuLabel>;detail?:ReturnType<typeof gpuLabel>;
    fallback?:boolean;frameMs?:number;calls?:number}={};
