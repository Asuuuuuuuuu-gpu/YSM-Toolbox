import test from 'node:test';
import assert from 'node:assert/strict';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {jumpAt} from '../src/travel.ts';

const target={id:'player',animations:Object.fromEntries(['idle','walk','run','sneak','sneaking','jump','fly','elytra_fly','swim','swim_stand','climb','climbing'].map(k=>['main/'+k,{duration:1,loop:true,bones:{}}]))};
const sim=(state,scene)=>runtime(state,{type:'simulate',scene,available:true});
const start=()=>sim(runtime(initialRuntime,{type:'target',target}),'idle');
const tick=(state,delta)=>runtime(state,{type:'tick',delta,duration:state.duration});
const control=(state,patch)=>runtime(state,{type:'control',...patch});
const keys=(state,...keys)=>control(state,{keys});
const stick=(state,right=0,forward=0)=>control(state,{stick:[right,forward]});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-6,a+' != '+b);

function jumpModel(){
    const jump={duration:.75,loop:true,bones:{leg:{
        rotation:[{time:0,pre:[90,0,0],post:[],smooth:false}],
        position:[{time:0,pre:['q.anim_time',0,0],post:[],smooth:false}]}},
        soundEffects:[{time:.55,effect:'descent'},{time:.75,effect:'done'}],
        timeline:[{time:0,programs:['v.started=(v.started??0)+1;']},{time:.75,programs:['v.done=(v.done??0)+1;']}]};
    const model={...target,animations:{...target.animations,'main/jump':jump}};
    return tick(sim(runtime(initialRuntime,{type:'target',target:model}),'idle'),.8);
}

test('contact releases the jump pose immediately, without advancing or repeating its final events',()=>{
    for(const fps of [5,24,30,60,120,144]){
        let s=keys(jumpModel(),'Space');
        const sound=[];
        let last=0,onGround=false;
        for(let i=1;i<=fps;i++){
            s=tick(s,1/fps);
            for(const effect of s.feedback.sounds)sound.push([effect.name,i]);
            assert.equal(s.values.get('v.done'),i>=Math.ceil(fps*.75)?1:undefined);
            const angle=s.pose.bones.get('leg')?.rotation[0]??0;
            if(s.values.get('query.is_on_ground')){
                onGround=true;
                assert.equal(s.session.action,'main/idle');
                assert.equal(s.values.get('ctrl.jump'),0);
                close(s.travel.offset[1],0);
                close(angle,0);
            }else{
                assert.equal(s.session.action,'main/jump');
                close(s.session.time,i/fps);
                assert.ok(s.session.time>last);
                last=s.session.time;
                if(last>=.1 && last<=.45)close(angle,90);
                if(last>.47)assert.ok(angle>0 && angle<90);
            }
        }
        assert.deepEqual(sound.map(([name])=>name),['descent','done']);
        assert.ok(sound[0][1]/fps>=.55 && sound[0][1]/fps<=.55+1/fps);
        assert.equal(sound[1][1],Math.ceil(.75*fps));
        assert.equal(onGround,true);
        assert.equal(s.values.get('v.started'),1);
        assert.equal(s.values.get('v.done'),1,'end event at '+fps+' FPS, last sample '+last);
        assert.equal(s.session.action,'main/idle');
    }
});

test('jump height follows timeline seek, pause and replay without changing the game distance',()=>{
    let s=tick(keys(jumpModel(),'Space','KeyW'),.3);
    const peak=s.travel.offset[1],distance=s.distance;
    assert.ok(peak>.15 && peak<.2);
    close(s.pose.bones.get('leg').position[0],.3);
    s=runtime(s,{type:'seek',time:.68});
    assert.equal(s.session.action,'main/walk');
    assert.equal(s.pose.bones.has('leg'),false);
    assert.deepEqual(s.feedback.sounds,[]);
    close(s.travel.offset[1],0);
    close(s.position[1],0);
    assert.equal(tick(s,.3),s);
    s=runtime(s,{type:'seek',time:.3});
    close(s.travel.offset[1],peak);
    close(s.distance,distance);
    s=tick(runtime(s,{type:'toggle',duration:s.duration}),.16);
    close(s.session.time,.46);
    assert.ok(s.travel.offset[1]<peak && s.travel.offset[1]>0);
    s=tick(s,.16);
    assert.equal(s.session.scene,'walk');
    close(s.travel.offset[1],0);
});

test('a new jump interrupts the landing, a long clip does not block walking and a midair flight change eases down',()=>{
    const first=keys(jumpModel(),'Space','KeyW');
    const landed=tick(keys(first,'KeyW'),.62);
    assert.equal(landed.session.action,'main/walk');
    const next=keys(landed,'KeyW','Space');
    close(next.session.time,0);
    assert.equal(next.values.get('v.started'),2);
    const high=tick(next,.3);
    assert.equal(high.values.get('v.done'),undefined);
    assert.deepEqual(high.feedback.sounds,[]);
    const fly=control(high,{medium:'air'});
    assert.equal(fly.session.action,'main/fly');
    close(fly.travel.offset[1],high.travel.offset[1]);
    close(tick(keys(fly),1.5).travel.offset[1],.09);
    const long=tick(keys(start(),'Space','KeyW'),.6);
    assert.equal(long.session.action,'main/walk');
});

test('boosts and slow falling use the actual descent and manual playback keeps the authored pose',()=>{
    const src=jumpModel();
    for(const effects of ['jump_boost=2','slow_falling=1','jump_boost=1,slow_falling=1']){
        let s=keys(runtime(src,{type:'world',world:{effects}}),'Space','KeyW');
        let prior=0;
        for(let i=0;i<360;i++){
            s=tick(s,1/120);
            if(!s.driver.jumped)break;
            prior=s.pose.bones.get('leg').rotation[0];
            if(s.session.time>.12 && s.velocity[1]>0)close(prior,90);
        }
        assert.ok(prior>0 && prior<3);
        assert.equal(s.session.action,'main/walk');
        assert.equal(s.pose.bones.has('leg'),false);
    }
    const action='main/jump';
    const manual=runtime(src,{type:'manual',action,clip:src.target.animations[action]});
    close(runtime(manual,{type:'seek',time:.68}).pose.bones.get('leg').rotation[0],90);
});

test('model-defined jump transitions still own their time and can exit on contact',()=>{
    const make=(name,condition,target,blendTransition)=>({
        animations:[{name}],transitions:[{condition,target}],onEntry:[],onExit:[],blendTransition,
    });
    const model={...jumpModel().target,controllers:{'player.main':{initialState:'standing',states:{
        standing:make('idle','ctrl.jump','rising',0),rising:make('jump','q.is_on_ground','standing',.15),
    }}}};
    const base=sim(runtime(initialRuntime,{type:'target',target:model}),'idle');
    const jumping=tick(keys(base,'Space'),.2);
    close(jumping.session.time,.05);
    assert.equal(tick(jumping,.4).session.action,'main/idle');
});

test('the visual spring is bounded, directional, frame independent and separate from world travel',()=>{
    const base=start();
    const offset=s=>s.travel.offset;
    const walking=tick(keys(base,'KeyW'),2);
    const running=tick(control(keys(base,'KeyW'),{sprint:true}),2);
    const flying=tick(control(keys(base,'KeyW'),{medium:'air'}),2);
    assert.ok(offset(flying)[2]<offset(running)[2] && offset(running)[2]<offset(walking)[2] && offset(walking)[2]<0);
    close(offset(flying)[2],offset(tick(flying,120))[2]);
    close(offset(tick(keys(base,'KeyS'),2))[2],-offset(walking)[2]);
    close(offset(tick(keys(base,'KeyD'),2))[0],-offset(walking)[2]);
    close(offset(tick(keys(base,'KeyA'),2))[0],offset(walking)[2]);
    close(Math.hypot(...offset(tick(keys(base,'KeyA','KeyW'),2))),Math.hypot(...offset(walking)));
    const rotated=tick(keys(runtime(base,{type:'edit',name:'query.body_y_rotation',value:90}),'KeyW'),2);
    close(offset(rotated)[2],offset(walking)[2]);
    close(rotated.position[0],-8.6);
    for(const fps of [30,60,120]){
        let s=keys(base,'KeyW');
        for(let i=0;i<fps/5;i++)s=tick(s,1/fps);
        close(offset(s)[2],offset(tick(keys(base,'KeyW'),.2))[2]);
        const reverse=tick(keys(s,'KeyS'),.04);
        assert.ok(offset(reverse)[2]<0);
        assert.ok(offset(tick(reverse,.25))[2]>0);
    }
    const returning=tick(keys(walking),.08);
    assert.ok(offset(returning)[2]<0 && offset(returning)[2]>offset(walking)[2]);
    close(returning.position[2],walking.position[2]);
    close(returning.values.get('query.position_delta(2)'),0);
    close(returning.velocity[2],0);
    assert.deepEqual(offset(tick(returning,1)),[0,0,0]);
    assert.deepEqual(offset(runtime(walking,{type:'physics'})),[0,0,0]);
    assert.deepEqual(offset(runtime(walking,{type:'reset'})),[0,0,0]);
});

test('presets, vertical controls and boosted jumps stay inside the stage',()=>{
    const base=start();
    const walk=tick(sim(base,'walk'),1);
    const run=tick(sim(base,'run'),1);
    assert.ok(run.travel.offset[2]<walk.travel.offset[2]);
    const swim=control(base,{medium:'water'});
    assert.ok(tick(keys(swim,'Space'),1).travel.offset[1]>0);
    assert.ok(tick(keys(swim,'ShiftLeft'),1).travel.offset[1]<0);
    const power=runtime(base,{type:'world',world:{effects:'jump_boost=25,slow_falling=1'}});
    const high=tick(sim(power,'jump'),1);
    assert.ok(high.position[1]>10 && high.travel.offset[1]<=.22);
    assert.equal(high.session.scene,'jump');
    assert.ok(tick(sim(base,'fly'),1).travel.offset[2]<run.travel.offset[2]);
});

test('keyboard WASD, strafe signs, yaw, diagonal length and sprint flag agree with world position',()=>{
    const w=tick(keys(start(),'KeyW'),.5);
    assert.equal(w.session.scene,'walk');
    close(w.position[2],2.15);
    const run=tick(keys(control(w,{sprint:true}),'KeyW','KeyA'),.5);
    close(Math.hypot(...run.velocity),5.6);
    close(run.values.get('ysm.input_horizontal'),-Math.SQRT1_2);
    close(run.values.get('query.position_delta(0)'),5.6*Math.SQRT1_2*.5);
    close(run.values.get('query.modified_distance_moved'),4.95);
    assert.equal(run.session.scene,'run');
    assert.equal(keys(run,'KeyS','ShiftLeft').session.scene,'sneak');
    assert.equal(keys(run,'ShiftRight').session.scene,'sneaking');
    assert.equal(keys(run,'KeyW','KeyS').session.scene,'idle');
    const stop=keys(run);
    assert.equal(stop.session.scene,'idle');
    close(Math.hypot(...stop.velocity),0);
    const turn=tick(keys(runtime(stop,{type:'edit',name:'query.body_y_rotation',value:90}),'KeyS'),.25);
    close(turn.velocity[0],5.6);
    close(turn.velocity[2],0);
    assert.equal(turn.values.get('ysm.input_vertical'),-1);
});
test('analog movement scales speed, world distance, Molang axes and the visual tether',()=>{
    const base=start();
    const half=tick(stick(base,.3,.4),1);
    assert.equal(half.session.scene,'walk');
    close(half.values.get('ysm.input_horizontal'),.3);
    close(half.values.get('ysm.input_vertical'),.4);
    close(half.values.get('query.ground_speed'),2.15);
    close(half.distance,2.15);
    close(half.position[0],-4.3*.3);
    close(half.position[2],4.3*.4);
    close(Math.hypot(...half.travel.offset),.095*.5);
    const rotated=tick(stick(runtime(base,{type:'edit',name:'query.body_y_rotation',value:90}),0,-.5),1);
    close(rotated.velocity[0],2.15);
    close(rotated.velocity[2],0);
    close(rotated.values.get('ysm.input_vertical'),-.5);
    for(const [right,forward,key] of [[1,0,'KeyD'],[-1,0,'KeyA'],[0,1,'KeyW'],[0,-1,'KeyS']]){
        assert.deepEqual(stick(base,right,forward).velocity,keys(base,key).velocity);
    }
});

test('stick and keys combine without overspeed and release independently during a jump',()=>{
    const base=start();
    const right=stick(base,1,0);
    const diagonal=keys(right,'KeyW');
    close(Math.hypot(...diagonal.velocity),4.3);
    close(diagonal.values.get('ysm.input_horizontal'),Math.SQRT1_2);
    close(diagonal.values.get('ysm.input_vertical'),Math.SQRT1_2);
    assert.equal(keys(right,'KeyA').session.scene,'idle');
    assert.deepEqual(keys(diagonal).velocity,right.velocity);
    const up=tick(keys(diagonal,'KeyW','Space'),.2);
    const released=stick(up);
    assert.equal(released.session.scene,'jump');
    assert.equal(released.driver.jumped,up.driver.jumped);
    close(released.velocity[0],0);
    close(released.velocity[2],4.3);
    const landing=tick(keys(released),1);
    assert.equal(landing.session.scene,'idle');
    close(landing.position[1],0);
    close(landing.distance,up.distance);
});

test('stick survives changes of medium, sprint, crouching and vertical input',()=>{
    const half=stick(start(),-.5,0);
    const run=control(half,{sprint:true});
    close(run.velocity[0],2.8);
    const sneak=keys(run,'ShiftLeft');
    assert.equal(sneak.session.scene,'sneak');
    close(sneak.velocity[0],.65);
    assert.equal(stick(sneak).session.scene,'sneaking');
    const fly=keys(control(half,{medium:'air'}),'Space');
    close(fly.velocity[0],2.5);
    close(fly.velocity[1],5);
    const swim=keys(control(fly,{medium:'water'}),'ShiftLeft');
    assert.equal(swim.session.scene,'swim');
    close(swim.velocity[0],1);
    close(swim.velocity[1],-2);
    assert.equal(stick(swim).session.scene,'swim_stand');
    const reset=control(swim,{reset:true});
    assert.equal(reset.driver.stick,undefined);
    assert.equal(reset.session.scene,'idle');
    close(Math.hypot(...reset.velocity),0);
});

test('stick clamps excessive input, ignores repeated positions and clears invalid vectors',()=>{
    const base=sim(start(),'run');
    assert.equal(stick(base),base);
    const full=stick(base,3,4);
    assert.equal(stick(full,3,4),full);
    close(full.values.get('ysm.input_horizontal'),.6);
    close(full.values.get('ysm.input_vertical'),.8);
    close(Math.hypot(...full.velocity),5.6);
    for(const axes of [[NaN,1],[.6,Infinity],[-Infinity,0],[Number.MAX_VALUE,Number.MAX_VALUE]]){
        const cleared=stick(full,...axes);
        assert.equal(cleared.driver.stick,undefined);
        close(Math.hypot(...cleared.velocity),0);
        assert.equal(stick(cleared),cleared);
    }
});

test('jump impulses at 30 / 60 / 120 fps rise, fall and return to walking with no altitude drift',()=>{
    close(jumpAt(.05).height,.42);
    for(const fps of [30,60,120]){
        let s=keys(start(),'KeyW','Space');
        close(s.velocity[1],8.4);
        assert.equal(s.session.scene,'jump');
        s=keys(s,'KeyW');
        let peak=0,fall=false;
        for(let i=0;i<fps;i++){
            s=tick(s,1/fps);
            peak=Math.max(peak,s.position[1]);
            if(s.velocity[1]<0)fall=true;
        }
        assert.ok(peak>1.23 && peak<1.26);
        assert.equal(fall,true);
        close(s.position[1],0);
        close(s.position[2],4.3);
        assert.equal(s.session.scene,'walk');
        assert.equal(s.values.get('query.is_on_ground'),1);
    }
});
test('F cycles creative flight, elytra and ground with distinct queries, velocity and no time window',()=>{
    const press=s=>control(s,{medium:'air'});
    const fly=tick(press(start()),2);
    assert.equal(fly.session.action,'main/fly');
    assert.equal(fly.values.get('ctrl.fly'),1);
    assert.equal(fly.values.get('query.is_gliding'),0);
    assert.equal(fly.values.get('ysm.has_elytra'),0);
    close(Math.hypot(...fly.velocity),0);
    const glide=tick(press(fly),1);
    assert.equal(glide.session.action,'main/elytra_fly');
    assert.equal(glide.driver.medium,'glide');
    assert.equal(glide.values.get('ctrl.fly'),0);
    assert.equal(glide.values.get('ctrl.elytra_fly'),1);
    assert.equal(glide.values.get('query.is_on_ground'),0);
    assert.equal(glide.values.get('query.is_jumping'),0);
    assert.equal(glide.values.get('query.is_gliding'),1);
    assert.equal(glide.values.get('ysm.has_elytra'),1);
    assert.equal(glide.values.host.equipment.items.chest.id,'minecraft:elytra');
    assert.equal(glide.equipment.items.chest,undefined);
    assert.ok(glide.travel.offset[1]>0);
    close(glide.velocity[1],-2);
    close(glide.velocity[2],12);
    close(keys(glide,'Space').velocity[1],3);
    close(keys(glide,'ShiftLeft').velocity[1],-7);
    const restored=runtime(glide,{type:'reload',target:{...target}});
    assert.equal(restored.session.scene,'elytra_fly');
    const landed=press(restored);
    assert.equal(landed.session.scene,'idle');
    assert.equal(landed.values.get('query.is_on_ground'),1);
    assert.equal(landed.values.get('query.is_gliding'),0);
    assert.equal(landed.values.get('ysm.has_elytra'),0);
    assert.deepEqual(tick(landed,2).travel.offset,[0,0,0]);
    assert.equal(press(sim(start(),'fly')).session.scene,'elytra_fly');
    assert.equal(press(sim(start(),'elytra_fly')).session.scene,'idle');
    assert.equal(control(glide,{medium:'ground'}).session.scene,'idle');
    assert.equal(press(control(glide,{medium:'water'})).session.scene,'fly');
    assert.equal(press(press(press(keys(start(),'KeyW')))).session.scene,'walk');
    assert.equal(press(press(press(start()))).driver.medium,'ground');
});

test('elytra simulation respects a custom chest slot and restores normal flight after switching',()=>{
    const s=start();
    for(const id of ['minecraft:iron_chestplate','minecraft:elytra','']){
        const gear={...s.equipment,items:{chest:{id,kind:'',tags:''}}};
        const initial=runtime(s,{type:'equipment',equipment:gear});
        const glide=sim(initial,'elytra_fly');
        assert.equal(glide.values.host.equipment.items.chest.id,id);
        assert.equal(glide.values.get('ysm.has_elytra'),+(id==='minecraft:elytra'));
        assert.equal(control(glide,{medium:'air'}).equipment,gear);
    }
});

test('water and crawl toggle back to ground without losing walking input',()=>{
    for(const [medium,scene] of [['water','swim'],['crawl','climb']]){
        const s=control(keys(start(),'KeyW'),{medium});
        assert.equal(s.session.scene,scene);
        assert.equal(s.values.get('ctrl.'+scene),1);
        const back=control(s,{medium});
        assert.equal(back.session.scene,'walk');
        assert.equal(back.driver.medium,'ground');
        assert.equal(back.values.get('ctrl.'+scene),0);
        assert.equal(control(sim(start(),scene),{medium}).session.scene,'idle');
    }
});

test('hover eases up and down without inventing vertical velocity, displacement or distance',()=>{
    for(const fps of [24,60,144]){
        let s=control(start(),{medium:'air'});
        close(s.travel.offset[1],0);
        for(let i=0;i<2*fps;i++){
            s=tick(s,1/fps);
            if(!i)assert(s.travel.offset[1]>0 && s.travel.offset[1]<.09);
            close(s.velocity[1],0);
            close(s.values.get('query.vertical_speed'),0);
            close(s.values.get('query.position_delta(1)'),0);
            close(s.position[1],0);
            close(s.distance,0);
        }
        close(s.travel.offset[1],.09);
        s=control(s,{medium:'ground'});
        close(s.travel.offset[1],.09);
        assert.equal(s.values.get('query.is_on_ground'),1);
        close(tick(s,1.5).travel.offset[1],0);
    }
});

test('crawl uses land controls, follows analog input, and yields to jump, sneak or sprint',()=>{
    const idle=control(control(start(),{sprint:true}),{medium:'crawl'});
    assert.equal(idle.driver.sprint,false);
    assert.equal(idle.session.scene,'climbing');
    assert.equal(idle.session.action,'main/climbing');
    assert.equal(idle.values.get('ctrl.climbing'),1);
    assert.equal(idle.values.get('query.is_on_ground'),1);
    assert.equal(idle.values.get('query.is_in_water'),0);
    const moving=stick(idle,0,.5);
    assert.equal(moving.session.action,'main/climb');
    assert.equal(moving.values.get('ctrl.climbing'),0);
    assert.equal(moving.values.get('ctrl.climb'),1);
    close(moving.velocity[2],.5);
    close(keys(idle,'KeyA').velocity[0],1);
    assert.equal(stick(moving).session.scene,'climbing');
    assert.equal(keys(idle,'Space').session.scene,'jump');
    assert.equal(keys(idle,'ShiftLeft').session.scene,'sneaking');
    assert.equal(control(moving,{sprint:true}).session.scene,'run');
});

test('flight and swim support simultaneous motion, brake, pause, presets and guard physics mode',()=>{
    const f=keys(control(start(),{medium:'air'}),'KeyD','Space');
    assert.equal(f.session.scene,'fly');
    close(f.velocity[0],-5);
    close(f.velocity[1],5);
    const s=tick(keys(control(f,{medium:'water'}),'KeyS','ShiftLeft'),.5);
    assert.equal(s.session.scene,'swim');
    close(s.position[1],-1);
    close(s.position[2],-1);
    assert.equal(keys(s).session.scene,'swim_stand');
    const paused=runtime(s,{type:'pause'});
    assert.equal(tick(paused,2),paused);
    assert.equal(control(s,{reset:true}).session.scene,'idle');
    assert.equal(sim(s,'run').session.scene,'run');
    const phys=runtime(f,{type:'physics'});
    assert.equal(keys(phys,'KeyW'),phys);
});
test('preset jumps land once and movement effects alter speed, jump height and fall time',()=>{
    const base=start();
    const power=runtime(base,{type:'world',world:{effects:'speed=2, jump_boost=1,slow_falling=1'}});
    close(sim(power,'run').velocity[2],5.6*1.4);
    close(tick(sim(power,'jump'),.05).position[1],.52);
    assert.equal(tick(sim(power,'jump'),.7).session.scene,'jump');
    const after=tick(sim(base,'jump'),.7);
    assert.equal(after.session.scene,'idle');
    close(after.position[1],0);
    assert.equal(tick(after,.35).values.get('ctrl.jump'),0);
});
