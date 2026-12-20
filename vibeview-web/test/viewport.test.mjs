import {test} from 'node:test';
import assert from 'node:assert/strict';
import {MOUSE,PerspectiveCamera,Quaternion,Vector3} from 'three';
import {axisPoints,axisPosition,mouseActions} from '../src/cameraAxes.ts';
import {advanceLook,centerLook,isHead,pointerAngles} from '../src/look.ts';
import {initialRuntime,runtime} from '../src/runtime.ts';
import {SpeedLines} from '../src/speedLines.ts';

const player={id:'player',animations:{}};
const start=(target=player,physics=false)=>runtime(runtime(initialRuntime,{type:'target',target}),
    physics?{type:'physics'}:{type:'simulate',scene:'idle',available:true});
const follow=(s,enabled=true)=>runtime(s,{type:'follow',enabled});
const tick=(s,look,delta=.05)=>runtime(s,{type:s.motion?'motion':'tick',delta,duration:0,look});
const edit=(s,name,value)=>runtime(s,{type:'edit',name,value});
const close=(a,b)=>assert.ok(Math.abs(a-b)<1e-8,`${a} ≠ ${b}`);

test('head locators and screen coordinates match the mod and keep both limits at high zoom',()=>{
    assert.deepEqual(['Head','head','MHead','Head2','Head_1','Head42','Head1b','Head３'].filter(isHead),
        ['Head','Head2','Head42','Head３']);
    assert.deepEqual(pointerAngles(.2,.1,.2,.1),{yaw:0,pitch:0});
    assert.deepEqual(pointerAngles(1,1,.99,.99),{yaw:85,pitch:50});
    assert.deepEqual(pointerAngles(1,-1,0,0,true),{yaw:-85,pitch:-50});
    assert.deepEqual(pointerAngles(NaN,NaN),{yaw:0,pitch:0});
    const target={yaw:400,pitch:-900};
    const a=advanceLook(advanceLook(centerLook,target,.06),target,.04);
    const b=advanceLook(centerLook,target,.1);
    close(a.yaw,b.yaw);close(a.pitch,b.pitch);
    assert(a.yaw>0 && a.yaw<85 && a.pitch<0 && a.pitch>-50 && a.speed<0);
});

test('look feeds the same game and physics frame, without body yaw or translation',()=>{
    const target={...player,animations:{'main/idle':{loop:true,duration:2,bones:{Arm:{
        rotation:[{time:0,pre:['q.head_x_rotation','ysm.head_pitch','q.eye_target_y_rotation'],post:[],smooth:false}],
    }}}}};
    for(const physics of [true,false]){
        const s0=start(target,physics);
        const aim=pointerAngles(.77,.8);
        const idle=tick(s0,aim);
        assert.equal(idle.values.get('ysm.head_yaw'),0);
        const aimed=tick(follow(edit(idle,'query.body_y_rotation',32)),aim);
        const {yaw,pitch,speed}=aimed.look;
        const q=name=>aimed.values.get('query.'+name);
        assert(yaw>0 && pitch>0);
        assert.equal(q('head_x_rotation'),yaw);
        assert.equal(q('head_y_rotation'),pitch);
        assert.equal(aimed.values.get('ysm.head_pitch'),pitch);
        assert.equal(aimed.values.get('ysm.head_yaw'),yaw);
        assert.equal(q('body_x_rotation'),-pitch);
        assert.equal(q('body_y_rotation'),32);
        assert.equal(q('eye_target_x_rotation'),-pitch);
        assert.equal(q('eye_target_y_rotation'),32-yaw);
        assert.equal(q('yaw_speed'),speed);
        assert.deepEqual(aimed.position,[0,0,0]);
        assert.deepEqual(aimed.velocity,[0,0,0]);
        const rot=aimed.pose.bones.get('Arm').rotation;
        close(rot[0],yaw);close(rot[1],pitch);close(rot[2],32-yaw);
        let released=follow(aimed,false);
        for(let i=0;i<20;i++)released=tick(released,aim);
        assert.equal(released.look,centerLook);
        assert.equal(released.values.get('query.yaw_speed'),0);
    }
});

test('manual overrides win over tracking, refresh resets the pointer, pause never latches a direction',()=>{
    const aim={yaw:60,pitch:30};
    const enabled=follow(start());
    assert(enabled.session.playing,'static players still receive pointer input');
    const a=tick(edit(edit(enabled,'query.head_x_rotation',-20),'ysm.head_pitch',-10),aim);
    assert.equal(a.values.get('ysm.head_yaw'),-20);
    assert.equal(a.values.get('query.head_y_rotation'),-10);
    assert.equal(a.values.get('query.yaw_speed'),0);
    const b=edit(edit(a,'query.head_x_rotation',null),'ysm.head_pitch',null);
    assert(b.values.get('query.head_x_rotation')>0 && b.values.get('ysm.head_pitch')>0);
    const reload=runtime(b,{type:'reload',target:{...player}});
    assert(reload.follow);
    assert.equal(reload.look,centerLook);
    const paused=runtime(b,{type:'pause'});
    assert.equal(tick(paused,aim),paused);
    const off=follow(paused,false);
    assert.equal(off.values.get('ysm.head_yaw'),0);
    assert(!off.session.playing);
    const vehicle=start({...player,id:'boat',kind:'vehicle'});
    assert.equal(follow(vehicle),vehicle);
});

test('orbit and pan remain on the same buttons while holding movement modifiers',()=>{
    for(let bits=0;bits<8;bits++){
        const {LEFT,RIGHT,MIDDLE}=mouseActions({shiftKey:!!(bits&1),ctrlKey:!!(bits&2),metaKey:!!(bits&4)});
        const [pan,orbit]=bits?[RIGHT,LEFT]:[LEFT,RIGHT];
        assert.equal(pan,MOUSE.PAN);
        assert.equal(orbit,MOUSE.ROTATE);
        assert.equal(MIDDLE,MOUSE.DOLLY);
    }
});

test('axis selection retains a panned target and zoom, flips and stays accessible edge on',()=>{
    const target=new Vector3(1,2,-3),start=new Vector3(-1,4,5),d=start.distanceTo(target);
    for(const [i,key] of ['X','Y','Z'].entries()){
        const positive=axisPosition(key,start,target);
        close(positive.clone().sub(target).getComponent(i),d);
        const negative=axisPosition(key,positive,target);
        close(negative.clone().sub(target).getComponent(i),-d);
        close(axisPosition(key,negative,target).distanceTo(positive),0);
        close(negative.distanceTo(target),d);
    }
    assert.deepEqual(target.toArray(),[1,2,-3]);
    for(let i=0;i<360;i++){
        const q=new Quaternion().setFromAxisAngle(new Vector3(0,1,0),i*Math.PI/180);
        const points=axisPoints(q);
        for(const p of points)for(const other of points){
            if(p!==other)assert(Math.hypot(p.x-other.x,p.y-other.y)>27.99);
        }
    }
});

function movementView(){
    const streaks=new SpeedLines();
    const center=new Vector3(1,3,2),camera=new PerspectiveCamera(35,1,.1,40);
    camera.position.copy(center).add(new Vector3(0,0,4));
    camera.updateMatrixWorld();
    const {geometry}=streaks.mesh;
    const update=(v,t=1,h=720)=>streaks.update(v,t,center,1.85,camera,h);
    const {position,color}=geometry.attributes;
    const vertex=k=>new Vector3().fromBufferAttribute(position,k);
    const middle=k=>vertex(k).lerp(vertex(k+1),.5);
    const stride=position.count/8,indices=geometry.index.count/8;
    return {streaks,center,camera,geometry,update,position,color,vertex,middle,stride,indices};
}

test('black wakes curve behind the player, fade at both ends, scale with speed and stop at rest',()=>{
    const {streaks,center,geometry,update,position,color,middle,stride,indices}=movementView();
    assert.equal(streaks.mesh.material.color.getHex(),0);
    assert.equal(streaks.mesh.material.depthWrite,false);
    assert.equal(streaks.mesh.material.forceSinglePass,true);
    assert(stride>=12);
    update([0,0,0]);assert(!streaks.mesh.visible);
    update([1,0,0]);
    const slow=geometry.drawRange.count;
    assert.equal(slow,4*indices);
    const short=middle(0).distanceTo(middle(stride-2));
    for(const v of [[6,0,0],[0,6,0],[0,0,-6],[0,0,6],[-4,3,1]]){
        update([0,0,0]);
        update(v);
        assert(streaks.mesh.visible);
        assert(geometry.drawRange.count>slow);
        assert(geometry.drawRange.count<=8*indices);
        assert.deepEqual(streaks.mesh.position,center);
        for(let i=0;i<geometry.drawRange.count/indices;i++){
            const j=i*stride;
            const head=middle(j),tail=middle(j+stride-2);
            assert(tail.sub(head).dot(new Vector3(...v))<0);
            for(const k of [j,j+1,j+stride-2,j+stride-1])assert.equal(color.getW(k),0);
            const peak=color.getW(j+stride/2-1);
            assert(peak>0 && peak<1);
            assert(color.getW(j+2)>0 && color.getW(j+2)<peak);
        }
        assert(position.array.every(Number.isFinite));
        if(v[0]===6){
            assert(middle(0).distanceTo(middle(stride-2))>short);
            const y=middle(0).y;
            assert((middle(6).y-y)*(middle(stride-8).y-y)<0,'a gentle inflection');
        }
    }
    update([0,0,0]);assert(!streaks.mesh.visible);
    streaks.dispose();
});

test('movement stays fine across zoom levels and screen sizes',()=>{
    const {streaks,center,camera,update,vertex,stride}=movementView();
    for(const [h,distance] of [[380,4],[1440,5],[2160,2]]){
        camera.position.set(center.x,center.y,center.z+distance);
        camera.updateMatrixWorld();
        update([6,0,0],1,h);
        streaks.mesh.updateMatrixWorld();
        const point=k=>vertex(k).applyMatrix4(streaks.mesh.matrixWorld).project(camera);
        const w=point(stride/2-1).distanceTo(point(stride/2))*h/2;
        assert(w>.9 && w<1.4,`width ${w} CSS pixels`);
    }
    streaks.dispose();
});

test('turning and accelerating after long playback is continuous, hiding discards the old wake',()=>{
    const {streaks,update,position,middle,stride}=movementView();
    const time=3600.81;
    update([4,0,0],time);
    const head=middle(0),tail=middle(stride-2);
    update([0,9,0],time+.001);
    assert(head.distanceTo(middle(0))<.02);
    assert(tail.distanceTo(middle(stride-2))<.02);
    update([0,9,0],time+.2);
    assert(middle(stride-2).y<middle(0).y-.35);
    streaks.mesh.visible=false;
    update([4,0,0],time+.21);
    assert.deepEqual(middle(0),head);
    assert.deepEqual(middle(stride-2),tail);
    update([-4,0,0],time+.21+Math.log(2)/18);
    assert(position.array.every(Number.isFinite));
    assert(middle(stride-2).distanceTo(middle(0))<.001);
    streaks.dispose();
});
