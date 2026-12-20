// Compare a checkJolt CSV to the actual Vite worker. The trace is a local
// test artifact. Neither the fixture nor the CSV is sent to a model service.
import {readFileSync,readdirSync} from 'node:fs';
import {basename,join} from 'node:path';
import {createRequire} from 'node:module';
import assert from 'node:assert/strict';
import {openFile} from '../vibeview-web/src/raw.ts';
import {withPreview} from '../vibeview-web/tools/preview.mjs';
import {web} from '../tools/project.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,csv,dir=join(web,'dist-pages')]=process.argv.slice(2);
const worker=readdirSync(join(dir,'assets')).find(name=>/^physicsWorker-[\w-]+\.js$/.test(name));
assert(worker,'请先构建浏览器物理模块与网页');
const player=(await openFile(new File([readFileSync(sample)],basename(sample)))).targets.find(t=>t.id==='player');
const input={bones:player.geometry.main.map(({name,parent,pivot,rotation})=>({name,parent,pivot,rotation})),
    json:player.physics.json,compiled:player.physics.compiled};
const traces=new Map();
for(const row of readFileSync(csv,'utf8').trim().split(/\r?\n/).slice(1)){
    const [head,name,tail]=row.split('"'); // homewool names have no quote escapes
    const [fps,tick,,x,,,slot]=head.split(',').map(Number);
    if(!traces.has(fps))traces.set(fps,{names:[],slots:[],x:[],poses:[]});
    const trace=traces.get(fps);
    if(!tick){trace.names.push(name);trace.slots.push(slot)}
    trace.x[tick]=x;
    trace.poses.push(...tail.split(',').slice(1,8).map(Number));
}
assert.deepEqual([...traces.keys()],[30,60,120]);

async function replay({worker,input,fps,x,slots,names,debug}){
    const thread=new Worker('./assets/'+worker,{type:'module'});
    function check(ok,what){if(!ok)throw Error(what)}
    const request=data=>new Promise((resolve,reject)=>{
        thread.onmessage=({data})=>data.error?reject(Error(data.error)):resolve(data);
        thread.onerror=e=>reject(Error(e.message));
        thread.postMessage(data);
    });
    try{
        const world=await request(input),count=7*slots.length;
        check(world.dynamic.length===slots.length && slots.every((slot,i)=>world.dynamic[i]===slot &&
            world.names[slot]===names[i]),'Dynamic bone order mismatch');
        const frame=new Float32Array(5+14*world.names.length),poses=new Float32Array(x.length*count);
        for(let i=0;i<world.names.length;i++){
            frame.set(input.bones.find(b=>b.name===world.names[i]).rotation,5+14*i);
            frame.fill(1,11+14*i,14+14*i);
        }
        frame[4]=debug?1:0;
        for(let i=0;i<x.length;i++){
            frame[0]=i===0?0:1/fps; frame[1]=x[i];
            const output=await request(frame);
            check(output.length===count+(debug?world.bodies*11:0) && output.every(Number.isFinite),'Invalid frame '+i);
            poses.set(output.subarray(0,count),i*count);
        }
        // A rejected input, a long gap or a teleport must reset pose history.
        const reset=out=>check(out.subarray(0,count).every((v,i)=>v===(i%7===6?1:0)),'Missing reset');
        reset(poses);
        frame[1]=16; reset(await request(frame));
        frame[0]=.25; reset(await request(frame));
        frame[0]=-.1; check((await request(frame)).recoverable,'Negative step accepted');
        frame[0]=1/fps; reset(await request(frame));
        const bytes=new Uint8Array(poses.buffer);
        let s='';
        for(let i=0;i<bytes.length;i+=16384)s+=String.fromCharCode(...bytes.subarray(i,i+16384));
        return btoa(s);
    }finally{thread.terminate()}
}

function degrees(a,i,b,j){
    let dot=0,aa=0,bb=0;
    for(let k=3;k<7;k++){
        dot+=a[i+k]*b[j+k];aa+=a[i+k]**2;bb+=b[j+k]**2;
    }
    assert(Math.abs(aa-1)<1e-4 && Math.abs(bb-1)<1e-4);
    return 360/Math.PI*Math.acos(Math.min(1,Math.abs(dot)/Math.sqrt(aa*bb)));
}
function compare({fps,names,poses},actual){
    const stride=7*names.length,identity=[0,0,0,0,0,0,1];
    let peak=0,peakBone,peakTime,rest=0,tail=0,settled=0,max=0,rms=0,first,at;
    let strict=0,lastSecondMaxDeg=0,lastSecondWorstBone;
    assert.equal(actual.length,poses.length);
    for(let i=0;i<poses.length;i+=7){
        const tick=Math.floor(i/stride),time=tick/fps,name=names[i%stride/7];
        for(let k=0;k<3;k++)assert(Math.abs(poses[i+k]-actual[i+k])<1e-5);
        const d=degrees(actual,i,poses,i);
        if(d>1 && !first)first={time,name};
        if(d>max){max=d;at={time,name}}
        rms+=d*d;
        const a=degrees(actual,i,identity,0);
        if(time>=70/60 && time<1.5)rest=Math.max(rest,a);
        if(time>=1.5 && time<2.5 && a>peak){peak=a;peakBone=name;peakTime=time}
        if(time>=4.5 && time<5)tail=Math.max(tail,a);
        if(time>=2.5){
            const change=degrees(actual,i,actual,i-stride*(fps/10));
            if(change>1)settled=(tick+1)/fps-2.5;
            if(change>.25)strict=(tick+1)/fps-2.5;
            if(time>14 && change>lastSecondMaxDeg){lastSecondMaxDeg=change;lastSecondWorstBone=name}
        }
    }
    rms=Math.sqrt(rms/(poses.length/7));
    console.log(JSON.stringify({fps,rms,max,at,first,rest,peak,peakBone,peakTime,tail,settled,
        settle025s:strict>12?'unsettled':strict,lastSecondMaxDeg,lastSecondWorstBone}));
    assert(peak>rest+2 && tail<peak-2 && settled<12,'Missing drag response or recovery');
    assert(rms<3,'Excessive rotation drift against native reference');
}

await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true});
    try{
        const page=await browser.newPage();
        await page.goto(url);
        for(const [fps,trace] of traces){
            const {poses,...test}=trace;
            const run=async debug=>page.evaluate(replay,{worker,input,fps,...test,debug});
            const data=await run(false);
            if(fps===60)assert(await run(true)===data,'Debug overlay affected physics');
            const buf=Buffer.from(data,'base64');
            compare({...test,poses,fps},new Float32Array(buf.buffer,buf.byteOffset,buf.byteLength/4));
        }
    }finally{await browser.close()}
},dir);
