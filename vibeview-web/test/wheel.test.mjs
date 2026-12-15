import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {readWheel,wheelPage,writeForm,formVariable,readForm,snap,radioIndex,wheelSymbols} from '../src/wheel.ts';
import {wheelCells} from '../src/wheelLayout.ts';

test('one octagon, eight equal clockwise sectors, clear centre and separate radial edges',()=>{
    assert.equal(wheelCells.length,8);
    const angles=[];
    for(const [index,cell] of wheelCells.entries()){
        const toDisc=([x,y])=>[
            parseFloat(cell.left)+parseFloat(x)*parseFloat(cell.width)/100-50,
            parseFloat(cell.top)+parseFloat(y)*parseFloat(cell.height)/100-50,
        ];
        const [x,y]=toDisc([cell['--label-x'],cell['--label-y']]);
        const expected=(index+.5)*Math.PI/4;
        assert(Math.abs(x-Math.cos(expected)*Math.hypot(x,y))<.001);
        assert(Math.abs(y-Math.sin(expected)*Math.hypot(x,y))<.001);
        const points=cell.clipPath.slice(8,-1).split(', ').map(p=>toDisc(p.split(' ')));
        assert.equal(points.length,4);
        const radii=points.map(p=>Math.hypot(...p));
        assert(radii.slice(0,2).every(r=>r>48&&r<50));
        assert(radii.slice(2).every(r=>r>12.55&&r<16));
        const offsets=points.map(([u,v])=>Math.atan2(v*x-u*y,x*u+y*v));
        assert(offsets[0]<0&&offsets[1]>0&&offsets.every(a=>Math.abs(a)<Math.PI/8));
        assert(Math.abs(offsets[0]-offsets[3])<.0001&&Math.abs(offsets[1]-offsets[2])<.0001);
        angles.push(offsets[1]-offsets[0]);
    }
    assert(Math.max(...angles)-Math.min(...angles)<.0001);
});

const idle={duration:1,loop:true,bones:{}};
const target={id:'player',animations:{'main/idle':idle,'main/walk':idle,'extra/salute':{...idle,loop:false,duration:.45,timeline:[{time:0,programs:['v.count=(v.count??0)+1;']}]},'extra/dance':idle}};
const start=()=>runtime(runtime(initialRuntime,{type:'target',target}),{type:'simulate',scene:'walk',available:true});
const wheel=readWheel({extra_animation:{'#g':'group',dance:'#setup'},extra_animation_classify:[{id:'g',extra_animation:{salute:'致意','#return':'返回'}}],
    extra_animation_buttons:[{id:'setup',name:'配置',config_forms:[{type:'range',title:'缩放',value:'v.size',min:.2,max:4,step:.1},
    {type:'radio',value:'v.roaming.test',labels:{a:'v.roaming.test=0;',b:'r.test=1;v.size=1.4;'}}]}]});
test('wheel declaration order, nested #groups, #return, config lookup and eight-entry pagination',()=>{
    const root=wheelPage(wheel,[],0);
    assert.equal(root.items[0].folder.id,'g');
    assert.equal(root.items[1].name,'配置');
    assert.equal(wheelPage(wheel,['g'],0).items[1].back,true);
    assert.equal(readWheel({}).entries[7].key,'extra7');
    const nine={...wheel,entries:Array.from({length:9},(_,i)=>({key:String(i),text:''}))};
    assert.equal(wheelPage(nine,[],2).items[0].key,'8');
});
test('range leaves size undefined until touched, radio packages all writes and manual restoration returns to unset',()=>{
    const [range,radio]=wheel.buttons[0].forms;
    let s=start();
    assert.equal(readForm(range,s),undefined);
    assert.equal(formVariable(radio),'roaming.test');
    assert.equal(snap(range,.79),.8);
    s=runtime(s,{type:'config',program:range.write,value:.8});
    assert.equal(readForm(range,s),.8);
    s=runtime(s,{type:'config',program:radio.labels[1].action});
    assert.equal(readForm(range,s),1.4);
    assert.equal(s.values.get('roaming.test'),1);
    s=runtime(s,{type:'edit',name:'v.size',value:null});
    assert.equal(readForm(range,s),undefined);
    assert.equal(writeForm(s,'v.test=1; eval(42)'),s);
});
test('cap coexists with walk, reselect reloads, one shot retires and a loop can be stopped',()=>{
    const play=(s,key)=>runtime(s,{type:'extra',key});
    const tick=(s,delta)=>runtime(s,{type:'tick',delta,duration:1});
    let s=play(start(),'salute');
    assert.equal(s.session.action,'main/walk');
    assert.equal(s.variables.get('v.count'),1);
    s=play(tick(s,.1),'salute');
    assert.equal(s.variables.get('v.count'),2);
    assert.equal(s.values.get('ctrl.playing_extra_animation'),1);
    s=tick(s,.6);
    assert.equal(s.values.get('ctrl.playing_extra_animation'),0);
    assert.equal(s.game.extra,undefined);
    s=tick(play(s,'dance'),1.5);
    assert.equal(s.game.extra.key,'extra/dance');
    assert.equal(play(s,undefined).game.extra,undefined);
});
test('literal size presets show the actual selection and do not initialize undefined variables',()=>{
    const wheel=readWheel({extra_animation_buttons:[{id:'size',config_forms:[{type:'radio',value:'v.roaming.Size',
        labels:{small:'r.size=.8;v.head=1.2;',medium:'r.size=1;v.head=1;',large:'r.size=1.4;v.head=.8;'}}]}]});
    const form=wheel.buttons[0].forms[0];
    assert.deepEqual(wheelSymbols(wheel),['roaming.size','v.head']);
    assert.equal(radioIndex(form,undefined),-1);
    assert.equal(radioIndex(form,1.39999998),2);
    assert.equal(radioIndex(form,1.5),-1);
    assert.equal(radioIndex({...form,labels:[{action:'v.x=0;'},{action:'v.x=1;'}]},1),1);
});
test('saving or clearing a preset cannot overwrite automatic inputs or initialize unknown names',()=>{
    let s=runtime(start(),{type:'edit',name:'query.health',value:7});
    s=runtime(s,{type:'preset',values:{'v.size':0,'roaming.test':2,'query.health':12,'v.invalid':NaN,'t.value':9}});
    assert.equal(s.values.get('v.size'),0);
    assert.equal(s.values.get('roaming.test'),2);
    assert.equal(s.overrides.size,3);
    s=runtime(s,{type:'preset',values:{}});
    assert.equal(s.values.has('v.size'),false);
    assert.deepEqual([...s.overrides],[['query.health',7]]);
});
