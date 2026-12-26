import * as T from 'three';
import type {Bone,Target} from './types';
import type {PhysicsBackend,PhysicsWorld,WorldInfo} from './physicsBackend';
import {physicsBones} from './physicsBones.ts';
import {PhysicsParameters,type PhysicsWrite} from './physicsParameters.ts';
import type {Runtime} from './runtime';

type Config=NonNullable<Target['physics']>;
export interface JoltStatus {
    world?:WorldInfo; error?:string; angle?:number; bone?:string;
}

export const shapeColors=['#3086ef','#ff9a32'] as const;

// Debug geometry stays outside model bounds. Each primitive is built once,
// regardless of the number of visible bodies or changes to animated scale.
const colors=shapeColors.map(color=>new T.Color(color));
function debugGroup(type:number,count:number){
    const mesh=type===2?new T.BoxGeometry(2,2,2):
        type===3?new T.CapsuleGeometry(1,2,3,8):new T.SphereGeometry(1,8,6);
    const edges=new T.EdgesGeometry(mesh,5);
    mesh.dispose();
    const geometry=new T.InstancedBufferGeometry();
    geometry.setAttribute('position',edges.getAttribute('position'));
    const attribute=(name:string,width:number)=>{
        const attr=new T.InstancedBufferAttribute(new Float32Array(count*width),width).setUsage(T.DynamicDrawUsage);
        geometry.setAttribute(name,attr);
        return attr;
    };
    const size=attribute('shapeSize',4),position=attribute('shapePosition',3);
    const rotation=attribute('shapeRotation',4),color=attribute('color',3);
    const material=new T.LineBasicMaterial({
        vertexColors:true,transparent:true,opacity:.85,depthTest:false,depthWrite:false,
    });
    material.onBeforeCompile=shader=>{
        shader.vertexShader='attribute vec3 shapePosition; attribute vec4 shapeRotation, shapeSize;\n'+
            shader.vertexShader.replace('#include <begin_vertex>',`
                vec3 local = position * shapeSize.xyz;
                local.y += sign(position.y) * shapeSize.w;
                vec3 q = shapeRotation.xyz;
                vec3 transformed = local + 2.0 * cross(q, cross(q, local) + shapeRotation.w * local) + shapePosition;`);
    };
    const line=new T.LineSegments(geometry,material);
    line.frustumCulled=false;
    line.renderOrder=100;
    geometry.instanceCount=0;
    return {line,size,position,rotation,color};
}

class Shapes {
    private readonly groups=new Map<number,ReturnType<typeof debugGroup>>();
    private readonly parent:T.Group;
    constructor(parent:T.Group){this.parent=parent}
    update(data:Float32Array,start:number){
        for(const {line} of this.groups.values())line.geometry.instanceCount=0;
        for(let i=start;i<data.length;i+=11){
            const shape=data[i],type=Math.abs(shape);
            if(!shape)continue;
            let group=this.groups.get(type);
            if(!group){
                group=debugGroup(type,(data.length-start)/11);
                this.groups.set(type,group);
                this.parent.add(group.line);
            }
            const {line,size,position,rotation,color}=group;
            const index=line.geometry.instanceCount++;
            const x=data[i+1],y=data[i+2],z=data[i+3];
            // Unit capsule hemispheres are centered at ±1. Scale the radii,
            // then move the two ends to ±halfHeight without stretching them.
            if(type===2)size.setXYZW(index,x,y,z,0);
            else size.setXYZW(index,x,x,x,type===3?y-x:0);
            position.setXYZ(index,data[i+4],data[i+5],data[i+6]);
            rotation.setXYZW(index,data[i+7],data[i+8],data[i+9],data[i+10]);
            const tint=colors[shape<0?1:0];
            color.setXYZ(index,tint.r,tint.g,tint.b);
        }
        for(const {line,size,position,rotation,color} of this.groups.values()){
            line.visible=line.geometry.instanceCount>0;
            if(line.visible)size.needsUpdate=position.needsUpdate=rotation.needsUpdate=color.needsUpdate=true;
        }
    }
    hide(){for(const {line} of this.groups.values())line.visible=false}
    dispose(){
        for(const {line} of this.groups.values()){
            line.removeFromParent();
            line.geometry.dispose();
            line.material.dispose();
        }
        this.groups.clear();
    }
}

export class JoltSession {
    completed=0;
    private readonly lifetime=new AbortController();
    private world?:PhysicsWorld;
    private parameters?:PhysicsParameters;
    private sourceFrame?:Runtime;
    private nodes:T.Group[]=[];
    private frame=new Float32Array(0);
    private result?:Float32Array;
    private lastInput?:Float32Array;
    private time=0;
    private position?:readonly number[];
    private sent?:number;
    private lastReport=-Infinity;
    private invalid=false;
    private busy=false;
    private closed=false;
    private shapes?:Shapes;
    private readonly rotation=new T.Quaternion();
    private readonly offset=new T.Vector3();

    private readonly model:T.Group;
    private readonly lookup:Map<string,T.Group>;
    private readonly report:(state:JoltStatus)=>void;
    private readonly game:boolean;
    private readonly onResult?:(commit:()=>void)=>void;
    private readonly onWrite?:PhysicsWrite;
    constructor(model:T.Group,lookup:Map<string,T.Group>,bones:Bone[],config:Config,
                report:(state:JoltStatus)=>void,game:boolean,backend:PhysicsBackend,onResult?:(commit:()=>void)=>void,
                onWrite?:PhysicsWrite){
        this.model=model; this.lookup=lookup;
        this.report=report; this.game=game; this.onResult=onResult; this.onWrite=onWrite;
        const source={bones:physicsBones(bones),
            json:config.json,compiled:config.compiled};
        void backend(source,this.lifetime.signal).then(world=>this.open(world)).catch(e=>this.fail(e));
    }
    private open(world:PhysicsWorld){
        if(this.closed){this.release(world);return}
        this.world=world;
        this.nodes=world.names.map(name=>{
            const node=this.lookup.get(name);
            if(!node)throw Error('骨骼不存在 · '+name);
            return node;
        });
        const offset=5+14*this.nodes.length;
        if(world.sources?.length)this.parameters=new PhysicsParameters(world.sources,offset);
        else this.sourceFrame=undefined;
        this.frame=new Float32Array(offset+(world.sources?.length??0));
        this.report({world});
        this.sample(this.time,this.position,this.sourceFrame);
    }
    debug(enabled:boolean){
        if(enabled && !this.shapes && !this.closed){
            this.shapes=new Shapes(this.model);
            if(this.result && this.world)this.shapes.update(this.result,7*this.world.dynamic.length);
        }else if(!enabled){
            this.shapes?.dispose();
            this.shapes=undefined;
        }
    }
    // Snapshot the freshly sampled animation *before* composing any simulated
    // deltas. Only the newest pose is needed while a local request is in flight.
    sample(time:number,position?:readonly number[],state?:Runtime){
        if(this.closed)return;
        this.position=position;
        this.time=time;
        if(!this.world){this.sourceFrame=state;return}
        if(this.parameters){
            if(!state)return;
            // An edit or seek may change only a Molang input, not a single
            // transform. Drop the old result even at an unchanged lifetime.
            if(this.sent===time&&state.feedback!==this.sourceFrame?.feedback){
                this.sent=undefined;
                this.result=undefined;
            }
            this.sourceFrame=state;
        }
        const f=this.frame;
        if(this.game && position)f.set(position,1);
        else this.model.position.toArray(f,1);
        for(let i=0;i<this.nodes.length;i++){
            const node=this.nodes[i],base=node.userData.base,p=5+14*i;
            f[p]=node.rotation.x;f[p+1]=node.rotation.y;f[p+2]=node.rotation.z;
            f[p+3]=(base.x-node.position.x)*16;
            f[p+4]=(node.position.y-base.y)*16;
            f[p+5]=(node.position.z-base.z)*16;
            node.scale.toArray(f,p+6);
        }
        // Seeking or editing a paused animation changes the pose at the same
        // clock value. Invalidate only when the actual solver input changed.
        if(this.game && this.sent===time && this.lastInput &&
           f.some((value,i)=>i!==0 && i!==4 && value!==this.lastInput![i])){
            this.sent=undefined;
            this.result=undefined;
        }
        if(this.result)this.apply(this.result,false);
        this.pump();
    }
    private pump(){
        if(!this.world || this.closed || this.busy || this.time===this.sent)return;
        const dt=this.sent===undefined||(this.parameters&&this.invalid)?0:this.time-this.sent;
        this.frame[0]=dt>0 && dt<.25?dt:0;
        // Game playback can pause. Retain the current snapshot so toggling
        // its overlay never advances or resets the simulation.
        this.frame[4]=this.shapes || this.game?1:0;
        this.sent=this.time;
        this.busy=true;
        void this.step(this.world,this.frame[4]!==0).catch(e=>this.fail(e));
    }
    private async step(world:PhysicsWorld,debug:boolean){
        // Evaluate only the packet actually handed to the solver. While a
        // reply is outstanding, intermediate poses can still be superseded.
        const error=this.parameters?.sample(this.sourceFrame!,this.frame,this.onWrite);
        if(this.game)(this.lastInput??=new Float32Array(this.frame.length)).set(this.frame);
        const result=error?{recoverable:error}:await world.step(this.frame);
        if(this.closed)return;
        if(this.parameters&&!('recoverable' in result))this.parameters.installed=true;
        if(this.sent===undefined){this.busy=false;this.pump();return}
        if('recoverable' in result){
            this.busy=false;
            this.result=undefined;
            this.shapes?.hide();
            this.publishPose();
            if(!this.invalid || performance.now()-this.lastReport>=120){
                this.invalid=true;
                this.report({world,error:'已回退到动画姿势 · '+result.recoverable});
                this.lastReport=performance.now();
            }
            this.pump();
            return;
        }
        const offset=7*world.dynamic.length;
        if(result.length!==offset+(debug?11*world.bodies:0))throw Error('物理帧长度异常');
        if(!result.every(Number.isFinite))throw Error('物理求解产生非有限数值');
        this.completed++;
        this.result=result;
        if(debug)this.shapes?.update(result,offset);
        this.publishPose();
        if(this.invalid || performance.now()-this.lastReport>=120 || !this.frame[0]){
            this.invalid=false;
            this.lastReport=performance.now();
            let angle=0,bone='';
            for(let i=0;i<world.dynamic.length;i++){
                const a=2*Math.acos(Math.min(1,Math.abs(result[7*i+6])))*180/Math.PI;
                if(a>angle){angle=a;bone=world.names[world.dynamic[i]]}
            }
            this.report({world,angle,bone});
        }
        this.busy=false;
        this.pump();
    }
    private readonly commit=()=>this.apply(this.result,true);
    private publishPose(){
        if(this.onResult)this.onResult(this.commit);
        else this.commit();
    }
    private apply(result:Float32Array|undefined,restore:boolean){
        const f=this.frame,slots=this.world!.dynamic;
        for(let i=0;i<slots.length;i++){
            const node=this.nodes[slots[i]],p=5+14*slots[i];
            // A response can arrive after playback pauses. Rebuild the latest
            // authored local transform so a second application is idempotent.
            if(restore){
                node.position.copy(node.userData.base);
                node.position.x-=f[p+3]/16;node.position.y+=f[p+4]/16;node.position.z+=f[p+5]/16;
                node.rotation.set(f[p],f[p+1],f[p+2],'ZYX');
            }
            if(!result)continue;
            node.position.add(this.offset.fromArray(result,7*i));
            node.quaternion.multiply(this.rotation.fromArray(result,7*i+3));
        }
    }
    private fail(error:unknown){
        if(!this.closed)this.report({error:error instanceof Error?error.message:String(error)});
        this.dispose();
    }
    private release(world:PhysicsWorld){void world.close().catch(()=>{})}
    dispose(){
        if(this.closed)return;
        this.closed=true;
        this.sourceFrame=undefined;
        this.lifetime.abort();
        this.shapes?.dispose();
        if(this.world)this.release(this.world);
    }
}
