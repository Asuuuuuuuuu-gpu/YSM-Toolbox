import type {CardSource} from './catalogTake.ts';
import type {Bundle} from './types';
import type {CatalogPreview} from './catalog.ts';
import {previewAssets} from './modelDefaults.ts';
import {Viewport} from './scene.ts';

type Context=CanvasRenderingContext2D;
export type CardFrame=ReturnType<CatalogPreview['sample']>;

// Match the two-line nameplate and Minecraft colour runs used by LibraryPanel.
export function nameplate(ctx:Context,label:CardSource['label'],scale:number){
    const size=52*.165*scale, gap=.03*size, max=45*scale;
    const glyphs=label.parts.flatMap(part=>Array.from(part.text,text=>({text,style:part.style})));
    const lines:{width:number;items:{text:string;font:string;color:string;line?:string;width:number}[]}[]=[];
    for(const {text,style} of glyphs){
        const font=(style.fontStyle||'normal')+' '+(style.fontWeight||400)+' '+size+'px "Cascadia Mono",Consolas,"Microsoft YaHei UI",sans-serif';
        ctx.font=font;
        const width=ctx.measureText(text).width+gap;
        let line=lines.at(-1);
        if(!line || line.width+width>max){
            if(lines.length===2){
                const last=line!.items.at(-1);
                if(last)last.text='…';
                break;
            }
            line={width:0,items:[]};
            lines.push(line);
        }
        line.items.push({text,font,color:style.color||'#f3efe0',line:style.textDecorationLine,width});
        line.width+=width;
    }
    ctx.textBaseline='middle';
    lines.forEach((line,i)=>{
        const y=80*scale+(i-(lines.length-1)/2)*size*1.05;
        let x=(52*scale-line.width)/2;
        for(const item of line.items){
            ctx.font=item.font;
            // A WebView without color-mix ignores the next assignment.
            ctx.fillStyle='#202020';
            ctx.fillStyle='color-mix(in srgb,'+item.color+' 25%,black)';
            ctx.fillText(item.text,x+scale,y+scale);
            ctx.fillStyle=item.color;
            ctx.fillText(item.text,x,y);
            if(item.line?.includes('underline'))ctx.fillRect(x,y+.45*size,item.width,.06*size);
            if(item.line?.includes('line-through'))ctx.fillRect(x,y,item.width,.06*size);
            x+=item.width;
        }
    });
}

async function art(url?:string){
    if(!url)return;
    const image=new Image();
    image.src=url;
    try{await image.decode();return image}catch{return undefined}
}

export async function cardLayers(bundle:Bundle){
    const [back,front]=await Promise.all([art(bundle.catalog?.background),art(bundle.catalog?.foreground)]);
    const skipped=[bundle.catalog?.background&&!back&&'背景',bundle.catalog?.foreground&&!front&&'前景'].filter(Boolean);
    return {back,front,warning:skipped.length?'选模'+skipped.join('和')+'图片无法解码，已跳过。':''};
}

// A private viewport keeps the recorder's resolution and clock independent
// of the shared card renderer, and never touches the model in the active tab.
export async function createCardStudio(bundle:Bundle,source:CardSource,signal:AbortSignal){
    const {bones,texture}=previewAssets(source.target,bundle.defaultTexture);
    if(!bones?.length)throw Error('模型缺少可预览的几何');
    const view=new Viewport();
    const dispose=()=>{view.dispose();view.renderer.forceContextLoss()};
    try{
        const [{back,front,warning}]=await Promise.all([cardLayers(bundle),view.texture(texture)]);
        signal.throwIfAborted();
        view.setGeometry(bones,source.target.forceCulling);
        view.setBaseHidden(source.target);
        signal.addEventListener('abort',dispose,{once:true});
        function prepare(canvas:HTMLCanvasElement,scale:number,showArt:boolean,showName:boolean,lighting:boolean){
            view.setVanillaLighting(lighting);
            const render=view.cardFrame(scale,bundle.catalog);
            const w=canvas.width=52*scale,h=canvas.height=90*scale;
            const ctx=canvas.getContext('2d',{willReadFrequently:true});
            if(!ctx)throw Error('无法创建录制画布');
            ctx.imageSmoothingEnabled=false;
            const overlay=document.createElement('canvas');
            overlay.width=w;overlay.height=h;
            const top=overlay.getContext('2d');
            if(!top)throw Error('无法创建选模前景');
            top.imageSmoothingEnabled=false;
            if(showArt && front)top.drawImage(front,0,0,w,h);
            if(showName)nameplate(top,source.label,scale);
            return (frame:CardFrame)=>{
                view.applyEffects(frame.tints);
                view.poseFrame(frame.pose);
                if(showArt){
                    ctx.fillStyle='#434242';
                    ctx.fillRect(0,0,w,h);
                    if(back)ctx.drawImage(back,0,0,w,h);
                }else ctx.clearRect(0,0,w,h);
                const picture=render();
                if(view.renderer.getContext().isContextLost())throw Error('渲染中断，请关闭录制窗口后重试');
                ctx.drawImage(picture,0,0);
                ctx.drawImage(overlay,0,0);
                return ctx;
            };
        }
        return {prepare,warning};
    }catch(error){dispose();throw error}
}
