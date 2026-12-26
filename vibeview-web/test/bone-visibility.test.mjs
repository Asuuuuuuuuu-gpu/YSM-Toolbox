import assert from 'node:assert/strict';
import test from 'node:test';
import {Group,Vector3} from 'three';
import {
    boneDescendants,
    boneLabel,
    buildBoneTree,
    partVisibilityState,
    togglePartVisibility,
    visibilityIndex,
    willShowPart,
} from '../src/boneVisibility.ts';
import {PoseEditor} from '../src/poseEditor.ts';

function cube(){
    return {
        pos:[0,0,0, 1,0,0, 0,1,0, 1,1,0, 0,0,1, 1,0,1, 0,1,1, 1,1,1],
        uv:[0,0, 1,0, 0,1, 1,1],
        pi:[0,1,2,3],
        ui:[0,1,2,3],
    };
}

function fixtureBones(){
    return [
        {name:'body',parent:'',pivot:[0,0,0],rotation:[],cubes:[cube()]},
        {name:'head',parent:'body',pivot:[0,12,0],rotation:[],cubes:[]},
        {name:'hair',parent:'head',pivot:[-4,12,0],rotation:[],cubes:[cube()]},
        {name:'hat',parent:'head',pivot:[0,14,0],rotation:[],cubes:[cube()]},
        {name:'ribbon',parent:'hat',pivot:[4,14,0],rotation:[],cubes:[cube()]},
        {name:'emptyRoot',parent:'',pivot:[0,0,0],rotation:[],cubes:[]},
        {name:'emptyLeaf',parent:'emptyRoot',pivot:[0,1,0],rotation:[],cubes:[]},
    ];
}

function poseRig(bones,initialHidden){
    const nodes=new Map();
    for(const bone of bones){
        const group=new Group();
        group.position.fromArray(bone.pivot);
        const parent=bones.find(item=>item.name===bone.parent);
        if(parent)group.position.sub(new Vector3(...parent.pivot));
        nodes.set(bone.name,group);
    }
    return new PoseEditor(bones,nodes,new Vector3(),16,initialHidden);
}

test('buildBoneTree builds hierarchy, children, hasCubes and handles unnamed bones',()=>{
    const bones=[
        {name:'body',parent:'',pivot:[0,0,0],rotation:[],cubes:[cube()]},
        {name:'head',parent:'body',pivot:[0,12,0],rotation:[],cubes:[]},
        {name:'',parent:'head',pivot:[0,13,0],rotation:[],cubes:[cube()]},
    ];
    const tree=buildBoneTree(bones);
    assert.deepEqual(tree.hierarchy,[
        {name:'body',depth:0},
        {name:'head',depth:1},
        {name:'',depth:2},
    ]);
    assert.deepEqual(tree.children.get('body'),['head']);
    assert.deepEqual(tree.children.get('head'),['']);
    assert.deepEqual(boneDescendants(tree.children,'body'),['body','head','']);
    assert.equal(tree.hasCubes.has('body'),true);
    assert.equal(tree.hasCubes.has('head'),false);
    assert.equal(tree.hasCubes.has(''),true);
    assert.equal(boneLabel(''),'（空名称）');
    assert.equal(boneLabel('head'),'head');
});

test('cascading toggle hides and restores multi-level subtrees with accurate three-state tracking',()=>{
    const bones=fixtureBones();
    const tree=buildBoneTree(bones);
    const allNames=tree.hierarchy.map(item=>item.name);
    let hidden=new Set();

    assert.equal(partVisibilityState(hidden,tree.children,'head'),'visible');
    assert.equal(willShowPart(hidden,tree.children,'head',true,tree.hasCubes),false);

    // Hide parent head with all descendants.
    hidden=togglePartVisibility(hidden,tree.children,allNames,'head',true,false,tree.hasCubes);
    assert.deepEqual([...hidden].sort(),['hair','hat','head','ribbon']);
    assert.equal(partVisibilityState(hidden,tree.children,'head'),'hidden');
    assert.equal(partVisibilityState(hidden,tree.children,'hat'),'hidden');
    assert.equal(partVisibilityState(hidden,tree.children,'ribbon'),'hidden');
    assert.equal(partVisibilityState(hidden,tree.children,'body'),'partial');

    // Re-open hair only while head remains hidden -> head becomes partial.
    hidden=togglePartVisibility(hidden,tree.children,allNames,'hair',true,false,tree.hasCubes);
    assert.deepEqual([...hidden].sort(),['hat','head','ribbon']);
    assert.equal(partVisibilityState(hidden,tree.children,'head'),'partial');
    assert.equal(partVisibilityState(hidden,tree.children,'hair'),'visible');
    assert.equal(willShowPart(hidden,tree.children,'head',true,tree.hasCubes),true);

    // Clicking parent head in partial state (head itself hidden) restores the whole subtree.
    hidden=togglePartVisibility(hidden,tree.children,allNames,'head',true,false,tree.hasCubes);
    assert.equal(hidden.size,0);
    assert.equal(partVisibilityState(hidden,tree.children,'head'),'visible');
    assert.equal(partVisibilityState(hidden,tree.children,'body'),'visible');
});

test('empty container parent restores all visible in one click when all meshed descendants are hidden',()=>{
    const bones=fixtureBones();
    const tree=buildBoneTree(bones);
    const allNames=tree.hierarchy.map(item=>item.name);

    // Hide only hair first -> hat & ribbon are still visible, so clicking head hides the entire subtree.
    let hidden=togglePartVisibility(new Set(),tree.children,allNames,'hair',true,false,tree.hasCubes);
    assert.equal(partVisibilityState(hidden,tree.children,'head'),'partial');
    assert.equal(willShowPart(hidden,tree.children,'head',true,tree.hasCubes),false);
    const allHidden=togglePartVisibility(hidden,tree.children,allNames,'head',true,false,tree.hasCubes);
    assert.deepEqual([...allHidden].sort(),['hair','hat','head','ribbon']);

    // Hide all meshed descendants under empty head without hiding head itself.
    hidden=togglePartVisibility(hidden,tree.children,allNames,'hat',true,false,tree.hasCubes);
    assert.deepEqual([...hidden].sort(),['hair','hat','ribbon']);
    assert.equal(hidden.has('head'),false);
    assert.equal(partVisibilityState(hidden,tree.children,'head',tree.hasCubes),'hidden');
    assert.equal(willShowPart(hidden,tree.children,'head',true,tree.hasCubes),true);

    // Clicking empty container head immediately restores the whole subtree to visible.
    hidden=togglePartVisibility(hidden,tree.children,allNames,'head',true,false,tree.hasCubes);
    assert.equal(hidden.size,0);
    assert.equal(partVisibilityState(hidden,tree.children,'head'),'visible');

    // Purely empty subtrees with no meshed descendants can still toggle hidden and visible normally.
    let emptyHidden=togglePartVisibility(new Set(),tree.children,allNames,'emptyRoot',true,false,tree.hasCubes);
    assert.deepEqual([...emptyHidden].sort(),['emptyLeaf','emptyRoot']);
    emptyHidden=togglePartVisibility(emptyHidden,tree.children,allNames,'emptyRoot',true,false,tree.hasCubes);
    assert.equal(emptyHidden.size,0);
});

test('empty head follows content after children are reopened separately, without discarding its own flag',()=>{
    const editor=poseRig(fixtureBones());
    editor.visibility('model','head',true);
    editor.visibility('model','hair',true);
    assert.equal(editor.partVisibilityState('head'),'partial');
    editor.visibility('model','hat',true);
    assert.deepEqual([...editor.hidden.model],['head']);
    const index=visibilityIndex(editor,editor.hidden.model);
    assert.equal(index.get('head').state,'visible');
    assert.equal(index.get('head').raw,'partial');
    assert.equal(index.get('body').state,'visible');
    editor.visibility('model','head',true);
    assert.equal(editor.partVisibilityState('head'),'hidden');
    const beforeClear=editor.hidden.model;
    editor.showAll();
    assert.equal(beforeClear.size,4);
    assert.equal(editor.hidden.model.size,0);
    editor.undo();
    assert.equal(editor.partVisibilityState('head'),'hidden');
    editor.undo();
    assert.equal(editor.partVisibilityState('head'),'visible');
    editor.visibility('model','head',false);
    assert.equal(editor.hidden.model.size,0);
});

test('cached visibility and the next click match every combination of hidden parts in both modes',()=>{
    const tree=buildBoneTree(fixtureBones());
    const names=tree.hierarchy.map(item=>item.name);
    for(let mask=0;mask<(1<<names.length);mask++){
        const hidden=new Set(names.filter((_,i)=>mask&(1<<i)));
        const index=visibilityIndex(tree,hidden);
        for(const name of names){
            const branch=boneDescendants(tree.children,name);
            const meshes=branch.filter(key=>tree.hasCubes.has(key));
            for(const cascade of [false,true]){
                const checked=cascade&&meshes.length?meshes:branch;
                const masked=checked.filter(key=>hidden.has(key)).length;
                const state=!masked?'visible':masked===checked.length?'hidden':'partial';
                const show=cascade&&state!=='partial'?state==='hidden':hidden.has(name);
                const row=index.get(name);
                assert.equal(cascade?row.state:row.raw,state);
                if(cascade)assert.equal(row.show,show);
                assert.equal(willShowPart(hidden,tree.children,name,cascade,tree.hasCubes),show);
                const next=togglePartVisibility(hidden,tree.children,names,name,cascade,false,tree.hasCubes);
                for(const key of names){
                    assert.equal(next.has(key),(cascade?branch.includes(key):name===key)?!show:hidden.has(key));
                }
            }
        }
    }
});

test('single-part toggle and isolation modes work independently of cascading',()=>{
    const bones=fixtureBones();
    const tree=buildBoneTree(bones);
    const allNames=tree.hierarchy.map(item=>item.name);

    // Single-part toggle only flips hat without touching ribbon.
    let hidden=togglePartVisibility(new Set(),tree.children,allNames,'hat',false,false,tree.hasCubes);
    assert.deepEqual([...hidden],['hat']);
    assert.equal(partVisibilityState(hidden,tree.children,'hat'),'partial');
    assert.equal(partVisibilityState(hidden,tree.children,'ribbon'),'visible');
    hidden=togglePartVisibility(hidden,tree.children,allNames,'hat',false,false,tree.hasCubes);
    assert.equal(hidden.size,0);

    // Isolate with children keeps hat and ribbon visible and hides everything else.
    const isoTree=togglePartVisibility(new Set(),tree.children,allNames,'hat',true,true,tree.hasCubes);
    assert.equal(isoTree.has('hat'),false);
    assert.equal(isoTree.has('ribbon'),false);
    assert.equal(isoTree.has('body'),true);
    assert.equal(isoTree.has('head'),true);
    assert.equal(isoTree.has('hair'),true);

    // Isolate single bone keeps only hat visible.
    const isoSingle=togglePartVisibility(new Set(),tree.children,allNames,'hat',false,true,tree.hasCubes);
    assert.equal(isoSingle.has('hat'),false);
    assert.equal(isoSingle.has('ribbon'),true);
    assert.equal(isoSingle.size,allNames.length-1);
});

test('PoseEditor inherits initialHiddenParts, restores entry snapshot, supports undo/redo and independent channels',()=>{
    const bones=fixtureBones();
    const initial=new Set(['head','hair','hat','ribbon','nonExistentBone']);
    const editor=poseRig(bones,initial);

    // Non-existent bone names are filtered out on entry.
    assert.deepEqual([...editor.hidden.model].sort(),['hair','hat','head','ribbon']);
    assert.equal(editor.partVisibilityState('head'),'hidden');
    assert.equal(editor.partVisibilityState('body'),'partial');
    assert.equal(editor.hasCubes.has('head'),false);
    assert.equal(editor.hasCubes.has('hair'),true);

    // Cascading restore on model channel restores the whole head subtree.
    editor.visibility('model','head',true);
    assert.equal(editor.hidden.model.size,0);
    assert.equal(editor.partVisibilityState('head'),'visible');

    // Skeleton channel toggle is independent of model channel.
    editor.visibility('skeleton','hat',false);
    assert.equal(editor.hidden.skeleton.has('hat'),true);
    assert.equal(editor.hidden.skeleton.has('ribbon'),false);
    assert.equal(editor.hidden.model.size,0);

    // Undo/redo tracks visibility across both channels.
    editor.undo();
    assert.equal(editor.hidden.skeleton.size,0);
    editor.undo();
    assert.deepEqual([...editor.hidden.model].sort(),['hair','hat','head','ribbon']);
    editor.redo();
    assert.equal(editor.hidden.model.size,0);

    // Hide only hair, then reset('entry') restores exact initial hidden state from entry.
    editor.visibility('model','hair',false);
    assert.deepEqual([...editor.hidden.model],['hair']);
    editor.reset('entry');
    assert.deepEqual([...editor.hidden.model].sort(),['hair','hat','head','ribbon']);
    assert.equal(editor.hidden.skeleton.size,0);
});
