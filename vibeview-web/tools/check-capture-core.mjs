// Exercise the real viewport directly, including rendering between displayed
// frames. Serve this JS-only fixture from memory. A production build writes
// a complete index.html and a verified asset manifest to disk.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {build} from 'vite';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const web=resolve(import.meta.dirname,'..'),base=join(web,'../.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'capture-core-')),entry=join(out,'capture.mjs');
const src=relative(out,join(web,'src')).replaceAll('\\','/');
const sample=process.argv.slice(2).find(arg=>!arg.startsWith('--'));
const seconds=process.argv.includes('--long')?15:2;
console.log('Output',out);
writeFileSync(entry,[
    ['scene','Viewport'],['capture','moveCapture'],['raw','openFile'],['modelDefaults','previewAssets'],
    ['runtime','initialRuntime,runtime'],['captureSource','recordClip,createClipPreview,recordLive'],
    ['recordEncoder','createRecordingEncoder'],
].map(([module,names])=>'import {'+names+'} from "'+src+'/'+module+'.ts";Object.assign(window,{'+names+'});').join('\n')+
    '\nimport {unzipSync} from "'+src+'/../node_modules/fflate/esm/browser.js";window.unzipSync=unzipSync;');
const {output}=await build({root:web,mode:'pages',logLevel:'error',build:{
    write:false,rollupOptions:{input:entry},
}});
const script=output.find(f=>f.type==='chunk'&&f.isEntry)?.fileName;
assert(script,'缺少取景测试入口');
const assets=new Map(output.map(file=>['/'+file.fileName,file.code??file.source]));
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
try{
    const page=await browser.newPage({viewport:{width:950,height:700},deviceScaleFactor:1.5});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'){console.error(m.text());errors.push(m.text())}});
    await page.context().route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin!=='http://127.0.0.1')return route.abort();
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:
            '<!doctype html><meta charset="utf-8"><div style="width:640px;height:480px;position:relative" id="viewport"></div>'+
            '<input type="file"><script type="module" src="/'+script+'"></script>'});
        const body=assets.get(url.pathname);
        if(body===undefined||!url.pathname.endsWith('.js'))return route.fulfill({status:404});
        return route.fulfill({contentType:'text/javascript',body});
    });
    await page.goto('http://127.0.0.1/');
    await page.waitForFunction(()=>!!window.Viewport);
    if(sample)await page.locator('input').setInputFiles(sample);
    const {proof,...report}=await page.evaluate(async seconds=>{
        const check=(condition,reason)=>{if(!condition)throw Error(reason)};
        const settle=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const host=document.getElementById('viewport'),view=new Viewport(host);
        const image=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        const equal=(a,b)=>a.length===b.length&&a.every((v,i)=>v===b[i]);
        const count=p=>p.reduce((n,v,i)=>n+Number(i%4===3&&v>0),0);
        const texture=document.createElement('canvas');
        texture.width=4;texture.height=1;
        const colors=new Uint8ClampedArray([0,0,0,0,255,128,64,128,255,64,128,255,0,0,0,0]);
        texture.getContext('2d').putImageData(new ImageData(colors,4),0,0);
        await view.texture(texture.toDataURL());
        const bone={name:'plane',parent:'',pivot:[0,0,0],rotation:[],cubes:[{
            pos:[-1,-.65,0,1,-.65,0,1,.65,0,-1,.65,0],uv:[0,0,1,0,1,1,0,1],pi:[0,1,2,3],ui:[0,1,2,3]}]};
        view.setGeometry([bone]);
        view.fit();
        view.setQuality(12,.5);
        await settle();
        const options={width:640,height:480,antialias:false};
        const state=()=>JSON.stringify([view.drawCount,view.physicsResults,view.cameraState(),view.camera.projectionMatrix,
            view.renderer.domElement.width,view.renderer.domElement.height,view.renderer.info.render.calls,
            view.renderer.info.memory.textures,view.scene.children[0].children.map(g=>[g.visible,g.matrixWorld.elements])]);
        const before=state(),frame=view.captureFrame();
        check(frame.width===640&&frame.height===480,'wrong logical size at high DPI');
        const a=image(frame.render(options));
        let solid=0,partial=0;
        for(let i=0;i<a.length;i+=4){
            if(a[i+3]===255)solid++;
            if(a[i+3]===128){
                partial++;
                check(a[i]>251&&Math.abs(a[i+1]-128)<3&&Math.abs(a[i+2]-64)<3,'dark alpha fringe: '+a.slice(i,i+4));
            }
        }
        check(partial>5000&&solid>5000,'missing semi-transparent texture: '+[partial,solid]);
        check(equal(a,image(frame.render({...options,grid:true}))),'grid on transparent background');
        const background=image(frame.render({...options,background:'#124583'}));
        check(background.slice(0,4).join()==='18,69,131,255','wrong background '+background.slice(0,4));
        check(!equal(background,image(frame.render({...options,background:'#124583',grid:true}))),'grid missing');
        check(!equal(a,image(frame.render({...options,lighting:true}))),'lighting did not change');
        check(equal(a,image(frame.render(options))),'lighting leaked');
        const crop={x:.25,y:.25,width:.5,height:.5};
        const small=frame.render({...options,width:320,height:240,crop});
        const center=frame.render(options).getContext('2d').getImageData(160,120,320,240).data;
        check(equal(center,image(small)),'crop differs from exact pixel region');
        const hd=frame.render({width:1920,height:1440});
        const pixels=image(hd);
        check(pixels.some((v,i)=>i%4===3&&v>0&&v<128),'MSAA did not resolve fractional edges');
        check(Math.abs(count(pixels)/count(a)-9)<.15,'render resolution did not scale: '+[count(pixels),count(a)]);
        const hdPart=frame.render({width:400,height:400,crop:{x:820/1920,y:777/1440,width:400/1920,height:400/1440}});
        const crossing=image(hdPart),reference=hd.getContext('2d').getImageData(820,777,400,400).data;
        const mismatch=[];
        for(let i=0;i<crossing.length;i+=4)if(crossing[i]!==reference[i]||crossing[i+1]!==reference[i+1]||
            crossing[i+2]!==reference[i+2]||crossing[i+3]!==reference[i+3])
            mismatch.push([i/4%400,Math.floor(i/1600),...crossing.slice(i,i+4),...reference.slice(i,i+4)]);
        check(!mismatch.length,'tiled image seam '+mismatch.length+' '+JSON.stringify(mismatch.slice(0,6)));
        const proof=hdPart.toDataURL();
        const orbit=moveCapture(frame.camera,{kind:'orbit',dx:.1,dy:.02});
        check(!equal(a,image(frame.render({...options,camera:orbit}))),'no orbit change');
        check(equal(a,image(frame.render(options))),'locked camera changed');
        check(before===state(),'capture changed live render state');
        // Simulate sampling and changing visibility after the previous
        // display, with the next draw still queued behind the FPS cap.
        view.poseFrame({bones:new Map([['plane',{rotation:[0,0,33],scale:[1,1,1],position:[0,0,0]}]]),clock:.1});
        view.applyEffects(new Map([['plane',{color:0x00ff00,alpha:110,glow:15}]]));
        view.orbit(.2,.1);
        const queued=view.captureFrame();
        check(equal(a,image(queued.render(options))),'unpainted simulation state leaked');
        queued.dispose();
        await settle();
        const fresh=view.captureFrame();
        const b=image(fresh.render(options));
        check(!equal(a,b)&&count(b)>0,'main renderer failed to update');
        check(equal(a,image(frame.render(options))),'frozen pose or tint drift');
        const editor=view.freezePose();
        view.editPose(editor);
        editor.visibility('model','plane',false);
        await settle();
        const hidden=view.captureFrame();
        check(count(image(hidden.render(options)))===0,'hidden part or helper drawn');
        editor.undo();
        await settle();
        const shown=view.captureFrame();
        check(equal(b,image(shown.render(options))),'undo changed pose');
        for(const f of [shown,hidden,frame,fresh])f.dispose();
        let stale=false;
        try{frame.render(options)}catch{stale=true}
        check(stale,'disposed frame still live');
        view.editPose(undefined);
        const card=Viewport.card(),slot=document.createElement('div');
        await card.texture(texture.toDataURL());
        card.setGeometry([bone]);
        card.mountCard(slot)();
        const gallery=card.captureFrame();
        const cardPixels=count(image(gallery.render({width:520,height:700})));
        check(cardPixels>5000&&gallery.width/gallery.height===52/70,'catalog capture');
        gallery.dispose();card.dispose();

        const smallOut={width:192,height:144,antialias:false};
        const encoder=(signal,fps=60)=>createRecordingEncoder(
            {...smallOut,fps,format:'png',loop:false,transparent:true},signal);
        const decode=async blob=>{
            const bitmap=await createImageBitmap(blob);
            const canvas=document.createElement('canvas');
            canvas.width=bitmap.width;canvas.height=bitmap.height;
            canvas.getContext('2d',{willReadFrequently:true}).drawImage(bitmap,0,0);
            bitmap.close();
            return image(canvas);
        };
        const read=async result=>{
            const files=unzipSync(new Uint8Array(await result.file.arrayBuffer()));
            const metadata=JSON.parse(new TextDecoder().decode(files['timing.json']));
            check(metadata.times.length===result.frames,'missing timestamps');
            const sequence=[];
            for(const name of Object.keys(files).sort())if(name.endsWith('.png')){
                const data=await decode(new Blob([files[name]],{type:'image/png'}));
                const hash=await crypto.subtle.digest('SHA-256',data);
                sequence.push([...new Uint8Array(hash)].join());
            }
            check(sequence.length===result.frames,'missing archived PNG frames');
            return {sequence,metadata};
        };
        view.applyEffects(new Map());view.poseFrame({bones:new Map(),clock:0});view.fit();
        await settle();
        const key='main/turn';
        const motion={duration:.75,loop:true,bones:{plane:{rotation:[
            {time:0,pre:[0,0,0],post:[0,0,0]},{time:.75,pre:[0,0,90],post:[0,0,90]}]}},
            timeline:[{time:0,programs:['v.started=1;']},{time:.75,programs:['v.ended=1;']}]};
        const target={id:'player',animations:{[key]:motion},geometry:{main:[bone]},textures:{skin:texture.toDataURL()}};
        const sceneState=state(),life=new AbortController(),signal=life.signal;
        const clip={view,target,key,geometry:'main',skin:'skin',fps:60,signal,start:0,end:.75,output:smallOut};
        async function take(loops,extra={}){
            const sink=await encoder(signal);
            const length=await recordClip({...clip,loops,encoder:sink,...extra});
            const result=await sink.finish(length);
            try{return await read(result)}finally{result.dispose()}
        }
        const single=await take(1);
        check(single.sequence.length===45&&single.metadata.duration===.75,'wrong single duration');
        check(single.metadata.times.every((time,i)=>time===i/60),'timestamps slipped');
        check(new Set(single.sequence).size===45,'missing motion in decoded PNGs');
        const double=await take(2);
        check(double.sequence.length===90&&double.sequence.every((hash,i)=>hash===single.sequence[i%45]),'loop seam');
        const trimmed=await take(1,{start:.25,end:.5});
        check(trimmed.sequence.length===15&&trimmed.sequence.every((h,i)=>h===single.sequence[i+15]),'trim frames');
        const once=await take(1,{shouldStop:()=>true});
        check(once.sequence.length===1&&once.sequence[0]===single.sequence[0],'early stop');
        const studio=await createClipPreview(clip);
        const sampleHash=async t=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',image(studio.draw(t,smallOut))))].join();
        check(await sampleHash(44/60)===single.sequence[44]&&await sampleHash(0)===single.sequence[0],'seek preview');
        studio.dispose();
        check(state()===sceneState,'offline sampling changed the active tab');

        const delay=ms=>new Promise(done=>setTimeout(done,ms));
        const failed=[];
        const onError=e=>failed.push(String(e));
        async function inspect(locked){
            const base=view.captureCamera();
            const sink=await encoder(signal);
            const take=recordLive({view,encoder:sink,fps:60,signal,onError,
                output:{...smallOut,camera:locked?base:undefined}});
            await delay(100);
            view.orbit(.36,.17);await settle();
            const result=await sink.finish(take.stop());
            const {sequence}=await read(result);
            check(sequence.length>=2&&(sequence[0]===sequence.at(-1))===locked,'camera lock/follow');
            result.dispose();
            view.applyCaptureCamera(base);
            await settle();
        }
        await inspect(true);
        await inspect(false);
        // Keep encoding deliberately slower than presentation to exercise
        // backpressure. Hidden-page time must not appear in the output.
        const originalBlob=HTMLCanvasElement.prototype.toBlob;
        HTMLCanvasElement.prototype.toBlob=function(done,...args){
            return originalBlob.call(this,blob=>setTimeout(()=>done(blob),130),...args);
        };
        const sink=await encoder(signal,30);
        const started=performance.now();
        const live=recordLive({view,output:smallOut,fps:30,signal,encoder:sink,onError});
        Object.defineProperty(document,'hidden',{configurable:true,value:true});
        document.dispatchEvent(new Event('visibilitychange'));
        await delay(250);
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
        view.setQuality(30,.5);
        let simulated=0;
        const stopPlay=view.play(()=>{
            simulated++;
            const clock=simulated/60;
            view.poseFrame({clock,bones:new Map([['plane',{rotation:[0,0,35*Math.sin(clock*3)],scale:[1,1,1],position:[0,0,0]}]])});
            view.applyEffects(new Map([['plane',{color:0xffffff,alpha:simulated%20<8?195:255,glow:15}]]));
            if(simulated%30===0)view.orbit(.04,.01);
            view.showMovement(clock,[4,0,0]);
        });
        await delay(seconds*1000);
        const duration=live.stop();
        stopPlay();
        check(duration===live.stop()&&duration>=seconds&&duration<(performance.now()-started)/1000-.18,'live duration');
        const liveResult=await sink.finish(duration);
        HTMLCanvasElement.prototype.toBlob=originalBlob;
        const liveFrames=await read(liveResult);
        check(liveResult.dropped>0&&liveResult.frames>3&&liveResult.frames<=simulated+1,'queue did not shed work');
        check(new Set(liveFrames.sequence).size>3&&liveResult.times.every((t,i,a)=>i===0?t===0:t>a[i-1]),'live output');
        const recording={clip:single.sequence.length,loops:double.sequence.length,trim:trimmed.sequence.length,
            early:once.sequence.length,simulated,duration,accepted:liveResult.frames,dropped:liveResult.dropped};
        liveResult.dispose();
        view.showMovement(0);
        await settle();
        const broken={full:false,offer:paint=>{paint().width=0;return true}};
        const interrupted=recordLive({view,output:smallOut,fps:60,signal,encoder:broken,onError});
        broken.error=Error('simulated failure');
        await settle();
        check(failed.length===1&&failed[0].includes('simulated failure'),'encoder error not delivered');
        check(interrupted.stop()===interrupted.stop(),'error cleanup');
        const cancelled=new AbortController();
        const discarded=await encoder(cancelled.signal);
        const aborted=recordLive({view,output:smallOut,fps:60,signal:cancelled.signal,encoder:discarded,onError});
        cancelled.abort();
        await settle();
        check(failed.length===1&&aborted.stop()===aborted.stop(),'cancel cleanup');
        life.abort();
        const file=document.querySelector('input').files[0];
        let physics;
        if(file){
            const bundle=await openFile(file),model=bundle.targets.find(t=>t.id==='player');
            const {bones,texture}=previewAssets(model,bundle.defaultTexture);
            check(model.physics&&!model.physics.error,'need a Jolt sample');
            await view.texture(texture);
            view.setGeometry(bones,model.forceCulling);
            view.applyEffects(new Map());
            view.fit();
            let failure;
            const close=view.startJolt(model.physics,status=>{if(status.error)failure=status.error},true);
            const tick=async n=>{
                const limit=performance.now()+20000;
                while(!failure&&!(view.physicsResults>=n)&&performance.now()<limit)await settle();
                check(!failure&&view.physicsResults>=n,failure||'Jolt timeout');
                await settle();
            };
            const runtime0=runtime(initialRuntime,{type:'target',target:model});
            const idle=runtime(runtime0,{type:'simulate',scene:'idle',available:true});
            view.poseFrame(idle.pose,0);
            await tick(1);
            const next=runtime(idle,{type:'tick',duration:idle.duration,delta:1/60});
            view.poseFrame(next.pose,1/60);
            view.showShapes(true);
            await tick(2);
            const paused=state(),steps=view.physicsResults;
            const real=view.captureFrame();
            const results=image(real.render({width:1024,height:768}));
            check(count(results)>1000,'real model missing');
            check(equal(results,image(real.render({width:1024,height:768}))),'real model drift');
            real.dispose();
            await settle();
            check(steps===view.physicsResults&&paused===state(),'screenshot advanced Jolt or main renderer');
            physics={bones:bones.length,visiblePixels:count(results),steps,after:view.physicsResults};
            const physLife=new AbortController(),textures=view.renderer.info.memory.textures;
            const physEncoder=await encoder(physLife.signal);
            const physLive=recordLive({view,signal:physLife.signal,encoder:physEncoder,output:smallOut,fps:60,onError});
            let sample=next;
            for(let i=1;i<=6;i++){
                sample=runtime(sample,{type:'tick',duration:sample.duration,delta:1/60});
                view.poseFrame(sample.pose,(i+1)/60);
                await tick(steps+i);
            }
            const elapsed=physLive.stop();
            const held=state();
            check(view.renderer.info.memory.textures===textures,'capture framebuffer leak');
            const movie=await physEncoder.finish(elapsed);
            await settle();
            check(held===state()&&view.physicsResults===steps+6&&movie.frames>=2&&failed.length===1,
                'live capture duplicated Jolt or changed the rendered pose '+[held===state(),view.physicsResults,steps,movie.frames,failed]);
            Object.assign(physics,{requested:6,additional:view.physicsResults-steps,frames:movie.frames});
            movie.dispose();physLife.abort();
            close();
        }
        check(!view.renderer.getContext().getError(),'WebGL error');
        view.dispose();view.renderer.forceContextLoss();
        return {proof,partial,solid,hdVisible:count(pixels),cardPixels,physics,recording};
    },seconds);
    assert.deepEqual(errors,[]);
    writeFileSync(join(out,'alpha-crop.png'),Buffer.from(proof.split(',')[1],'base64'));
    writeFileSync(join(out,'capture.json'),JSON.stringify(report,null,2));
    console.log(report);
}finally{await browser.close()}
