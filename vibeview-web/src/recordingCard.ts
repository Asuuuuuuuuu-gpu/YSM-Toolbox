import type {Bundle} from './types';
import {cardSource,cardSeek,type CardAction} from './catalogTake';
import {CatalogPreview} from './catalog';
import {Viewport} from './scene';
import {previewAssets} from './modelDefaults';
import {captureCard,drawCapture} from './captureSave';
import type {CaptureOptions,CaptureStream} from './capture';
import type {CaptureSettings} from './captureUi';
import {liveClock} from './captureTimeline';
import type {RecordingEncoder} from './recordEncoder';

export type RecordingCard=Awaited<ReturnType<typeof createRecordingCard>>;
export async function createRecordingCard(bundle:Bundle,signal:AbortSignal){
    const source=cardSource(bundle);
    const {target}=source;
    const {bones,texture}=previewAssets(target,bundle.defaultTexture);
    if(!bones?.length)throw Error('模型缺少选模几何');
    const view=new Viewport();
    let stream:CaptureStream|undefined;
    const dispose=()=>{stream?.dispose();view.dispose();view.renderer.forceContextLoss()};
    try{
        const [layers]=await Promise.all([captureCard(bundle,bundle.catalog?.displayName||bundle.name||'模型'),view.texture(texture)]);
        signal.throwIfAborted();
        view.setGeometry(bones,target.forceCulling);
        view.setBaseHidden(target);
        const mount=view.cardFrame(5,bundle.catalog,true);
        function paint(frame:ReturnType<CatalogPreview['sample']>){
            view.applyEffects(frame.tints);
            view.poseFrame(frame.pose);
            mount();
            stream??=view.captureStream();
        }
        function render(output:CaptureOptions,quality:CaptureSettings){
            return drawCapture(stream!,output,quality,layers);
        }
        // Seeking backwards or crossing a loop boundary starts a fresh GUI
        // controller. Advancing over the endpoint never writes an extra frame.
        function single(id:CardAction,fps:number){
            const seek=cardSeek(source,id,fps);
            return async(time:number,loop:number,task:AbortSignal)=>{
                const frame=await seek(time,loop,task);
                task.throwIfAborted();
                signal.throwIfAborted();
                paint(frame);
            };
        }
        function live(options:{
            output:CaptureOptions;quality:CaptureSettings;signal:AbortSignal;encoder:RecordingEncoder;
            display:HTMLCanvasElement;pointer:{hover:boolean;selected:boolean};maxSeconds:number;
            progress:(t:number)=>void;end:()=>void;fail:(error:Error)=>void;
        }){
            const {output,quality,encoder,signal,pointer,display,maxSeconds,progress,end,fail}=options;
            const ctx=display.getContext('2d');
            if(!ctx)throw Error('无法打开选模预览');
            const player=new CatalogPreview(target,source.actions,source.disableRotation);
            const clock=liveClock(quality.fps,performance.now());
            let request=0,last=0,stopped=false;
            const visibility=()=>clock.visibility(document.hidden,performance.now());
            const stop=()=>{
                stopped=true;
                cancelAnimationFrame(request);
                document.removeEventListener('visibilitychange',visibility);
                signal.removeEventListener('abort',stop);
                return Math.min(clock.elapsed(performance.now()),maxSeconds);
            };
            const frame=(stamp:number)=>{
                if(stopped)return;
                try{
                    if(encoder.error)throw encoder.error;
                    if(encoder.full||clock.elapsed(stamp)>=maxSeconds){end();return}
                    const time=clock.next(stamp);
                    if(time!==undefined){
                        paint(player.sample(time-last,pointer.hover,pointer.selected));
                        last=time;
                        ctx.clearRect(0,0,display.width,display.height);
                        const draw=(options:CaptureOptions)=>{
                            const picture=render(options,quality);
                            ctx.drawImage(picture,0,0,display.width,display.height);
                            return picture;
                        };
                        if(!encoder.offer(()=>draw(output),time))draw({width:260,height:450,lighting:output.lighting}).width=0;
                        progress(time);
                    }
                    request=requestAnimationFrame(frame);
                }catch(e){stop();fail(e as Error)}
            };
            signal.addEventListener('abort',stop,{once:true});
            document.addEventListener('visibilitychange',visibility);
            frame(performance.now());
            return {stop};
        }
        signal.addEventListener('abort',dispose,{once:true});
        return {source,single,live,render,layers,raw:(options:CaptureOptions)=>stream!.render(options)};
    }catch(e){dispose();throw e}
}
