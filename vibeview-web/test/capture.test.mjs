import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PerspectiveCamera,OrthographicCamera,Vector3} from 'three';
import {captureCrop,checkCaptureSize,cropCamera,moveCapture,unpackCapture} from '../src/capture.ts';

const near=(a,b)=>assert(Math.abs(a-b)<1e-10,a+' != '+b);
test('capture crop is centered inside the selected viewport without stretching or DPR rounding',()=>{
    const region={x:.2,y:.1,width:.7,height:.6};
    for(const [w,h] of [[1920,1080],[1080,1920],[800,800],[1024,1649],[120,7]]){
        const crop=captureCrop(917,604,w,h,region);
        near(crop.width*917/(crop.height*604),w/h);
        near(crop.x+crop.width/2,.55);
        near(crop.y+crop.height/2,.4);
        assert(crop.width<=region.width&&crop.height<=region.height);
        assert.deepEqual(crop,captureCrop(1834,1208,w,h,region));
    }
    for(const patch of [{width:0},{height:Infinity},{x:-.01},{y:NaN},{x:.8}])
        assert.throws(()=>captureCrop(917,604,1,1,{...region,...patch}),/截图区域/);
});

test('capture limits apply before allocating any canvas or GPU resources',()=>{
    checkCaptureSize(8192,2048);
    checkCaptureSize(4096,4096);
    for(const [x,y] of [[8193,1],[1,8193],[8192,2049],[0,4],[4,-1],[1.2,2],[8,NaN],[Infinity,1]])
        assert.throws(()=>checkCaptureSize(x,y),/尺寸/);
});

function shot(card=false){
    const view=card?new OrthographicCamera(-26,26,65,-5,.01,128):new PerspectiveCamera(35,16/9,.1,100);
    view.position.set(0,0,-10);
    view.lookAt(0,0,0);
    if(!card)view.setViewOffset(1600,900,78,34,1600,900);
    view.updateMatrixWorld();
    return {view,target:new Vector3(),width:card?260:1600,height:card?350:900,
        center:new Vector3(),radius:4,gridSpan:20,minDistance:.4,maxDistance:50};
}
test('tile projections retain viewport offset and orthographic card framing, including partial tiles',()=>{
    for(const camera of [shot(),shot(true)]){
        const source=camera.view.projectionMatrix.clone();
        const crop={x:.3,y:.2,width:.6,height:.51};
        const projection=cropCamera(camera,crop);
        const original=new Vector3(.2,1,.4);
        const a=original.clone().project(camera.view),b=original.clone().project(projection);
        near((a.x+1)/2,(b.x+1)*crop.width/2+crop.x);
        near((1-a.y)/2,(1-b.y)*crop.height/2+crop.y);
        const right=cropCamera(camera,{...crop,x:.9});
        const next=original.clone().project(right);
        near(b.x-2,next.x);
        near(b.y,next.y);
        assert(camera.view.projectionMatrix.equals(source));
    }
});
test('inspection uses independent cameras while the locked frame keeps its target and projection',()=>{
    const original=shot();
    const orbit=moveCapture(original,{kind:'orbit',dx:.25,dy:0});
    near(orbit.view.position.x,10);
    const pan=moveCapture(orbit,{kind:'pan',dx:.1,dy:.2});
    near(pan.target.distanceTo(pan.view.position),10);
    const zoom=moveCapture(pan,{kind:'zoom',factor:1e-9});
    near(zoom.target.distanceTo(zoom.view.position),.4);
    const axis=moveCapture(orbit,{kind:'axis',axis:'Y'});
    near(axis.view.position.y,10);
    assert(original.target.equals(new Vector3()));
    assert(original.view.position.equals(new Vector3(0,0,-10)));
    assert.deepEqual(original.view.view,shot().view.view);
    assert.throws(()=>moveCapture(orbit,{kind:'zoom',factor:0}));
});
test('GPU readback flips rows and preserves straight alpha on opaque, translucent and empty pixels',()=>{
    const bytes=new Uint8Array([4,2,1,4,255,255,255,0,128,64,32,128,6,3,5,255,0,0,0,0,4,2,9,8]);
    unpackCapture(bytes,2,3);
    assert.deepEqual([...bytes],[0,0,0,0,128,64,255,8,255,128,64,128,6,3,5,255,255,128,64,4,0,0,0,0]);
});
