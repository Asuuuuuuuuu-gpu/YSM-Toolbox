import test from 'node:test';
import assert from 'node:assert/strict';
import {PoseRig,rigLabels} from '../src/poseRig.ts';

const bone=(name,parent,x,y,z=0)=>({name,parent,pivot:[x,y,z],rotation:[],cubes:[]});
function character(){
    const all=[bone('hips','',0,9),bone('spine','hips',0,11),bone('chest','spine',0,13),
        bone('neck','chest',0,15),bone('head','neck',0,16),bone('hair','head',0,17),
        bone('tail','hips',0,10,2),bone('skirt','hips',0,9,1)];
    for(const side of ['left','right']){
        const d=side==='left'?-1:1;
        const add=(suffix,parent,x,y,z)=>all.push(bone(side+suffix,parent,d*x,y,z));
        add('Shoulder','chest',2.5,14);
        add('Twist',side+'Shoulder',2.9,12.7);
        add('Elbow',side+'Twist',3,11);
        add('Pivot',side+'Elbow',3,11);
        add('Wrist',side+'Pivot',3.5,8);
        add('HandLocator',side+'Wrist',3.5,8);
        add('Weapon',side+'Wrist',3.6,7.9);
        add('Hip','hips',1.3,9);
        add('Knee',side+'Hip',1.3,5,-.4);
        add('Ankle',side+'Knee',1.3,1);
        add('Toe',side+'Ankle',1.3,0,-.8);
        add('Wing','chest',2,14,1);
        add('Ear','head',1.2,16.8);
    }
    return all;
}
function rename(bones,replace){
    const lookup=new Map(bones.map((b,i)=>[b.name,replace(b.name,i)]));
    return bones.map(b=>({...b,name:lookup.get(b.name),parent:lookup.get(b.parent)??''}));
}
const limbs=Object.keys(rigLabels).filter(k=>/^left|^right|^head$/.test(k));
test('bind-space inference keeps physical ancestry through intermediate pivots, in all three displays',()=>{
    const bones=character().reverse(),snapshot=structuredClone(bones);
    const rig=new PoseRig(bones);
    assert(rig.human);
    assert.equal(rig.roles.size,17);
    assert.deepEqual(rig.children('basic').get('leftShoulder'),['leftElbow']);
    assert.deepEqual(rig.children('basic').get('leftElbow'),['leftWrist']);
    assert.deepEqual(rig.children('full').get('leftElbow'),['leftPivot']);
    assert.equal(rig.hierarchy('full').length,bones.length);
    for(const name of ['leftEar','rightWing','skirt','tail','hair']){
        assert(rig.children('extended').has(name));
        assert(!rig.children('basic').has(name));
    }
    for(const name of ['leftToe','leftWeapon','leftHandLocator'])assert(!rig.children('extended').has(name));
    assert.deepEqual(snapshot,bones);
});
test('geometry resolves anonymous joints without relying on source order or model center',()=>{
    const bones=character();
    for(const bone of bones){
        bone.pivot=bone.pivot.map(n=>n*.07+17);
    }
    const renamed=rename(bones,(_,i)=>'#'+i);
    const rig=new PoseRig(renamed.reverse());
    assert(rig.human);
    for(const k of limbs){
        assert.equal(rig.mapping[k],'#'+bones.findIndex(b=>b.name===k));
        assert(rig.uncertain.has(k));
    }
    assert.equal(rig.overrides.leftElbow,undefined);
    const fix=new PoseRig(renamed,{leftElbow:rig.mapping.leftElbow});
    assert(!fix.uncertain.has('leftElbow'));
    assert.equal(fix.topology,rig.topology);
    assert(!new PoseRig(renamed.filter(b=>b.name!==rig.mapping.leftWrist)).human);
});
test('mixed Chinese, Japanese, imported rig aliases and uneven case survive accessories',()=>{
    const names={hips:'骨盆',spine:'センター',head:'頭',neck:'首',chest:'胸部',
        leftShoulder:'左上臂',leftElbow:'左肘',leftWrist:'左手腕',leftHip:'左大腿',leftKnee:'左膝',leftAnkle:'左足首',
        rightShoulder:'Rig/R_UPPERARM',rightElbow:'custom:RightForeARM',rightWrist:'HAND.R',
        rightHip:'mixamorig:RIGHTUpLeg',rightKnee:'knee.R',rightAnkle:'Right_FOOT'};
    const bones=rename(character(),name=>names[name]??name);
    const rig=new PoseRig(bones);
    assert(rig.human);
    for(const k of limbs)assert.equal(rig.mapping[k],names[k],k);
});
test('mixed aliases prefer the grip socket owner and facial branch over named variants and wrappers',()=>{
    const bones=character();
    const find=name=>bones.find(b=>b.name===name);
    // One replacement hand is a sibling. The other sits on the actual
    // path. Both have plausible mirrored pivots but carry no grip markers.
    bones.push(bone('leftHand7','leftPivot',-3.5,8.7),bone('rightHand7','rightPivot',3.5,8.7));
    find('rightWrist').parent='rightHand7';
    bones.push(bone('control_Head','neck',0,16));
    find('head').parent='control_Head';
    find('head').cubes.push({});
    for(const side of ['left','right']){
        const sign=side==='left'?-1:1;
        bones.push(bone(side+'Foot_Variant',side+'Ankle',sign*1.3,1));
        find(side+'Foot_Variant').cubes.push({});
    }
    for(const hide of [()=>false,k=>limbs.includes(k),k=>!limbs.includes(k),k=>k.startsWith('left'),()=>true]){
        const renamed=rename(bones,(k,i)=>hide(k)?'j_'+i:k);
        const rig=new PoseRig(renamed);
        assert(rig.human);
        for(const k of limbs)assert.equal(rig.mapping[k],renamed[bones.indexOf(find(k))].name,k);
        assert.equal(rig.hierarchy('full').length,bones.length);
    }
    const manual=new PoseRig(bones,{head:'control_Head'});
    assert.equal(manual.mapping.head,'control_Head');
});
test('incomplete chains, coincident joints, quadruped and vehicle stay generic even with tempting names',()=>{
    const missing=character().filter(b=>b.name!=='leftWrist');
    const collapsed=character();
    collapsed.find(b=>b.name==='leftWrist').pivot=[3,11,0];
    const four=character();
    for(const b of four)if(/Shoulder|Elbow|Wrist/.test(b.name)){
        b.pivot[1]-=5;b.pivot[2]-=8;
    }
    const wheels=rename(character(),name=>/^left|^right/.test(name)?'Wheel_'+name:name);
    for(const bones of [missing,collapsed,four,wheels,[],[bone('car','',0,0)]]){
        const rig=new PoseRig(bones);
        assert.equal(rig.human,false);
        assert.deepEqual(rig.mapping,{});
        assert.equal(rig.hierarchy('basic').length,bones.length);
    }
});
test('manual recovery uses existing named bones, is reversible and does not alter bind space',()=>{
    const bones=rename(character(),key=>key==='leftWrist'?'prop_target':key);
    const unknown=new PoseRig(bones);
    assert(!unknown.human);
    const fixed=new PoseRig(bones,{leftWrist:'prop_target',leftElbow:'not-a-bone'});
    assert(fixed.human);
    assert.deepEqual(fixed.overrides,{leftWrist:'prop_target'});
    assert.equal(fixed.mapping.leftWrist,'prop_target');
    assert.equal(fixed.topology,unknown.topology);
    assert.deepEqual(new PoseRig(bones,{}).mapping,unknown.mapping);
});
