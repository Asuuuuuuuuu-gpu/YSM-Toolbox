import {Euler,Quaternion,Vector3} from 'three';
import {boneParents} from './boneHierarchy.ts';
import type {Bone} from './types';

export const rigLabels={
    hips:'骨盆',spine:'腰部',chest:'胸部',neck:'颈部',head:'头部',
    leftShoulder:'左肩',leftElbow:'左肘',leftWrist:'左腕',
    rightShoulder:'右肩',rightElbow:'右肘',rightWrist:'右腕',
    leftHip:'左髋',leftKnee:'左膝',leftAnkle:'左踝',
    rightHip:'右髋',rightKnee:'右膝',rightAnkle:'右踝'
};
export type RigRole=keyof typeof rigLabels;
export type RigMapping=Partial<Record<RigRole,string>>;
export type RigMode='basic'|'extended'|'full';
type Row={name:string;depth:number};
type Tree={rows:Row[];children:Map<string,string[]>};
type Limb='Shoulder'|'Elbow'|'Wrist'|'Hip'|'Knee'|'Ankle';
type Part=Limb|'hips'|'spine'|'chest'|'neck'|'head';
const roles=Object.keys(rigLabels) as RigRole[];
const arm:Limb[]=['Shoulder','Elbow','Wrist'],leg:Limb[]=['Hip','Knee','Ankle'];
const part=(role:RigRole)=>role.replace(/^(left|right)/,'') as Part;

// Names are hints. In particular a hand locator, sleeve, auxiliary twist
// node, toe or rigged prop is not a good substitute for a missing joint.
const accessory=/hair|tail|skirt|wing|cloak|cape|ribbon|ponytail|mawei|bangs|^(?:[lrh])?ear|耳|髪|发|髮|辫|尾|裙|翼|翅|披风|蝴蝶结|スカート|しっぽ/;
const decoration=/locator|finger|thumb|toe|weapon|sword|gun|held|item|prop|sleeve|shoe|stocking|clothe|glove|bandage|eye|brow|mouth|light|wheel|suspension|lamp|effect|armor|twist|helper|pole|target|辅助|定位|指|趾|脚尖|足先|持物|武器|剑|枪|袖|衣|鞋|帽|眼|眉|轮|車|车|捩/;
const aliases:[Part,RegExp][]=[
    ['Elbow',/forearm|lowerarm|elbow|armlo|arm2|肘|前臂|小臂|下臂|ひじ/],
    ['Wrist',/wrist|hand|palm|手首|手腕|手掌|手$/],
    ['Knee',/knee|lowerleg|shin|calf|leglo|leg2|膝|小腿|ひざ/],
    ['Ankle',/ankle|foot|feet|踝|足首|脚掌|脚$|足$/],
    ['Hip',/thigh|upleg|upperleg|legup|leg$|大腿|上腿|髋|股|腿$/],
    ['Shoulder',/shoulder|upperarm|uparm|armup|arm$|大臂|上臂|肩|二の腕|腕$|臂$/],
    ['neck',/allhead|neck|颈|脖|首|くび/],
    ['head',/head$|头部?$|頭部?$|あたま/],
    ['chest',/chest|upperbody|thorax|胸|上半身/],
    ['hips',/hips|pelvis|downbody|lowerbody|骨盆|下半身|臀/],
    ['spine',/spine|waist|torso|upbody|body$|腰|脊/]
];
interface Joint extends Row {
    parent?:Joint;last:number;order:number;
    p:Vector3;q:Quaternion;
    side:number;hint?:Part;nameScore:number;socket?:'Wrist'|'Ankle';
    accessory:boolean;ignore:boolean;manual?:RigRole;weight:number;branches:number;
}
const within=(root:Joint,node:Joint)=>root.order<=node.order&&node.order<=root.last;
const finite=(p:Vector3)=>Number.isFinite(p.x+p.y+p.z);
const between=(x:number,a:number,b:number)=>x>=a&&x<=b;
function build(bones:readonly Bone[],overrides:RigMapping){
    const parents=boneParents(bones);
    const children=new Map<string|undefined,Bone[]>();
    for(const b of new Map(bones.map(b=>[b.name,b])).values()){
        const key=parents.get(b.name)?.name;
        if(!children.has(key))children.set(key,[]);
        children.get(key)!.push(b);
    }
    const manual=new Map(roles.flatMap(r=>overrides[r]!==undefined?[[overrides[r]!,r] as const]:[]));
    const all:Joint[]=[],index=new Map<string,Joint>();
    const stack=[...children.get(undefined)??[]].reverse();
    // Recover bind transforms from the unanimated source, including authored
    // parent rotations. A Jolt pose or a crouching clip must not inform mapping.
    while(stack.length){
        const b=stack.pop()!,name=b.name;
        const parent=b.parent?index.get(b.parent):undefined;
        const p=new Vector3(...b.pivot);
        const q=new Quaternion().setFromEuler(new Euler(b.rotation[0]||0,b.rotation[1]||0,b.rotation[2]||0,'ZYX'));
        if(parent){
            p.sub(new Vector3(...parents.get(name)!.pivot)).applyQuaternion(parent.q).add(parent.p);
            q.premultiply(parent.q);
        }
        const raw=name.normalize('NFKC').toLowerCase();
        const key=raw.replace(/(?:\W|_)[lr]$/,'').replace(/[^a-z0-9\u3040-\u9fff]/g,'').replace(/left|right|左|右/g,'');
        const side=/left|左|(?:^|\W|_)l(?:\W|_|$)/.test(raw)?-1:/right|右|(?:^|\W|_)r(?:\W|_|$)/.test(raw)?1:0;
        const role=manual.get(name);
        const extra=accessory.test(key);
        const ignore=!role&&(extra||decoration.test(key));
        // A substring on a variant (such as a shoe mesh or numbered hand)
        // carries less evidence than an anatomical name on its own.
        const match=ignore?undefined:aliases.find(([,pattern])=>pattern.test(key));
        const hint=role?part(role):match?.[0];
        const nameScore=!match?0:key.match(match[1])?.[0]===key?4:.6;
        const order=all.length;
        const joint:Joint={name,p,q,parent,depth:parent?parent.depth+1:0,last:order,order,side,hint,nameScore,
            accessory:extra,ignore,manual:role,branches:children.get(name)?.length??0,
            weight:b.cubes.length ? .45 : 0};
        // A grip socket belongs to the wrist that transports it; the
        // transform-only locator itself must never become the target.
        if(parent&&!b.cubes.length&&/locator|定位/.test(key)){
            if(/hand|wrist|手/.test(key))parent.socket='Wrist';
            if(/foot|ankle|足|脚/.test(key))parent.socket='Ankle';
        }
        all.push(joint);
        index.set(name,joint);
        const list=children.get(name);
        if(list)for(let i=list.length-1;i>=0;i--)stack.push(list[i]);
    }
    for(let i=all.length-1;i>=0;i--){
        const j=all[i];
        if(j.parent)j.parent.last=Math.max(j.parent.last,j.last);
    }
    return {all,index};
}
function common(a:Joint,b:Joint){
    let node:Joint|undefined=a;
    while(node&&!within(node,b))node=node.parent;
    return node;
}
function hierarchy(all:Joint[],visible?:(j:Joint)=>boolean):Tree{
    const rows:Row[]=[],children=new Map<string,string[]>();
    const stack:Joint[]=[];
    for(const j of all){
        if(visible&&!visible(j))continue;
        while(stack.length&&!within(stack[stack.length-1],j))stack.pop();
        if(stack.length)children.get(stack[stack.length-1].name)!.push(j.name);
        rows.push({name:j.name,depth:stack.length});
        children.set(j.name,[]);
        stack.push(j);
    }
    return {rows,children};
}
function topology(all:Joint[]){
    // Per-model preference discriminator. Include exact names and hierarchy so
    // similarly named files cannot silently inherit a different character's rig.
    let hash=2166136261;
    for(const j of all){
        const text=JSON.stringify([j.name,j.parent?.order,j.p.toArray()]);
        for(let i=0;i<text.length;i++)hash=Math.imul(hash^text.charCodeAt(i),16777619);
    }
    return all.length+'-'+(hash>>>0).toString(36);
}


type Chain={nodes:Joint[];length:number;score:number;side:number};
type Pair={left:Chain;right:Chain;center:Vector3;length:number;width:number;score:number;root:Joint};
function direct(base:Joint,tip:Joint,distance:number){
    // A straight link may cross a twist/helper pivot, but jumping over
    // a long detour to a prop locator invents a different limb.
    let path=0;
    for(let j=tip;j!==base;j=j.parent!)path+=j.p.distanceTo(j.parent!.p);
    return path<=distance*1.65;
}
function candidates(all:Joint[],parts:Limb[]){
    const result:Chain[]=[];
    const fits=(j:Joint,k:number)=>!j.ignore&&(!j.hint||j.hint===parts[k]);
    for(const tip of all){
        if(!fits(tip,2))continue;
        const choices:Chain[]=[];
        // Search past zero-length locators and intermediate twist groups but
        // never bypass an already identified anatomical joint.
        for(let mid=tip.parent;mid&&tip.depth-mid.depth<=7;mid=mid.parent){
            if(fits(mid,1)){
                const b=mid.p.distanceTo(tip.p);
                if(b<1e-5||!direct(mid,tip,b))continue;
                for(let base=mid.parent;base&&mid.depth-base.depth<=7;base=base.parent){
                    if(fits(base,0)){
                        const a=base.p.distanceTo(mid.p),length=a+b;
                        if(!between(a/b,.35,2.6)||!direct(base,mid,a)||base.p.distanceTo(tip.p)<length*.69)continue;
                        if(parts===leg&&(base.p.y-tip.p.y)<length*.68)continue;
                        if(parts===arm&&tip.p.y-base.p.y>length*.75)continue;
                        const nodes=[base,mid,tip];
                        const side=nodes.reduce((n,j)=>n+(j.manual?(j.manual.startsWith('left')?-4:4):j.side),0);
                        const score=nodes.reduce((n,j)=>n+(j.manual?14:j.nameScore)+j.weight,0)
                            +(tip.socket===parts[2]?3:0)
                            -Math.abs(Math.log(a/b))-(tip.depth-base.depth-2)*.72+Math.min(3,tip.branches)*.47;
                        choices.push({nodes,score,side,length});
                    }
                    if(base.hint)break;
                }
            }
            if(mid.hint&&mid.hint!==parts[2])break;
        }
        // Coincident hinges can have identical fit. Keep the ancestor so
        // attached sibling meshes continue to follow the selected joint.
        result.push(...choices.sort((a,b)=>b.score-a.score||a.nodes[1].depth-b.nodes[1].depth).slice(0,3));
    }
    // Bound pair matching even for scenes containing thousands of accessories.
    return result.sort((a,b)=>b.score-a.score||b.length-a.length).slice(0,192);
}
function pairs(all:Joint[],parts:Limb[]){
    const pool=candidates(all,parts);
    const result:Pair[]=[];
    for(let i=0;i<pool.length;i++)for(let k=0;k<i;k++){
        const a=pool[i],b=pool[k],pa=a.nodes[0],pb=b.nodes[0];
        if(!between(a.length/b.length,.74,1.35)||within(pa,pb)||within(pb,pa))continue;
        const length=(a.length+b.length)/2;
        const width=Math.abs(pa.p.x-pb.p.x);
        if(!between(width/length,.105,parts===leg ? .94 : 1.65))continue;
        const center=pa.p.clone().lerp(pb.p,.5);
        let error=0;
        for(let j=0;j<3;j++){
            const u=a.nodes[j].p,v=b.nodes[j].p;
            error+=Math.hypot(u.x+v.x-2*center.x,u.y-v.y,u.z-v.z)/length;
        }
        if(error>.56)continue;
        const root=common(pa,pb);
        if(!root)continue;
        const first=a.side===b.side?pa.p.x<pb.p.x:a.side<b.side;
        const left=first?a:b,right=first?b:a;
        if(left.nodes.some(j=>j.manual?.startsWith('right'))||right.nodes.some(j=>j.manual?.startsWith('left')))continue;
        const depthError=Math.abs(a.nodes[2].depth-pa.depth-b.nodes[2].depth+pb.depth);
        const score=a.score+b.score-error*5-(pa.depth+pb.depth-2*root.depth)*.2-depthError*.45
            +(pa.parent===pb.parent?1.5:0);
        result.push({left,right,center,length,width,root,score});
    }
    return result.sort((a,b)=>b.score-a.score).slice(0,36);
}

function recognize(all:Joint[]){
    const arms=pairs(all,arm),legs=pairs(all,leg);
    let best:{arms:Pair;legs:Pair;head:Joint;body:Joint;score:number}|undefined;
    for(const a of arms)for(const b of legs){
        const h=a.center.y-b.center.y;
        if(!between(h/b.length,.29,1.6)||!between(h/a.length,.32,1.68)
            ||!between(a.length/b.length,.38,1.55)||!between(a.width/b.width,.85,4.8))continue;
        if(b.width>h*1.45&&!b.left.nodes.some(j=>j.hint))continue;
        if(!a.left.nodes.some(j=>j.hint)&&(a.length<b.length*.46||a.length<h*.68))continue;
        const offset=Math.hypot(a.center.x-b.center.x,a.center.z-b.center.z)/h;
        if(offset>.39)continue;
        const body=common(a.root,b.root);
        if(!body)continue;
        const limbs=[a.left,a.right,b.left,b.right].map(c=>c.nodes[0]);
        if(limbs.some(j=>within(j,a.root)||within(j,b.root)))continue;
        const score=a.score+b.score-offset*6-Math.abs(a.length/b.length-.8)*2-Math.abs(h/b.length-.63);
        if(best&&score+18<best.score)continue;
        for(const head of all){
            if(head.ignore||head.hint&&head.hint!=='head'||!within(body,head)
                ||limbs.some(j=>within(j,head)||within(head,j)))continue;
            const up=(head.p.y-a.center.y)/h;
            const deviation=Math.hypot(head.p.x-a.center.x,head.p.z-a.center.z)/h;
            if(!between(up,.025,1.12)||deviation>.39)continue;
            // With no mesh or names, a centered terminal after a short
            // upright neck is better evidence than its single-child parent.
            const terminal=!head.branches&&head.parent?.branches===1&&head.parent.p.y>a.center.y
                &&head.p.y>head.parent.p.y&&deviation<.1;
            const value=score+(head.manual?15:head.nameScore)+head.weight+Math.min(head.branches,4)*.36+(terminal ? .64 : 0)
                -deviation*4-Math.abs(up-.31)-(head.depth-body.depth)*.1;
            if(!best||value>best.score)best={arms:a,legs:b,head,body,score:value};
        }
    }
    if(!best)return;
    const {arms:a,legs:b,head,body}=best;
    const result:Partial<Record<RigRole,Joint>>={head};
    for(const side of ['left','right'] as const){
        for(const [i,role] of arm.entries())result[side+role as RigRole]=a[side].nodes[i];
        for(const [i,role] of leg.entries())result[side+role as RigRole]=b[side].nodes[i];
    }
    const top=common(head,a.root)!;
    // A YSM "DownBody" and "UpBody" are often siblings. Never manufacture
    // parent links across branches, even when their pivots visually coincide.
    const torso=(role:Part,start:Joint|undefined,stop:Joint,where:number)=>{
        let chosen:Joint|undefined,score=-Infinity;
        for(let j=start;j&&within(stop,j);j=j.parent){
            if(j.ignore||j.hint&&j.hint!==role||Object.values(result).includes(j))continue;
            const t=(j.p.y-b.center.y)/(a.center.y-b.center.y);
            const err=Math.abs(t-where);
            if(!j.hint&&(err>.39||Math.abs(j.p.x-a.center.x)>a.width*.32))continue;
            const points=(j.manual?15:j.hint?5:0)+j.weight-err*2+j.depth*.03+(role==='chest'&&j===top ? .55 : 0);
            if(points>score){score=points;chosen=j}
        }
        return chosen;
    };
    result.hips=torso('hips',b.root,body,0);
    result.chest=torso('chest',top,body,.65);
    result.spine=torso('spine',result.chest?.parent??top,body,.16);
    result.neck=torso('neck',head.parent,top,1.13);
    if(!result.chest&&!result.spine&&!result.hips)return;
    return result;
}

export class PoseRig {
    readonly bind:ReadonlyMap<string,{p:Vector3;q:Quaternion}>;
    readonly topology:string;
    readonly overrides:RigMapping={};
    readonly mapping:RigMapping={};
    readonly roles=new Map<string,RigRole>();
    readonly uncertain=new Set<RigRole>();
    readonly human:boolean;
    private readonly trees:Record<RigMode,Tree>;
    constructor(bones:readonly Bone[],overrides:RigMapping={}){
        const {all,index}=build(bones,overrides);
        this.bind=index;
        this.topology=topology(all);
        for(const role of roles){
            const name=overrides[role];
            if(name!==undefined&&index.has(name)&&index.get(name)?.manual===role)this.overrides[role]=name;
        }
        const found=all.every(j=>finite(j.p))?recognize(all):undefined;
        this.human=!!found&&roles.every(r=>this.overrides[r]===undefined||found[r]?.name===this.overrides[r]);
        for(const role of roles){
            const name=this.overrides[role]??(this.human?found?.[role]?.name:undefined);
            if(name===undefined)continue;
            this.mapping[role]=name;
            this.roles.set(name,role);
            const joint=index.get(name)!;
            if(!joint.manual&&joint.nameScore<1)this.uncertain.add(role);
        }
        const full=hierarchy(all);
        const basic=this.human?hierarchy(all,j=>this.roles.has(j.name)):full;
        const body=this.human?common(found!.head!,found!.leftHip!):undefined;
        const extended=body?hierarchy(all,j=>this.roles.has(j.name)||within(body,j)&&j.accessory&&
            !/^m[A-Z_]/.test(j.name)&&(!j.parent||j.p.distanceToSquared(j.parent.p)>1e-8||!j.parent.accessory)):full;
        this.trees={full,basic,extended};
    }
    hierarchy(mode:RigMode){return this.trees[mode].rows}
    children(mode:RigMode){return this.trees[mode].children}
}

