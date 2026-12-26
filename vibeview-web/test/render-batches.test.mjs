import {test} from 'node:test';
import assert from 'node:assert/strict';
import {BoxGeometry,Group,Mesh,MeshBasicMaterial,PerspectiveCamera,Scene,Vector3} from 'three';
import {collapsedQuad,cubeSurface,sharedInteriorFaces} from '../src/faces.ts';
import {RigidBatches} from '../src/rigidBatch.ts';
import {boneParents} from '../src/boneHierarchy.ts';

test('an empty parent always starts a root, even if a descendant has no name',()=>{
    const root={name:'body',parent:''};
    const child={name:'face',parent:'body'};
    const unnamed={name:'',parent:'face'};
    for(const list of [[root,child,unnamed],[unnamed,child,root]]){
        const parents=boneParents(list);
        assert.equal(parents.size,3);
        assert.equal(parents.get(root.name),undefined);
        assert.equal(parents.get(child.name),root);
        assert.equal(parents.get(unnamed.name),child);
    }
    assert.equal(boneParents([{name:'',parent:''}]).get(''),undefined);
    assert.equal(boneParents([{name:'part',parent:'absent'}]).get('part'),undefined);
});

test('cycles are rejected before mounting meshes, regardless of bone order',()=>{
    const root={name:'outer',parent:''};
    assert.throws(()=>boneParents([{name:'a',parent:'a'}]),/父级循环/);
    assert.throws(()=>boneParents([root,{name:'c',parent:'a'},{name:'a',parent:'b'},{name:'b',parent:'a'}]),/父级循环/);
    const chain=Array.from({length:12000},(_,i)=>({name:String(i),parent:i?String(i-1):'outer'}));
    const parents=boneParents([root,...chain.reverse()]);
    assert.equal(parents.get('11999').name,'11998');
    assert.equal(parents.get('0'),root);
});

function cube(width=1,offset=0){
    return {
        pos:Array.from({length:8},(_,i)=>[offset+(i&4?width:0),i&2?1:0,i&1?1:0]).flat(),
        pi:[3,2,0,1,6,7,5,4,2,6,4,0,7,3,1,5,3,7,6,2,0,4,5,1],
    };
}

test('automatic back-face culling follows opaque, cutout, open, and inward partitions',()=>{
    const full=cube(),solid=Array(6).fill({alpha:'opaque'});
    const partial=[...solid.slice(0,5),{alpha:'mixed'}];
    assert.deepEqual(cubeSurface(full,solid,false),{shell:false,cull:true,join:true});
    assert.deepEqual(cubeSurface(full,partial,false),{shell:false,cull:false,join:false});
    assert.deepEqual(cubeSurface(full,partial,true),{shell:false,cull:true,join:false});
    assert(!cubeSurface(full,[...solid.slice(0,5),{alpha:'empty'}],false).cull);
    assert(!cubeSurface({...full,pi:full.pi.slice(0,4)},partial.slice(0,1),true).cull);
    assert.deepEqual(cubeSurface(cube(-1),partial,false),{shell:true,cull:true,join:false});
    const reverse=cube();
    reverse.pi.splice(4,4,...reverse.pi.slice(4,8).reverse());
    assert(cubeSurface(reverse,solid,false).shell);
    const sheet=cube(0);
    assert(!cubeSurface(sheet,solid,false).join);
    assert.deepEqual([0,4,8,12,16,20].filter(i=>!collapsedQuad(sheet,i)),[0,4]);
    const faces=[{cube:full,offset:4},{cube:cube(1,1),offset:0}];
    assert.equal(sharedInteriorFaces(faces,new Vector3()).size,2);
});

test('batch visibility follows the bone hierarchy, camera, script effects and mirrored transforms',()=>{
    const scene=new Scene(),material=new MeshBasicMaterial(),cube=new BoxGeometry();
    const camera=new PerspectiveCamera(35,1,.05,100);
    camera.position.set(0,0,5);
    camera.updateMatrixWorld();
    const nodes=Array.from({length:70},(_,i)=>{
        const node=new Group(),mesh=new Mesh(cube,material);
        mesh.userData.baseMaterial=material;
        node.position.x=.01*i;
        node.add(mesh);scene.add(node);
        return mesh;
    });
    const batches=new RigidBatches();
    batches.build(scene,new Map([[material,nodes]]),2048);
    const batch=scene.children.at(-1);
    assert(batch.isMesh);
    const update=n=>{
        scene.updateMatrixWorld();
        batches.update(camera);
        assert.equal(batch.visible,n!==0);
        assert.equal(batch.geometry.drawRange.count,n*cube.index.count);
    };
    update(70);
    assert.equal(batch.geometry.getAttribute('rigidSlot').getX(64*24),64);
    assert(nodes.every(mesh=>!mesh.layers.test(camera.layers)));
    // A cached source can become detached. The renderer must only consider
    // meshes reached from the scene, even if the detached graph is invalid.
    const branch=nodes[0].parent;
    branch.removeFromParent();
    const detached=new Group();
    detached.add(branch);
    branch.add(detached);
    update(69);
    branch.remove(detached);
    scene.add(branch);
    update(70);
    nodes[1].parent.visible=false;
    nodes[2].parent.scale.x=-1;
    nodes[3].material=material.clone();
    nodes[4].parent.position.x=100;
    update(66);
    assert(nodes[2].layers.test(camera.layers));
    assert(nodes[3].layers.test(camera.layers));
    assert.equal(batch.geometry.index.getX(cube.index.count),5*24);
    nodes[1].parent.visible=true;
    nodes[2].parent.scale.x=1;
    nodes[3].material.dispose();
    nodes[3].material=material;
    nodes[4].parent.position.x=0;
    update(70);
    assert.equal(batch.geometry.index.getX(cube.index.count),24);
    camera.position.z=-5;camera.updateMatrixWorld();
    update(0);
    camera.position.z=5;camera.updateMatrixWorld();
    update(70);
    // Hiding a mesh directly (leaving its bone Group visible) excludes only that mesh
    // from the batch drawRange while keeping visible child bone meshes rendered.
    const parentBone=nodes[10].parent,childBone=nodes[11].parent;
    parentBone.add(childBone);
    nodes[10].visible=false;
    update(69);
    nodes[11].visible=false;
    update(68);
    nodes[10].visible=true;
    nodes[11].visible=true;
    scene.add(childBone);
    update(70);
    batches.clear();
    assert.equal(batch.parent,null);
    cube.dispose();material.dispose();
});
