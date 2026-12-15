import test from 'node:test';
import assert from 'node:assert/strict';
import {createStream,flightPath,maxPlanes,newFlight,projectPlane} from '../src/flight.ts';

// Fixed seeds make the distribution tests repeatable without seeding the app.
function generator(seed){
    return ()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/2**32);
}

test('different routes keep the lower-right entry, upper-left turn and upper-right exit',()=>{
    const random=generator(27);
    const samples=Array.from({length:500},()=>newFlight(random));
    for(const f of samples){
        const near=flightPath(0,f),far=flightPath(f.turn,f),exit=flightPath(1,f);
        assert(near.x>.7 && near.y>1);
        assert(far.x<.45 && far.y<.38 && exit.x>.7 && exit.y<0);
        assert(near.scale>far.scale && far.scale>exit.scale);
    }
    for(const [key,spread] of Object.entries({size:.5,duration:14,spin:.7,yawRate:.3,pitchRate:.4})){
        const values=samples.map(f=>f[key]);
        assert(Math.max(...values)-Math.min(...values)>spread,key);
    }
    const mid=samples.map(f=>flightPath(.38,f));
    for(const axis of ['x','y']){
        const values=mid.map(p=>p[axis]);
        assert(Math.max(...values)-Math.min(...values)>.3,'insufficient route variation on '+axis);
    }
});

test('projected planes never pop in or vanish on screen, including at full parallax',()=>{
    const random=generator(125);
    for(const [w,h] of [[320,568],[820,520],[1362,900],[2470,800]]){
        for(let i=0;i<250;i++){
            const f=newFlight(random);
            const travel=1000*.01125*Math.min(w,1.2*h)/h;
            assert(projectPlane(0,f,w,h).every(([,y])=>y>1050+travel));
            assert(projectPlane(1,f,w,h).every(([,y])=>y<50-travel));
        }
    }
});

test('density and spacing change over time without resampling existing planes',()=>{
    const {slots,advance}=createStream(generator(17));
    const counts=new Set(),gaps=[];
    let last=0;
    for(let step=1;step<=6000;step++){
        const old=slots.slice();
        advance(.1);
        counts.add(slots.filter(Boolean).length);
        assert.equal(slots.length,maxPlanes);
        slots.forEach((f,i)=>{
            if(f && f!==old[i]){
                assert(f.age===0);
                if(last)gaps.push((step-last)*.1);
                last=step;
            }
            if(old[i] && old[i].age<old[i].duration)assert.equal(f,old[i]);
        });
    }
    assert(counts.size>=4 && !counts.has(0));
    assert(Math.min(...gaps)<1.6 && Math.max(...gaps)>4.5);
});
