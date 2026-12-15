import {test} from 'node:test';
import assert from 'node:assert/strict';
import {evaluateNumber,inspectExpression} from '../src/expression.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {emptyEquipment,randomStream} from '../src/molangHost.ts';
import {runInstructions} from '../src/timeline.ts';
import {CatalogPreview,catalogActions} from '../src/catalog.ts';

const clip=(bones={},timeline=[])=>({duration:3,loop:true,bones,timeline});
const frame=(...pre)=>[{time:0,pre,post:[],smooth:false}];
function load(actions,controllers={},geometry={}){
    const target={id:'player',animations:actions,controllers,geometry};
    const source=runtime(initialRuntime,{type:'target',target});
    return runtime(source,{type:'simulate',scene:'walk',available:true});
}
const tick=(s,delta)=>runtime(s,{type:'tick',delta,duration:s.duration});
const equip=(s,items,action='hold',hand='mainhand')=>runtime(s,{type:'equipment',equipment:{items,action,hand}});
const read=(s,formula)=>evaluateNumber(formula,0,s.values);

test('Molang constants match the float literals returned by the compiled model reader',()=>{
    const values=new Map();
    for(const [name,literal] of [['math.pi','3.1415927'],['math.e','2.7182817']]){
        assert.equal(evaluateNumber(name,0,values),Number(literal));
        assert.equal(evaluateNumber('1/math.pow(2*'+name+'*5,2)',0,values),
            evaluateNumber('1/math.pow(2*'+literal+'*5,2)',0,values));
    }
});

test('equipment predicates use item ids, classes, tags and the requested control gate',()=>{
    const base=load({'main/walk':clip()});
    const items={mainhand:{id:'minecraft:iron_sword',tags:'minecraft:swords, forge:tools',kind:'sword'},
        offhand:{id:'minecraft:apple',tags:'',kind:'eat'},chest:{id:'minecraft:elytra',tags:'',kind:''}};
    const s=equip(base,items);
    for(const expr of ["ctrl.hold('mainhand',':sword')","ctrl.hold('mainhand','$minecraft:iron_sword')",
        "ctrl.armor('chest','$minecraft:elytra')","ctrl.hold('mainhand','#forge:tools',false)",
        "q.equipped_item_all_tags('mainhand','swords','forge:tools')","q.is_item_name_any('offhand','apple','carrot')",
        "query.equipped_item_any_tag('mainhand','other','minecraft:swords')","ysm.has_elytra","ysm.has_mainhand"]){
        assert.equal(read(s,expr),1,expr);
    }
    assert.equal(read(s,"ctrl.hold('mainhand','minecraft:iron_sword')"),0);
    assert.equal(read(s,"ctrl.armor('mainhand',':sword')"),undefined);
    assert.equal(read(base,"ctrl.hold('mainhand','empty')"),1);
    assert.equal(read(s,"ctrl.use('offhand',':eat')"),0);
    assert.equal(read(equip(s,items,'use','offhand'),"ctrl.use('offhand',':eat')"),1);
    assert.equal(read(equip(s,items,'swing'),"ctrl.swing('mainhand',':sword')"),1);
    assert.equal(read(s,"ctrl.swing('mainhand',':sword')"),0);
    assert.equal(runtime(s,{type:'target',target:s.target}).equipment,emptyEquipment);
});

test('gear gates state transitions and timeline queries, with manual overrides taking precedence',()=>{
    const state=(name,transitions=[])=>({animations:[{name}],onEntry:[],onExit:[],transitions,blendTransition:.2});
    const expression="query.is_item_name_any('mainhand','create:wrench')";
    const controller={initialState:'empty',states:{
        empty:state('walk',[{target:'wrench',condition:expression}]),
        wrench:state('tool',[{target:'empty',condition:'!'+expression}]),
    }};
    const walk=load({'main/walk':clip(),'main/tool':clip({},[{time:0,programs:['v.gripped='+expression+';']}])},
        {'player.post_main':controller});
    const picked=equip(walk,{mainhand:{id:'create:wrench',kind:'',tags:''}});
    assert.equal(picked.controllers.get('player.post_main').state,'wrench');
    assert.equal(picked.values.has('v.gripped'),false);
    const done=tick(picked,.2);
    assert.equal(done.values.get('v.gripped'),1);
    const [name]=inspectExpression(expression).names;
    const hidden=runtime(done,{type:'edit',name,value:0});
    assert.equal(hidden.controllers.get('player.post_main').state,'empty');
    assert.equal(runtime(hidden,{type:'edit',name,value:null}).controllers.get('player.post_main').state,'wrench');
});

test('bone components read the previous committed pose with bind angles, never the current partial result',()=>{
    const first=clip({Root:{rotation:frame(20,0,0),position:frame(2,0,0),scale:frame(3)}});
    const sample=clip({head:{rotation:frame("ysm.bone_rot('Root').x","ysm.bone_pos('Root').x","ysm.bone_scale('Root').y")}});
    const initial=load({'main/pre_parallel0':first,'main/parallel0':sample},{},
        {main:[{name:'Root',rotation:[-Math.PI/6,0,0]},{name:'head',rotation:[0,0,0]}]});
    const readPose=s=>s.pose.bones.get('head').rotation.map(Math.round);
    assert.deepEqual(readPose(initial),[30,0,1]);
    assert.deepEqual(readPose(tick(initial,.05)),[50,2,3]);
    assert.equal(read(initial,"ysm.bone_rot('missing').x"),0);
    assert.equal(read(initial,"ysm.bone_pos('missing').x"),undefined);
});

test('query clocks, head inputs and travel are independent of the clip clock and GUI controls',()=>{
    const walking=tick(load({'main/walk':clip()}),.5);
    assert.equal(read(walking,'q.delta_time'),.5);
    assert.equal(read(walking,'query.time_stamp'),10);
    assert.equal(read(walking,'q.time_of_day'),6010/24000);
    assert.equal(read(walking,'q.position(2)'),2.15);
    assert.equal(read(walking,'q.position_delta(2)'),2.15);
    assert.equal(read(runtime(walking,{type:'edit',name:'ysm.head_yaw',value:35}),'q.head_x_rotation'),35);
    const gui=new CatalogPreview(walking.target,catalogActions(walking.target,'walk'));
    const values=gui.sample(.2,false,false).values;
    assert.equal(values.get('ctrl.idle'),0);
    assert.equal(values.get('ysm.rendering_in_inventory'),1);
});

test('inverse trig follows the upstream radian result and random integers exclude the upper bound',()=>{
    const values=new Map();
    values.host={random:randomStream(7)};
    assert.equal(evaluateNumber('math.atan2(1,0)',0,values),Math.PI/2);
    assert.equal(evaluateNumber('math.trunc(-1.5)',0,values),-1);
    assert.equal(evaluateNumber('math.lerprotate(170,-170,.5)',0,values),180);
    const draws=Array.from({length:200},()=>evaluateNumber('math.random_integer(5,1)',0,values));
    assert.deepEqual([...new Set(draws)].sort(),[1,2,3,4]);
    const variables=new Map();
    runInstructions(['v.seed=v.seed??math.random_integer(3,3);'],0,variables,values);
    assert.equal(variables.get('v.seed'),3);
    assert.equal(evaluateNumber("ctrl.hold('mainhand',':sword');v.size=0;",0,values),undefined);
});
