import test from 'node:test';
import assert from 'node:assert/strict';
import {runtime,initialRuntime} from '../src/runtime.ts';
import {layerId,customSlot,readCustom,replaceCustom,debugSources} from '../src/animationDebug.ts';
import {leaf} from '../src/controller.ts';
import {preferences} from '../src/desktop.ts';

const clip=(rotation,programs=[],extra={})=>({duration:2,loop:true,bones:{head:{rotation:[{time:0,pre:[0,0,rotation],post:[]}]}},
    timeline:programs.length?[{time:0,programs}]:[],...extra});
const state=(keys=[],transitions=[],extra={})=>({animations:keys.map(name=>({name})),transitions,onEntry:[],onExit:[],...extra});
const controller=states=>({initialState:'start',states});
const edge=(target,condition=1)=>({target,condition});
const key='作者自定/尾巴.alpha',other='main/idle',name='controller.animation.hat';
const custom=(side='after',kind='clip',id=key)=>({side,kind,name:id});
const model=(controllers={},extra={})=>({id:'player',animations:{
    [other]:clip(10,['v.order=(v.order??0)*10+2;']),
    [key]:clip(6,['v.order=(v.order??0)*10+1;']),
},controllers,...extra});
const load=(target,custom=[])=>runtime(initialRuntime,{type:'target',target,custom});
const manual=(s,action=other)=>runtime(s,{type:'manual',action,clip:s.target.animations[action]});
const game=s=>runtime(s,{type:'simulate',scene:'idle',available:true});
const change=(s,custom)=>runtime(s,{type:'layers',custom});
const force=(s,name,mode,state,slot='player.main')=>runtime(s,{type:'state',slot,name,mode,state});
const tick=(s,delta)=>runtime(s,{type:'tick',delta,duration:s.duration});
const pause=s=>runtime(s,{type:'pause'});
const play=s=>runtime(s,{type:'toggle',duration:s.duration});
const mix=(s,index,patch)=>runtime(s,{type:'mix',id:layerId(s.layers[index]),patch});
const z=s=>s.pose.bones.get('head')?.rotation[2]??0;
const near=(actual,expected)=>assert(Math.abs(actual-expected)<1e-5,actual+' != '+expected);

test('full clip names are independent of discovery and controller dispatch, with ordered script writes',()=>{
    const target=model({[name]:controller({start:state([key],[],{onEntry:['v.entered=1;']})})});
    const direct=manual(load(target),key);
    assert.equal(z(direct),6);
    assert(!direct.values.has('v.entered'));
    for(const side of ['before','after']){
        const entry=custom(side);
        const s=manual(load(target,[entry]));
        assert.deepEqual(s.layers.map(l=>l.key),side==='before'?[key,other]:[other,key]);
        assert.equal(s.values.get('v.order'),side==='before'?12:21);
        assert.equal(z(s),side==='before'?10:16);
        assert(!s.values.has('v.entered'));
    }
    const entry=custom('after','controller',name);
    const invoked=manual(load(target,[entry]));
    assert.equal(z(invoked),6);
    assert.equal(invoked.layers[1].controller,name);
    assert.equal(invoked.controllers.get(customSlot(entry)).state,'start');
    assert.equal(invoked.values.get('v.entered'),1);
    assert.equal(invoked.values.get('v.order'),21);
    assert.deepEqual(Object.keys(target.animations),[other,key]);
});

test('manual duplicates are blocked in both directions and authored multi-track weights remain independent',()=>{
    const target=model({'player.main':controller({start:state([key,key])})});
    for(const side of ['before','after']){
        const s=game(load(target,[custom(side)]));
        assert.equal(s.layers.length,2);
        assert.equal(z(s),12);
        assert.equal(s.values.get('v.order'),11);
        assert.equal(s.skipped.get(customSlot(custom(side))).length>0,true);
        const tuned=mix(s,1,{weight:.25});
        assert.equal(z(tuned),7.5);
        assert.equal(z(mix(tuned,0,{mute:true})),1.5);
        assert.equal(z(mix(tuned,1,{solo:true})),1.5);
        assert.equal(z(mix(tuned,1,{weight:0})),6);
        assert.equal(z(runtime(tuned,{type:'mix'})),12);
        assert.equal(tuned.values.get('v.order'),11);
    }
    const duplicate=manual(load(target,[custom()]),key);
    assert.equal(z(duplicate),6);
    assert.equal(duplicate.values.get('v.order'),1);
    const ctrl=game(load(target,[custom('after','controller','player.main')]));
    assert.equal(ctrl.controllers.size,1);
    assert.equal(ctrl.layers.length,2);
});

test('changing a paused mix or ordering preserves scripts, handler calls, effects and player clocks',()=>{
    const target=model({}, {functions:{'@player_update':'v.updates=(v.updates??0)+1;',
        '@player_ctrl_main':"v.calls=(v.calls??0)+1;ctrl.set_animation('idle',ctrl.loop);return ctrl.state_continue;"}});
    target.animations[other]=clip('v.reads=(v.reads??0)+1;return 10;',[],{soundEffects:[{time:0,effect:'ping'}]});
    const paused=pause(tick(game(load(target)),.38));
    const added=change(paused,[custom()]);
    assert.equal(added.layers[0].track,paused.layers[0].track);
    const moved=change(added,[custom('before')]);
    const solo=mix(moved,0,{solo:true});
    const restored=change(runtime(solo,{type:'mix'}),[]);
    assert.equal(z(added),16);
    assert.equal(z(moved),10);
    assert.equal(z(solo),6);
    assert.equal(z(restored),10);
    for(const s of [added,moved,solo,restored]){
        assert.equal(s.clock,paused.clock);
        assert.equal(s.session.playing,false);
        assert.equal(s.values.get('v.calls'),2);
        assert.equal(s.values.get('v.updates'),2);
        assert.equal(s.values.get('v.reads'),paused.values.get('v.reads'));
        assert.equal(s.values.get('v.order'),1);
        assert.deepEqual(s.feedback.sounds,[]);
    }
    assert.equal(tick(play(restored),.1).values.get('v.calls'),3);
});

test('locking an empty child suppresses just its automatic transitions and parent exits remain child first',()=>{
    const main='player.main',child=main+'.hat';
    const target=model({
        [main]:controller({start:state([],[edge('ysm-entry-hat')]),
            'ysm-entry-hat':state([],[edge('done','v.exit')],{onExit:['v.log=v.log*10+3;']}),
            done:state([other],[],{onEntry:['v.log=v.log*10+4;']})}),
        [child]:controller({start:state([key],[],{onExit:['v.log=1;']}),
            empty:state([],[edge('start')],{onEntry:['v.n=(v.n??0)+1;'],onExit:['v.log=v.log*10+2;']})}),
        'player.parallel_0':controller({start:state([other],[edge('end','v.exit')]),end:state([other])}),
    });
    const initial=pause(game(load(target)));
    const locked=force(initial,child,'lock','empty');
    assert.equal(leaf(locked.controllers.get(main)).state,'empty');
    assert.equal(locked.values.get('v.log'),1);
    assert.equal(locked.values.get('v.n'),1);
    assert.equal(locked.session.playing,false);
    assert.equal(tick(locked,1),locked);
    const advanced=tick(play(locked),.2);
    assert.equal(leaf(advanced.controllers.get(main)).state,'empty');
    assert.equal(advanced.values.get('v.n'),1);
    const auto=force(advanced,child,'auto');
    assert.equal(leaf(auto.controllers.get(main)).state,'start');
    assert.equal(auto.values.get('v.log'),12);
    const exited=runtime(advanced,{type:'edit',name:'v.exit',value:1});
    assert.equal(exited.controllers.get(main).state,'done');
    assert.equal(exited.controllers.get('player.parallel_0').state,'end');
    assert.equal(exited.values.get('v.log'),1234);
    assert.equal(force(exited,child,'lock','empty'),exited);
    assert.equal(force(initial,main,'once','missing'),initial);
});

test('forced transitions share entry curves and interrupted sources, with no re-entry on lock or unrelated edits',()=>{
    const main='player.main';
    const target=model({[main]:controller({start:state([other]),
        second:state([key],[edge('start','v.auto')],{blendTransition:1,onEntry:['v.enter=(v.enter??0)+1;']}),
        third:state([other],[],{blendTransition:.5})})});
    const s=game(load(target));
    const transition=force(s,main,'once','second');
    near(z(transition),10);
    const half=tick(transition,.5);
    near(z(half),8);
    assert.equal(half.values.get('v.enter'),1);
    const held=force(half,main,'lock','second');
    assert.equal(held.layers[0].track,half.layers[0].track);
    assert.equal(held.values.get('v.enter'),1);
    const interrupted=force(held,main,'once','third');
    near(z(interrupted),8);
    near(z(tick(interrupted,.25)),9);
    const active=runtime(held,{type:'edit',name:'v.auto',value:1});
    assert.equal(active.controllers.get(main).state,'second');
    assert.equal(tick(active,.6).values.get('v.order'),21);
    assert.equal(force(active,main,'auto').controllers.get(main).state,'start');
    assert.equal(runtime(transition,{type:'edit',name:'v.auto',value:1}).controllers.get(main).state,'start');
    const reset=runtime(active,{type:'resetDebug'});
    assert.equal(reset.debug,undefined);
    assert.equal(reset.controllers.get(main).state,'start');
    assert.equal(reset.values.has('v.enter'),false);
});

test('function-only controllers expose the actual commands and result, no synthetic cursor',()=>{
    const target=model({},{functions:{'not-main@player_ctrl_arbitrary':"ctrl.set_beginning_transition_length(.4);ctrl.set_animation('尾巴.alpha',ctrl.loop);return ctrl.state_continue;"}});
    const entry=custom('after','controller','player.arbitrary');
    assert(debugSources(target).includes(entry.name));
    const s=manual(load(target,[entry]));
    const code=s.coded.get(customSlot(entry));
    assert.equal(code.key,key);
    assert.equal(code.result,2);
    assert.equal(code.mode,'loop');
    assert.equal(code.blend,.4);
    assert.deepEqual(code.trace,['ctrl.set_beginning_transition_length(0.4)','ctrl.set_animation("尾巴.alpha", 10)']);
    assert.equal(s.controllers.size,0);
    assert.equal(s.layers[1].track.blend,.4);
});

test('only slot names and order are persisted per model and target, refresh flags missing entries and drops locks',()=>{
    const first=custom('before'),second=custom('after','controller',name);
    const saved=replaceCustom({},'a',[{...first,locks:{x:1},weight:4},second]);
    const both=replaceCustom(saved,'b',[second]);
    const parsed=preferences(JSON.parse(JSON.stringify({animationLayers:both})));
    assert.deepEqual(parsed.animationLayers.a,[first,second]);
    assert.deepEqual(parsed.animationLayers.b,[second]);
    assert.deepEqual(readCustom([null,{},first,first,{...first,side:'x'},second]),[first,second]);
    const target=model({[name]:controller({start:state([other]),pause:state([],[edge('start')])})});
    const initial=manual(load(target,[first,second]));
    const locked=force(initial,name,'lock','pause',customSlot(second));
    assert.equal(locked.controllers.get(customSlot(second)).state,'pause');
    const next=model();
    delete next.animations[key];
    const reloaded=runtime(locked,{type:'reload',target:next});
    assert.equal(reloaded.controllers.size,0);
    assert.equal(reloaded.debug.locks.size,0);
    assert.equal(reloaded.skipped.size,2);
    const back=runtime(reloaded,{type:'reload',target});
    assert.equal(back.controllers.get(customSlot(second)).state,'start');
    assert.deepEqual(back.layers.map(l=>l.key),[key,other,other]);
    assert.equal(runtime(back,{type:'target',target:next}).debug,undefined);
    assert.equal(Object.hasOwn(replaceCustom(saved,'a',[]),'a'),false);
});

test('trace only records actual reads in order, including undefined values and skipped conditions',()=>{
    const main='player.main';
    const target=model({[main]:controller({
        start:state([other],[edge('done','v.unknown'),edge('done','fn.test()'),edge('ignored','fn.test()')]),
        done:state([key]),ignored:state([])
    })},{functions:{test:'v.evals=(v.evals??0)+1;return q.health>0;'}});
    const idle=game(load(target));
    const watching=runtime(idle,{type:'trace',name:main});
    assert.equal(watching.pose,idle.pose);
    assert.equal(watching.values.get('v.evals'),undefined);
    const next=tick(watching,.1);
    assert.equal(next.values.get('v.evals'),1);
    assert.equal(next.controllers.get(main).state,'done');
    assert.equal(next.decision.state,'start');
    assert.equal(next.decision.tests.length,2);
    assert.equal(next.decision.tests[0].reads.get('v.unknown'),'未定义');
    assert.equal(next.decision.tests[1].reads.get('query.health'),'20');
    assert.equal(next.decision.tests[1].result,1);
    const plain=tick(idle,.1);
    assert.deepEqual(plain.pose,next.pose);
    assert.deepEqual(plain.variables,next.variables);
    assert.equal(plain.decision,undefined);
    assert.equal(runtime(next,{type:'trace'}).decision,undefined);
});

test('a solo action leaving its controller does not silence a new state, a removed child exits once',()=>{
    const target=model({[name]:controller({start:state([],[edge('ysm-entry-hat')]),
        'ysm-entry-hat':state([],[],{onExit:['v.log=v.log*10+2;']})}),
        [name+'.hat']:controller({start:state([key],[edge('done','v.stop')],{onExit:['v.log=1;']}),
            done:state([other],[],{onExit:['v.log=v.log*10+3;']})})});
    const s=manual(load(target,[custom('after','controller',name)]));
    const solo=mix(s,1,{solo:true});
    near(z(solo),6);
    const shifted=runtime(solo,{type:'edit',name:'v.stop',value:1});
    near(z(shifted),10);
    const removed=change(shifted,[]);
    assert.equal(removed.values.get('v.log'),132);
    assert.equal(change(removed,[]).values.get('v.log'),132);
    assert.equal(removed.controllers.size,0);
});

test('scrubbing after a mid-clip addition starts the revised queue at zero without repeating markers',()=>{
    const target=model();
    target.animations[key].timeline.push({time:.4,programs:['v.marker=(v.marker??0)+1;']});
    const s=pause(tick(play(manual(load(target))),.25));
    const added=change(s,[custom()]);
    assert.equal(added.session.age,.25);
    assert.equal(added.layers[1].track.entered,.25);
    const seek=time=>runtime(added,{type:'seek',time});
    assert.equal(seek(.5).values.get('v.marker'),1);
    assert.equal(seek(.3).values.has('v.marker'),false);
    assert.equal(seek(.5).layers[1].track.entered,0);
    assert.equal(runtime(seek(.5),{type:'seek',time:.5}).values.get('v.marker'),1);
    const removed=change(seek(.5),[]);
    assert.equal(runtime(removed,{type:'seek',time:.5}).values.has('v.marker'),false);
});
