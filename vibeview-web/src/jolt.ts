import * as T from 'three';
import type {Bone,Target} from './types';

type Config=NonNullable<Target['physics']>;
interface World {
    id:string; names:string[]; dynamic:number[]; bodies:number; joints:number;
    distances:number; unanchored:number[];
}
export interface JoltStatus {
    world?:World; error?:string; angle?:number; bone?:string;
}

function post(path:string,body?:BodyInit) {
    return fetch('/api/physics/'+path,{method:'POST',headers:{'Content-Type':'application/octet-stream'},body});
}

export const shapeColors=['#3086ef','#ff9a32'] as const;

// Debug snapshots are in model space. Keep the lines out of the model's mesh bounds.
class Shapes {
    private readonly lines=new Map<number,T.LineSegments>();
    private readonly materials=shapeColors.map(color=>new T.LineBasicMaterial({
        color,transparent:true,opacity:.85,depthTest:false,depthWrite:false,
    }));
    constructor(private parent:T.Group){}
    update(data:Float32Array,start:number) {
        for(let i=start;i<data.length;i+=11){
            const shape=data[i];
            let line=this.lines.get(i);
            if(!shape){if(line)line.visible=false;continue}
            const x=data[i+1],y=data[i+2],z=data[i+3];
            const key=[shape,x,y,z].join('/');
            if(line?.name!==key){
                if(line){line.geometry.dispose();line.removeFromParent()}
                const type=Math.abs(shape);
                const mesh=type===2?new T.BoxGeometry(x*2,y*2,z*2):
                    type===3?new T.CapsuleGeometry(x,y*2,3,8):new T.SphereGeometry(x,8,6);
                line=new T.LineSegments(new T.EdgesGeometry(mesh,5),this.materials[shape<0?1:0]);
                mesh.dispose();
                line.name=key;
                line.renderOrder=100;
                this.lines.set(i,line);
                this.parent.add(line);
            }
            line.visible=true;
            line.position.fromArray(data,i+4);
            line.quaternion.fromArray(data,i+7);
        }
    }
    hide(){for(const line of this.lines.values())line.visible=false}
    dispose(){
        for(const line of this.lines.values()){line.geometry.dispose();line.removeFromParent()}
        this.lines.clear();
        for(const m of this.materials)m.dispose();
    }
}

export class JoltSession {
    private world?:World;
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

    constructor(private model:T.Group,private lookup:Map<string,T.Group>,bones:Bone[],config:Config,
                private report:(state:JoltStatus)=>void,private game:boolean){
        const source=JSON.stringify({bones:bones.map(({name,parent,pivot,rotation})=>({name,parent,pivot,rotation})),
            json:config.json,compiled:config.compiled});
        void this.open(source).catch(e=>this.fail(e));
    }
    private async open(source:string){
        const response=await post('open',source);
        if(!response.ok)throw Error(await response.text());
        const world:World=await response.json();
        if(this.closed){this.release(world);return}
        this.world=world;
        this.nodes=world.names.map(name=>{
            const node=this.lookup.get(name);
            if(!node)throw Error('骨骼不存在 · '+name);
            return node;
        });
        this.frame=new Float32Array(5+14*this.nodes.length);
        this.report({world});
        this.sample(this.time,this.position);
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
    sample(time:number,position?:readonly number[]){
        this.position=position;
        this.time=time;
        if(!this.world || this.closed)return;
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
        if(this.result)this.apply(this.result);
        this.pump();
    }
    private pump(){
        if(!this.world || this.closed || this.busy || this.time===this.sent)return;
        const dt=this.sent===undefined?0:this.time-this.sent;
        this.frame[0]=dt>0 && dt<.25?dt:0;
        // Game playback can pause. Retain the current snapshot so toggling
        // its overlay never advances or resets the simulation.
        this.frame[4]=this.shapes || this.game?1:0;
        if(this.game)(this.lastInput??=new Float32Array(this.frame.length)).set(this.frame);
        this.sent=this.time;
        this.busy=true;
        void this.step(this.world,this.frame[4]!==0).catch(e=>this.fail(e));
    }
    private async step(world:World,debug:boolean){
        const response=await post('step/'+world.id,this.frame.buffer);
        if(response.status===422 && response.headers.get('X-YSM-Physics-Recoverable')==='1'){
            const message=await response.text();
            if(this.closed)return;
            this.busy=false;
            this.result=undefined;
            this.apply();
            this.shapes?.hide();
            if(!this.invalid || performance.now()-this.lastReport>=120){
                this.invalid=true;
                this.report({world,error:'已回退到动画姿势 · '+message});
                this.lastReport=performance.now();
            }
            this.pump();
            return;
        }
        if(response.status===410)throw Error('物理会话已过期，请重新启动物理');
        if(!response.ok)throw Error(await response.text());
        const result=new Float32Array(await response.arrayBuffer());
        if(this.closed)return;
        if(this.sent===undefined){this.busy=false;this.pump();return}
        const offset=7*world.dynamic.length;
        if(result.length!==offset+(debug?11*world.bodies:0))throw Error('物理帧长度异常');
        this.result=result;
        this.apply(result);
        if(debug)this.shapes?.update(result,offset);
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
    private apply(result?:Float32Array){
        const f=this.frame,slots=this.world!.dynamic;
        for(let i=0;i<slots.length;i++){
            const node=this.nodes[slots[i]],p=5+14*slots[i];
            // A response can arrive after playback pauses. Rebuild the latest
            // authored local transform so a second application is idempotent.
            node.position.copy(node.userData.base);
            node.position.x-=f[p+3]/16;node.position.y+=f[p+4]/16;node.position.z+=f[p+5]/16;
            node.rotation.set(f[p],f[p+1],f[p+2],'ZYX');
            if(!result)continue;
            node.position.add(this.offset.fromArray(result,7*i));
            node.quaternion.multiply(this.rotation.fromArray(result,7*i+3));
        }
    }
    private fail(error:unknown){
        if(!this.closed)this.report({error:error instanceof Error?error.message:String(error)});
        this.dispose();
    }
    private release(world:World){void post('close/'+world.id).catch(()=>{})}
    dispose(){
        if(this.closed)return;
        this.closed=true;
        this.shapes?.dispose();
        if(this.world)this.release(this.world);
    }
}
