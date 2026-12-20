import assert from 'node:assert/strict';
import test from 'node:test';
import {Group,Vector3} from 'three';
import {PoseEditor} from '../src/poseEditor.ts';

function make(){
    const bones=[],source=new Map();
    const add=(name,parent,x,y)=>{
        const pivot=[x,y,0];
        bones.push({name,parent,pivot,rotation:[],cubes:[]});
        const n=new Group();
        n.position.fromArray(pivot);
        if(parent)n.position.sub(new Vector3(...bones.find(b=>b.name===parent).pivot));
        source.set(name,n);
    };
    add('hips','',0,9);
    add('spine','hips',0,11);
    add('chest','spine',0,13);
    add('neck','chest',0,15);
    add('head','neck',0,16);
    add('hair','head',0,17);
    add('ribbon','hair',0,17);
    add('tip','ribbon',0,17);
    for(const side of ['left','right']){
        const d=side==='left'?-1:1;
        add(side+'Shoulder','chest',2.5*d,14);
        add(side+'Elbow',side+'Shoulder',3*d,11);
        add(side+'Pivot',side+'Elbow',3*d,11);
        add(side+'Wrist',side+'Pivot',3.5*d,8);
        add(side+'Hip','hips',d,9);
        add(side+'Knee',side+'Hip',d,5);
        add(side+'Ankle',side+'Knee',d,1);
    }
    const e=new PoseEditor(bones,source,new Vector3(),18);
    assert.equal(e.rigMode,'basic');
    assert.equal(e.visibleHierarchy.length,17);
    return e;
}
test('presets retain visibility overrides, selection, body constraints and independent model visibility',()=>{
    const e=make();
    const transforms=()=>[...e.nodes.values()].map(n=>n.matrixWorld.toArray());
    const original=transforms();
    e.visibility('model','ribbon',false);
    e.setLimits(false);
    e.choose('tip');
    assert.deepEqual(e.visibleChildren.get('head'),['tip']);
    assert.equal(e.visibleHierarchy.length,18);
    for(const mode of ['full','extended','basic']){
        e.setRigMode(mode);
        assert(e.skeletonVisible('tip'));
        assert.equal(e.selected.joint,'tip');
        assert(!e.limits);
        assert(e.hidden.model.has('ribbon'));
    }
    e.visibility('skeleton','tip',false);
    e.setRigMode('full');
    assert(!e.skeletonVisible('tip'));
    assert(!e.begin({joint:'tip'}));
    assert(!e.begin({joint:'ribbon',end:'tip'}));
    e.undo();
    assert(e.skeletonVisible('tip'));
    e.setRigMode('basic');
    e.resetSkeleton();
    assert.equal(e.visibleHierarchy.length,17);
    assert(!e.skeletonVisible('tip'));
    assert(e.hidden.model.has('ribbon'));
    e.undo();
    assert(e.skeletonVisible('tip'));
    e.redo();
    assert(!e.skeletonVisible('tip'));
    assert.deepEqual(transforms(),original);
});
test('subtrees and isolation use original descendants, while hidden joints remove pick targets',()=>{
    const e=make();
    const hair=['hair','ribbon','tip'];
    e.visibility('skeleton','hair',true);
    assert.deepEqual([...e.added],hair);
    assert.deepEqual(e.visibleChildren.get('hair'),['ribbon']);
    e.visibility('skeleton','hair',true,true);
    assert.deepEqual([...e.visibleChildren.keys()],hair);
    assert(!e.hidden.model.size);
    e.showAll();
    assert.equal(e.visibleHierarchy.length,20);
    e.visibility('skeleton','leftElbow',false);
    assert.deepEqual(e.visibleChildren.get('leftShoulder'),[]);
    assert(e.skeletonVisible('leftWrist'));
    assert(!e.begin({joint:'leftShoulder',end:'leftElbow'}));
    e.showAll();
    assert.deepEqual(e.visibleChildren.get('leftElbow'),['leftWrist']);
    e.choose('leftPivot');
    assert(e.visibleChildren.get('leftElbow').includes('leftWrist'));
    assert.deepEqual(e.visibleChildren.get('leftPivot'),[]);
    e.setRigMode('full');
    assert.deepEqual(e.visibleChildren.get('leftPivot'),['leftWrist']);
    e.setRigMode('basic');
    e.visibility('skeleton','leftPivot',false);
    e.visibility('skeleton','hair',true);
    assert.equal(e.visibleHierarchy.length,17);
});
test('a detached screen handle rotates the exact coincident bone and respects cancel, lock and undo',()=>{
    const e=make(),name='ribbon';
    e.choose(name);
    e.visibility('skeleton','tip',false);
    const target={joint:name};
    const drag=()=>{
        const start=new Vector3(1,17,0);
        assert(e.begin(target,start));
        assert(e.endpoint(target).distanceTo(start)<1e-7);
        e.move(new Vector3(0,18,0),new Vector3(0,0,1));
        assert.equal(e.nodes.get('hair').quaternion.w,1);
        assert.equal(e.nodes.get('tip').quaternion.w,1);
    };
    const q=e.nodes.get(name).quaternion;
    drag();assert(Math.abs(q.z)>.6);
    e.cancel();assert.equal(q.w,1);
    drag();e.finish();assert(Math.abs(q.z)>.6);
    e.undo();assert.equal(q.w,1);
    e.setLocked(name,true);
    drag();e.finish();assert.equal(q.w,1);
});
