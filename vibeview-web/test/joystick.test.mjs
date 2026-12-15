import test from 'node:test';
import assert from 'node:assert/strict';
import {stickAxes} from '../src/joystick.ts';

test('a resting finger stays still and the first movement after the dead zone is gradual',()=>{
    for(const [x,y] of [[0,0],[3,-2],[0,4]])assert.deepEqual(stickAxes(x,y,32),[0,0]);
    assert.ok(stickAxes(4.2,0,32)[0]<.01);
    const forward=stickAxes(0,-16,32)[1];
    assert.ok(forward>.4 && forward<.5);
    assert.equal(stickAxes(0,-32,64)[1],forward);
});

test('dragging outside the ring keeps the angle and caps the speed',()=>{
    const [x,y]=stickAxes(-300,400,32);
    assert.equal(Math.hypot(x,y),1);
    assert.ok(Math.abs(x+.6)<1e-8 && Math.abs(y+.8)<1e-8);
});
