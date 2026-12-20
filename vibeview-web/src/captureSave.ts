import type {CaptureStream,CaptureOptions} from './capture';
import type {CaptureSettings} from './captureUi';
import {cardLayers,nameplate} from './catalogCanvas';
import {catalogLabel} from './catalog';
import type {Bundle} from './types';

export async function captureCard(bundle:Bundle,label:string){
    return {...await cardLayers(bundle),label:catalogLabel(label)};
}
export type CardLayers=Awaited<ReturnType<typeof captureCard>>;

export function drawCapture(frame:CaptureStream,options:CaptureOptions,settings:CaptureSettings,card?:CardLayers){
    const {antialias,transparent,color,grid,effects,art,names}=settings;
    if(!card)return frame.render({...options,antialias,background:transparent?undefined:color,grid:!transparent&&grid,effects});
    const canvas=document.createElement('canvas');
    const w=canvas.width=options.width,h=canvas.height=options.height;
    const ctx=canvas.getContext('2d');
    if(!ctx)throw Error('无法创建选模画布');
    ctx.imageSmoothingEnabled=false;
    if(art){
        ctx.fillStyle='#434242';
        ctx.fillRect(0,0,w,h);
        if(card.back)ctx.drawImage(card.back,0,0,w,h);
    }
    const image=frame.render({width:w,height:Math.max(1,Math.round(h*70/90)),antialias,lighting:options.lighting});
    ctx.drawImage(image,0,0);
    image.width=0;
    if(art&&card.front)ctx.drawImage(card.front,0,0,w,h);
    if(names)nameplate(ctx,card.label,w/52);
    return canvas;
}

export async function encodePng(image:HTMLCanvasElement,signal:AbortSignal){
    try{
        signal.throwIfAborted();
        const file=await new Promise<Blob|null>(resolve=>image.toBlob(resolve,'image/png'));
        signal.throwIfAborted();
        if(!file?.size)throw Error('无法生成 PNG，请减小尺寸后重试');
        return file;
    }finally{image.width=0}
}
