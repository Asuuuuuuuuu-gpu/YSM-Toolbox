import type {Tint} from './feedback';
import {catalogCamera} from './catalogCamera';
import type {PoseFrame} from './pose';
import {JoltSession,type JoltStatus} from './jolt';
import type {PhysicsWrite} from './physicsParameters';
import type {Runtime} from './runtime';
import {hasJolt} from './platform';
import {openPhysics} from '@toolbox/physics';
import {previewAssets} from './modelDefaults';
import * as T from 'three';
import {OrbitControls} from 'three/addons/controls/OrbitControls.js';
import {axisPosition,mouseActions,type Axis} from './cameraAxes';
import {defaults,dragAction,dragBindings,type Bindings,type PointerMode} from './bindings';
import {guardDragMenu} from './dragMenu';
import {defaultPreview,gpuLabel,nextDraw,rendering,type PreviewSettings} from './previewSettings';
import type {BonePose} from './layers';
import {collapsedQuad, cubeSurface, fullUv, inspectTexture, sharedInteriorFaces,
    type FaceTexture, type InspectTexture, type JoinedFace} from './faces';
import type {Bone,Bundle,Target} from './types';
import type {Motion,Point} from './physics';
import {isHead,pointerAngles,type HeadAngles} from './look';
import {SpeedLines} from './speedLines';
import {RigidBatches} from './rigidBatch';
import {boneParents} from './boneHierarchy';
import {PoseEditor} from './poseEditor';
import {PoseOverlay} from './poseOverlay';
import {LastDraw,type CaptureCamera,type CaptureStream} from './capture';
import type {EffectFrame} from './effectFrame';
import {EffectAssets,type EffectSample} from './effectAssets';
import {EffectRenderer} from './effectRenderer';

const rad=Math.PI/180;
const fitDirection=new T.Vector3(.16,.12,-1).normalize();
const fitRight=new T.Vector3().crossVectors(T.Object3D.DEFAULT_UP,fitDirection).normalize();
const fitUp=new T.Vector3().crossVectors(fitDirection,fitRight);
const newPose=():BonePose=>({rotation:[0,0,0],position:[0,0,0],scale:[1,1,1]});
function previewMaterial(lighting:{value:boolean},parameters: T.MeshBasicMaterialParameters) {
    const material = new T.MeshBasicMaterial(parameters);
    material.onBeforeCompile = shader => {
        shader.uniforms.vanillaLighting=lighting;
        // The geometric normal follows mirrored/scaled bones and the visible
        // side of thin faces. Keep the flat, two-light response in display RGB.
        const varyings='varying vec4 vFaceUvBounds; varying vec3 vFaceWorld;\n';
        shader.vertexShader = 'attribute vec4 faceUvBounds;\n' + varyings +
            shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvFaceUvBounds = faceUvBounds;')
                .replace('#include <project_vertex>',`#include <project_vertex>
                    vFaceWorld = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
        shader.fragmentShader = 'uniform bool vanillaLighting;\n' + varyings + shader.fragmentShader.replace(
            '#include <map_fragment>', T.ShaderChunk.map_fragment.replace(
                'texture2D( map, vMapUv )', 'texture2D( map, clamp(vMapUv, vFaceUvBounds.xy, vFaceUvBounds.zw) )'))
            .replace('#include <clipping_planes_fragment>',`#include <clipping_planes_fragment>
                float faceLight = 1.0;
                if (vanillaLighting) {
                    vec3 area = cross(dFdx(vFaceWorld), dFdy(vFaceWorld));
                    vec3 n = area * inversesqrt(max(dot(area, area), 1e-30));
                    float a = max(0.0, dot(n, normalize(vec3(0.2, 1.0, -0.7))));
                    float b = max(0.0, dot(n, normalize(vec3(-0.2, 1.0, 0.7))));
                    faceLight = min(1.0, 0.4 + 0.6 * (a + b));
                }`)
            // Keep the same display-space lighting when the first pass is
            // redirected to an ordinary (linear by default) effect target.
            .replace('#include <colorspace_fragment>', 'gl_FragColor=sRGBTransferOETF(gl_FragColor);\ngl_FragColor.rgb *= faceLight;');
    };
    return material;
}

interface PreviewFace extends JoinedFace {
    texture: FaceTexture;
    buffer: MeshBuffer;
}

class MeshBuffer {
    private positions: number[] = [];
    private uvs: number[] = [];
    private uvBounds: number[] = [];
    private indices: number[] = [];

    quad({cube, offset, texture}: PreviewFace, pivot: T.Vector3) {
        const start = this.positions.length / 3;
        for (let i = offset; i < offset + 4; i++) {
            const pi = cube.pi[i] * 3, ui = cube.ui[i] * 2;
            this.positions.push(cube.pos[pi] - pivot.x, cube.pos[pi + 1] - pivot.y, cube.pos[pi + 2] - pivot.z);
            this.uvs.push(cube.uv[ui], 1 - cube.uv[ui + 1]);
            this.uvBounds.push(...texture.bounds);
        }
        this.indices.push(start, start + 1, start + 2, start, start + 2, start + 3);
    }

    mesh(material: T.Material) {
        if (!this.indices.length) return undefined;
        const geometry = new T.BufferGeometry();
        geometry.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3));
        geometry.setAttribute('uv', new T.Float32BufferAttribute(this.uvs, 2));
        geometry.setAttribute('faceUvBounds', new T.Float32BufferAttribute(this.uvBounds, 4));
        geometry.setIndex(this.indices);
        geometry.computeBoundingBox();
        return new T.Mesh(geometry, material);
    }
}

export class Viewport {
    readonly renderer:T.WebGLRenderer;
    private static catalogRenderer?:T.WebGLRenderer;
    private static mountedCards=0;
    readonly cardCanvas?:HTMLCanvasElement;
    private static catalogKey='';
    static card(preview=defaultPreview,gpuFallback?:()=>void){return new Viewport(undefined,true,preview,gpuFallback)}
    readonly camera = new T.PerspectiveCamera(35, 1, .1, 40);
    readonly scene = new T.Scene();
    readonly controls: OrbitControls;
    private model = new T.Group();
    private readonly batches=new RigidBatches();
    private nodes = new Map<string, T.Group>();
    private heads:T.Group[]=[];
    private bones: Bone[] = [];
    private inspect?: InspectTexture;
    private forceCulling = false;
    private map: T.Texture | null = null;
    private readonly lighting={value:false};
    setVanillaLighting(enabled:boolean){this.lighting.value=enabled;this.invalidate()}
    private solidFront = previewMaterial(this.lighting,{side: T.FrontSide});
    private solidDouble = previewMaterial(this.lighting,{side: T.DoubleSide});
    private cutoutFront = previewMaterial(this.lighting,{side: T.FrontSide, alphaTest: .08, alphaToCoverage: true});
    private cutoutDouble = previewMaterial(this.lighting,{side: T.DoubleSide, alphaTest: .08, alphaToCoverage: true});
    // Inward winding keeps the far side. Test it after ordinary geometry and
    // give the base surface priority at equal or almost equal depth.
    private shell = previewMaterial(this.lighting,{side: T.FrontSide, depthFunc: T.LessDepth,
        polygonOffset: true, polygonOffsetUnits: 1,
        alphaTest: .08, alphaToCoverage: true});
    private materials = [this.solidFront, this.solidDouble, this.cutoutFront, this.cutoutDouble, this.shell];
    private resize?: ResizeObserver;
    private textureVersion = 0;
    // Derivative-based line widths avoid the distant end of a grid line
    // vanishing when one endpoint crosses the near plane.
    private grid = new T.Mesh(new T.PlaneGeometry(1,1).rotateX(-Math.PI/2),new T.ShaderMaterial({
        transparent:true,depthWrite:false,side:T.DoubleSide,
        uniforms:{count:{value:32},tint:{value:new T.Color(0x7698c6)}},
        vertexShader:`
            varying vec2 point;
            void main(){
                point=position.xz;
                gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
            }`,
        fragmentShader:`
            varying vec2 point;
            uniform vec3 tint;
            uniform float count;
            void main(){
                vec2 pos=point*count;
                vec2 edge=max(fwidth(pos),vec2(.00001));
                vec2 d=abs(fract(pos-.5)-.5)/edge;
                vec2 lines=(1.-smoothstep(vec2(.1),vec2(1.),d))*(1.-smoothstep(vec2(.25),vec2(.5),edge));
                float fade=1.-smoothstep(.1,.49,length(point));
                gl_FragColor=vec4(tint,.4*max(lines.x,lines.y)*fade);
                gl_FragColor=sRGBTransferOETF(gl_FragColor);
            }`
    }));
    private autoFrame=true;
    private fitDistance=0;
    private poseDistance=0;
    private corner=new T.Vector3();
    private availableWidth=1;
    private availableHeight=1;
    showGrid(visible:boolean){this.grid.visible=visible;this.invalidate()}
    private bounds = new T.Box3();
    private meshBounds = new T.Box3();
    private center = new T.Vector3();
    private size = new T.Vector3();
    private cameraDirection = new T.Vector3();
    private radius = 1;
    private ground = Infinity;
    private gridSpan = 5;
    private rig?:JoltSession;
    private overlay?:PoseOverlay;
    private unsubscribePose?:()=>void;
    private hiddenParts?:ReadonlySet<string>;
    private hiddenBase?:ReadonlySet<string>;
    private effectAssets?:EffectAssets;
    private effectFrame?:EffectFrame;
    private effectRenderer?:EffectRenderer;
    private readonly antialias:boolean;
    private mainEffects=false;
    setBaseHidden(target:Target){
        const names=target.effects?.hide_base_bones;
        if(!this.hiddenBase&&!names?.length)return;
        this.hiddenBase=names?.length?new Set(names):undefined;
        this.updatePartVisibility();
    }
    private clearEffects(){
        this.effectAssets?.dispose();
        this.effectRenderer?.dispose();
        this.effectAssets=undefined;
        this.effectRenderer=undefined;
        this.effectFrame=undefined;
    }
    async setEffects(target:Target,geometry:string,skin:string,warn?:(reason:string)=>void){
        if(this.effectAssets)this.lastFrame.clear();
        this.clearEffects();
        this.mainEffects=geometry==='main';
        if(this.mainEffects)this.setBaseHidden(target);
        else if(this.hiddenBase){this.hiddenBase=undefined;this.updatePartVisibility()}
        const assets=this.effectAssets=new EffectAssets(target,this.mainEffects?skin:undefined,warn);
        await assets.load(this.renderer.capabilities.maxTextureSize);
        if(this.effectAssets===assets)this.invalidate();
    }
    setEffectFrame(frame?:EffectFrame){
        if(!this.effectFrame&&!frame)return;
        if(!frame){this.effectRenderer?.dispose();this.effectRenderer=undefined}
        this.effectFrame=frame;
        this.invalidate();
    }
    private sampleEffects(){
        const frame=this.effectFrame;
        if(!frame||!this.effectAssets)return;
        return this.effectAssets.sample(frame,this.model,this.bones,this.nodes,this.map,
            this.overlay?this.overlay.editor.hidden.model:this.hiddenParts,this.tints,this.forceCulling,this.mainEffects,this.inspect);
    }
    private isPartVisible(name:string){
        const hidden=this.overlay?this.overlay.editor.hidden.model:this.hiddenParts;
        return !this.hiddenBase?.has(name) && !hidden?.has(name) && this.tints.get(name)?.alpha!==0;
    }
    setHiddenParts(hidden?:ReadonlySet<string>){
        const next=hidden?.size?hidden:undefined;
        if(!this.hiddenParts && !next)return;
        this.hiddenParts=next;
        if(!this.overlay)this.updatePartVisibility();
    }
    freezePose(hiddenParts?:ReadonlySet<string>){
        return new PoseEditor(this.bones,this.nodes,this.model.position,this.radius*2,hiddenParts);
    }
    editPose(editor?:PoseEditor){
        if(this.overlay?.editor===editor)return;
        this.releaseGrab();
        this.unsubscribePose?.();
        this.unsubscribePose=undefined;
        this.overlay?.dispose();
        this.overlay=undefined;
        this.controls.enabled=true;
        this.controls.touches.ONE=editor?T.TOUCH.PAN:T.TOUCH.ROTATE;
        this.controls.touches.TWO=editor?T.TOUCH.DOLLY_ROTATE:T.TOUCH.DOLLY_PAN;
        if(editor){
            if(this.streaks)this.streaks.mesh.visible=false;
            this.overlay=new PoseOverlay(editor,this.renderer.domElement,this.camera);
            this.unsubscribePose=editor.subscribe(this.displayEdit);
            this.displayEdit();
        }else{
            this.updatePartVisibility();
        }
    }
    private updatePartVisibility(){
        for(const [key,node] of this.nodes){
            const visible=this.isPartVisible(key);
            for(const mesh of node.children)if(mesh instanceof T.Mesh && mesh.userData.baseMaterial)mesh.visible=visible;
        }
        if(!this.cardCanvas)this.refreshBounds();
    }
    private displayEdit=()=>{
        const editor=this.overlay?.editor;
        if(!editor)return;
        this.model.position.copy(editor.root.position);
        for(const [key,node] of this.nodes){
            const value=editor.nodes.get(key);
            if(!value)continue;
            node.position.copy(value.position);
            node.quaternion.copy(value.quaternion);
            node.scale.copy(value.scale);
            node.visible=value.visible;
        }
        this.updatePartVisibility();
    };
    get physicsResults(){return this.rig?.completed}
    drawCount=0;
    private readonly lastFrame=new LastDraw();
    private readonly captures=new Set<{draw:()=>void;close:()=>void}>();
    captureFrame(){return this.lastFrame.capture(this.renderer,this.grid)}
    captureCamera(){return this.lastFrame.cameraCopy()}
    captureStream():CaptureStream{return this.lastFrame.capture(this.renderer,this.grid,true)}
    onPresented(draw:()=>void,close:()=>void){
        const handle={draw,close};
        this.captures.add(handle);
        return ()=>{this.captures.delete(handle)};
    }
    applyCaptureCamera(camera:CaptureCamera){
        if(!(camera.view instanceof T.PerspectiveCamera))return;
        this.autoFrame=false;
        this.camera.position.copy(camera.view.position);
        this.controls.target.copy(camera.target);
        this.controls.update();
    }
    // The private clip sampler has no RAF, host or physics session. Settle
    // its transforms directly instead of drawing an extra low-res frame.
    prepareCapture(){
        if(this.resize || this.cardCanvas)throw Error('单动画取景需要独立视口');
        this.scene.updateMatrixWorld(true);
        this.rememberFrame(this.camera,this.sampleEffects());
    }
    private rememberFrame(camera:T.PerspectiveCamera|T.OrthographicCamera,effects?:EffectSample){
        this.lastFrame.record(this.renderer,this.model,camera,this.controls,this.lighting.value,
            this.center,this.radius,this.gridSpan,this.grid,this.streaks?.mesh,effects);
        for(const capture of this.captures)capture.draw();
    }
    startJolt(config:NonNullable<Target['physics']>,report:(status:JoltStatus)=>void,game:boolean,onWrite?:PhysicsWrite){
        if(!hasJolt)return;
        const session=this.rig=new JoltSession(this.model,this.nodes,this.bones,config,report,game,openPhysics,commit=>{
            // While playing the next sample composes the last completed step.
            // A final reply can also arrive after the user presses Pause.
            if(!this.step && !this.overlay){commit();this.refreshBounds()}
        },onWrite);
        return ()=>{
            session.dispose();
            if(this.rig===session)this.rig=undefined;
        };
    }
    showShapes(enabled:boolean){this.rig?.debug(enabled);this.invalidate()}

    private physics = false;
    private travel?:Point;
    private travelScale=1;
    private streaks?:SpeedLines;
    private prone=false;
    private poseLift=0;
    private grab?: {id:number; x:number; y:number; width:number; height:number; start:T.Vector3; right:T.Vector3; up:T.Vector3};
    private pointerGoal?:Point;
    private bindings=dragBindings(defaults,'viewer');
    private wheelScale=1;
    private sideDrag?:{id:number;action:'pan'|'orbit'|'zoom';x:number;y:number};
    setInput(bindings:Bindings,mode:PointerMode,wheelScale:number){
        this.bindings=dragBindings(bindings,mode);
        this.wheelScale=wheelScale;
    }
    private wheel=()=>{this.controls.zoomSpeed=this.wheelScale};
    private preventMenu=(event:MouseEvent)=>{event.preventDefault()};
    private clearDragMenu?:()=>void;

    takeDragGoal() {
        const goal=this.pointerGoal;
        if(!this.grab)this.pointerGoal=undefined;
        return goal;
    }

    private beginGrab=(event:PointerEvent)=>{
        this.controls.zoomSpeed=1;
        const action=event.pointerType==='touch'?undefined:dragAction(this.bindings,event);
        if(action&&event.button===2)this.clearDragMenu=guardDragMenu(event.pointerId);
        if(action&&event.button===1)event.preventDefault();
        if(this.overlay && (this.overlay.dragging || (event.isPrimary &&
            (event.pointerType==='touch' || action==='pan')
            && this.overlay.down(event,this.bindings.pan==='Mouse'+event.button)))){
            event.stopImmediatePropagation();
            event.preventDefault();
            this.controls.enabled=false;
            return;
        }
        if(event.pointerType!=='touch'){
            if(!action){event.stopImmediatePropagation();return}
            if(action!=='pan'||!this.physics||this.overlay){
                if(event.button>2){
                    // OrbitControls only handles three mouse buttons.
                    event.preventDefault();event.stopImmediatePropagation();
                    this.sideDrag={id:event.pointerId,action,x:event.clientX,y:event.clientY};
                    this.renderer.domElement.setPointerCapture(event.pointerId);
                    return;
                }
                const mapping=mouseActions(event);
                const button=action==='pan'?mapping.LEFT:action==='orbit'?mapping.RIGHT:mapping.MIDDLE;
                this.controls.mouseButtons={LEFT:button,MIDDLE:button,RIGHT:button};
                return;
            }
        }
        if(this.overlay || !this.physics || !event.isPrimary || this.grab || this.bounds.isEmpty())return;
        const canvas=this.renderer.domElement;
        const rect=canvas.getBoundingClientRect();
        if(!rect.width || !rect.height)return;
        // A mouse has a dedicated orbit button. On touch, keep one-finger
        // orbit on the background and grab only over the player.
        if(event.pointerType==='touch'){
            const point=new T.Vector2((event.clientX-rect.left)*2/rect.width-1,1-(event.clientY-rect.top)*2/rect.height);
            const ray=new T.Raycaster();
            this.camera.updateMatrixWorld();
            ray.setFromCamera(point,this.camera);
            if(!ray.ray.intersectsBox(this.bounds))return;
        }
        event.stopImmediatePropagation();
        event.preventDefault();
        // Project CSS pixels onto a plane through the model facing the camera.
        const depth=this.center.clone().sub(this.camera.position).dot(this.camera.getWorldDirection(new T.Vector3()));
        const unit=2*depth*Math.tan(T.MathUtils.degToRad(this.camera.fov/2))/rect.height;
        this.grab={id:event.pointerId,x:event.clientX,y:event.clientY,width:rect.width,height:rect.height,start:this.model.position.clone(),
            right:new T.Vector3(unit,0,0).applyQuaternion(this.camera.quaternion),
            up:new T.Vector3(0,unit,0).applyQuaternion(this.camera.quaternion)};
        this.pointerGoal=this.model.position.toArray();
        this.controls.enabled=false;
        canvas.setPointerCapture(event.pointerId);
        canvas.style.cursor='grabbing';
    };

    private moveGrab=(event:PointerEvent)=>{
        this.overlay?.move(event);
        if(this.overlay?.dragging)return;
        const drag=this.sideDrag;
        if(drag?.id===event.pointerId){
            const dx=event.clientX-drag.x,dy=event.clientY-drag.y;
            drag.x=event.clientX;drag.y=event.clientY;
            const height=Math.max(this.renderer.domElement.clientHeight,1);
            if(drag.action==='orbit')return this.orbit(dx*2*Math.PI/height,dy*2*Math.PI/height);
            this.autoFrame=false;
            const {target,minDistance,maxDistance}=this.controls;
            const offset=this.camera.position.clone().sub(target),distance=offset.length();
            if(drag.action==='pan'){
                const shift=new T.Vector3(-dx,dy,0).applyQuaternion(this.camera.quaternion)
                    .multiplyScalar(2*distance*Math.tan(this.camera.fov*rad/2)/height);
                this.camera.position.add(shift);target.add(shift);
            }else this.camera.position.copy(target).add(offset.setLength(T.MathUtils.clamp(distance*Math.exp(.005*dy),minDistance,maxDistance)));
            this.controls.update();
            return;
        }
        const grab=this.grab;
        if(!grab || grab.id!==event.pointerId)return;
        const point=grab.start.clone()
            .addScaledVector(grab.right,event.clientX-grab.x)
            .addScaledVector(grab.up,grab.y-event.clientY);
        // Keep a captured pointer outside the viewport from pulling the model out of reach.
        const center=this.center.clone().sub(this.model.position).add(point).project(this.camera);
        const limit=(coordinate:number)=>T.MathUtils.clamp(coordinate,-.84,.84)-coordinate;
        point.addScaledVector(grab.right,limit(center.x)*grab.width/2);
        point.addScaledVector(grab.up,limit(center.y)*grab.height/2);
        this.pointerGoal=point.toArray();
    };

    private cancelPoseDrag=(event:KeyboardEvent)=>{
        if(event.key!=='Escape'||!this.overlay?.dragging)return;
        event.preventDefault();
        event.stopImmediatePropagation();
        this.releaseGrab();
    };
    private releaseGrab=(event?:Event)=>{
        if(this.overlay?.release(event))this.controls.enabled=true;
        if(this.sideDrag && (!event || !('pointerId' in event) || event.pointerId===this.sideDrag.id)){
            const {id}=this.sideDrag,canvas=this.renderer.domElement;
            this.sideDrag=undefined;
            if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
        }
        if(!this.grab || (event && 'pointerId' in event && event.pointerId!==this.grab.id))return;
        const canvas=this.renderer.domElement;
        const {id}=this.grab;
        this.grab=undefined;
        // Retain the final sample for flicks that start and end within one frame.
        if(event?.type!=='pointerup')this.pointerGoal=undefined;
        this.controls.enabled=true;
        if(canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);
        canvas.style.cursor=this.physics?'grab':'';
    };

    enablePhysics(enabled:boolean) {
        this.physics=enabled;
        this.releaseGrab();
        this.pointerGoal=undefined;
        this.renderer.domElement.style.cursor=enabled?'grab':'';
        this.setMotion();
    }

    setMotion(motion?:Motion,travel?:Point,prone=false) {
        this.travel=travel;
        this.prone=prone;
        if(!travel)this.poseLift=0;
        if(motion)this.model.position.fromArray(motion.position);
        else if(travel)this.model.position.fromArray(travel).multiplyScalar(this.travelScale);
        else this.model.position.set(0,0,0);
    }

    // One clock samples the model and paints that same pose. An idle view
    // only wakes on input, size/asset changes or the last physics reply.
    private step?:(delta:number)=>void;
    private scheduled?:number;
    private lastTime=0;
    private lastDraw=0;
    private deadline=0;
    private drawRate=0;
    private scale=1;
    setQuality(rate:number,scale:number){
        this.drawRate=rate;this.deadline=0;
        if(this.scale!==scale){
            this.scale=scale;
            this.renderer.setPixelRatio(Math.min(devicePixelRatio,2)*scale);
            this.effectRenderer?.resize(this.renderer.domElement.width,this.renderer.domElement.height);
            this.invalidate();
        }
    }
    private invalidate=()=>{
        if(!this.resize || this.scheduled!==undefined || document.hidden)return;
        this.scheduled=requestAnimationFrame(this.draw);
    };
    private draw=(time:number)=>{
        const dt=Math.max(0,(time-this.lastTime)/1000);
        this.lastTime=time;
        if(dt>0 && !this.overlay)this.step?.(dt);
        this.updateClipPlanes(dt);
        // Never drop a simulation tick, input or sound to cap display FPS.
        if(!this.step || !this.drawRate || time+.5>=this.deadline){
            let sample:EffectSample|undefined;
            try{
                sample=this.sampleEffects();
                if(sample)(this.effectRenderer??=new EffectRenderer()).render(this.renderer,this.scene,this.camera,sample,
                    this.renderer.domElement.width,this.renderer.domElement.height,this.antialias);
            }catch(error){
                sample=undefined;
                this.effectAssets?.warn(error instanceof Error?error.message:'特效绘制失败，已保留基础预览');
            }
            if(!sample)this.renderer.render(this.scene,this.camera);
            this.rememberFrame(this.camera,sample);
            this.overlay?.draw();
            this.drawCount++;
            if(this.lastDraw && this.step){
                const interval=time-this.lastDraw;
                rendering.frameMs=rendering.frameMs?rendering.frameMs*.9+interval*.1:interval;
            }
            rendering.calls=this.renderer.info.render.calls;
            this.lastDraw=time;
            this.deadline=nextDraw(time,this.deadline,this.drawRate);
        }
        this.scheduled=undefined;
        if(this.step)this.invalidate();
    };
    private visibility=()=>{
        if(this.scheduled!==undefined)cancelAnimationFrame(this.scheduled);
        this.scheduled=undefined;
        this.lastTime=performance.now();
        this.lastDraw=this.deadline=0;
        this.invalidate();
    };
    play(step:(delta:number)=>void){
        this.lastTime=performance.now();
        this.lastDraw=this.deadline=0;
        this.step=step;
        this.invalidate();
        return ()=>{if(this.step===step){this.step=undefined;this.invalidate()}};
    }

    constructor(host?: HTMLElement,card=false,preview:PreviewSettings=defaultPreview,gpuFallback?:()=>void) {
        const renderer=()=>{
            const create=(powerPreference:WebGLPowerPreference)=>new T.WebGLRenderer({
                powerPreference,antialias:preview.antialias,alpha:true,reversedDepthBuffer:true,
            });
            let result:T.WebGLRenderer,fallback=false;
            try{result=create(preview.gpu)}catch(error){
                if(preview.gpu==='default')throw error;
                result=create('default');fallback=true;
            }
            if(card||host){
                rendering[card?'gallery':'detail']=gpuLabel(result.getContext());
                if(preview.gpu==='high-performance')rendering.fallback=fallback;
                if(fallback)gpuFallback?.();
                if(host)rendering.frameMs=rendering.calls=undefined;
            }
            return result;
        };
        const key=preview.gpu+'-'+preview.antialias;
        if(card && Viewport.catalogKey!==key && !Viewport.mountedCards){
            Viewport.catalogRenderer?.dispose();
            Viewport.catalogRenderer?.forceContextLoss();
            Viewport.catalogRenderer=undefined;
            Viewport.catalogKey=key;
        }
        this.renderer=card?(Viewport.catalogRenderer??=renderer()):renderer();
        this.antialias=preview.antialias;
        if(card){
            this.cardCanvas=document.createElement('canvas');
            Viewport.mountedCards++;
        }
        this.shell.polygonOffsetUnits=this.renderer.capabilities.reversedDepthBuffer?-1:1;
        host?.appendChild(this.renderer.domElement);
        // Three enables reversed depth after sorting the first frame. Use a
        // stable tie-breaker within each opaque material so coincident faces
        // keep the same priority across poses and WebGL context recreation.
        this.renderer.setOpaqueSort((a,b)=>a.groupOrder-b.groupOrder || a.renderOrder-b.renderOrder ||
            a.material.id-b.material.id || a.id-b.id);
        this.controls = new OrbitControls(this.camera, this.cardCanvas??this.renderer.domElement);
        // Direct tracking keeps a previous pan from drifting into the next
        // rotation, a new axis view or a freshly captured physics gesture.
        this.controls.enableDamping = false;
        this.grid.scale.setScalar(this.gridSpan);
        this.grid.material.forceSinglePass=true;
        this.scene.add(this.model, this.grid);
        // At this point Three has updated the complete hierarchy, including
        // the latest Jolt deltas and the catalog camera's display transform.
        this.scene.onBeforeRender=(_renderer,_scene,camera)=>this.batches.update(camera);
        this.camera.position.set(1.3, 1.3, -3);
        this.controls.target.set(0, .8, 0);
        if (!host) return;
        this.scale=preview.scale;
        this.drawRate=preview.detailRate;
        const canvas=this.renderer.domElement;
        canvas.addEventListener('contextmenu',this.preventMenu);
        canvas.addEventListener('wheel',this.wheel,true);
        canvas.addEventListener('pointerdown',this.beginGrab,true);
        canvas.addEventListener('pointermove',this.moveGrab);
        canvas.addEventListener('pointerup',this.releaseGrab);
        canvas.addEventListener('pointercancel',this.releaseGrab);
        canvas.addEventListener('lostpointercapture',this.releaseGrab);
        window.addEventListener('blur',this.releaseGrab);
        window.addEventListener('keydown',this.cancelPoseDrag,true);
        // A click to focus the keyboard also starts OrbitControls. Only a
        // change during a gesture should turn off automatic framing.
        let navigating=false;
        this.controls.addEventListener('start',()=>{navigating=true});
        this.controls.addEventListener('change',()=>{
            if(navigating)this.autoFrame=false;
            this.invalidate();
        });
        this.controls.addEventListener('end',()=>{navigating=false});
        let framedWidth=0,framedHeight=0;
        const resize=()=>{
            if(!host.clientWidth||!host.clientHeight)return;
            this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2)*this.scale);
            // The whole grid remains visible behind the floating tools. CSS reserves
            // space for them in the initial fit without resizing the drawing surface.
            const w=host.clientWidth,h=host.clientHeight;
            const style=getComputedStyle(host);
            const right=Math.min(w-1,parseFloat(style.paddingRight)||0);
            const bottom=Math.min(h-1,parseFloat(style.paddingBottom)||0);
            const top=Math.min(h-bottom-1,parseFloat(style.paddingTop)||0);
            // A mode switch can replace the controls without changing the
            // canvas size. Fit to the new usable area once CSS has settled.
            const spaceChanged=Math.abs(w-right-w*this.availableWidth)>.5 ||
                Math.abs(h-top-bottom-h*this.availableHeight)>.5;
            this.availableWidth=(w-right)/w;
            this.availableHeight=(h-top-bottom)/h;
            this.renderer.setSize(w,h);
            this.effectRenderer?.resize(this.renderer.domElement.width,this.renderer.domElement.height);
            this.camera.aspect=w/h;
            if(right||bottom!==top)this.camera.setViewOffset(w,h,right/2,(bottom-top)/2,w,h);
            else this.camera.clearViewOffset();
            // Fractional footer changes can notify ResizeObserver without
            // changing either canvas dimension. Do not refit a paused pose.
            if(this.autoFrame && !this.overlay && (spaceChanged || w!==framedWidth || h!==framedHeight))this.fit('model');
            framedWidth=w;
            framedHeight=h;
            this.invalidate();
        };
        this.resize = new ResizeObserver(resize);
        resize();
        this.resize.observe(host);
        canvas.addEventListener('webglcontextrestored',this.invalidate);
        document.addEventListener('visibilitychange',this.visibility);
    }

    static async thumbnail(target:Target,skin:string|undefined,frame:{pose:PoseFrame;tints:ReadonlyMap<string,Tint>},
        signal:AbortSignal,catalog?:Bundle['catalog']) {
        const {bones,texture}=previewAssets(target,skin);
        if(!bones?.length)throw Error('玩家模型缺少可渲染的几何');
        const view=new Viewport();
        try{
            await view.texture(texture);
            signal.throwIfAborted();
            view.setGeometry(bones,target.forceCulling);
            view.setBaseHidden(target);
            view.applyEffects(frame.tints);
            view.poseFrame(frame.pose);
            return await view.renderThumbnail(catalog);
        }finally{
            view.dispose();
            view.renderer.forceContextLoss();
        }
    }

    cardFrame(scale:number,catalog?:Bundle['catalog'],capture=!!this.cardCanvas) {
        // Fitting a posed bounding box would cancel authored offsets/zoom.
        const camera=catalogCamera(this.model,catalog);
        this.grid.visible=false;
        this.renderer.setSize(52*scale,70*scale,false);
        return ()=>{
            this.renderer.render(this.scene,camera);
            if(capture)this.rememberFrame(camera);
            return this.renderer.domElement;
        };
    }

    mountCard(host:HTMLElement,catalog?:Bundle['catalog']) {
        const draw=this.cardFrame(5,catalog);
        const canvas=this.cardCanvas;
        if(!canvas)throw Error('请从总览渲染器创建卡片');
        canvas.width=260;canvas.height=350;
        const display=canvas.getContext('2d',{alpha:true});
        if(!display)throw Error('无法绘制模型预览');
        display.globalCompositeOperation='copy';
        host.appendChild(canvas);
        return ()=>{
            display.drawImage(draw(),0,0);
        };
    }

    private async renderThumbnail(catalog?:Bundle['catalog']) {
        const width=156,height=270;
        if(this.bounds.isEmpty())throw Error('预览首帧没有可见的模型');
        const camera=catalogCamera(this.model,catalog,'thumbnail');
        this.grid.visible=false;
        this.renderer.setSize(width*2,height*2,false);
        this.renderer.render(this.scene,camera);
        const output=document.createElement('canvas');
        output.width=width;
        output.height=height;
        const context=output.getContext('2d');
        if(!context)throw Error('无法创建预览图画布');
        context.drawImage(this.renderer.domElement,0,0,width,height);
        const pixels=context.getImageData(0,0,width,height).data;
        if(!pixels.some((value,index)=>index%4===3 && value>0))throw Error('待机首帧完全透明');
        return new Promise<Blob>((resolve,reject)=>output.toBlob(
            blob=>blob?resolve(blob):reject(Error('预览图编码失败')),'image/png'));
    }

    private tints:ReadonlyMap<string,Tint>=new Map();
    private light=15;
    private tinted=new Set<string>();

    // Keep the cutout, UV clamp and sidedness of the original draw call.
    // Materials are only unique on bones actually touched by a script.
    applyEffects(tints:ReadonlyMap<string,Tint>,light=15) {
        const relight=light!==this.light;
        this.light=light;
        this.tints=tints;
        const brightness=(level:number)=>.06+.94*(level/15)**2;
        if(relight)for(const material of this.materials)material.color.setScalar(brightness(light));
        if(!this.tinted.size && !tints.size)return;
        for(const name of new Set([...this.tinted,...tints.keys()])){
            const node=this.nodes.get(name),style=tints.get(name);
            if(!node)continue;
            for(const mesh of node.children){
                if(!(mesh instanceof T.Mesh))continue;
                const base=mesh.userData.baseMaterial as T.MeshBasicMaterial;
                if(!base)continue;
                if(!style){
                    if(mesh.material!==base)mesh.material.dispose();
                    mesh.material=base;
                    mesh.visible=this.isPartVisible(name);
                    continue;
                }
                if(mesh.material===base){
                    mesh.material=base.clone();
                    mesh.material.onBeforeCompile=base.onBeforeCompile;
                }
                const material=mesh.material as T.MeshBasicMaterial;
                material.color.setHex(style.color).multiplyScalar(brightness(Math.max(light,style.glow)));
                material.opacity=base.opacity*style.alpha/255;
                const transparent=base.transparent || style.alpha<255;
                if(material.transparent!==transparent){material.transparent=transparent;material.needsUpdate=true}
                material.depthWrite=base.depthWrite && style.alpha===255;
                material.alphaTest=base.alphaTest*style.alpha/255;
                mesh.visible=this.isPartVisible(name);
            }
        }
        this.tinted=new Set(tints.keys());
    }

    private clearMeshes() {
        for(const capture of this.captures)capture.close();
        this.captures.clear();
        this.lastFrame.clear();
        this.effectAssets?.clearShapes();
        this.batches.clear();
        for (const node of this.nodes.values()) {
            for (const child of [...node.children]) {
                if (child instanceof T.Mesh) {
                    if(child.userData.baseMaterial && child.material!==child.userData.baseMaterial)child.material.dispose();
                    child.geometry.dispose();
                    child.removeFromParent();
                }
            }
        }
    }

    setGeometry(bones: Bone[], forceCulling = false) {
        if(this.bones===bones){
            if(this.forceCulling===forceCulling)return;
            // A culling preview must not detach the live physics skeleton.
            this.forceCulling=forceCulling;
            this.clearMeshes();
            this.buildMeshes();
            return;
        }
        this.releaseGrab();
        this.clearMeshes();
        this.clearEffects();
        this.hiddenBase=undefined;
        this.model.clear();
        this.nodes.clear();
        this.heads=[];
        this.bones = [];
        const parents=boneParents(bones);
        this.bones = bones;
        this.forceCulling = forceCulling;
        for (const bone of bones) {
            const node = new T.Group();
            node.name=bone.name;
            node.position.fromArray(bone.pivot.length ? bone.pivot : [0, 0, 0]);
            const parent = parents.get(bone.name);
            if (parent?.pivot.length) node.position.sub(new T.Vector3().fromArray(parent.pivot));
            node.rotation.set(bone.rotation[0] || 0, bone.rotation[1] || 0, bone.rotation[2] || 0, 'ZYX');
            node.userData.base = node.position.clone();
            node.userData.angles = node.rotation.clone();
            this.nodes.set(bone.name, node);
            if(isHead(bone.name))this.heads.push(node);
        }
        for(const [name,parent] of parents){
            const group=parent?this.nodes.get(parent.name)!:this.model;
            group.add(this.nodes.get(name)!);
        }
        this.buildMeshes();
    }

    private buildMeshes() {
        const groups=new Map(this.materials.map(material=>[material,[] as T.Mesh[]]));
        const pivot = new T.Vector3();
        const uninspected: FaceTexture = {alpha: this.map ? 'mixed' : 'opaque', bounds: fullUv};
        for (const bone of this.bones) {
            const node = this.nodes.get(bone.name)!;
            pivot.fromArray(bone.pivot.length ? bone.pivot : [0, 0, 0]);
            const [solidFront, solidDouble, cutoutFront, cutoutDouble, shell] = this.materials.map(() => new MeshBuffer());
            const buffers = [solidFront, solidDouble, cutoutFront, cutoutDouble, shell];
            const faces: PreviewFace[] = [];
            const opaqueClosedFaces: PreviewFace[] = [];
            for (const cube of bone.cubes) {
                const textures: FaceTexture[] = [];
                for (let i = 0; i < cube.pi.length; i += 4) {
                    textures.push(this.inspect?.(cube, i) ?? uninspected);
                }
                const {shell:inverted,cull,join}=cubeSurface(cube,textures,this.forceCulling);
                for (const [i, texture] of textures.entries()) {
                    if (texture.alpha === 'empty' || collapsedQuad(cube,i*4)) continue;
                    const buffer = inverted ? shell
                        : texture.alpha === 'opaque' ? (cull ? solidFront : solidDouble)
                        : cull ? cutoutFront : cutoutDouble;
                    const face = {cube, offset: i * 4, texture, buffer};
                    faces.push(face);
                    if (join) opaqueClosedFaces.push(face);
                }
            }
            const interior = sharedInteriorFaces(opaqueClosedFaces, pivot);
            for (const face of faces) {
                if (!interior.has(face)) face.buffer.quad(face, pivot);
            }
            for (const [i, buffer] of buffers.entries()) {
                const material = this.materials[i];
                const mesh = buffer.mesh(material);
                if (mesh) {
                    mesh.userData.baseMaterial=material;
                    mesh.visible=this.isPartVisible(bone.name);
                    if (material === this.shell) mesh.renderOrder = 1;
                    node.add(mesh);
                    groups.get(material)!.push(mesh);
                }
            }
        }
        this.batches.build(this.scene,groups,this.renderer.capabilities.maxTextureSize);
        this.applyEffects(this.tints,this.light);
        if(!this.cardCanvas)this.refreshBounds();
    }

    private measureParts(includeHidden:boolean,visit:(object:T.Object3D)=>void){
        if(!includeHidden&&(!this.mainEffects||!this.effectAssets?.hasAlternateBounds)){
            this.model.traverseVisible(visit);return;
        }
        let measured=false;
        // Automatic framing ignores only the inspector mask. Traverse visible
        // bone groups so zero-scale branches and scripted alpha stay excluded.
        // Never unhide a mesh in the live scene, even for measurement.
        this.model.traverseVisible(node=>{
            if(!(node instanceof T.Group)||this.hiddenBase?.has(node.name))return;
            for(const child of node.children){
                if(child instanceof T.Mesh && child.userData.baseMaterial && child.material.opacity>0 &&
                    (includeHidden||child.visible)){
                    measured=true;visit(child);
                }
            }
        });
        if(!measured&&this.mainEffects)this.effectAssets?.measure(this.bones,this.nodes,
            includeHidden?undefined:this.overlay?.editor.hidden.model??this.hiddenParts,
            this.tints,this.forceCulling,this.inspect,visit);
    }

    private refreshBounds(fitting=false,includeHidden=false) {
        this.invalidate();
        this.model.updateMatrixWorld(true);
        // A refit while lying down must still leave room to stand up. Only
        // use the bind matrices for measurement, never for the rendered pose.
        if(fitting && this.prone && !this.overlay){
            this.model.traverse(object=>{
                if(object===this.model)return;
                const {angles,base}=object.userData;
                if(base)object.matrixWorld.makeRotationFromEuler(angles).setPosition(base);
                else object.matrixWorld.copy(object.matrix);
                object.matrixWorld.premultiply(object.parent!.matrixWorld);
            });
        }
        this.bounds.makeEmpty();
        this.measureParts(includeHidden,object => {
            if (object instanceof T.Mesh && object.geometry.boundingBox) {
                this.bounds.union(this.meshBounds.copy(object.geometry.boundingBox).applyMatrix4(object.matrixWorld));
            }
        });
        if (this.bounds.isEmpty()) return;
        // A prone clip can rotate around a pivot below the standing feet.
        // Ground the visible geometry without changing Molang or Jolt coordinates.
        let correction=0;
        if(!this.overlay && !fitting && this.travel && (this.prone||this.poseLift) && Number.isFinite(this.ground)){
            const base=this.travel[1]*this.travelScale;
            const applied=this.model.position.y-base;
            // Correct the pose itself, preserving the independent hover and dive offsets.
            const required=Math.max(0,this.ground-this.bounds.min.y+this.model.position.y);
            this.poseLift=this.prone?required:Math.min(this.poseLift,required);
            this.model.position.y=base+this.poseLift;
            correction=this.poseLift-applied;
            this.bounds.min.y+=correction;
            this.bounds.max.y+=correction;
        }
        this.bounds.getCenter(this.center);
        this.bounds.getSize(this.size);
        this.radius = Math.max(this.size.length() * .5, .01);
        if(!fitting && this.prone && this.autoFrame)
            this.poseDistance=this.frameDistance(this.controls.target,Math.tan(this.camera.fov*rad/2)*.94,correction);
        // Keep the reference floor stable during a jump. Lower it if an animation moves below it.
        const floor=this.physics || this.travel ? this.ground : Math.min(this.ground,this.bounds.min.y);
        this.grid.position.y = floor - this.gridSpan * .001;
    }

    // A trailing accessory may swing beyond the standing frame during a dive.
    // Keep the largest necessary distance for this pose to avoid zooming on
    // every flap. No panning or change to the travel scale or manual camera.
    private reservePoseSpace(dt:number) {
        const distance=this.camera.position.distanceTo(this.controls.target);
        if(!this.prone && distance<=this.fitDistance*1.0001)return;
        const next=this.prone?Math.max(distance,this.poseDistance):T.MathUtils.damp(distance,this.fitDistance,10,dt);
        if(Number.isFinite(next) && Math.abs(next-distance)>1e-8)
            this.camera.position.addScaledVector(this.cameraDirection,distance-next);
    }

    private updateClipPlanes(dt:number) {
        this.camera.getWorldDirection(this.cameraDirection);
        if(!this.overlay && this.autoFrame && this.travel && this.fitDistance && !this.bounds.isEmpty())this.reservePoseSpace(dt);
        const depth = this.cameraDirection.dot(this.center) - this.cameraDirection.dot(this.camera.position);
        const near = Math.max(this.radius * .003, depth - this.radius * 1.1);
        const far = Math.max(near * 2, depth + this.radius * 1.1 + this.gridSpan);
        this.camera.near = near;
        this.camera.far = far;
        this.camera.updateProjectionMatrix();
    }

    showMovement(clock:number,velocity?:Point){
        if(!velocity || this.bounds.isEmpty() || !velocity.some(Boolean)){
            if(this.streaks)this.streaks.mesh.visible=false;
            return;
        }
        if(!this.streaks){
            this.streaks=new SpeedLines();
            this.scene.add(this.streaks.mesh);
        }
        this.streaks.update(velocity,clock,this.center,this.travelScale,this.camera,
            this.renderer.domElement.height/this.renderer.getPixelRatio());
    }

    pointerLook(x:number,y:number):HeadAngles|undefined {
        const rect=this.renderer.domElement.getBoundingClientRect();
        if(this.grab || !rect.width || !rect.height)return;
        this.camera.updateMatrixWorld();
        const head=this.nodes.get('Head')??this.heads[0];
        const neck=head?.getWorldPosition(new T.Vector3()).project(this.camera);
        return pointerAngles(2*(x-rect.left)/rect.width-1,1-2*(y-rect.top)/rect.height,
            neck?.x,neck?.y,this.camera.position.z>this.controls.target.z);
    }

    // Use the same target, radius and drag convention as OrbitControls. No
    // synthetic pointer events on the canvas, even if it is full of geometry.
    orbit(dx:number,dy:number) {
        const {controls,camera}=this;
        if(this.grab || !controls.enabled)return;
        const offset=new T.Spherical().setFromVector3(camera.position.clone().sub(controls.target));
        offset.theta-=dx;
        offset.phi=T.MathUtils.clamp(offset.phi-dy,.01,Math.PI-.01);
        this.autoFrame=false;
        camera.position.setFromSpherical(offset).add(controls.target);
        controls.update();
    }

    alignAxis(axis:Axis) {
        if(this.grab || !this.controls.enabled)return;
        this.autoFrame=false;
        this.camera.position.copy(axisPosition(axis,this.camera.position,this.controls.target));
        this.controls.update();
    }

    cameraState() {
        // On a tab switch the DOM may already be hidden. The renderer still
        // knows the CSS size of the last visible frame, independent of DPR.
        return {
            position:this.camera.position.clone(),target:this.controls.target.clone(),auto:this.autoFrame,
            bones:this.bones,pose:this.overlay?.editor.root.uuid,moving:!!this.travel,physics:this.physics,
            size:this.renderer.getSize(new T.Vector2()),
            width:this.availableWidth,height:this.availableHeight,
            ground:this.ground,gridSpan:this.gridSpan,gridPosition:this.grid.position.clone(),
            center:this.center.clone(),radius:this.radius,poseLift:this.poseLift,poseDistance:this.poseDistance,
            fitDistance:this.fitDistance,travelScale:this.travelScale,
            minDistance:this.controls.minDistance,maxDistance:this.controls.maxDistance
        };
    }

    restoreCamera(state:ReturnType<Viewport['cameraState']>) {
        // A tab switch only recreates the renderer. Keep the previous frame,
        // including an explicit fit to a small part or a frozen edited pose.
        if(state.bones===this.bones && state.pose===this.overlay?.editor.root.uuid &&
            state.moving===!!this.travel && state.physics===this.physics &&
            state.size.equals(this.renderer.getSize(new T.Vector2())) &&
            state.width===this.availableWidth && state.height===this.availableHeight){
            this.ground=state.ground;
            this.setGridSpan(state.gridSpan);
            this.fitDistance=state.fitDistance;
            this.travelScale=state.travelScale;
            this.poseLift=state.poseLift;
            this.poseDistance=state.poseDistance;
            if(this.travel&&!this.overlay){
                this.setMotion(undefined,this.travel,this.prone);
                this.refreshBounds();
            }
            if(this.bounds.isEmpty()){
                this.center.copy(state.center);
                this.radius=state.radius;
            }
            this.grid.position.copy(state.gridPosition);
            this.controls.minDistance=state.minDistance;
            this.controls.maxDistance=state.maxDistance;
        }else{
            // New geometry, mode or layout needs fresh scale and distances.
            this.fit('model');
            if(state.auto)return;
        }
        this.autoFrame=state.auto;
        this.camera.position.copy(state.position);
        this.controls.target.copy(state.target);
        this.controls.update();
    }

    refitIfAutomatic(){
        if(this.autoFrame)this.fit('model');
    }

    private setGridSpan(span:number){
        this.gridSpan=span;
        this.grid.material.uniforms.count.value=span/2**Math.round(Math.log2(span/32));
        this.grid.scale.setScalar(span);
    }

    fit(scope:'visible'|'model'='visible') {
        const includeHidden=scope==='model' && !!(this.overlay?.editor.hidden.model??this.hiddenParts)?.size;
        // Measure a player at rest, even when resizing or refitting mid-jump.
        // The camera and the grid must not follow the spring.
        const moving=this.travel && !this.overlay;
        if(moving)this.model.position.set(0,0,0);
        this.refreshBounds(true,includeHidden);
        if (this.bounds.isEmpty()){
            if(moving)this.setMotion(undefined,this.travel,this.prone);
            return;
        }
        this.autoFrame=true;
        this.ground = this.bounds.min.y;
        this.setGridSpan(this.radius*5);
        this.grid.position.set(this.center.x, this.ground - this.gridSpan * .001, this.center.z);
        // Keep space for forward travel and accessories that lag behind an
        // ascent or descent, without chasing the moving model with the camera.
        const halfHeight=Math.tan(this.camera.fov*rad/2)*(moving ? .65 : .80);
        const distance=this.frameDistance(this.center,halfHeight,0,includeHidden);
        this.controls.minDistance = this.radius * .04;
        this.controls.maxDistance = distance * 12;
        this.travelScale=Math.min(this.size.y,1.4*distance*halfHeight*this.camera.aspect*this.availableWidth);
        this.controls.target.copy(this.center);
        if(moving){
            this.controls.target.y+=this.travelScale*.05;
            this.setMotion(undefined,this.travel,this.prone);
        }
        // Picking, clipping, captures and physics still use only visible parts.
        if(moving||includeHidden)this.refreshBounds();
        this.fitDistance=distance;
        this.camera.position.copy(this.controls.target).addScaledVector(fitDirection,distance);
        this.controls.update();
    }

    // Measure individual meshes in view space. A single world-space box
    // includes the empty diagonals between the player and distant accessories.
    private frameDistance(center:T.Vector3,halfHeight:number,correction=0,includeHidden=false){
        const fy=halfHeight*this.availableHeight;
        const fx=halfHeight*this.camera.aspect*this.availableWidth;
        const p=this.corner;
        let distance=this.radius*.1;
        this.measureParts(includeHidden,object=>{
            if(!(object instanceof T.Mesh))return;
            const box=object.geometry.boundingBox;
            if(!box)return;
            for(let i=0;i<8;i++){
                p.set(i&1?box.max.x:box.min.x,i&2?box.max.y:box.min.y,i&4?box.max.z:box.min.z)
                    .applyMatrix4(object.matrixWorld).sub(center);
                p.y+=correction;
                const framed=Math.max(Math.abs(p.dot(fitRight))/fx,Math.abs(p.dot(fitUp))/fy);
                distance=Math.max(distance,p.dot(fitDirection)+framed+this.radius*.015);
            }
        });
        return distance;
    }

    async texture(url: string) {
        const version = ++this.textureVersion;
        const texture = url ? await new T.TextureLoader().loadAsync(url) : null;
        if (version !== this.textureVersion) {
            texture?.dispose();
            return;
        }
        this.inspect = undefined;
        if (texture) {
            texture.colorSpace = T.SRGBColorSpace;
            texture.magFilter = texture.minFilter = T.NearestFilter;
            texture.generateMipmaps = false;
            try {
                this.inspect = inspectTexture(texture.image);
            } catch {
                // Pixels that cannot be inspected must keep their two-sided surfaces.
            }
        }
        this.map?.dispose();
        this.map = texture;
        for (const material of this.materials) {
            material.map = texture;
            material.needsUpdate = true;
        }
        this.clearMeshes();
        this.buildMeshes();
    }

    poseFrame(frame:PoseFrame,clock=frame.clock,position?:readonly number[],head?:HeadAngles,state?:Runtime){
        if(this.overlay){this.displayEdit();return}
        const bind=newPose();
        this.applyPose(name=>frame.bones.get(name)??bind,clock,position,head,state);
    }

    private applyPose(read:(name:string)=>BonePose,clock:number,position?:readonly number[],head?:HeadAngles,state?:Runtime){
        for(const [name,node] of this.nodes){
            const out=read(name);
            const base=node.userData.base,angles=node.userData.angles;
            const [x,y,z]=out.position,[rx,ry,rz]=out.rotation;
            node.position.set(base.x-x/16,base.y+y/16,base.z+z/16);
            node.rotation.set(angles.x-rx*rad,angles.y-ry*rad,angles.z+rz*rad,'ZYX');
            node.scale.fromArray(out.scale);
            node.visible = node.scale.x !== 0 && node.scale.y !== 0 && node.scale.z !== 0;
        }
        // As in CustomHumanoidEntity, add code-driven rotations to the
        // fresh animated pose. Jolt must see the turned kinematic anchors.
        if(head)for(const node of this.heads){
            node.rotation.x+=head.pitch*rad;
            node.rotation.y+=head.yaw*rad;
        }
        this.rig?.sample(clock,position,state);
        // Cards have a fixed catalog camera, no floor, picking or auto-fit.
        if(!this.cardCanvas)this.refreshBounds();
    }

    dispose() {
        this.editPose(undefined);
        if(this.scheduled!==undefined)cancelAnimationFrame(this.scheduled);
        this.step=undefined;
        document.removeEventListener('visibilitychange',this.visibility);
        this.rig?.dispose();
        this.streaks?.dispose();
        this.textureVersion++;
        this.releaseGrab();
        window.removeEventListener('blur',this.releaseGrab);
        window.removeEventListener('keydown',this.cancelPoseDrag,true);
        const canvas=this.renderer.domElement;
        this.clearDragMenu?.();
        canvas.removeEventListener('contextmenu',this.preventMenu);
        canvas.removeEventListener('webglcontextrestored',this.invalidate);
        canvas.removeEventListener('pointerdown',this.beginGrab,true);
        canvas.removeEventListener('wheel',this.wheel,true);
        canvas.removeEventListener('pointermove',this.moveGrab);
        canvas.removeEventListener('pointerup',this.releaseGrab);
        canvas.removeEventListener('pointercancel',this.releaseGrab);
        canvas.removeEventListener('lostpointercapture',this.releaseGrab);
        this.resize?.disconnect();
        this.resize=undefined;
        this.controls.dispose();
        this.clearMeshes();
        this.clearEffects();
        this.grid.geometry.dispose();
        this.grid.material.dispose();
        this.map?.dispose();
        for (const material of this.materials) material.dispose();
        if(this.cardCanvas){
            this.cardCanvas.remove();
            if(--Viewport.mountedCards===0){
                const renderer=this.renderer;
                setTimeout(()=>{
                    if(Viewport.mountedCards===0 && Viewport.catalogRenderer===renderer){
                        renderer.dispose();renderer.forceContextLoss();Viewport.catalogRenderer=undefined;
                    }
                },200);
            }
            return;
        }
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }
}
