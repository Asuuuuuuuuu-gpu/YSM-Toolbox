import assert from 'node:assert/strict';
import {test} from 'node:test';
import {animationBindings,inspectAnimations,divisionWarnings} from '../src/animationCheck.ts';

function example(formula='math.sin(q.anim_time*360/(v.period/24))'){
    const vector=[formula,0,0];
    const link={rotation:[{pre:vector,post:vector,time:0}]};
    const target={id:'player',geometry:{main:[{name:'Head'}],arm:[{name:'Hand'}]},
        animations:{'main/card':{bones:{head:link,Hand:link}},'main/hover_fadeout\t':{bones:{}}}};
    return {previewAnimation:'card',targets:[target]};
}

test('export diagnostics preserve case and deliberate cross-rig tracks without guessing changes',()=>{
    const model=example(),before=structuredClone(model);
    const report=inspectAnimations(model,true);
    assert.match(report.summary,/1 个动画中的 2 条/);
    assert.match(report.details[0],/选择界面.*head.*Head/);
    assert.match(report.details[1],/hover_fadeout.*空白/);
    assert.deepEqual(report.divisions,['main/card · head · rotation，分母包含 v.period']);
    assert.deepEqual(inspectAnimations(model).divisions,[]);
    assert.deepEqual(model,before);
    model.previewAnimation='no-such';
    assert.match(inspectAnimations(model).details[0],/no-such/);
});

test('only fp_arm uses the first person skeleton',()=>{
    const model=example();
    const track={bones:{Hand:model.targets[0].animations['main/card'].bones.Hand}};
    model.targets[0].animations={'main/card':{bones:{}},'fp_arm/idle':track,'arm/idle':track};
    const report=inspectAnimations(model);
    assert.match(report.summary,/1 个动画中的 1 条/);
    assert.match(report.details[0],/^arm\/idle.*Hand/);
});

test('MXC compatibility warnings skip a guard, constant denominator, comment and historical semantics',()=>{
    for(const formula of ['v.period==0?0:math.sin(30/(v.period/24))','q.anim_time/24',
        'math.abs(v.s)/v.s','0 // 1/v.s',"v.id=='/v.s'?1:0"])
        assert.deepEqual(divisionWarnings(example(formula)),[],formula);
    const model=example();
    model.targets[0].originVersion='2.6.5';
    assert.deepEqual(divisionWarnings(model),[]);
});

test('locomotion failures stay visible alongside working, similarly named tracks and optional clips',()=>{
    const model=example(),target=model.targets[0],anim=target.animations;
    const track=anim['main/card'].bones.Hand;
    target.geometry.main.push({name:'AxisA'},{name:'AxisB'});
    for(let i=0;i<12;i++)anim['extra/bonus'+i]={bones:{Optional:track}};
    const bones={AxisA:track,AxisB:track,Axis:track,Marker:track};
    anim['main/walk']={bones:{...bones,placeholder:{},nothing:{rotation:[]}}};
    const before=structuredClone(model);
    const row=animationBindings(target).find(r=>r.key==='main/walk');
    assert.deepEqual(row.matched,['AxisA','AxisB']);
    assert.deepEqual(row.missing,['Axis','Marker']);
    assert.equal(row.geometry,'main');
    const warning=inspectAnimations(model);
    assert.match(warning.details[0],/选择界面/);
    assert.match(warning.details[2],/main\/walk 有 2 条.*Axis、Marker/);
    assert.deepEqual(model,before);
});

test('only nonempty channels count and case near-matches are never substituted',()=>{
    const model=example(),target=model.targets[0];
    const {head}=target.animations['main/card'].bones;
    target.animations={'main/card':{bones:{ignored:{},skipped:{position:[]},Head:head}}};
    assert.equal(inspectAnimations(model),undefined);
    target.geometry.main.push({name:'HEAD'});
    target.animations['main/card'].bones.head=head;
    const [row]=animationBindings(target);
    assert.deepEqual(row.missing,['head']);
    assert.equal(row.describe('head'),'head');
});
