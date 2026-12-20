import test from 'node:test';
import assert from 'node:assert/strict';
import {Vector3,Group} from 'three';
import {PoseEditor,solveChain} from '../src/poseEditor.ts';

const make=(name,parent,x,y,rotation=[])=>({name,parent,pivot:[x,y,0],rotation,cubes:[]});
const v=(...a)=>new Vector3(...a);
const front=v(0,0,1);
const same=(a,b,tolerance=1e-6)=>assert(a.distanceTo(b)<tolerance,a.toArray()+' != '+b.toArray());
const segment={joint:'elbow',end:'wrist'};
function rig(){
    const bones=[make('body','',0,0),make('shoulder','body',1,0),make('pivot','shoulder',2,0),
        make('elbow','pivot',2,0),make('wrist','elbow',3,0),make('hand','wrist',3.5,0),make('sleeve','shoulder',1,.25)];
    const source=new Map(bones.map(b=>[b.name,new Group()]));
    for(const b of bones){
        const node=source.get(b.name),parent=bones.find(p=>p.name===b.parent);
        node.position.fromArray(b.pivot);
        if(parent)node.position.sub(v(...parent.pivot));
    }
    const editor=new PoseEditor(bones,source,v(0,0,0),2);
    const at=name=>editor.nodes.get(name).getWorldPosition(v());
    return {editor,at,source};
}
test('FK rotates the near joint only, with the whole drag in one undo step and no source mutation',()=>{
    const {editor:e,at,source}=rig();
    e.begin(segment);
    for(let i=1;i<=8;i++)e.move(v(3-i/8,i/8,0),front);
    e.finish();
    same(at('wrist'),v(2,1,0));
    same(at('hand'),v(2,1.5,0));
    same(at('sleeve'),v(1,.25,0));
    same(at('elbow'),v(2,0,0));
    assert.equal(source.get('elbow').quaternion.w,1);
    e.undo();
    assert(!e.canUndo);
    same(at('hand'),v(3.5,0,0));
    e.redo();
    same(at('hand'),v(2,1.5,0));
    e.reset('group');
    same(at('hand'),v(3.5,0,0));
});
test('IK crosses coincident pivots without adding length, respects the anchor and never jumps on toggle',()=>{
    const {editor:e,at}=rig();
    e.select(segment);
    e.setIK(true);
    same(at('wrist'),v(3,0,0));
    assert.deepEqual(e.chain(segment),['shoulder','elbow']);
    e.begin(segment);
    e.move(v(1,1,0),front);
    e.finish();
    same(at('wrist'),v(1,1,0));
    assert(at('elbow').distanceTo(v(2,0,0))>.25);
    same(at('elbow'),at('pivot'));
    assert.equal(at('body').length(),0);
    const bent=at('elbow');
    e.setIK(false);
    same(at('elbow'),bent);
    e.undo();
    same(at('elbow'),v(2,0,0));
    same(at('wrist'),v(3,0,0));
    e.setIK(true);
    e.setAnchor('elbow');
    assert.deepEqual(e.chain(segment),['elbow']);
    e.begin(segment);e.move(v(2,3,0),front);e.finish();
    same(at('elbow'),v(2,0,0));
    same(at('wrist'),v(2,1,0));
    e.reset('entry');
    e.setAnchor('shoulder');
    e.begin(segment);e.move(v(1,300,0),front);e.finish();
    same(at('wrist'),v(1,2,0));
    same(at('elbow'),v(1,1,0));
});
test('long chains preserve link lengths, including straight starts, folded and unreachable goals',()=>{
    const pivots=[v(),v(1,0,0),v(2,0,0),v(3,0,0)];
    for(const goal of [v(1.5,0,0),v(2,.5,-1),v(-2,0,0),v(0,0,0),v(1,100,0)]){
        const out=solveChain(pivots,goal,front);
        same(out[0],pivots[0]);
        for(let i=1;i<4;i++)assert(Math.abs(out[i].distanceTo(out[i-1])-1)<1e-6);
        same(out[3],goal.length()<=3?goal:goal.clone().setLength(3),.005);
    }
    const folded=solveChain([v(),v(2,0,0),v(3,0,0)],v(.1,0,0),front);
    same(folded[2],v(1,0,0));
});
test('visibility is independent of transforms, hidden helpers ignore hits, leaf handles undo and cancel',()=>{
    const {editor:e,at}=rig();
    e.visibility('model','shoulder',false);
    assert(!e.hidden.model.has('elbow'));
    e.visibility('skeleton','elbow',true);
    assert(e.hidden.skeleton.has('wrist'));
    assert(!e.begin(segment));
    e.undo();
    assert(e.begin(segment));
    e.move(v(2,0,1),v(0,1,0));
    e.cancel();
    same(at('wrist'),v(3,0,0));
    e.visibility('model','elbow',true,true);
    assert(e.hidden.model.has('body'));
    assert(!e.hidden.model.has('hand'));
    e.choose('hand');
    assert.equal(e.selected.end,undefined);
    e.begin(e.selected);e.move(v(3.6,0,0),front);e.finish();
    same(e.endpoint(e.selected),v(3.5+e.handleSize,0,0));
    e.showAll();
    assert.equal(e.hidden.model.size+e.hidden.skeleton.size,0);
    const other=rig().editor;
    assert(!other.canUndo);
    e.reset('entry');
    same(e.endpoint(e.selected),v(3.5,e.handleSize,0));
});
