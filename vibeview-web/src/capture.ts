import * as T from 'three';
import {axisPosition,type Axis} from './cameraAxes.ts';
import type {EffectSample} from './effectAssets.ts';
import {EffectRenderer} from './effectRenderer.ts';

export const maxCaptureEdge=8192,maxCapturePixels=16*1024*1024;
export interface CaptureRect { x:number;y:number;width:number;height:number }
type View=T.PerspectiveCamera|T.OrthographicCamera;
export interface CaptureCamera {
    view:View;target:T.Vector3;width:number;height:number;
    center:T.Vector3;radius:number;gridSpan:number;minDistance:number;maxDistance:number;
}
export interface CaptureOptions {
    width:number;height:number;crop?:CaptureRect;camera?:CaptureCamera;
    antialias?:boolean;background?:string;grid?:boolean;lighting?:boolean;effects?:boolean;
}
export interface CaptureFrame {
    readonly width:number;readonly height:number;readonly camera:CaptureCamera;
    render(options:CaptureOptions):HTMLCanvasElement;
    dispose():void;
}
export type CaptureStream=Pick<CaptureFrame,'render'|'dispose'>;

export function checkCaptureSize(width:number,height:number){
    if(!Number.isInteger(width)||!Number.isInteger(height)||width<1||height<1 ||
       width>maxCaptureEdge||height>maxCaptureEdge||width*height>maxCapturePixels)
        throw Error('截图尺寸须为正整数，单边最多 8192 像素，总面积最多 16777216 像素');
}

// Top-left normalized viewport coordinates survive CSS scaling and DPR changes.
// Fit the output inside the chosen area without changing the pixel aspect ratio.
export function captureCrop(width:number,height:number,outWidth:number,outHeight:number,
    crop:CaptureRect={x:0,y:0,width:1,height:1}):CaptureRect {
    const {x,y,width:w,height:h}=crop;
    if(![x,y,w,h,width,height,outWidth,outHeight].every(Number.isFinite) ||
       Math.min(w,h,width,height,outWidth,outHeight)<=0 || x<0 || y<0 || x+w>1+1e-8 || y+h>1+1e-8)
        throw Error('请选择视口内的有效截图区域');
    const ratio=outWidth*height/(outHeight*width);
    const cw=Math.min(w,h*ratio),ch=Math.min(h,w/ratio);
    return {x:x+(w-cw)/2,y:y+(h-ch)/2,width:cw,height:ch};
}

type Move={kind:'orbit'|'pan';dx:number;dy:number}|{kind:'zoom';factor:number}|{kind:'axis';axis:Axis};
// The source camera never belongs to OrbitControls. Motion is in units of
// image height, so a locked shot and a freely inspected shot can coexist.
export function moveCapture(camera:CaptureCamera,action:Move):CaptureCamera {
    const view=camera.view.clone(),target=camera.target.clone();
    const offset=view.position.clone().sub(target),distance=offset.length();
    if(action.kind==='orbit'){
        const angles=new T.Spherical().setFromVector3(offset);
        angles.theta-=action.dx*2*Math.PI;
        angles.phi=T.MathUtils.clamp(angles.phi-action.dy*2*Math.PI,.01,Math.PI-.01);
        view.position.setFromSpherical(angles).add(target);
    }else if(action.kind==='pan'){
        const height=view instanceof T.PerspectiveCamera?2*distance*Math.tan(view.fov*Math.PI/360):view.top-view.bottom;
        const shift=new T.Vector3(-action.dx,action.dy,0).applyQuaternion(view.quaternion).multiplyScalar(height/view.zoom);
        target.add(shift);view.position.add(shift);
    }else if(action.kind==='zoom'){
        if(!Number.isFinite(action.factor)||action.factor<=0)throw Error('截图缩放比例无效');
        if(view instanceof T.OrthographicCamera)view.zoom=T.MathUtils.clamp(view.zoom/action.factor,.01,100);
        else view.position.copy(target).add(offset.setLength(T.MathUtils.clamp(distance*action.factor,
            camera.minDistance,camera.maxDistance)));
    }else if(action.kind==='axis')view.position.copy(axisPosition(action.axis,view.position,target));
    view.lookAt(target);
    if(view instanceof T.PerspectiveCamera){
        const depth=camera.center.clone().sub(view.position).dot(view.getWorldDirection(new T.Vector3()));
        view.near=Math.max(camera.radius*.003,depth-camera.radius*1.1);
        view.far=Math.max(view.near*2,depth+camera.radius*1.1+camera.gridSpan);
    }
    view.updateProjectionMatrix();
    view.updateMatrixWorld();
    return {...camera,view,target};
}

// Preserve the existing off-axis projection used to keep the model clear of
// floating viewport controls. Tiles share one frustum, including on the card.
export function cropCamera(camera:CaptureCamera,crop:CaptureRect){
    const view=camera.view.clone();
    const prior=view.view?.enabled?view.view:null;
    const w=prior?.width??camera.width,h=prior?.height??camera.height;
    view.setViewOffset(prior?.fullWidth??w,prior?.fullHeight??h,
        (prior?.offsetX??0)+crop.x*w,(prior?.offsetY??0)+crop.y*h,crop.width*w,crop.height*h);
    return view;
}

// WebGL returns bottom-up, premultiplied display RGB. Canvas ImageData expects
// top-down straight alpha. Undo coverage only once, after the MSAA resolve.
export function unpackCapture(pixels:Uint8Array,width:number,height:number){
    const stride=width*4;
    for(let y=0;y<Math.ceil(height/2);y++){
        let top=y*stride,bottom=(height-1-y)*stride;
        const end=top+stride;
        for(;top<end;top+=4,bottom+=4){
            const a=pixels[top+3],b=pixels[bottom+3];
            for(let c=0;c<3;c++){
                const t=pixels[top+c],s=pixels[bottom+c];
                pixels[top+c]=b===255?s:b?Math.min(255,Math.round(s*255/b)):0;
                pixels[bottom+c]=a===255?t:a?Math.min(255,Math.round(t*255/a)):0;
            }
            pixels[top+3]=b;pixels[bottom+3]=a;
        }
    }
}

interface Surface {
    id:number;order:number;world:T.Matrix4;geometry:T.BufferGeometry;
    source:T.MeshBasicMaterial & {id:number};color:T.Color;opacity:number;
}
type Grid=T.Mesh<T.PlaneGeometry,T.ShaderMaterial>;
type Lines=T.Mesh<T.BufferGeometry,T.MeshBasicMaterial>;

// Render targets normally receive *linear* values. The preview shaders apply
// their lighting in display RGB after conversion. Use the same conversion
// before lighting and blending here, including for grid and speed lines.
function displayMaterial<M extends T.Material>(source:M,lighting:{value:boolean},partial=false):M {
    const material=source.clone();
    const key=source.customProgramCacheKey()+'-capture-'+partial;
    material.customProgramCacheKey=()=>key;
    material.onBeforeCompile=(shader,renderer)=>{
        source.onBeforeCompile(shader,renderer);
        if(shader.uniforms.vanillaLighting)shader.uniforms.vanillaLighting=lighting;
        shader.fragmentShader=shader.fragmentShader.replace('#include <colorspace_fragment>',
            'gl_FragColor = sRGBTransferOETF(gl_FragColor);');
        if(partial)shader.fragmentShader=shader.fragmentShader.replace('#include <alphatest_fragment>',
            'if (diffuseColor.a >= 1.0 || diffuseColor.a <= 0.0) discard;');
    };
    return material;
}

function captureMaterials(surface:Surface,lighting:{value:boolean}){
    const {source,color,opacity}=surface;
    const mixed=source.alphaToCoverage && !!source.map;
    const materials:T.MeshBasicMaterial[]=[];
    // An alpha-to-coverage threshold is useful for interactive cutouts, but
    // would quantize a translucent strand or a scripted fade in a PNG. Let
    // opaque texels write depth first, then blend the remaining texels once.
    if(opacity===1){
        const solid=displayMaterial(source,lighting);
        solid.color.copy(color);
        solid.opacity=1;
        solid.transparent=false;
        solid.depthWrite=true;
        solid.alphaToCoverage=false;
        solid.alphaTest=mixed?1:0;
        materials.push(solid);
    }
    if(mixed||opacity<1){
        const soft=displayMaterial(source,lighting,true);
        soft.color.copy(color);
        soft.opacity=opacity;
        soft.transparent=true;
        soft.depthWrite=false;
        soft.alphaToCoverage=false;
        soft.alphaTest=0;
        soft.forceSinglePass=true;
        materials.push(soft);
    }
    return materials;
}

function createTile(width:number,height:number,samples:number){
    const bytes=new Uint8Array(width*height*4);
    const tile=new ImageData(new Uint8ClampedArray(bytes.buffer),width,height);
    const target=new T.WebGLRenderTarget(width,height,{
        samples,resolveDepthBuffer:false,resolveStencilBuffer:false
    });
    return {target,tile,bytes};
}
interface TilePool { buffer?:ReturnType<typeof createTile> }
function renderCapture(renderer:T.WebGLRenderer,scene:T.Scene,camera:CaptureCamera,options:CaptureOptions,pool?:TilePool,
    sample?:EffectSample,effects?:EffectRenderer){
    const {width,height,background}=options;
    checkCaptureSize(width,height);
    const crop=captureCrop(camera.width,camera.height,width,height,options.crop);
    if(background && !/^#[0-9a-f]{6}$/i.test(background))throw Error('截图背景色无效');
    scene.background=background?new T.Color().setHex(parseInt(background.slice(1),16),T.LinearSRGBColorSpace):null;
    const gl=renderer.getContext();
    if(gl.isContextLost())throw Error('渲染已中断，请重新打开截图');
    const canvas=document.createElement('canvas');
    canvas.width=width;canvas.height=height;
    // Readback and encoding are CPU consumers. Keeping the destination on
    // that path avoids an extra upload and device-dependent alpha rounding.
    const context=canvas.getContext('2d',{willReadFrequently:true});
    if(!context)throw Error('无法创建截图画布，请降低分辨率');

    // A full 4K multisample framebuffer alone would need hundreds of MiB.
    // Bound the temporary GPU and readback storage independently of output.
    // A screen pass must sample its neighbours across any tile boundary.
    // Render the entire view once; multisampling belongs to the source pass.
    if(sample)effects!.checkSize(renderer,width,height,sample);
    const tw=sample?width:Math.min(width,1024),th=sample?height:Math.min(height,1024);
    const samples=sample||options.antialias===false?0:Math.min(4,renderer.capabilities.maxSamples);
    let buffer=pool?.buffer;
    if(!buffer || buffer.target.width!==tw || buffer.target.height!==th || buffer.target.samples!==samples){
        buffer?.target.dispose();
        buffer=createTile(tw,th,samples);
        if(pool)pool.buffer=buffer;
    }
    const {target,tile,bytes}=buffer;
    const previous=renderer.getRenderTarget(),face=renderer.getActiveCubeFace(),level=renderer.getActiveMipmapLevel();
    const {calls,triangles,points,lines}=renderer.info.render;
    try{
        renderer.setRenderTarget(target);
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)
            throw Error('设备无法分配截图缓冲区，请关闭抗锯齿后重试');
        for(let y=0;y<height;y+=th)for(let x=0;x<width;x+=tw){
            // readRenderTargetPixels restores the resolved framebuffer. Bind
            // the multisample draw framebuffer again before the next tile.
            if(x||y)renderer.setRenderTarget(target);
            const view=cropCamera(camera,{
                x:crop.x+crop.width*x/width,y:crop.y+crop.height*y/height,
                width:crop.width*tw/width,height:crop.height*th/height,
            });
            if(sample)effects!.render(renderer,scene,view,sample,tw,th,options.antialias!==false);
            else renderer.render(scene,view);
            renderer.readRenderTargetPixels(target,0,0,tw,th,bytes);
            if(gl.isContextLost())throw Error('渲染中断，请降低分辨率后重试');
            unpackCapture(bytes,tw,th);
            context.putImageData(tile,x,y);
        }
        return canvas;
    }finally{
        renderer.setRenderTarget(previous,face,level);
        if(!pool)target.dispose();
        // Keep Three's internal frame sequence monotonic for its GPU caches.
        Object.assign(renderer.info.render,{calls,triangles,points,lines});
    }
}

// Reuse storage while playing. This hook runs only after a real draw. In
// particular, intervening capped simulation ticks, Jolt replies, editor
// changes and OrbitControls updates must not change the displayed sample.
export class LastDraw {
    private effects?:EffectSample;
    private camera?:CaptureCamera;
    private size=new T.Vector2();
    private lighting=false;
    private gridWorld=new T.Matrix4();
    private gridCount=0;
    private lines?:Lines;
    private surfaces:Surface[]=[];
    private count=0;
    private serial=0;
    private frames=new Set<CaptureFrame>();
    private remember=(node:T.Object3D)=>{
        // The visible hierarchy is authoritative. RigidBatches disables layer
        // zero on its sources and culls per-camera. Keep even off-screen
        // sources so a subsequent independent shot can orbit behind the rig.
        if(!(node instanceof T.Mesh) || !node.userData.baseMaterial)return;
        const source=node.material as Surface['source'];
        const slot=this.surfaces[this.count++]??={id:0,order:0,world:new T.Matrix4(),
            geometry:node.geometry,source,color:new T.Color(),opacity:1};
        slot.id=node.id;slot.order=node.renderOrder;
        slot.world.copy(node.matrixWorld);
        slot.geometry=node.geometry;slot.source=source;
        slot.color.copy(source.color);slot.opacity=source.opacity;
    };

    record(renderer:T.WebGLRenderer,model:T.Group,view:View,
        controls:{target:T.Vector3;minDistance:number;maxDistance:number},
        lighting:boolean,center:T.Vector3,radius:number,gridSpan:number,grid:Grid,streaks?:Lines,effects?:EffectSample){
        this.serial++;
        this.effects=effects;
        this.count=0;
        model.traverseVisible(this.remember);
        renderer.getSize(this.size);
        const camera=this.camera??={view:view.clone(),target:new T.Vector3(),width:0,height:0,
            center:new T.Vector3(),radius,gridSpan,minDistance:0,maxDistance:0};
        camera.view.copy(view,false);
        camera.width=this.size.x;camera.height=this.size.y;
        if(view instanceof T.PerspectiveCamera)camera.target.copy(controls.target);
        else camera.target.set(0,0,0);
        camera.center.copy(center);camera.radius=radius;camera.gridSpan=gridSpan;
        camera.minDistance=controls.minDistance;camera.maxDistance=controls.maxDistance;
        this.lighting=lighting;
        this.gridWorld.copy(grid.matrixWorld);
        this.gridCount=grid.material.uniforms.count.value;
        if(this.lines)this.lines.visible=false;
        if(streaks?.visible){
            const lines=this.lines??=new T.Mesh(streaks.geometry.clone(),streaks.material);
            lines.visible=true;
            lines.matrix.copy(streaks.matrixWorld);
            const range=streaks.geometry.drawRange;
            lines.geometry.setDrawRange(range.start,range.count);
            for(const key of ['position','color'])
                lines.geometry.attributes[key].array.set(streaks.geometry.attributes[key].array);
        }
    }

    cameraCopy():CaptureCamera {
        const current=this.camera;
        if(!current || !current.width || !current.height)throw Error('画面尚未绘制完成，请稍后重试');
        return {...current,view:current.view.clone(),target:current.target.clone(),center:current.center.clone()};
    }

    capture(renderer:T.WebGLRenderer,grid:Grid,tracking=false):CaptureFrame {
        const camera=this.cameraCopy();
        const scene=new T.Scene();
        const original=this.lighting,lighting={value:original};
        const pool:TilePool|undefined=tracking?{}:undefined;
        let effects:EffectRenderer|undefined,sample:EffectSample|undefined;
        const cache=new Map<T.MeshBasicMaterial,{materials:T.MeshBasicMaterial[];serial:number;opaque:boolean}>();
        const bodies=new Map<T.BufferGeometry,T.Mesh[]>();
        const floor=new T.Mesh(grid.geometry,displayMaterial(grid.material,lighting));
        floor.matrixAutoUpdate=false;
        scene.add(floor);
        let lines:Lines|undefined;
        let serial=-1,hasLines=false;
        const sync=()=>{
            if(serial===this.serial)return;
            serial=this.serial;
            sample=this.effects;
            for(const group of bodies.values())for(const mesh of group)mesh.visible=false;
            const surfaces=this.surfaces.slice(0,this.count).sort((a,b)=>a.source.id-b.source.id||a.id-b.id);
            for(const surface of surfaces){
                const {geometry,source,opacity}=surface;
                const opaque=opacity===1;
                let entry=cache.get(source);
                if(!entry||entry.opaque!==opaque){
                    if(entry)for(const material of entry.materials)material.dispose();
                    entry={materials:captureMaterials(surface,lighting),serial,opaque};
                    cache.set(source,entry);
                }else if(entry.serial!==serial){
                    entry.serial=serial;
                    for(const material of entry.materials){
                        material.color.copy(surface.color);
                        material.opacity=opacity;
                    }
                }
                let group=bodies.get(geometry);
                if(!group)bodies.set(geometry,group=[]);
                for(const [index,material] of entry.materials.entries()){
                    let mesh=group[index];
                    if(!mesh){
                        mesh=group[index]=new T.Mesh(geometry,material);
                        mesh.matrixAutoUpdate=false;
                        mesh.renderOrder=surface.order;
                        scene.add(mesh);
                    }
                    mesh.material=material;
                    mesh.visible=true;
                    mesh.matrix.copy(surface.world);
                }
            }
            for(const [source,entry] of cache)if(entry.serial!==serial){
                for(const material of entry.materials)material.dispose();
                cache.delete(source);
            }
            floor.matrix.copy(this.gridWorld);
            floor.material.uniforms.count.value=this.gridCount;
            hasLines=!!this.lines?.visible;
            if(this.lines?.visible){
                if(!lines){
                    lines=new T.Mesh(this.lines.geometry.clone(),displayMaterial(this.lines.material,lighting));
                    lines.frustumCulled=false;
                    lines.matrixAutoUpdate=false;
                    scene.add(lines);
                }
                const range=this.lines.geometry.drawRange;
                lines.geometry.setDrawRange(range.start,range.count);
                for(const key of ['position','color']){
                    const attribute=lines.geometry.attributes[key];
                    attribute.array.set(this.lines.geometry.attributes[key].array);
                    attribute.needsUpdate=true;
                }
                lines.matrix.copy(this.lines.matrix);
            }
        };
        if(!tracking)sync();
        const frame:CaptureFrame={
            width:camera.width,height:camera.height,camera,
            render:options=>{
                if(!this.frames.has(frame))throw Error('截图已关闭或模型已改变，请重新取景');
                if(tracking)sync();
                lighting.value=options.lighting??(tracking?this.lighting:original);
                floor.visible=!!(options.background&&options.grid&&camera.view instanceof T.PerspectiveCamera);
                if(lines)lines.visible=hasLines&&!!options.effects;
                if(sample)effects??=new EffectRenderer();
                return renderCapture(renderer,scene,options.camera??(tracking?this.camera!:camera),options,pool,sample,effects);
            },
            dispose:()=>{
                if(!this.frames.delete(frame))return;
                for(const entry of cache.values())for(const material of entry.materials)material.dispose();
                cache.clear();bodies.clear();
                if(pool){pool.buffer?.target.dispose();pool.buffer=undefined}
                effects?.dispose();sample=undefined;
                floor.material.dispose();
                lines?.geometry.dispose();lines?.material.dispose();
                scene.clear();
            },
        };
        this.frames.add(frame);
        return frame;
    }

    // Model geometry and the texture are shared, immutable for this lifetime.
    // Release the capture materials before their owner replaces either one.
    clear(){
        for(const frame of this.frames)frame.dispose();
        this.surfaces.length=this.count=0;
        this.effects=undefined;
        this.camera=undefined;
        this.lines?.geometry.dispose();
        this.lines=undefined;
    }
}
