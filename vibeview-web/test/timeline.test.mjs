import test from 'node:test';
import assert from 'node:assert/strict';
import {readFiles} from '../src/raw.ts';
import {historicalInstructions} from '../src/molangParser.ts';
import {advanceDynamics,instructionSymbols,runInstructions,timelineEvents} from '../src/timeline.ts';

const clip={duration:1,timeline:[0,.25,.75,1].map(time=>({time,programs:['v.x='+time+';']}))};

test('modern instruction recovery respects the original JSON boundaries as well as nested comments and strings',()=>{
    const inputs=Object.assign(new Map(),{host:{historicalInstructions:false}});
    for(const [programs,expected] of [
        [['1 ? {','v.before=1','return v.bad=;','v.after=2','}'],102],
        [['0 ? {','v.before=1','return v.bad=;','v.after=2','}'],0],
        [['1 ? { v.before=1;','v.after=2;'],2],
        [['v.before=1 v.bad=2; v.after=3;'],3],
        [["v.bad = '",'v.after=2;'],2],
        [["v.bad = ';\nv.after=2;"],0],
        [["'intro'; v.before=1; 'end'; // v.bad=7;",'v.after=2;'],102],
        [["v.before=1;v.label='{}'; // {'",'v.after=2;'],102],
        [['return 0;',"v.bad='",'v.after=2;'],0]
    ]){
        const variables=new Map();
        runInstructions(programs,0,variables,inputs);
        const score=(variables.get('v.before')??0)*100+(variables.get('v.bad')??0)*10+(variables.get('v.after')??0);
        assert.equal(score,expected,JSON.stringify(programs));
    }
});

test('origin release selects return scope, local variables and syntax recovery independently of the envelope',()=>{
    for(const release of ['2.7.0','2.4.2-snapshot-21','02.07+build','1','0.0.0'])assert.equal(historicalInstructions(release),true);
    for(const release of [undefined,'','3.0.0','3.0-snap2','20','invalid'])assert.equal(historicalInstructions(release),false);
    const scripts=['t.x=3;v.keep=2;','v.saved=t.x??9;','return 1;','v.after=1;'];
    function apply(programs,historical){
        const inputs=Object.assign(new Map(),{host:{historicalInstructions:historical}});
        const variables=new Map();
        runInstructions(programs,0,variables,inputs);
        return Object.fromEntries(variables);
    }
    assert.deepEqual(apply(scripts,true),{'v.keep':2,'v.saved':9,'v.after':1});
    assert.deepEqual(apply(scripts,false),{'v.keep':2,'v.saved':3});
    assert.deepEqual(apply(scripts,true),{'v.keep':2,'v.saved':9,'v.after':1});
    const broken=['v.before=1;v.invalid=;v.after=2;','v.fine=3;'];
    assert.deepEqual(apply(broken,true),{'v.fine':3});
    assert.deepEqual(apply(broken,false),{'v.before':1,'v.after':2,'v.fine':3});
    assert.deepEqual(apply(['v.before=1; ysm.unavailable(); v.after=2;'],true),{'v.before':1,'v.after':2});
    assert.deepEqual(apply(['v.x=1','-2;'],false),{'v.x':1});
    assert.deepEqual(apply(['v.x=1\n-2;'],false),{'v.x':-1});
});

test('timeline intervals include start once, skip complete cycles and execute the old end before the new start',()=>{
    assert.deepEqual(timelineEvents(clip,null,0,true),[{at:0,time:0,programs:['v.x=0;']}]);
    assert.deepEqual(timelineEvents(clip,0,.25,false),[{at:.25,time:.25,programs:['v.x=0.25;']}]);
    assert.deepEqual(timelineEvents(clip,.25,.25,false),[]);
    assert.deepEqual(timelineEvents(clip,.25,300.5,true).map(({at,time})=>[at,time]),
        [[.75,1],[1,1],[300,.5],[300.25,.5]]);
    assert.deepEqual(timelineEvents(clip,.75,1,true).map(event=>event.programs[0]),['v.x=1;']);
    assert.deepEqual(timelineEvents(clip,1,1.125,true).map(event=>event.programs[0]),['v.x=0;']);
    assert.deepEqual(timelineEvents(clip,.75,1.125,true).map(event=>event.programs[0]),['v.x=1;','v.x=0;']);
    assert.deepEqual(timelineEvents(clip,.75,3,false).map(event=>event.at),[1]);
    assert.deepEqual(timelineEvents(clip,1,3,false),[]);
    assert.deepEqual(timelineEvents(clip,3,2,true),[]);
});

test('fractional cycle boundaries neither suppress nor duplicate zero frames',()=>{
    const short={duration:.1,timeline:[{time:0,programs:['v.x=1']}]};
    assert.equal(timelineEvents(short,.25,.3,true).length,0);
    assert.equal(timelineEvents(short,.3,.31,true).length,1);
    const bothEnds={...short,timeline:[...short.timeline,{time:.1,programs:['v.x=2']}]};
    assert.deepEqual(timelineEvents(bothEnds,1.29,1.31,true).map(event=>event.at),[1.3,1.3]);
    assert.equal(timelineEvents({...short,duration:0},null,5,true).length,1);
    assert.equal(timelineEvents({...short,duration:0},0,5,true).length,0);
});

test('sequential writes keep locals in one program, honor overrides, and clear undefined values',()=>{
    const programs=['t.h=q.health/q.max_health;v.x=t.h;variable.y=v.x*2;v.roaming.last=v.y;',
        'v.unknown=t.h; r.age=q.anim_time+q.life_time;v.old=null;'];
    const variables=new Map([['v.old',9]]);
    const inputs=new Map([['query.health',20],['query.max_health',20],['query.life_time',10]]);
    const overrides=new Map([['query.health',5],['v.x',0]]);
    runInstructions(programs,.25,variables,inputs,overrides);
    assert.deepEqual(Object.fromEntries(variables),{'v.x':.25,'v.y':0,'roaming.last':0,'roaming.age':10.25});
    assert.equal(inputs.get('query.health'),20);
    assert.equal(overrides.get('v.x'),0);
    assert.deepEqual(instructionSymbols(programs),{names:['query.health','query.max_health','roaming.age',
        'roaming.last','v.old','v.unknown','v.x','v.y'],unsupported:0});
});

test('unrecognized statements are isolated and false branches skip their writes',()=>{
    const programs=["v.fake=ysm.unsupported('x;v.broken=1;',1);q.health=0;v.blk=16/0.7;",
        "q.ready?{v.broken=2;v.broken=3;};v.valid=(v.missing??1)+2;return 0;v.broken=4;",
        {format:1,bytecode:'unsupported'}];
    const variables=new Map();
    runInstructions(programs,0,variables,new Map());
    assert.deepEqual(Object.fromEntries(variables),{'v.blk':16/.7,'v.valid':3});
    assert.equal(instructionSymbols(programs).unsupported,3);
});

test('first order responds to prior inputs, shares names and keeps playback snapshots isolated',()=>{
    const programs=[
        "v.a=ysm.first_order('speed',math.max(q.ground_speed, 0),v.rate);",
        "v.b=ysm.first_order('speed',2,0.5);",
    ];
    assert.deepEqual(instructionSymbols(programs),{names:['query.ground_speed','v.a','v.b','v.rate'],unsupported:0});
    const inputs=new Map([['query.life_time',1],['query.ground_speed',8]]);
    const overrides=new Map([['v.rate',.5]]);
    const variables=new Map(), dynamics=new Map();
    runInstructions(programs,0,variables,inputs,overrides,dynamics);
    assert.deepEqual(Object.fromEntries(variables),{'v.a':8,'v.b':0});
    const snapshot=new Map(dynamics);
    advanceDynamics(dynamics,1.125);
    inputs.set('query.life_time',1.25);
    runInstructions(programs,0,variables,inputs,overrides,dynamics);
    assert.deepEqual(Object.fromEntries(variables),{'v.a':.875,'v.b':.875});
    runInstructions(programs,0,variables,inputs,overrides,snapshot);
    assert.deepEqual(Object.fromEntries(variables),{'v.a':1,'v.b':1});
});

test('second order begins at the first positive clock and advances once per sample',()=>{
    const programs=["v.x=ysm.second_order('x轴',q.position(0),2,0.6,0);"];
    assert.deepEqual(instructionSymbols(programs),{names:['query.position(0)','v.x'],unsupported:0});
    const inputs=new Map([['query.position(0)',2]]);
    const variables=new Map(), dynamics=new Map();
    function sample(time){
        inputs.set('query.life_time',time);
        runInstructions(programs,0,variables,inputs,undefined,dynamics);
        return variables.get('v.x');
    }
    assert.equal(sample(0),2);
    assert.equal(sample(.01),0);
    assert.equal(sample(.06),0);
    const position=sample(.11);
    assert.ok(Math.abs(position-2*(.05*4*Math.PI)**2)<1e-6);
    assert.equal(sample(.11),position);
    assert.ok(Number.isFinite(sample(100)));
});

test('folder import orders instructions and infers duration only from bone tracks',async()=>{
    const timeline={'1.5':['v.x=3',null,42,'v.y=2'],'0.0':'v.x=1',bad:'v.y=3','-1':'v.x=0'};
    const animations={demo:{timeline},timed:{timeline,bones:{Head:{rotation:{'0.5':[1,2,3]}}}}};
    const files=new Map([
        ['ysm.json',new File([JSON.stringify({files:{player:{animation:'sample.json'}}})],'ysm.json')],
        ['sample.json',new File([JSON.stringify({animations})],'sample.json')],
    ]);
    const clips=(await readFiles(files)).targets[0].animations;
    const demo=clips['main/demo'];
    assert.deepEqual(demo.timeline,[{time:0,programs:['v.x=1']},{time:1.5,programs:['v.x=3','v.y=2']}]);
    assert.equal(demo.duration,0);
    assert.deepEqual(timelineEvents(demo,1.5,4,true),[]);
    assert.equal(clips['main/timed'].duration,.5);
});
