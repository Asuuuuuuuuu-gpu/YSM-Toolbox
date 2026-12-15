import test from 'node:test';
import assert from 'node:assert/strict';
import {zipSync,strToU8} from 'fflate';
import {evaluateNumber,inspectExpression} from '../src/expression.ts';
import {instructionSymbols,runInstructions} from '../src/timeline.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {readFiles,openFile} from '../src/raw.ts';
import {CatalogPreview} from '../src/catalog.ts';
import {perlinNoise} from '../src/perlin.ts';

const env=(functions={},entries=[])=>Object.assign(new Map(entries),{host:{functions}});
const frame=(...pre)=>[{time:0,pre,post:[],smooth:false}];
const clip=(extras={})=>({duration:2,loop:true,bones:{},...extras});
const load=(functions,animations={'main/idle':clip()},controllers={})=>
    runtime(initialRuntime,{type:'target',target:{id:'player',animations,controllers,functions}});
const start=(loaded,scene='idle')=>runtime(loaded,{type:'simulate',scene,available:true});
const tick=(s,delta)=>runtime(s,{type:'tick',delta,duration:s.duration});
const edit=(s,name,value)=>runtime(s,{type:'edit',name,value});

test('nested blocks, early exits and short-circuiting skip every unselected side effect',()=>{
    const programs=[
        "v.a=v.b=3;false && (v.bad=1);true || (v.bad=2);0 ?? (v.bad=3);"+
        "v.a?{t.x=4;t.x==4?{v.c=t.x;return v.c;}: {v.bad=4;};v.bad=5;};v.bad=6;",
        "v.missing?{v.bad=7;}; true?(v.d=1);v.e=null??0??(v.bad=9);",
        "v.s='x; // {y}'; // v.bad=10;\nv.f=v.s=='x; // {y}';v.g=(''??'x')=='x';"
    ];
    const variables=new Map();
    runInstructions(programs,0,variables,env());
    assert.deepEqual(Object.fromEntries(variables),{'v.a':3,'v.b':3,'v.c':4,'v.d':1,'v.e':0,
        'v.s':'x; // {y}','v.f':1,'v.g':0});
    assert.equal(instructionSymbols(programs).unsupported,0);
    assert.equal(evaluateNumber("t.x=2;return t.x?{t.x=t.x*4;return t.x;}:0;",0,env()),8);
    assert.equal(evaluateNumber('0?1:0?2:3',0,env()),3);
    assert.equal(evaluateNumber('0?1',0,env()),undefined);
    assert.equal(evaluateNumber('v.size',0,env()),undefined);
});

test('loop evaluates count once, rounds, caps at 1024 and scopes break and continue',()=>{
    const variables=new Map();
    runInstructions(["t.n=3.5;loop(t.n,{t.n=1;v.n=v.n+1;loop(5,{v.inside=v.inside+1;break;});"+
        "v.n==2?{continue;};v.sum=v.sum+v.n;});loop(100000,{v.cap=v.cap+1;});loop(-1,{v.bad=1;});",
        "true?{","v.multi=1;","loop(3,{","v.multi=v.multi+1;","});","};"],0,variables,env());
    assert.deepEqual(Object.fromEntries(variables),{'v.n':4,'v.inside':4,'v.sum':8,'v.cap':1024,'v.multi':4});
});

test('fn calls share persistent variables and overrides but own args and local variables',()=>{
    const functions={
        'Score@player_update':"t.n=1;for_each(t.i,args,{t.i<0?{continue;};t.n=t.n+fn.double(t.i);});return t.n;",
        double:"t.n=100;roaming.calls=roaming.calls+1;return t.args[0]*2;",
        hello:"return 'Hello';",
        select:"return args[0]=='Hello'?args[1]:args[2];"
    };
    const variables=new Map(),programs=["t.n=7;v.result=fn.SCORE(1,-1,3);v.local=t.n;"+
        "v.pick=fn.select(fn.hello,v.result,t.n);v.skip=fn.missing((v.wrong=1))??42;"];
    runInstructions(programs,0,variables,env(functions),new Map([['v.result',0]]));
    assert.deepEqual(Object.fromEntries(variables),{'roaming.calls':2,'v.result':9,'v.local':7,'v.pick':0,'v.skip':42});
    assert.deepEqual(inspectExpression('fn.score(1)',functions),{names:['roaming.calls'],supported:true});
    assert.equal(instructionSymbols(programs,functions).unsupported,1);
    assert.equal(evaluateNumber("fn.select(fn.hello(),2)",0,env(functions)),2);
    assert.equal(evaluateNumber("fn.select('hello',2)",0,env(functions)),undefined);
    assert.equal(evaluateNumber("fn.select('hello',2,5)",0,env({select:'return 77;'})),77);
});

test('a rejected 33rd call skips arguments and ends only the current program',()=>{
    const functions={recur:"v.n=v.n+1;return fn.recur((v.arg=v.arg+1));"};
    const variables=new Map();
    runInstructions(["fn.recur();v.after=1;","v.done=1;"],0,variables,env(functions));
    assert.deepEqual(Object.fromEntries(variables),{'v.n':32,'v.arg':31,'v.done':1});
    assert.equal(inspectExpression('fn.recur()',functions).supported,true);
    assert.equal(evaluateNumber('loop(1024,{loop(1024,{t.i=t.i+1;});});return 1;',0,env()),undefined);
    assert.equal(evaluateNumber('('.repeat(300)+'1'+')'.repeat(300),0,env()),undefined);
    assert.equal(evaluateNumber("v.missing.constructor('return 1')",0,env()),undefined);
});

test('folder / ZIP find configurable, recursive .molang files in upstream handler order',async()=>{
    const entries={
        'fox/ysm.json':JSON.stringify({files:{player:{},function_path:'./custom/'}}),
        'fox/custom/a/event@player_ctrl_main.molang':'return 3;',
        'fox/custom/b@player_ctrl_main.molang':'return 5;',
        'fox/custom/Scale.MOLANG':'\uFEFFreturn args[0]*2;',
        'fox/functions/other.molang':'return 0;'
    };
    const folder=await readFiles(new Map(Object.entries(entries).map(([name,text])=>[name,new File([text],name)])));
    const zip=await openFile(new File([zipSync(Object.fromEntries(Object.entries(entries).map(([name,text])=>
        [name,strToU8(text)])))],'fox.zip'));
    assert.deepEqual(zip.targets,folder.targets);
    const files=folder.targets[0].functions;
    assert.deepEqual(Object.keys(files),['Scale','b@player_ctrl_main','a/event@player_ctrl_main']);
    assert.equal(evaluateNumber('fn.scale(3)',0,env(files)),6);
});

test('init and update precede controller dispatch, timeline and pose; snapshots stay isolated',()=>{
    const functions={
        '@player_init':"v.init=v.init+1;v.offset=fn.double(3);",
        'tick@player_update':"args[0]?{v.ticks=v.ticks+1;};",
        double:"return args[0]*2;",
        sample:"v.frames=v.frames+1;return v.offset+args[0];",
        predicate:"v.check=v.ticks;return v.ready;"
    };
    const clipA=clip({bones:{head:{position:frame('fn.sample(v.ticks)',0,0)}},
        timeline:[{time:0,programs:["v.ready=fn.double(v.ticks);"]}]});
    const main={initialState:'a',states:{
        a:{animations:[{name:'idle'}],transitions:[{target:'b',condition:'fn.predicate()'}],
            onEntry:["v.start=v.offset+v.ticks;"],onExit:['v.exit=fn.double(v.check);']},
        b:{animations:[{name:'walk'}],transitions:[],onEntry:[],onExit:[]}
    }};
    const loaded=load(functions,{'main/idle':clipA,'main/walk':clip()},{'player.main':main});
    const first=start(loaded);
    assert.equal(first.variables.get('v.start'),7);
    assert.equal(first.variables.get('v.ready'),2);
    assert.equal(first.variables.get('v.frames'),1);
    assert.equal(first.pose.bones.get('head').position[0],7);
    const second=tick(first,.05);
    assert.equal(second.variables.get('v.exit'),4);
    assert.equal(second.variables.get('v.init'),1);
    assert.equal(second.variables.get('v.ticks'),2);
    assert.equal(first.variables.get('v.ticks'),1);
    const seek=runtime(second,{type:'seek',time:.3});
    assert.equal(seek.variables.get('v.ticks'),2);
    assert.equal(seek.variables.get('v.init'),1);
    assert.equal(start(loaded).variables.get('v.init'),1);
    const manual=runtime(loaded,{type:'manual',action:'main/idle',clip:clipA});
    assert.equal(manual.variables.has('v.init'),false);
    assert.equal(manual.variables.get('v.ready'),0);
});

test('coded handlers use the first listener; commands inherit scope, previous time and explicit loop mode',()=>{
    const functions={
        'back@player_ctrl_main':"v.previous=q.anim_time;ctrl.walk&&ysm.input_vertical<0?{fn.select('walkBack');"+
          "return ctrl.state_continue;};ctrl.set_beginning_transition_length(.05);return ctrl.state_bypass;",
        'ignored@player_ctrl_main':'return ctrl.state_stop;',
        select:"ctrl.set_animation(args[0],ctrl.loop);ctrl.set_beginning_transition_length(.2);"
    };
    const walk=start(load(functions,{'main/walk':clip({timeline:[{time:0,programs:["fn.select('walkBack');"]}]}),
        'extra/walkBack':clip({loop:false})}),'walk');
    assert.equal(walk.layers[0].track.blend,.05);
    const forward=tick(walk,.3);
    assert.equal(forward.layers[0].key,'main/walk');
    const back=edit(forward,'ysm.input_vertical',-1);
    assert.equal(back.session.action,'extra/walkBack');
    assert.equal(back.layers[0].track.mode,'loop');
    assert.equal(back.layers[0].track.blend,.2);
    assert.equal(back.variables.get('v.previous'),.25);
    const resume=edit(back,'ysm.input_vertical',null);
    assert.equal(resume.session.action,'main/walk');
    assert.equal(resume.layers[0].track.blend,.05);
});

test('catalog players with a shared library do not share variables or init events',()=>{
    const target={id:'player',animations:{'main/gui':clip()},functions:{
        '@player_init':'v.a=v.a+10;', '@player_update':'v.a=v.a+args[0];'}};
    const player=()=>new CatalogPreview(target,{base:'main/gui',hover:'',fade:'',focus:''});
    const a=player(),b=player();
    assert.equal(a.sample(0,false,false).values.get('v.a'),11);
    assert.equal(a.sample(.05,false,false).values.get('v.a'),12);
    assert.equal(b.sample(.05,false,false).values.get('v.a'),11);
});

test('STBPerlin seed, negative lattice, dimensions and homewool string projection match LWJGL 3.3.1',()=>{
    const samples=[
        [1,0,0,0.2,0.04633599892258644],
        [123,0,0,0.2,0.1884160041809082],
        [42,0.45,0,0,0.04312688112258911],
        [691,-6.904934,-1.3138268,-0.65846634,0.2275637984275818],
        [838,7.8132477,0.710022,4.6949368,0.2310590147972107],
        [746,9.663933,0.10103512,3.0281734,0.15143325924873352],
        [-291,16.64265,0.6844332,3.866208,-0.12542986869812012],
        [630,-4.90129,-0.52143,1.6449022,-0.19428260624408722]
    ];
    for(const [seed,x,y,z,expected] of samples){
        assert.equal(perlinNoise(seed,x,y,z),expected);
        assert.equal(evaluateNumber('ysm.perlin_noise('+[seed,x,y,z]+')',0,env()),expected);
    }
    assert.equal(evaluateNumber("ysm.perlin_noise('123',0,0,q.life_time/5 + 0.2)*-25",0,env()),samples[0][4]*-25);
    assert.equal(evaluateNumber('ysm.perlin_noise(42,.45)',0,env()),samples[2][4]);
    assert.equal(perlinNoise(42,0,0,0),0);
    assert.equal(perlinNoise(42,.25,.5),perlinNoise(298,256.25,.5,0));
});

test('flat record fields publish a snapshot and unknown calls in dead branches remain inert',()=>{
    const funcs={change:"v.point.x=100;return 4;",read:"v.visits=v.visits+1;return v.visits;"};
    const values=env(funcs),variables=new Map();
    runInstructions(["v.point.x=2;v.point.y=fn.change();v.sum=v.point.x+v.point.y;"+
        "v.valid=1?42:ysm.unknown((v.bad=1));v.bad=ysm.unknown(2);v.ok=1;"],0,variables,values);
    assert.equal(variables.get('v.sum'),6);
    assert.equal(variables.get('v.valid'),42);
    assert(!variables.has('v.bad'));
    const snapshot=variables.get('v.point');
    runInstructions(["v.point.y=null;v.x=v.point.x;"],0,variables,values);
    assert.equal(snapshot.get('y'),4);
    assert.equal(variables.get('v.point').has('y'),false);
    assert.equal(variables.get('v.x'),2);
    assert.equal(evaluateNumber('fn.read()+fn.read()',0,values),3);
    assert.equal(values.size,0);
    assert.equal(evaluateNumber('fn.read()+fn.read()',0,values),3);
    runInstructions(['v.bad="; v.injected=1;";v.tail=2;'],0,variables,values);
    assert.equal(variables.get('v.tail'),2);
    assert(!variables.has('v.injected'));
});

test('coded one-shot waits for reload, pause advances its timeline, stop releases its pose',()=>{
    const functions={'@player_ctrl_main':"v.stop?{return ctrl.state_stop;};v.reload?{ctrl.indicate_reload;};"+
        "ctrl.set_animation('wave',ctrl.play_once);ctrl.set_beginning_transition_length(0);"+
        "return v.pause?ctrl.state_pause:ctrl.state_continue;"};
    const wave=clip({duration:.2,timeline:[
        {time:0,programs:['v.starts=v.starts+1;']},{time:.05,programs:['v.middle=1;']}]});
    const playing=start(load(functions,{'main/wave':wave}));
    const paused=tick(edit(playing,'v.pause',1),.075);
    assert.equal(paused.layers[0].applied,false);
    assert.equal(paused.variables.get('v.middle'),1);
    const finished=tick(tick(edit(paused,'v.pause',null),.15),.2);
    assert.equal(finished.variables.get('v.starts'),1);
    const restarted=edit(finished,'v.reload',1);
    assert.equal(restarted.variables.get('v.starts'),2);
    const stop=edit(restarted,'v.stop',1);
    assert.equal(stop.layers[0].endingAt,stop.clock);
    assert.equal(tick(stop,.2).layers.length,0);
});

test('instruction segment boundaries terminate statements inside a multi-string block',()=>{
    const variables=new Map();
    runInstructions(['true ? {','t.i=2 // }','v.x=t.i','v.y=3','};','v.z=4'],0,variables,env());
    assert.deepEqual(Object.fromEntries(variables),{'v.x':2,'v.y':3,'v.z':4});
});
