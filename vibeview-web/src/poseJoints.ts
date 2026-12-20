import {Group,MathUtils,Matrix3,Matrix4,Quaternion,Vector3} from 'three';
import type {PoseRig,RigRole} from './poseRig.ts';

// Settings are in degrees. min/max refer to the angle between links, with
// zero meaning straight, independent of each author's local rotation axes.
export interface LimbOptions {min:number;max:number;pole:number;cone:number;twist:number}
export interface KneeAngles {flex:number;side:number;turn:number}
const triples=[
    ['leftShoulder','leftElbow','leftWrist'],['rightShoulder','rightElbow','rightWrist'],
    ['leftHip','leftKnee','leftAnkle'],['rightHip','rightKnee','rightAnkle']
] as const;
export const limbKeys=triples.map(([key])=>key);
const rad=Math.PI/180,clamp=MathUtils.clamp;
const unit=(v:Vector3)=>v.clone().normalize();
const rotate=(axis:Vector3,radians:number)=>new Quaternion().setFromAxisAngle(axis,radians);
const position=(node:Group)=>node.getWorldPosition(new Vector3());
const inverse=(q:Quaternion)=>q.clone().invert();
const valid=(v:Vector3)=>Number.isFinite(v.lengthSq())&&v.lengthSq()>1e-12;

export function limbOptions(key:RigRole,custom?:Partial<LimbOptions>):LimbOptions{
    const arm=key.endsWith('Shoulder');
    const get=(k:keyof LimbOptions,base:number,min:number,max:number)=>
        Number.isFinite(custom?.[k])?clamp(custom![k]!,min,max):base;
    const min=get('min',0,0,175);
    return {min,max:get('max',Math.max(min,150),min,175),pole:get('pole',0,-180,180),
        cone:get('cone',arm?155:115,0,180),twist:get('twist',arm?95:50,0,180)};
}

export interface Limb {
    key:RigRole;
    upper:Group;hinge:Group;tip:Group;
    upperBind:Quaternion;hingeBind:Quaternion;
    axis:Vector3;pole:Vector3;
}
function beneath(child:Group,ancestor:Group){
    for(let n=child.parent;n;n=n.parent)if(n===ancestor)return true;
    return false;
}
function perpendicular(axis:Vector3,preferred:Vector3){
    const result=preferred.clone().projectOnPlane(axis);
    if(!valid(result))result.set(0,1,0).projectOnPlane(axis);
    if(!valid(result))result.set(1,0,0).projectOnPlane(axis);
    return result.normalize();
}
export function jointLimbs(rig:PoseRig,nodes:ReadonlyMap<string,Group>){
    const limbs=new Map<string,Limb>();
    const get=(role:RigRole)=>nodes.get(rig.mapping[role]!);
    const bind=(node:Group)=>rig.bind.get(node.name)!;
    const parentBasis=(node:Group)=>nodes.get(node.parent!.name)===node.parent?
        inverse(bind(node.parent as Group).q):new Quaternion();
    const {leftShoulder,rightShoulder,leftHip,rightHip}=rig.mapping;
    // Local YSM coordinates face -Z. Recover that direction from the rest
    // torso when available so a rotated authoring root rotates the pole too.
    let back=new Vector3(0,0,1);
    if(leftShoulder&&rightShoulder&&leftHip&&rightHip){
        const [a,b,c,d]=[leftShoulder,rightShoulder,leftHip,rightHip].map(k=>rig.bind.get(k)!.p);
        const normal=b.clone().sub(a).cross(a.clone().add(b).sub(c).sub(d));
        if(valid(normal))back=normal.normalize();
    }
    for(const [key,mid,end] of triples){
        const upper=get(key),hinge=get(mid),tip=get(end);
        if(!upper||!hinge||!tip||!beneath(hinge,upper)||!beneath(tip,hinge))continue;
        const basis=parentBasis(upper);
        const axis=bind(hinge).p.clone().sub(bind(upper).p).applyQuaternion(basis);
        if(!valid(axis)||!valid(bind(tip).p.clone().sub(bind(hinge).p)))continue;
        axis.normalize();
        const pole=perpendicular(axis,back.clone().applyQuaternion(basis));
        if(key.endsWith('Hip'))pole.negate();
        const limb={key,upper,hinge,tip,axis,pole,upperBind:basis.multiply(bind(upper).q),
            hingeBind:parentBasis(hinge).multiply(bind(hinge).q)};
        for(const node of [upper,hinge,tip])limbs.set(node.name,limb);
    }
    return limbs;
}

function align(a:Vector3,b:Vector3,pole:Vector3){
    // Three substitutes a coordinate axis when 1 + dot < 1e-8. Preserve
    // the real arc until the bend plane itself becomes indeterminate.
    const dot=a.dot(b);
    if(dot<-1+1e-7){
        const axis=a.clone().cross(b),sine=axis.length();
        return sine>1e-6?rotate(axis.normalize(),Math.atan2(sine,dot)):rotate(perpendicular(a,pole),Math.PI);
    }
    return new Quaternion().setFromUnitVectors(a,b);
}
const unwrap=(angle:number,last:number)=>last+Math.atan2(Math.sin(angle-last),Math.cos(angle-last));
function fraction(q:Quaternion,t:number){
    if(t>=1)return q;
    const axis=new Vector3(q.x,q.y,q.z);
    const angle=2*Math.atan2(axis.length(),q.w);
    return valid(axis)?rotate(axis.normalize(),angle*t):new Quaternion();
}
// Transport only the *requested ray*. Feeding a clipped upper rotation back
// into the next solve would turn an unchanged pointer into a new rotation.
export function transportRay(start:Vector3,pole:Vector3){
    const previous=unit(start),transport=new Quaternion();
    return (target:Vector3,inner:number)=>{
        if(valid(target)){
            const next=unit(target);
            if(valid(previous))transport.premultiply(align(previous,next,pole)).normalize();
            previous.copy(next);
        }
        // Inside the minimum reachable radius the distance is clamped. Fade
        // directional changes to zero at the singularity, in space, not time.
        return fraction(transport.clone(),MathUtils.smoothstep(target.length(),0,inner));
    };
}
function upperLimit(bind:Quaternion,axis:Vector3,settings:LimbOptions){
    const last=new Quaternion();
    let lastTwist=0,startTwist:number|undefined;
    return (q:Quaternion)=>{
        const delta=q.clone().multiply(inverse(bind));
        if(last.dot(delta)<0)delta.set(-delta.x,-delta.y,-delta.z,-delta.w);
        last.copy(delta);
        const projection=delta.x*axis.x+delta.y*axis.y+delta.z*axis.z;
        const radius=Math.hypot(delta.w,projection);
        // After the hemisphere choice, it is the quaternion's half angle
        // that unwraps over 2π. Doubling first makes sparse drags switch sides.
        if(radius>1e-8)
            lastTwist=2*unwrap(Math.atan2(projection,delta.w),lastTwist/2);
        startTwist??=lastTwist;
        const cone=settings.cone*rad,limit=settings.twist*rad;
        // At 180° of swing the twist projection collapses. Outside the
        // allowed cone, transfer the ambiguous part back to the entry twist.
        const bounded=(value:number)=>limit===Math.PI?value:clamp(value,-limit,limit);
        const twist=MathUtils.lerp(bounded(startTwist),bounded(lastTwist),
            MathUtils.smoothstep(radius,0,Math.cos(cone/2)));
        const swing=delta.multiply(rotate(axis,-twist));
        // With twist fixed, the nearest swing is the normalized projection
        // onto quaternions whose vector part is perpendicular to the shaft.
        const direction=new Vector3(swing.x,swing.y,swing.z).projectOnPlane(axis);
        const angle=2*Math.atan2(direction.length(),swing.w);
        return rotate(direction.normalize(),Math.min(cone,angle))
            .multiply(rotate(axis,twist)).multiply(bind).normalize();
    };
}

// The upper joint's parent is our single Euclidean solve space. Map the
// lower direction through the *linear* part of the hierarchy, not decomposed
// world quaternions, which lose reflections under a negative scale.
export function prepareLimb(limb:Limb,options:LimbOptions,handle?:Vector3,active?:readonly string[]){
    const {upper,hinge,tip,upperBind,hingeBind}=limb;
    const parent=upper.parent!,local=hinge.parent!;
    const initial=upper.quaternion.clone(),lower=hinge.quaternion.clone();
    const base=upperBind.clone().multiply(inverse(initial));
    const pivot=position(hinge),end=position(tip);
    const toParent=(point:Vector3)=>parent.worldToLocal(point.clone()).sub(upper.position);
    const first=toParent(pivot).applyQuaternion(base);
    const fore=local.worldToLocal(end.clone()).sub(hinge.position);
    if(!valid(first)||!valid(fore)||!Number.isFinite(parent.matrixWorld.determinant())
        ||!parent.matrixWorld.determinant()||!local.matrixWorld.determinant())return;
    const toHinge=new Matrix3().setFromMatrix4(local.matrixWorld.clone().invert()
        .multiply(parent.matrixWorld).multiply(new Matrix4().makeRotationFromQuaternion(inverse(base))));
    const fromHinge=toHinge.clone().invert();
    const into=(direction:Vector3)=>direction.clone().applyMatrix3(toHinge).normalize();
    const a=first.length(),u=unit(first);
    const p=perpendicular(u,limb.pole).applyAxisAngle(u,options.pole*rad);
    const zero=into(u),normal=zero.clone().cross(into(p)).normalize();
    const rest=unit(fore).applyQuaternion(inverse(lower)).applyQuaternion(hingeBind);
    const straight=align(rest,zero,normal).multiply(hingeBind);
    const lo=options.min*rad,hi=options.max*rad;
    const knee=limb.key.endsWith('Hip'),allowance=knee?10*rad:0;
    const lateral=u.clone().cross(p).normalize(),handed=toHinge.determinant()<0?-1:1;
    // Flexion is measured in the bend plane. Side swing is elevation out
    // of that plane. Twist uses the lower link itself, leaving the tip fixed.
    const limited=(angle:number)=>clamp(angle,-allowance,allowance);
    function sideLimit(flex:number,side:number){
        if(!allowance)return 0;
        // cos(total bend) = cos(flexion) * cos(side). A narrow custom range
        // or a completely fixed joint may leave less than ten degrees free.
        let limit=allowance;
        if(hi<Math.PI/2||lo>Math.PI/2){
            const bound=hi<Math.PI/2?hi:lo;
            limit=Math.min(limit,Math.acos(clamp(Math.cos(bound)/Math.cos(flex),0,1)));
        }
        return clamp(side,-limit,limit);
    }
    function orient(angle:number,side:number,turn:number){
        const direction=u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(p,-Math.sin(angle))
            .multiplyScalar(Math.cos(side)).addScaledVector(lateral,Math.sin(side));
        const target=into(direction);
        return align(zero,target,normal).multiply(rotate(zero,turn*handed)).multiply(straight).normalize();
    }
    const vector=(q:Quaternion)=>fore.clone().applyQuaternion(inverse(lower)).applyQuaternion(q).applyMatrix3(fromHinge);
    const hingeAngle=(link:Vector3)=>Math.atan2(-link.dot(p),link.dot(u));
    const sideAngle=(link:Vector3)=>knee?Math.atan2(link.dot(lateral),Math.hypot(link.dot(u),link.dot(p))):0;
    const unbend=(q:Quaternion,link:Vector3)=>inverse(align(zero,into(link),normal)).multiply(q);
    function turnAngle(unbent:Quaternion){
        if(!knee)return 0;
        const twist=unbent.clone().multiply(inverse(straight));
        const along=twist.x*zero.x+twist.y*zero.y+twist.z*zero.z;
        return handed*unwrap(2*Math.atan2(along,twist.w),0);
    }
    const entry=vector(lower);
    const entryFlex=hingeAngle(entry);
    const startAngle=unwrap(entryFlex,(lo+hi)/2);
    const flexion=entry.angleTo(u);
    const azimuth=Math.sin(flexion)<1e-6?0:Math.atan2(entry.clone().cross(p).dot(u),-entry.dot(p));
    const entryRest=unbend(lower,entry);
    const entrySide=sideAngle(entry),entryTurn=turnAngle(entryRest);
    const startSide=limited(entrySide),startTurn=limited(entryTurn);
    const startFlex=clamp(startAngle,lo,hi);
    // Report the signed pose, even after changing the limits. The solver's
    // unwrapped branch and its clamped starting values are for drags only.
    const angles:KneeAngles={flex:entryFlex/rad,side:entrySide/rad,turn:entryTurn/rad};
    function adjust(values:Partial<KneeAngles>){
        if(!knee)return;
        // Preserve unedited components even on a frozen out-of-range frame.
        // In particular, turning the foot must never reposition the ankle.
        const editFlex=Number.isFinite(values.flex);
        const flex=editFlex?clamp(values.flex!*rad,lo,hi):entryFlex;
        let side=entrySide;
        if(Number.isFinite(values.side))side=sideLimit(flex,values.side!*rad);
        // An in-range side swing may need less room at a custom bend stop.
        // An existing over-limit side swing is retained until edited.
        else if(editFlex&&Math.abs(entrySide)<=allowance+1e-9)side=sideLimit(flex,entrySide);
        const turn=Number.isFinite(values.turn)?limited(values.turn!*rad):entryTurn;
        hinge.quaternion.copy(orient(flex,side,turn));
    }
    const entryBend=entry.clone().projectOnPlane(u).setLength(flexion);
    function applyBend(desired:Quaternion,amount:number){
        if(amount<=0)return hinge.quaternion.copy(lower);
        if(amount>=1)return hinge.quaternion.copy(desired);
        const heading=vector(desired),target=heading.angleTo(u);
        // A shallow backwards bend crosses straight in its original plane.
        // Rotating its pole through 180° would swing the foot sideways.
        // For a deeply folded or reflected entry keep the bend magnitude
        // separate so the correction cannot pass through a 180° fold.
        const targetBend=heading.clone().projectOnPlane(u).setLength(target);
        const targetPole=Math.atan2(targetBend.clone().cross(p).dot(u),-targetBend.dot(p));
        const offset=flexion<Math.PI/2?entryBend.clone().lerp(targetBend,amount):
            p.clone().applyAxisAngle(u,MathUtils.lerp(azimuth,target>1e-6?targetPole:0,amount))
                .multiplyScalar(-MathUtils.lerp(flexion,target,amount));
        const angle=offset.length();
        const link=u.clone().multiplyScalar(Math.cos(angle)).addScaledVector(offset.normalize(),Math.sin(angle));
        return hinge.quaternion.copy(align(zero,into(link),normal)).multiply(entryRest.clone().slerp(unbend(desired,heading),amount));
    }
    let lastAngle=startAngle;
    function clampHinge(q:Quaternion,goal?:Vector3,sagittal?:Vector3){
        const link=goal?local.worldToLocal(goal.clone()).sub(hinge.position).applyMatrix3(fromHinge):vector(q);
        if(!active){
            const flex=clamp(unwrap(hingeAngle(link),(lo+hi)/2),lo,hi);
            return orient(flex,sideLimit(flex,sideAngle(link)),limited(turnAngle(unbend(q,link))));
        }
        // Lift the drag to a continuous angle before applying the one-way
        // stop. A backwards drag must never jump to the opposite stop.
        const plane=sagittal??link;
        const radius=Math.hypot(plane.dot(u),plane.dot(p));
        if(radius>1e-8)lastAngle=unwrap(hingeAngle(plane),lastAngle);
        const t=MathUtils.smoothstep(radius,0,.3*b);
        const flex=MathUtils.lerp(startFlex,clamp(lastAngle,lo,hi),t);
        const side=MathUtils.lerp(startSide,limited(sideAngle(link)),MathUtils.smoothstep(link.length(),0,.3*b));
        return orient(flex,sideLimit(flex,side),startTurn);
    }
    const clampUpper=upperLimit(upperBind,limb.axis,options);
    const start=handle??end,b=entry.length(),length=a+b;
    const motion=new Matrix3().setFromMatrix4(parent.matrixWorld).invert();
    // A frame may already violate the new constraints. Fade only this
    // correction in over pointer travel. Clicking or toggling is a no-op.
    const error=Math.max(
        active&&!active.includes(upper.name)?0:initial.angleTo(clampUpper(initial)),
        active&&!active.includes(hinge.name)?0:lower.angleTo(orient(startFlex,sideLimit(startFlex,startSide),startTurn)));
    // Smaller errors near extension only need a short transition. Keep the
    // recovery distance proportional to limb size, independent of event rate.
    const span=length*MathUtils.lerp(Math.max(.015,error*.12),clamp(error*.25,.04,.4),
        MathUtils.smoothstep(Math.max(flexion,error),20*rad,45*rad));
    let correction=error<1e-6?1:0;
    function weight(goal:Vector3){
        if(correction<1){
            const distance=goal.clone().sub(start).applyMatrix3(motion).length();
            correction=clamp(distance/span,correction,1);
        }
        return correction;
    }
    const handleRay=toParent(start);
    const single=transportRay(handleRay,p);
    let sideDrag=0;
    function constrain(node:Group,amount=1,goal?:Vector3,fkView?:Vector3){
        if(node===upper){
            const aimed=goal?single(toParent(goal),.45*handleRay.length()).multiply(initial):node.quaternion;
            node.quaternion.copy(initial.clone().slerp(clampUpper(aimed),amount));
        }
        if(node!==hinge)return;
        let sagittal:Vector3|undefined;
        if(knee&&goal&&fkView){
            // An oblique front camera gives horizontal swipes a depth
            // component. Beyond the side stop, attenuate just that leakage.
            const localRay=(v:Vector3)=>v.clone().applyMatrix3(motion).applyQuaternion(base);
            const front=MathUtils.smoothstep(-localRay(fkView).normalize().dot(p),.88,.94);
            if(front){
                const right=new Vector3(-fkView.z,0,fkView.x).normalize();
                const drag=goal.clone().sub(start),dx=drag.dot(right);
                const axis=localRay(right),delta=localRay(drag);
                const across=dx*axis.dot(lateral);
                if(valid(drag))sideDrag=front*MathUtils.smoothstep(Math.abs(dx)/drag.length(),.95,.995);
                const room=Math.max(0,b*Math.sin(allowance)-Math.sign(across)*entry.dot(lateral));
                const excess=Math.abs(across)-room;
                if(sideDrag&&excess>0){
                    const loss=excess*excess/(excess+.04*b);
                    sagittal=delta.clone().add(entry).addScaledVector(axis,-dx*sideDrag*loss/Math.abs(across));
                }
                // A return to the press point also restores a frozen pose
                // that began behind the straight stop.
                if(sideDrag&&drag.lengthSq()===0)amount=0;
                else if(sideDrag&&error>=1e-6){
                    const travel=sideDrag*Math.max(span,Math.min(.25,1.5*error)*b);
                    amount=Math.min(amount,delta.length()/travel);
                }
            }
        }
        applyBend(clampHinge(node.quaternion,goal,sagittal),amount);
    }
    const initialRay=toParent(end);
    if(!valid(initialRay))initialRay.copy(u).applyQuaternion(inverse(base));
    const transport=transportRay(initialRay,p);
    const reference=inverse(base).multiply(align(u,unit(initialRay).applyQuaternion(base),p));
    const inner=Math.max(.05*length,vector(orient(hi,0,startTurn)).add(first).length());
    function solve(goal:Vector3){
        const target=toParent(goal),distance=target.length(),amount=weight(goal);
        // The triangle fixes the total bend. Preserve the sideways pose
        // where reachable, releasing it smoothly on full extension/folding.
        const travel=target.distanceTo(initialRay)/length;
        const room=Math.max(1e-6,Math.min(.45,Math.min(flexion,Math.PI-flexion)+travel));
        function bend(total:number){
            if(!startSide)return orient(total,0,startTurn);
            const scale=Math.min(1,Math.min(total,Math.PI-total)/room);
            const boundary=total<Math.PI/2?lo:hi;
            const cap=Math.abs(Math.cos(total))<1e-8?allowance:
                Math.acos(clamp(Math.cos(total)/Math.cos(boundary),0,1));
            const side=clamp(startSide*scale*scale,-cap,cap);
            const flex=Math.acos(clamp(Math.cos(total)/Math.cos(side),-1,1));
            return orient(flex,side,startTurn);
        }
        let angle=clamp(Math.acos(clamp((distance*distance-a*a-b*b)/(2*a*b),-1,1)),lo,hi);
        // An anisotropically scaled group between the joints changes the
        // second link's radius with direction. Refine in the same space.
        if(Math.abs(vector(bend(angle)).length()-b)>length*1e-7){
            let left=lo,right=hi;
            for(let i=0;i<22;i++){
                angle=(left+right)/2;
                if(vector(bend(angle)).add(first).length()>distance)left=angle;
                else right=angle;
            }
        }
        const desired=bend(angle);
        const ray=vector(desired).add(first).normalize();
        const turn=transport(target,inner).multiply(reference).multiply(align(ray,u,p)).multiply(upperBind);
        applyBend(desired,amount);
        upper.quaternion.copy(initial).slerp(clampUpper(turn),amount);
    }
    return {solve,constrain,weight,angles,adjust};
}
