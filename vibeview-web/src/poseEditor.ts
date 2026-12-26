import {Euler,Group,Quaternion,Vector3} from 'three';
import {boneDescendants,boneLabel,buildBoneTree,partVisibilityState,togglePartVisibility,type PartVisibilityState} from './boneVisibility.ts';
import {PoseRig,type RigMapping,type RigMode} from './poseRig.ts';
import {jointLimbs,limbKeys,limbOptions,prepareLimb,transportRay,type KneeAngles,type LimbOptions} from './poseJoints.ts';
import type {Bone} from './types';

export {boneLabel};
export type {KneeAngles,LimbOptions,PartVisibilityState};
export interface Segment {joint:string;end?:string}
type Channel='model'|'skeleton';
type Visibility=Record<Channel,Set<string>>;
interface Transform {position:Vector3;rotation:Quaternion;scale:Vector3;visible:boolean}
interface Snapshot extends Visibility {
    root:Vector3;
    nodes:Map<string,Transform>;
    added:Set<string>;
}
const epsilon=1e-8;
const point=(node:Group)=>node.getWorldPosition(new Vector3());
const vector=(from:Vector3,to:Vector3)=>to.clone().sub(from);
const length=(v:Vector3)=>v.lengthSq()>epsilon;
function capture(node:Group):Transform {
    return {position:node.position.clone(),rotation:node.quaternion.clone(),scale:node.scale.clone(),visible:node.visible};
}
function apply(node:Group,value:Transform){
    node.position.copy(value.position);
    node.quaternion.copy(value.rotation);
    node.scale.copy(value.scale);
    node.visible=value.visible;
}

// Aim using the joint's parent coordinates. This keeps mirrored chains and
// rotated ancestors in the same space as the authored local quaternion.
function aim(node:Group,from:Vector3,to:Vector3){
    const parent=node.parent!;
    const start=parent.worldToLocal(from.clone()).sub(node.position);
    const goal=parent.worldToLocal(to.clone()).sub(node.position);
    if(!length(start) || !length(goal))return;
    const turn=new Quaternion().setFromUnitVectors(start.normalize(),goal.normalize());
    node.quaternion.premultiply(turn).normalize();
}
function perpendicular(v:Vector3,dir:Vector3){
    return v.addScaledVector(dir,-v.dot(dir));
}

// Return desired pivots in world space. Two-link chains use the triangle
// directly, longer chains alternate backward and forward distance constraints.
export function solveChain(points:Vector3[],target:Vector3,normal:Vector3,poleHint?:Vector3){
    const positions=points.map(p=>p.clone()),origin=points[0],last=points.length-1;
    if(last<1)return positions;
    const lengths=points.slice(1).map((p,i)=>p.distanceTo(points[i]));
    const total=lengths.reduce((a,b)=>a+b,0);
    const direction=vector(origin,target),distance=direction.length();
    if(!length(direction))direction.copy(vector(origin,points[last]));
    if(!length(direction))direction.set(1,0,0);
    direction.normalize();
    if(distance>=total-epsilon || last===1){
        for(let i=1;i<=last;i++)positions[i].copy(positions[i-1]).addScaledVector(direction,lengths[i-1]);
        return positions;
    }
    let pole=perpendicular(poleHint??vector(origin,points[1]),direction);
    if(!length(pole))pole.crossVectors(normal,direction);
    if(!length(pole))pole=perpendicular(Math.abs(direction.y)<.9?new Vector3(0,1,0):new Vector3(1,0,0),direction);
    pole.normalize();
    if(last===2){
        const [a,b]=lengths;
        const d=Math.min(a+b,Math.max(Math.abs(a-b),distance));
        const along=d>epsilon?(a*a-b*b+d*d)/(2*d):0;
        positions[1].copy(origin).addScaledVector(direction,along).addScaledVector(pole,Math.sqrt(Math.max(0,a*a-along*along)));
        positions[2].copy(origin).addScaledVector(direction,d);
        return positions;
    }
    if(points.slice(1,-1).every(p=>!length(perpendicular(vector(origin,p),direction)))){
        // A perfectly straight arm has no unique bend direction.
        for(let i=1;i<last;i++)positions[i].addScaledVector(pole,total*.04*Math.sin(i*Math.PI/last));
    }
    function fix(i:number,j:number,d:number){
        const offset=vector(positions[j],positions[i]);
        if(!length(offset))offset.copy(vector(points[j],points[i]));
        positions[i].copy(positions[j]).addScaledVector(offset.normalize(),d);
    }
    for(let k=0;k<32;k++){
        positions[last].copy(target);
        for(let i=last-1;i>=0;i--)fix(i,i+1,lengths[i]);
        positions[0].copy(origin);
        for(let i=1;i<=last;i++)fix(i,i-1,lengths[i-1]);
        if(positions[last].distanceToSquared(target)<1e-10)break;
    }
    return positions;
}

export const sameSegment=(a:Segment|undefined,b:Segment)=>a?.joint===b.joint && a?.end===b.end;

export class PoseEditor {
    readonly root=new Group();
    readonly nodes=new Map<string,Group>();
    readonly parents:Map<string,Bone|undefined>;
    readonly children:Map<string,string[]>;
    readonly hierarchy:{name:string;depth:number}[];
    readonly hasCubes:ReadonlySet<string>;
    readonly bones:readonly Bone[];
    readonly handleSize:number;
    private readonly original:Snapshot;
    private readonly undoStack:Snapshot[]=[];
    private readonly redoStack:Snapshot[]=[];
    private kneeDrag?:{name:string;start:Snapshot;adjust:(values:Partial<KneeAngles>)=>void};
    private drag?:{start:Snapshot;segment:Segment;chain:string[];length:number;changed:boolean;handle?:Vector3;
        frames:Map<string,NonNullable<ReturnType<typeof prepareLimb>>>;
        plane?:{ray:Vector3;pole:Vector3;transport:ReturnType<typeof transportRay>;inner:number}};
    private listeners=new Set<()=>void>();
    private revision=0;
    hidden:Visibility={model:new Set(),skeleton:new Set()};
    private extras=new Set<string>();
    private display?:{rows:{name:string;depth:number}[];children:Map<string,string[]>};
    selected?:Segment;
    anchor?:string;
    ik=false;
    labels=false;
    rig:PoseRig;
    rigMode:RigMode;
    limits=true;
    readonly locked=new Set<string>();
    limbSettings:Record<string,LimbOptions>={};
    private limbs:ReturnType<typeof jointLimbs>;
    // Only transforms and hierarchy are mirrored. No helpers, dummy groups
    // or edits are attached to the renderer's live physics skeleton.
    constructor(bones:readonly Bone[],nodes:ReadonlyMap<string,Group>,position:Vector3,size:number,
        initialHiddenParts?:ReadonlySet<string>){
        this.bones=bones;
        const tree=buildBoneTree(bones);
        this.parents=tree.parents;
        this.children=tree.children;
        this.hierarchy=tree.hierarchy;
        this.hasCubes=tree.hasCubes;
        this.root.position.copy(position);
        this.handleSize=Math.max(.005,size*.045);
        for(const [name] of this.parents){
            const copy=new Group();
            copy.name=name;
            apply(copy,capture(nodes.get(name)!));
            this.nodes.set(name,copy);
        }
        for(const [name,parent] of this.parents){
            (parent?this.nodes.get(parent.name)!:this.root).add(this.nodes.get(name)!);
        }
        if(initialHiddenParts){
            for(const name of initialHiddenParts)if(this.nodes.has(name))this.hidden.model.add(name);
        }
        this.original=this.snapshot();
        this.root.updateMatrixWorld(true);
        this.rig=new PoseRig(bones);
        this.rigMode=this.rig.human?'basic':'full';
        this.limbs=jointLimbs(this.rig,this.nodes);
    }
    subscribe=(listener:()=>void)=>{
        this.listeners.add(listener);
        return ()=>{this.listeners.delete(listener)};
    };
    version=()=>this.revision;
    private changed(live=false){
        this.root.updateMatrixWorld(true);
        if(!live)this.revision++;
        for(const notify of this.listeners)notify();
    }
    get canUndo(){return !!this.undoStack.length}
    get canRedo(){return !!this.redoStack.length}
    private snapshot():Snapshot{
        const nodes=new Map<string,Transform>();
        for(const [name,node] of this.nodes)nodes.set(name,capture(node));
        return {root:this.root.position.clone(),nodes,model:new Set(this.hidden.model),skeleton:new Set(this.hidden.skeleton),
            added:new Set(this.extras)};
    }
    private restore(snapshot:Snapshot){
        this.root.position.copy(snapshot.root);
        for(const [name,value] of snapshot.nodes)apply(this.nodes.get(name)!,value);
        this.hidden={model:new Set(snapshot.model),skeleton:new Set(snapshot.skeleton)};
        this.extras=new Set(snapshot.added);
        this.display=undefined;
    }
    private remember(previous:Snapshot){
        this.undoStack.push(previous);
        if(this.undoStack.length>64)this.undoStack.shift();
        this.redoStack.length=0;
    }
    undo(){
        this.cancel();
        const item=this.undoStack.pop();
        if(!item)return;
        this.redoStack.push(this.snapshot());
        this.restore(item);
        this.changed();
    }
    redo(){
        this.cancel();
        const item=this.redoStack.pop();
        if(!item)return;
        this.undoStack.push(this.snapshot());
        this.restore(item);
        this.changed();
    }
    reset(mode:'group'|'entry'|'initial'){
        this.cancel();
        if(mode==='group' && !this.selected)return;
        this.remember(this.snapshot());
        if(mode==='entry')this.restore(this.original);
        if(mode==='group'){
            const name=this.selected!.joint;
            apply(this.nodes.get(name)!,this.original.nodes.get(name)!);
        }
        if(mode==='initial'){
            this.root.position.set(0,0,0);
            for(const bone of this.bones){
                const node=this.nodes.get(bone.name)!,parent=this.parents.get(bone.name);
                node.position.set(0,0,0);
                if(bone.pivot.length)node.position.fromArray(bone.pivot);
                if(parent?.pivot.length)node.position.sub(new Vector3().fromArray(parent.pivot));
                node.quaternion.setFromEuler(new Euler(bone.rotation[0]||0,bone.rotation[1]||0,bone.rotation[2]||0,'ZYX'));
                node.scale.set(1,1,1);
                node.visible=true;
            }
        }
        this.changed();
    }
    select(segment:Segment){
        if(!this.nodes.has(segment.joint))return;
        if(this.selected?.joint!==segment.joint)this.anchor=undefined;
        this.selected={...segment};
        this.changed();
    }
    get added():ReadonlySet<string>{return this.extras}
    skeletonVisible(name:string){
        return !this.hidden.skeleton.has(name)&&(this.extras.has(name)||this.rig.children(this.rigMode).has(name));
    }
    // Collapse preset omissions without reparenting any actual model nodes.
    // An explicitly hidden group breaks the line: no surrogate hit target
    // should appear across the gap left by a hidden elbow or knee.
    private displayTree(){
        if(this.display)return this.display;
        const rows:{name:string;depth:number}[]=[],children=new Map<string,string[]>();
        const path:({name:string;depth:number}|undefined)[]=[],body:typeof path=[];
        for(const {name,depth} of this.hierarchy){
            let parent=depth?path[depth-1]:undefined;
            body[depth]=depth?body[depth-1]:undefined;
            if(!this.skeletonVisible(name)){
                path[depth]=this.hidden.skeleton.has(name)?undefined:parent;
                if(!path[depth]&&this.rig.roles.has(name))body[depth]=undefined;
                continue;
            }
            // Adding a twist pivot to a simplified rig must not replace the
            // elbow as the owner of its wrist target (likewise for knees).
            const mapped=this.rig.roles.has(name);
            if(mapped&&this.rigMode!=='full'&&body[depth])parent=body[depth];
            const item={name,depth:parent?parent.depth+1:0};
            path[depth]=item;
            if(mapped)body[depth]=item;
            if(parent)children.get(parent.name)!.push(name);
            if(!parent)rows.push(item);
            children.set(name,[]);
        }
        // List branches in the same order the viewport connects them.
        const todo=rows.reverse(),ordered:typeof rows=[];
        while(todo.length){
            const item=todo.pop()!;
            ordered.push(item);
            const ends=children.get(item.name)!;
            for(let k=ends.length-1;k>=0;k--)todo.push({name:ends[k],depth:item.depth+1});
        }
        return this.display={rows:ordered,children};
    }
    get visibleHierarchy(){return this.displayTree().rows}
    get visibleChildren(){return this.displayTree().children}
    choose(name:string){
        if(!this.nodes.has(name))return;
        if(!this.skeletonVisible(name))this.visibility('skeleton',name,false);
        const ends=this.visibleChildren.get(name)??[];
        const start=point(this.nodes.get(name)!);
        const end=ends.find(k=>point(this.nodes.get(k)!).distanceToSquared(start)>epsilon);
        this.select({joint:name,end});
    }
    setRigMode(mode:RigMode){
        this.finish();
        this.rigMode=this.rig.human?mode:'full';
        this.display=undefined;
        this.changed();
    }
    setRigMapping(overrides:RigMapping){
        this.finish();
        this.rig=new PoseRig(this.bones,overrides);
        this.display=undefined;
        this.limbs=jointLimbs(this.rig,this.nodes);
        if(!this.rig.human)this.rigMode='full';
        this.changed();
    }
    setIK(value:boolean){this.finish();this.ik=value;this.changed()}
    setLimits(value:boolean){this.finish();this.limits=value;this.changed()}
    setLocked(name:string,value:boolean){
        if(!this.nodes.has(name))return;
        this.finish();
        if(value)this.locked.add(name);
        else this.locked.delete(name);
        this.changed();
    }
    unlockAll(){
        this.finish();
        this.locked.clear();
        this.changed();
    }
    knee(name:string){
        const limb=this.limbs.get(name);
        if(!limb?.key.endsWith('Hip'))return;
        const frame=prepareLimb(limb,this.limb(name)!);
        if(frame)return {...frame.angles,locked:this.locked.has(limb.hinge.name)};
    }
    previewKnee(name:string,values:Partial<KneeAngles>){
        const limb=this.limbs.get(name);
        if(!this.limits||!limb?.key.endsWith('Hip')||this.locked.has(limb.hinge.name))return false;
        if(this.kneeDrag?.name!==limb.hinge.name){
            this.finish();
            const frame=prepareLimb(limb,this.limb(name)!);
            if(!frame)return false;
            this.kneeDrag={name:limb.hinge.name,start:this.snapshot(),adjust:frame.adjust};
        }
        this.kneeDrag.adjust(values);
        this.changed();
        return true;
    }
    setKnee(name:string,values:Partial<KneeAngles>){
        if(this.previewKnee(name,values))this.finish();
    }
    limb(name:string){
        const limb=this.limbs.get(name);
        if(limb)return limbOptions(limb.key,this.limbSettings[limb.key]);
    }
    configureLimb(name:string,options:Partial<LimbOptions>){
        const limb=this.limbs.get(name);
        if(!limb)return;
        this.finish();
        const current=this.limb(name)!;
        if(options.max!==undefined&&options.min===undefined)current.min=Math.min(current.min,options.max);
        this.limbSettings={...this.limbSettings,[limb.key]:limbOptions(limb.key,{...current,...options})};
        this.changed();
    }
    setLimbSettings(value:Record<string,LimbOptions>){
        this.finish();
        this.limbSettings={};
        for(const key of limbKeys)if(value[key])this.limbSettings[key]=limbOptions(key,value[key]);
        this.changed();
    }
    resetLimb(name:string){
        const limb=this.limbs.get(name);
        if(!limb)return;
        this.finish();
        this.limbSettings={...this.limbSettings};
        delete this.limbSettings[limb.key];
        this.changed();
    }
    angles(name:string):[number,number,number]{
        const node=this.nodes.get(name);
        if(!node)return [0,0,0];
        const {x,y,z}=new Euler().setFromQuaternion(node.quaternion,'ZYX');
        return [x*180/Math.PI,y*180/Math.PI,z*180/Math.PI];
    }
    setAngle(name:string,axis:0|1|2,degrees:number){
        const node=this.nodes.get(name);
        if(!node||this.locked.has(name)||!Number.isFinite(degrees))return;
        this.finish();
        const previous=this.snapshot();
        const limb=this.limits&&this.limbs.get(name);
        const frame=limb?prepareLimb(limb,this.limb(name)!):undefined;
        const angles=this.angles(name);
        angles[axis]=degrees;
        const [x,y,z]=angles.map(v=>v*Math.PI/180);
        node.quaternion.setFromEuler(new Euler(x,y,z,'ZYX'));
        frame?.constrain(node);
        if(previous.nodes.get(name)!.rotation.angleTo(node.quaternion)>1e-6)this.remember(previous);
        else node.quaternion.copy(previous.nodes.get(name)!.rotation);
        this.changed();
    }
    setLabels(value:boolean){this.labels=value;this.changed()}
    setAnchor(name?:string){this.anchor=name;this.changed()}
    descendants(name:string){
        return boneDescendants(this.children,name);
    }
    partVisibilityState(name:string):PartVisibilityState{
        return partVisibilityState(this.hidden.model,this.children,name,this.hasCubes);
    }
    visibility(channel:Channel,name:string,tree:boolean,only=false){
        if(!this.nodes.has(name))return;
        this.cancel();
        this.remember(this.snapshot());
        if(channel==='model'){
            this.hidden.model=togglePartVisibility(
                this.hidden.model,this.children,this.nodes.keys(),name,tree,only,this.hasCubes);
            this.changed();
            return;
        }
        const set=this.hidden.skeleton,show=only||!this.skeletonVisible(name);
        if(only)for(const key of this.nodes.keys())set.add(key);
        for(const key of tree?this.descendants(name):[name]){
            if(show){
                set.delete(key);
                if(!this.rig.children(this.rigMode).has(key))this.extras.add(key);
            }else set.add(key);
        }
        this.display=undefined;
        this.changed();
    }
    resetSkeleton(){
        if(!this.extras.size&&!this.hidden.skeleton.size)return;
        this.cancel();
        this.remember(this.snapshot());
        this.extras.clear();
        this.hidden.skeleton.clear();
        this.display=undefined;
        this.changed();
    }
    showAll(){
        if(!this.hidden.model.size && !this.hidden.skeleton.size)return;
        this.cancel();
        this.remember(this.snapshot());
        this.hidden.model=new Set();
        this.hidden.skeleton.clear();
        this.display=undefined;
        this.changed();
    }
    ancestors(joint:string){
        const result=[joint];
        for(let parent=this.parents.get(joint);parent;parent=this.parents.get(parent.name))result.push(parent.name);
        return result;
    }
    chain(segment:Segment){
        const names=this.ancestors(segment.joint);
        if(!this.ik)return [segment.joint];
        const index=this.anchor!==undefined?names.indexOf(this.anchor):-1;
        const limb=this.limbs.get(segment.joint);
        if(limb&&this.limits){
            const {upper,hinge,tip}=limb;
            if(segment.joint===hinge.name&&segment.end===tip.name&&(index<0||this.anchor===upper.name))
                return [upper.name,hinge.name];
            if(segment.joint===upper.name&&segment.end===hinge.name&&index<0)return [upper.name];
        }
        // Default to the nearest two articulated joints. Zero-length pivot
        // groups are traversed without spending a link on a coincident joint.
        const result=[segment.joint];
        let near=point(this.nodes.get(segment.joint)!);
        for(let i=1;i<names.length && (index<0?result.length<2:i<=index);i++){
            const next=point(this.nodes.get(names[i])!);
            if(near.distanceToSquared(next)<epsilon)continue;
            result.push(names[i]);
            near=next;
        }
        return result.reverse();
    }
    endpoint({joint,end}:Segment,span=this.handleSize){
        if(end!==undefined)return point(this.nodes.get(end)!);
        if(this.drag?.handle&&this.drag.segment.joint===joint)
            return this.nodes.get(joint)!.localToWorld(this.drag.handle.clone());
        return this.nodes.get(joint)!.localToWorld(new Vector3(0,span,0));
    }
    begin(segment:Segment,handle?:Vector3){
        if(!this.skeletonVisible(segment.joint)||segment.end!==undefined&&!this.skeletonVisible(segment.end))return false;
        this.cancel();
        this.select(segment);
        // Removing locked pivots turns the frozen links into one rigid offset.
        // This works even when the picked joint is locked but an ancestor is free.
        const chain=this.chain(segment).filter(name=>!this.locked.has(name));
        const frames:NonNullable<typeof this.drag>['frames']=new Map();
        if(this.limits)for(const name of chain){
            const limb=this.limbs.get(name);
            if(!limb||frames.has(name)||limb.tip.name===name)continue;
            const frame=prepareLimb(limb,this.limb(name)!,this.endpoint(segment),chain);
            if(frame)for(const node of [limb.upper,limb.hinge])frames.set(node.name,frame);
        }
        this.drag={start:this.snapshot(),segment,chain,length:this.handleSize,changed:false,frames,
            handle:handle&&segment.end===undefined?this.nodes.get(segment.joint)!.worldToLocal(handle.clone()):undefined};
        return true;
    }
    move(goal:Vector3,normal:Vector3){
        const d=this.drag;
        if(!d || !d.chain.length || !goal.toArray().every(Number.isFinite))return;
        const nodes=d.chain.map(k=>this.nodes.get(k)!);
        for(const name of d.chain)this.nodes.get(name)!.quaternion.copy(d.start.nodes.get(name)!.rotation);
        const frame=d.frames.get(d.chain[0]);
        if(nodes.length===2&&frame&&frame===d.frames.get(d.chain[1])&&
            d.segment.end===this.limbs.get(d.chain[1])!.tip.name){
            frame.solve(goal);
        }else{
            const positions=nodes.map(point);
            positions.push(this.endpoint(d.segment,d.length));
            let target=goal,pole:Vector3|undefined,view=normal;
            // Free IK also needs the actual metric of the two links. In
            // particular, a breathing clip may scale the whole model in Y.
            const parent=nodes[0].parent!;
            const local=nodes.length===2&&!d.frames.size&&parent.matrixWorld.determinant()!==0;
            if(local){
                view=parent.worldToLocal(normal.clone().add(positions[0]));
                for(const p of positions)parent.worldToLocal(p);
                view.sub(positions[0]).normalize();
                target=parent.worldToLocal(goal.clone());
            }
            if(nodes.length===2){
                const [a,b,c]=positions;
                if(!d.plane){
                    const ray=vector(a,c).normalize();
                    if(!length(ray))ray.copy(vector(a,b)).normalize();
                    const first=vector(a,b),pole=perpendicular(first,ray);
                    if(!length(pole))pole.crossVectors(view,ray);
                    if(!length(pole))perpendicular(pole.set(Math.abs(ray.y)<.9?0:1,1,0),ray);
                    const x=a.distanceTo(b),y=b.distanceTo(c);
                    d.plane={ray,pole:pole.normalize(),transport:transportRay(ray,pole),inner:Math.max(Math.abs(x-y),.05*(x+y))};
                }
                const offset=vector(a,target),turn=d.plane.transport(offset,d.plane.inner);
                pole=d.plane.pole.clone().applyQuaternion(turn);
                target=d.plane.ray.clone().applyQuaternion(turn).multiplyScalar(offset.length()).add(a);
            }
            const desired=solveChain(positions,target,view,pole);
            if(local)for(const p of desired)parent.localToWorld(p);
            for(let i=0;i<nodes.length;i++){
                const from=i+1<nodes.length?point(nodes[i+1]):this.endpoint(d.segment,d.length);
                aim(nodes[i],from,desired[i+1]);
                const constraint=d.frames.get(d.chain[i]);
                const limb=this.limbs.get(d.chain[i]);
                const direct=limb&&i===nodes.length-1&&(nodes[i]===limb.upper||d.segment.end===limb.tip.name);
                constraint?.constrain(nodes[i],constraint.weight(goal),direct?goal:undefined,this.ik?undefined:normal);
            }
        }
        d.changed=d.chain.some(name=>this.nodes.get(name)!.quaternion.angleTo(d.start.nodes.get(name)!.rotation)>1e-6);
        this.changed(true);
    }
    finish(){
        const knee=this.kneeDrag;
        if(knee){
            this.kneeDrag=undefined;
            const rotation=knee.start.nodes.get(knee.name)!.rotation;
            const node=this.nodes.get(knee.name)!;
            if(node.quaternion.angleTo(rotation)>1e-6)this.remember(knee.start);
            else node.quaternion.copy(rotation);
            this.changed();
            return;
        }
        const d=this.drag;
        if(!d)return;
        this.drag=undefined;
        if(d.changed){this.remember(d.start);this.changed()}
    }
    cancel(){
        const gesture=this.kneeDrag??this.drag;
        if(!gesture)return;
        this.restore(gesture.start);
        this.kneeDrag=undefined;
        this.drag=undefined;
        this.changed();
    }
}
