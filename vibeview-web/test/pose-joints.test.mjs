import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,statSync} from 'node:fs';
import {join} from 'node:path';
import {unzipSync} from 'fflate';
import {Group,Quaternion,Vector3} from 'three';
import {PoseEditor} from '../src/poseEditor.ts';
import {readFiles} from '../src/raw.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';

const rad=Math.PI/180,v=(...args)=>new Vector3(...args);
const bone=(name,parent,pivot,rotation=[0,0,0])=>({name,parent,pivot,rotation,cubes:[]});
const same=(a,b,tol=1e-6)=>assert(a.distanceTo(b)<tol,a.toArray()+' vs '+b.toArray());
const near=(a,b,tol=1e-5)=>assert(Math.abs(a-b)<tol,a+' vs '+b);
const front=v(0,0,-1);
const mapping={leftShoulder:'shoulder',leftElbow:'elbow',leftWrist:'wrist'};
const link={joint:'elbow',end:'wrist'};
function sourceNodes(bones,pose){
    const index=new Map(bones.map(b=>[b.name,b]));
    return new Map(bones.map(({name,parent,pivot,rotation})=>{
        const n=new Group();
        const offset=pose?.bones.get(name);
        const [x,y,z]=offset?.position??[0,0,0], [rx,ry,rz]=offset?.rotation??[0,0,0];
        n.position.fromArray(pivot).sub(v(...(index.get(parent)?.pivot??[]))).add(v(-x/16,y/16,z/16));
        n.rotation.set(rotation[0]-rx*rad,rotation[1]-ry*rad,rotation[2]+rz*rad,'ZYX');
        if(offset)n.scale.fromArray(offset.scale);
        return [name,n];
    }));
}
function helpers(e){
    const at=name=>e.nodes.get(name).getWorldPosition(v());
    const q=name=>e.nodes.get(name).quaternion;
    const bend=(a='shoulder',b='elbow',c='wrist')=>at(b).sub(at(a)).angleTo(at(c).sub(at(b)))/rad;
    const drag=(goal,segment=link)=>{assert(e.begin(segment));e.move(goal,front);e.finish()};
    return {e,at,q,bend,drag};
}
function arm(customize=()=>{},rotation=[0,0,0]){
    const bones=[bone('body','',[0,0,0]),bone('shoulder','body',[0,0,0],rotation),
        bone('pivot','shoulder',[0,-1,0]),bone('elbow','pivot',[0,-1,0]),bone('wrist','elbow',[0,-2,0])];
    const source=sourceNodes(bones);
    customize(source);
    const e=new PoseEditor(bones,source,v(),2);
    e.setRigMapping(mapping);
    e.setIK(true);
    return {...helpers(e),source};
}

test('limits remain one-way through full extension, a near-straight frame and a folded target',()=>{
    const {e,at,bend}=arm();
    e.begin(link);
    const pole=[];
    for(const ratio of [.8,.99999,1.05,.99999,.8]){
        e.move(v(0,-2*ratio,0),front);
        near(at('wrist').length(),Math.min(2,ratio*2));
        near(at('elbow').length(),1);
        near(at('wrist').distanceTo(at('elbow')),1);
        if(ratio<1)pole.push(at('elbow').z);
    }
    assert(pole.every(n=>n>0));
    near(pole[0],pole.at(-1));
    e.move(v(),front);
    near(bend(),150);
    e.finish();
    e.undo();
    same(at('wrist'),v(0,-2,0));
    assert(!e.canUndo);
    e.redo();
    near(bend(),150);
    e.configureLimb('wrist',{min:25,max:85});
    e.begin(link);
    e.move(v(0,-200,0),front);
    near(bend(),25);
    e.move(v(0,-.3,0),front);
    near(bend(),85);
    e.cancel();
    near(bend(),150);
});
test('the elbow and knee have opposite poles, adjustable per limb without rotating on toggle',()=>{
    for(const [roles,pole,expected] of [[mapping,0,1],[mapping,90,0],[mapping,180,-1],
        [{leftHip:'shoulder',leftKnee:'elbow',leftAnkle:'wrist'},0,-1]]){
        const {e,at,drag}=arm();
        e.setRigMapping(roles);
        e.configureLimb('elbow',{pole});
        same(at('wrist'),v(0,-2,0));
        drag(v(0,-1.6,0));
        same(at('wrist'),v(0,-1.6,0));
        near(at('elbow').z,expected*.6);
        if(pole===90)near(at('elbow').x,-.6);
    }
});
test('a reflected parent, authored shoulder roll and coincident helper mirror the whole drag',()=>{
    const angle=[0,0,23*rad];
    const left=arm(()=>{},angle),right=arm(n=>n.get('body').scale.x=-1,angle);
    const mirror=p=>v(-p.x,p.y,p.z);
    for(const {e} of [left,right])e.begin(link);
    for(const p of [v(.3,-1.3,-.7),v(-.25,-.7,-1.2),v(-.1,.4,-1.5),v(.4,1.35,-.7)]){
        left.e.move(p,front);
        right.e.move(mirror(p),front);
        for(const name of ['elbow','wrist'])same(right.at(name),mirror(left.at(name)));
        same(left.at('elbow'),left.at('pivot'));
        same(left.at('wrist'),p);
    }
    for(const {e,q} of [left,right]){
        e.finish();e.undo();
        near(q('shoulder').angleTo(new Quaternion().setFromAxisAngle(v(0,0,1),23*rad)),0);
        assert(!e.canUndo);
    }
});
test('joint space respects a rotated ancestor, mirrored links and authored local axes',()=>{
    for(const flip of ['pivot','shoulder','elbow']){
        const {e,at,drag}=arm(n=>{
            n.get('body').rotation.set(.3,-1.1,.9);
            n.get(flip).scale.x=-1;
        },[0,Math.PI*.5,0]);
        const parent=e.nodes.get('body');
        const goal=parent.localToWorld(v(.5,-1.2,-.3));
        drag(goal);
        same(at('wrist'),goal);
        near(at('elbow').length(),1);
        near(at('elbow').distanceTo(at('wrist')),1);
    }
});
test('a custom angle lock freezes the local quaternion in FK, IK, free chains and numeric edits',()=>{
    const {e,at,q,drag,source}=arm();
    drag(v(0,-1.45,0));
    const frozen=q('elbow').clone(),initial=at('elbow');
    e.setLocked('elbow',true);
    drag(v(.55,-1,-.5));
    assert(initial.distanceTo(at('elbow'))>.1);
    assert(q('elbow').equals(frozen));
    e.setLimits(false);
    drag(v(1,-.5,.25));
    e.setIK(false);
    drag(v(.2,-.9,.5));
    e.setAngle('elbow',0,75);
    assert(q('elbow').equals(frozen));
    e.setLocked('elbow',false);
    e.setLocked('shoulder',true);
    const held=q('shoulder').clone();
    e.setIK(true);
    e.setLimits(true);
    drag(at('elbow').add(v(1,-1,-1)));
    assert(q('shoulder').equals(held));
    assert(!q('elbow').equals(frozen));
    assert(source.get('elbow').quaternion.equals(new Quaternion()));
    assert(!arm().e.locked.size);
});
test('FK respects the hinge, swing cone and axial twist, and free FK still reaches behind',()=>{
    const {e,at,drag,bend}=arm();
    e.setIK(false);
    drag(v(0,-1,1));
    near(bend(),0);
    drag(v(0,-1,-1));
    near(bend(),90);
    e.undo();
    e.configureLimb('elbow',{cone:25,twist:15});
    drag(v(1,0,0),{joint:'shoulder',end:'elbow'});
    near(at('elbow').angleTo(v(0,-1,0))/rad,25);
    e.undo();
    e.setAngle('shoulder',1,80);
    near(e.angles('shoulder')[1],15);
    e.undo();
    e.setAngle('elbow',0,178);
    near(bend(),150);
    e.undo();
    e.setLimits(false);
    drag(v(0,-1,1));
    same(at('wrist'),v(0,-1,1));
});
test('an out-of-range entry frame eases into limits only when dragged and restores exactly',()=>{
    const {e,at,q,bend,drag}=arm(n=>n.get('elbow').rotation.x=165*rad);
    const start=at('wrist'),original=q('elbow').clone();
    e.setLimits(false);e.setIK(false);e.setRigMode('full');e.setRigMapping(mapping);
    e.configureLimb('elbow',{max:100});
    e.setIK(true);e.setLimits(true);
    assert(q('elbow').equals(original));
    assert(!e.canUndo);
    drag(start);
    assert(!e.canUndo);
    e.begin(link);
    e.move(start.clone().add(v(.001,0,0)),front);
    assert(bend()>164&&bend()<165);
    e.move(v(0,-1,0),front);
    near(bend(),100);
    e.finish();
    e.undo();
    assert(q('elbow').equals(original));
    assert(!e.canUndo);
});
test('invalid topology stays generic, settings sanitize and survive incomplete overrides',()=>{
    const {e}=arm();
    e.setLimbSettings({leftShoulder:{min:-50,max:200,pole:400,twist:NaN},rightHip:{min:5,max:110},noise:{max:1}});
    e.setRigMapping({leftShoulder:'wrist',leftElbow:'elbow',leftWrist:'shoulder'});
    assert.equal(e.limb('elbow'),undefined);
    assert.deepEqual(Object.keys(e.limbSettings),['leftShoulder','rightHip']);
    e.setRigMapping(mapping);
    assert.deepEqual(e.limb('elbow'),{min:0,max:175,pole:180,twist:95,cone:155});
    e.resetLimb('wrist');
    assert.equal(e.limb('elbow').max,150);
    assert.deepEqual(Object.keys(e.limbSettings),['rightHip']);
    assert(!e.canUndo);
});

test('backwards FK and locked-shoulder IK never wrap through the opposite stop',()=>{
    for(const locked of [false,true]){
        const {e,bend,at,q}=arm();
        const min=locked?25:0,max=locked?85:150;
        e.setIK(locked);
        e.setLocked('shoulder',locked);
        e.configureLimb('elbow',{min,max});
        const origin=at('elbow');
        const aim=degrees=>e.move(origin.clone().add(v(0,-Math.cos(degrees*rad),-Math.sin(degrees*rad))),front);
        e.begin(link);
        for(let i=0;i<=170;i++){
            aim(-i);
            assert(bend()<=min+.00001);
        }
        for(let i=-170;i<=160;i++){
            aim(i);
            near(bend(),Math.min(max,Math.max(min,i)));
        }
        assert(q('shoulder').equals(new Quaternion()));
        e.finish();e.undo();
        near(bend(),0);
        assert(!e.canUndo);
    }
});

const leg={leftHip:'shoulder',leftKnee:'elbow',leftAnkle:'wrist'};
test('knee flexion, lateral swing and shin twist are independent on rotated and reflected rigs',()=>{
    for(const mirror of ['none','body','pivot','shoulder','elbow']){
        const {e,q,at,bend,drag}=arm(n=>{
            n.get('body').rotation.set(.2,.6,.1);
            n.get('pivot').rotation.set(.1,-.8,.05);
            if(n.has(mirror))n.get(mirror).scale.x=-1;
        },[0,.4,.1]);
        assert.equal(e.knee('elbow'),undefined);
        e.setRigMapping(leg);
        const read=()=>e.knee('elbow');
        e.setKnee('shoulder',{flex:48,side:25,turn:-18});
        near(read().flex,48);near(read().side,10);near(read().turn,-10);
        near(bend(),Math.acos(Math.cos(48*rad)*Math.cos(10*rad))/rad);
        const ankle=at('wrist'),knee=at('elbow'),hip=q('shoulder').clone();
        const toe=()=>e.nodes.get('wrist').localToWorld(v(0,0,-.2));
        const oldToe=toe();
        e.setKnee('wrist',{turn:10});
        assert(toe().distanceTo(oldToe)>.04);
        same(at('wrist'),ankle);same(at('elbow'),knee);
        near(q('shoulder').angleTo(hip),0);
        near(read().turn,10);near(read().side,10);near(read().flex,48);
        const goal=ankle.clone().setLength(1.5);
        drag(goal);
        same(at('wrist'),goal);
        near(read().turn,10);near(read().side,10);
        drag(ankle.clone().setLength(2.5));
        near(bend(),0);
        near(read().turn,10);
        near(read().side,0);
    }
});
test('front-view FK drags give bounded side swing, with a single undo per slider gesture',()=>{
    const {e,at,q,drag}=arm();
    e.setRigMapping(leg);e.setIK(false);
    const read=()=>e.knee('elbow');
    for(const sign of [1,-1]){
        drag(v(sign*.6,-2,0));
        near(read().side,sign*10);near(read().flex,0);near(read().turn,0);
        near(at('wrist').x,sign*Math.sin(10*rad));
        near(at('wrist').distanceTo(at('elbow')),1);
        e.undo();
        assert(!e.canUndo);
    }
    const ankle=at('wrist');
    for(let i=-10;i<=10;i++)assert(e.previewKnee('elbow',{turn:i}));
    same(at('wrist'),ankle);
    near(read().turn,10);assert(!e.canUndo);
    e.finish();
    assert(e.canUndo);
    e.undo();assert(!e.canUndo);near(read().turn,0);
    e.redo();near(read().turn,10);
    const old=q('elbow').clone();
    e.previewKnee('elbow',{side:8});near(read().side,8);
    e.cancel();assert(q('elbow').equals(old));
    e.setIK(true);e.setLocked('shoulder',true);
    drag(v(-.7,-2,0));
    near(read().turn,10);near(read().side,-10);
    e.setKnee('elbow',{side:0,turn:0});
    near(read().turn,0);near(read().side,0);
});
test('custom knee limits also bound the composed bend at both ends of the range',()=>{
    for(const [min,max] of [[0,0],[0,5],[20,25],[90,90],[120,135],[150,150]]){
        const {e,bend,drag}=arm();
        e.setRigMapping(leg);
        e.configureLimb('elbow',{min,max});
        for(const flex of [min,max]){
            e.setKnee('elbow',{flex,side:10,turn:10});
            assert(bend()>=min-1e-5&&bend()<=max+1e-5);
            for(const goal of [v(0,-3,0),v(0,-.01,0)]){
                drag(goal);
                assert(bend()>=min-1e-5&&bend()<=max+1e-5);
                near(e.knee('elbow').turn,10);
            }
        }
    }
});
test('the readout preserves signed over-limit angles and each knee field edits just its own axis',()=>{
    const keys=['flex','side','turn'];
    for(const ik of [false,true])for(const sign of [-1,1]){
        const original={flex:sign<0?-134:164,side:sign*46,turn:-sign*34};
        const side=original.side*rad,flex=original.flex*rad,axis=v(0,-1,0);
        const end=v(Math.sin(side),-Math.cos(flex)*Math.cos(side),Math.sin(flex)*Math.cos(side));
        const initial=new Quaternion().setFromUnitVectors(axis,end)
            .multiply(new Quaternion().setFromAxisAngle(axis,original.turn*rad));
        const {e,at,q}=arm(n=>n.get('elbow').quaternion.copy(initial));
        e.setRigMapping(leg);e.setIK(ik);e.setLimits(false);
        function check(changes={}){
            const result=e.knee('wrist');
            for(const k of keys)near(result[k],changes[k]??original[k]);
        }
        check();
        e.setLocked('elbow',true);e.setLimits(true);
        assert(!e.previewKnee('wrist',{side:0}));
        e.setLocked('elbow',false);
        check();assert(q('elbow').equals(initial));assert(!e.canUndo);
        for(const [value,expected] of [
            [{flex:20},{flex:20}],
            [{flex:200},{flex:150}],
            [{side:sign*10},{side:sign*10}],
            [{side:sign*40},{side:sign*10}],
            [{turn:-sign*80},{turn:-sign*10}],
            [{side:0,turn:0},{side:0,turn:0}]
        ]){
            const before=at('wrist');
            e.setKnee('elbow',value);
            check(expected);
            if(Object.keys(value).length===1&&'turn' in value)same(before,at('wrist'));
            e.undo();check();assert(!e.canUndo&&q('elbow').equals(initial));
            e.redo();check(expected);
            e.undo();
        }
    }
});
test('editing flexion still respects combined stops for an in-range knee',()=>{
    const {e,bend}=arm();
    e.setRigMapping(leg);e.configureLimb('elbow',{min:0,max:30});
    e.setKnee('elbow',{flex:20,side:10,turn:5});
    near(e.knee('elbow').side,10);
    e.setKnee('elbow',{flex:30});
    near(bend(),30);near(e.knee('elbow').side,0);near(e.knee('elbow').turn,5);
    e.undo();near(e.knee('elbow').side,10);
});
test('a long horizontal swipe at the front side stop stays smooth and returns to the frozen pose',()=>{
    const normal=v(-.16,-.12,1).normalize();
    const right=normal.clone().cross(v(0,1,0)).normalize();
    for(const sign of [-1,1])for(const initial of [0,-9]){
        const {e,q,at}=arm(n=>n.get('elbow').rotation.x=-initial*rad);
        e.setRigMapping(leg);e.setIK(false);
        const start=at('wrist'),before=q('elbow').clone(),last=before.clone();
        e.begin(link);
        // 48 px of travel on a phone showing a 19 px calf.
        for(let i=1;i<=300;i++){
            const d=(150-Math.abs(i-150))/60;
            const goal=start.clone().addScaledVector(right,sign*d);
            e.move(goal,normal);
            assert(q('elbow').angleTo(last)<2.2*rad);
            if(i===150){
                const knee=e.knee('elbow');
                near(knee.side,-sign*10);assert(knee.flex<2.5);
                const limit=q('elbow').clone();
                e.move(goal,normal);assert(q('elbow').equals(limit));
            }
            last.copy(q('elbow'));
        }
        e.finish();assert(!e.canUndo);assert(q('elbow').equals(before));
    }
});
test('diagonal and side-view drags retain the geometrically requested FK flexion',()=>{
    const {e,at}=arm();
    e.setRigMapping(leg);e.setIK(false);
    for(const [normal,slope] of [[v(-.16,-.12,1).normalize(),.45],[v(-1,0,0),0]]){
        const right=normal.clone().cross(v(0,1,0)).normalize();
        const up=right.clone().cross(normal);
        const goal=at('wrist').addScaledVector(right,-1.2).addScaledVector(up,slope);
        const ray=goal.clone().sub(at('elbow'));
        e.begin(link);e.move(goal,normal);
        near(e.knee('elbow').flex,Math.atan2(ray.z,-ray.y)/rad);
        e.cancel();
    }
});
test('free mode bypasses anatomical limits without losing explicit locks or changing the pose',()=>{
    const {e,bend,at,q,drag}=arm();
    e.setRigMapping(leg);
    e.setKnee('elbow',{flex:55,side:9,turn:-8});
    const initial=q('elbow').clone();
    e.setLocked('elbow',true);e.setLocked('shoulder',true);
    assert(e.knee('wrist').locked);
    assert(!e.previewKnee('elbow',{turn:7}));
    e.setLimits(false);e.setIK(false);
    drag(v(.7,-1,0));e.setAngle('elbow',2,70);
    assert(q('elbow').equals(initial)&&e.locked.size===2);
    e.unlockAll();
    assert(!e.locked.size&&q('elbow').equals(initial));
    drag(v(1,-1,0));same(at('wrist'),v(1,-1,0));
    e.undo();assert(q('elbow').equals(initial));
    e.setIK(true);
    drag(v(0,-.18,0));near(at('wrist').length(),.18);
    assert(bend()>165);
    const end=at('wrist'),before=q('elbow').clone();
    e.setLimits(true);e.setRigMode('full');
    assert(q('elbow').equals(before));
    e.begin(link);e.move(end.clone().add(v(.0001,0,0)),front);
    assert(q('elbow').angleTo(before)<.01);
    e.move(v(0,-1.2,0),front);e.finish();
    assert(bend()<=150.0001);
    e.undo();assert(q('elbow').equals(before));
});
test('free IK solves in the parent space of an animated non-uniform ancestor',()=>{
    const {e,at,drag}=arm(n=>n.get('body').scale.set(-1,1.18,.9));
    e.setLimits(false);
    const parent=e.nodes.get('body');
    const goal=parent.localToWorld(v(.4,-1.5,-.4));
    drag(goal);
    same(at('wrist'),goal);
    const mid=parent.worldToLocal(at('elbow'));
    near(mid.length(),1);
    near(mid.distanceTo(parent.worldToLocal(at('wrist'))),1);
});

test('re-enabling limits at a complete fold recovers without switching the rotation axis',()=>{
    for(const roles of [mapping,leg]){
        const {e,q,at}=arm(n=>n.get('elbow').rotation.x=Math.PI);
        e.setRigMapping(roles);e.setLimits(false);
        const tip=at('wrist'),entry=q('elbow').clone();
        e.setLimits(true);
        assert(q('elbow').equals(entry));
        e.begin(link);
        for(const delta of [0,1e-6,1e-5,4e-5,7e-5,.0001,.0002]){
            e.move(tip.clone().add(v(delta,0,0)),front);
            assert(q('elbow').angleTo(entry)<.01);
        }
        e.cancel();assert(q('elbow').equals(entry));
    }
});

test('short vertical drags straighten shallow backwards bends without swinging the tip sideways',()=>{
    for(const roles of [leg,mapping])for(const degrees of [8,10,12]){
        const side=roles===leg?1:-1;
        const {e,at,q}=arm(n=>n.get('elbow').rotation.x=side*degrees*rad);
        e.setRigMapping(roles);
        const start=at('wrist'),length=2;
        let previous=start,wasCorrect=false;
        const last=q('elbow').clone();
        e.begin(link);
        for(let i=1;i<=32;i++){
            const goal=start.clone().add(v(0,length*i*.0025,0));
            e.move(goal,front);
            const tip=at('wrist'),hinge=at('elbow');
            const correct=hinge.clone().projectOnPlane(tip.clone().normalize()).z*side<0;
            if(wasCorrect)assert(correct&&tip.y>=previous.y-1e-6);
            wasCorrect=correct;
            assert(Math.abs(tip.x-goal.x)<.001*length);
            assert(tip.distanceTo(goal)<.02*length);
            assert(tip.distanceTo(previous)<.015*length);
            assert(q('elbow').angleTo(last)<8*rad);
            previous=tip;
            last.copy(q('elbow'));
        }
        assert(wasCorrect);
        e.finish();e.undo();
        same(at('wrist'),start);
        assert(!e.canUndo);
    }
});

test('dragging into the inner reach and back keeps the hip and knee continuous across event rates',()=>{
    for(const offset of [v(.12,1.12,0),v(.05,1,0),v(0,1.1,-.25)]){
        let reference;
        for(const steps of [360,120,40,5]){
            const {e,at,q,bend}=arm();
            e.setRigMapping(leg);
            const start=at('wrist'),ray=offset.clone().multiplyScalar(2);
            const move=i=>e.move(start.clone().addScaledVector(ray,i/steps),front);
            const prev=q('shoulder').clone();
            e.begin(link);
            for(let i=1;i<=steps;i++){
                move(i);
                if(steps>=120)assert(prev.angleTo(q('shoulder'))<20*rad);
                prev.copy(q('shoulder'));
                assert(bend()<=150.00001);
            }
            reference??=at('wrist');
            same(at('wrist'),reference);
            for(let i=0;i<20;i++)move(steps);
            same(at('wrist'),reference);
            for(let i=steps-1;i>=0;i--)move(i);
            same(at('wrist'),start);
            near(q('shoulder').angleTo(new Quaternion()),0);
            e.finish();
            assert(!e.canUndo);
        }
    }
});
test('a clipped shoulder does not keep moving under a stationary or subpixel pointer',()=>{
    for(const locked of [true,false]){
        const {e,at,q}=arm();
        e.configureLimb('elbow',{cone:60,twist:20});
        e.setLocked('elbow',locked);
        e.begin(link);
        const start=at('wrist'),goal=v(.1,1.48,.15);
        for(let i=1;i<=50;i++)e.move(start.clone().lerp(goal,i/50),front);
        const armPose=q('shoulder').clone(),tip=at('wrist');
        for(let i=0;i<20;i++){
            e.move(goal,front);
            near(armPose.angleTo(q('shoulder')),0);
            same(at('wrist'),tip);
            e.move(goal.clone().add(v(1e-6,0,0)),front);
            assert(armPose.angleTo(q('shoulder'))<1e-4);
        }
        e.finish();
        e.undo();
        same(at('wrist'),start);
        assert(!e.canUndo);
    }
});
test('a negative link scale and extreme entry pose recover without folding further',()=>{
    const {e,bend,at,q}=arm(n=>{
        n.get('elbow').rotation.x=-12*rad;
        n.get('elbow').scale.y=-1;
    },[7*rad,10*rad,0]);
    e.setRigMapping(leg);
    const start=at('wrist'),initial=bend();
    near(initial,168);
    const prev=q('shoulder').clone();
    e.begin(link);
    for(let i=0;i<=120;i++){
        e.move(start.clone().addScaledVector(v(.24,2.24,0),i/120),front);
        assert(bend()<=initial+1e-5);
        assert(prev.angleTo(q('shoulder'))<20*rad);
        prev.copy(q('shoulder'));
    }
    assert(bend()<150);
    e.cancel();
    same(at('wrist'),start);
    near(bend(),initial);
});
test('the free solver transports the previous plane when the initial elbow lies on the target ray',()=>{
    const {e,at,q}=arm(n=>n.get('elbow').rotation.x=8*rad,[-8*rad,18*rad,13*rad]);
    e.setRigMapping({});
    assert.equal(e.limb('elbow'),undefined);
    const start=at('wrist'),upper=q('shoulder').clone(),lower=q('elbow').clone();
    e.begin(link);
    for(let i=1;i<=120;i++){
        const goal=start.clone().addScaledVector(v(0,1.3,.96),i/120);
        e.move(goal,front);
        assert(upper.angleTo(q('shoulder'))<20*rad);
        assert(lower.angleTo(q('elbow'))<20*rad);
        same(at('wrist'),goal);
        upper.copy(q('shoulder'));lower.copy(q('elbow'));
    }
    e.cancel();
    same(at('wrist'),start);
});

// Optional read-only integration check with local humanoid source ZIPs or
// directories. YSM_POSE_SAMPLES is a JSON array of paths, never bundled data.
for(const path of JSON.parse(process.env.YSM_POSE_SAMPLES??'[]')){
    test('manual idle and pose constraints on '+path,async t=>{
        const files=statSync(path).isDirectory()?Object.fromEntries(
            readdirSync(path,{recursive:true}).filter(f=>statSync(join(path,f)).isFile())
                .map(f=>[f.replaceAll('\\','/'),readFileSync(join(path,f))])):unzipSync(readFileSync(path));
        const reader=globalThis.FileReader;
        globalThis.FileReader=class {readAsDataURL(blob){this.result='data:'+blob.name;this.onload()}};
        t.after(()=>{if(reader)globalThis.FileReader=reader;else delete globalThis.FileReader});
        const input=new Map(Object.entries(files).map(([name,data])=>[name,new File([data],name)]));
        const pack=await readFiles(input);
        const target=pack.targets.find(t=>t.id==='player'),bones=target.geometry.main;
        const load=runtime(initialRuntime,{type:'target',target});
        const action='main/idle',play=runtime(load,{type:'manual',action,clip:target.animations[action]});
        const pose=runtime(play,{type:'seek',time:.37}).pose;
        assert(pose.bones.size>0);
        const source=sourceNodes(bones,pose);
        const {e,at,q,bend,drag}=helpers(new PoseEditor(bones,source,v(1,.1,-2),2));
        assert(e.rig.human);
        assert.equal(e.rigMode,'basic');
        let stretch=0,worldLengthDelta=0,error=0,checks=0,shortSide=0,shortError=0;
        for(const side of ['left','right'])for(const parts of [['Shoulder','Elbow','Wrist'],['Hip','Knee','Ankle']]){
            const [a,b,c]=parts.map(k=>e.rig.mapping[side+k]),segment={joint:b,end:c};
            const base=at(a),start=at(c),parent=e.nodes.get(a).parent;
            // Riru's idle applies a non-uniform Root scale. Length is
            // invariant before that transform, not after it.
            const point=name=>parent.worldToLocal(at(name));
            const origin=point(a),axis=point(c).sub(origin).normalize();
            const upper=origin.distanceTo(point(b)),lower=point(b).distanceTo(point(c)),length=upper+lower;
            const first=base.distanceTo(at(b)),second=at(b).distanceTo(start);
            const reach=ratio=>parent.localToWorld(origin.clone().addScaledVector(axis,ratio*length));
            assert(length>.05);
            e.setIK(true);e.setLimits(false);e.setLimits(true);e.setRigMode('full');e.setRigMode('basic');
            assert(q(b).equals(source.get(b).quaternion));
            assert(e.limb(b));
            assert.deepEqual(e.chain(segment),[a,b]);
            // Re-enable limits on an overfolded pose. No unrelated joint
            // should change, even during recovery of this limb.
            e.setLimits(false);
            drag(reach(.12),segment);
            const free=bend(a,b,c),freeTip=at(c),freeA=q(a).clone(),freeB=q(b).clone();
            assert(free>150);
            e.setLimits(true);
            assert(q(a).equals(freeA)&&q(b).equals(freeB));
            e.begin(segment);
            e.move(freeTip.clone().addScaledVector(v(1,0,0),.0001*length),front);
            assert(q(a).angleTo(freeA)<.01&&q(b).angleTo(freeB)<.01,
                [a,free,q(a).angleTo(freeA),q(b).angleTo(freeB)].join(' '));
            e.move(reach(.76),front);
            e.finish();
            assert(bend(a,b,c)<=150.001);
            for(const [name,node] of source)if(name!==a&&name!==b)
                assert(q(name).equals(node.quaternion),'unrelated joint changed: '+name);
            e.undo();assert(q(a).equals(freeA)&&q(b).equals(freeB));
            e.undo();same(at(c),start);
            if(parts[1]==='Knee'){
                const side=name=>e.knee(name).side;
                const angle=e.knee(b);
                e.setKnee(c,{turn:10});
                same(at(c),start);
                near(e.knee(a).turn,10);near(side(b),angle.side);
                e.undo();
                e.setIK(false);
                for(const sign of [-1,1]){
                    drag(start.clone().addScaledVector(v(sign,0,0),.25*length),segment);
                    near(side(b),sign*10);
                    e.undo();
                    const normal=v(-.16,-.12,1).normalize();
                    const across=normal.clone().cross(v(0,1,0)).normalize();
                    const entry=q(b).clone();
                    e.begin(segment);
                    for(const distance of [.1,.5,1,2.5])e.move(start.clone().addScaledVector(across,distance*sign*lower),normal);
                    near(side(b),-sign*10);
                    assert(Math.abs(e.knee(b).flex-Math.max(0,angle.flex))<4);
                    e.move(start,normal);e.finish();
                    assert(!e.canUndo&&q(b).equals(entry));
                    e.setLimits(false);
                    drag(start.clone().addScaledVector(v(sign,0,0),.35*length),segment);
                    const free=e.knee(b),pose=q(b).clone();
                    assert(sign*free.side>10);
                    e.setLimits(true);
                    assert(q(b).equals(pose));near(side(b),free.side);
                    e.setKnee(b,{flex:20});
                    near(side(b),free.side);near(e.knee(b).turn,free.turn);
                    e.undo();assert(q(b).equals(pose));
                    e.setKnee(b,{side:sign*10});
                    near(side(b),sign*10);near(e.knee(b).flex,free.flex);near(e.knee(b).turn,free.turn);
                    e.undo();assert(q(b).equals(pose));e.undo();
                }
                e.setKnee(b,{flex:35,side:8,turn:-9});
                e.setIK(true);
                drag(reach(.8),segment);
                same(at(c),reach(.8));
                near(e.knee(b).turn,-9);near(side(b),8);
                e.undo();e.undo();
                same(at(c),start);
                assert(!e.canUndo);
            }
            // A resting elbow or knee may be just behind its straight stop.
            // Measure the entire transition, including the 1–5 px range.
            for(const view of [front,v(.16,.12,-1).normalize()]){
                const right=v().crossVectors(v(0,1,0),view).normalize();
                const up=v().crossVectors(view,right).normalize();
                e.begin(segment);
                for(let j=1;j<=30;j++){
                    const goal=start.clone().addScaledVector(up,length*.0025*j);
                    e.move(goal,view);
                    const diff=at(c).sub(goal).divideScalar(length);
                    shortSide=Math.max(shortSide,Math.abs(diff.dot(right)));
                    shortError=Math.max(shortError,diff.length());
                }
                e.cancel();
            }
            e.begin(segment);
            let pole;
            for(const ratio of [.55,.8,.99999,1.05,.99999,.8]){
                const goal=reach(ratio);
                e.move(goal,front);
                assert(bend(a,b,c)<150.001);
                if(ratio<1){
                    const direction=point(b).sub(origin).projectOnPlane(axis).normalize();
                    if(pole)assert(pole.dot(direction)>.99,'bend plane flipped on '+b);
                    pole=direction;
                }
                stretch=Math.max(stretch,Math.abs(upper-origin.distanceTo(point(b))),Math.abs(lower-point(b).distanceTo(point(c))));
                worldLengthDelta=Math.max(worldLengthDelta,Math.abs(first-base.distanceTo(at(b))),Math.abs(second-at(b).distanceTo(at(c))));
                error=Math.max(error,at(c).distanceTo(reach(Math.min(1,ratio))));
                for(const key of [a,b,c]){
                    assert(e.nodes.get(key).position.equals(source.get(key).position));
                    assert(e.nodes.get(key).scale.equals(source.get(key).scale));
                }
                checks++;
            }
            e.finish();
            e.undo();
            assert(!e.canUndo);
            assert(q(a).equals(source.get(a).quaternion)&&q(b).equals(source.get(b).quaternion));
            e.redo();e.setLocked(b,true);
            const frozen=q(b).clone();
            drag(base.clone().add(v(.1,-.2,-.3)),segment);
            assert(frozen.equals(q(b)));
            e.setLocked(b,false);
            while(e.canUndo)e.undo();
            same(at(c),start);
        }
        t.diagnostic(JSON.stringify({bones:bones.length,tracks:pose.bones.size,checks,stretch,error,worldLengthDelta,shortSide,shortError}));
        assert(shortSide<.005,shortSide);
        assert(shortError<.02,shortError);
        assert(stretch<1e-6,stretch);
        assert(error<1e-5,error);
    });
}
