// Real canvas/worker/WebCodecs verification using only synthetic test frames.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {mkdirSync,writeFileSync} from 'node:fs';
import {build} from 'vite';
import {unzipSync} from 'fflate';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const root=resolve(import.meta.dirname,'..');
const out=process.argv[2];
if(out)mkdirSync(out,{recursive:true});
const {output}=await build({root,configFile:false,logLevel:'error',base:'/',worker:{format:'es'},
    build:{write:false,target:'es2022',rollupOptions:{preserveEntrySignatures:'strict',
        input:join(root,'src/recordEncoder.ts'),output:{entryFileNames:'encoder.js'}}}});
const server=createServer((req,res)=>{
    if(req.url==='/'){res.writeHead(200,{'content-type':'text/html'});res.end('<!doctype html><title>Encoder test</title>');return}
    const file=output.find(f=>'/'+f.fileName===req.url);
    if(!file){res.writeHead(404);res.end();return}
    res.writeHead(200,{'content-type':'text/javascript'});
    res.end(file.code??file.source);
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage();
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.address().port);
    let videos=0;
    for(const format of ['png','gif','webm','mp4']){
        const result=await page.evaluate(async format=>{
            const {createRecordingEncoder,recordingSupport}=await import('/encoder.js');
            const video=['webm','mp4'].includes(format);
            const opt={width:160,height:90,format,fps:60,transparent:!video,loop:true};
            const reason=await recordingSupport(opt);
            if(reason)return {reason};
            const draw=i=>{
                const c=document.createElement('canvas');c.width=opt.width;c.height=opt.height;
                const ctx=c.getContext('2d');
                ctx.fillStyle=i<15?'#ff0000':i<30?'#00ff00':'#0000ff';
                ctx.fillRect(0,0,c.width,c.height);
                ctx.clearRect(0,0,3,3);
                ctx.fillStyle='rgba(255,0,0,0.5)';ctx.fillRect(0,0,1,1);
                ctx.fillStyle='white';ctx.fillRect(i*3,20,8,8);
                return c;
            };
            const sink=await createRecordingEncoder(opt,new AbortController().signal);
            for(let i=0;i<45;i++)await sink.write(draw(i),i/60);
            const done=await sink.finish(.75);
            const probe=document.createElement('canvas');
            probe.width=160;probe.height=90;
            const ctx=probe.getContext('2d',{willReadFrequently:true});
            const colors=[],alpha=[];
            const el=document.createElement('video');
            function event(name){
                return new Promise((resolve,reject)=>{
                    const timer=setTimeout(()=>reject(Error(format+' '+name+' timeout')),6000);
                    el.addEventListener(name,()=>{clearTimeout(timer);resolve()},{once:true});
                    el.onerror=()=>reject(Error(el.error?.message||format+' decoder error'));
                });
            }
            if(video){
                const ready=event('loadeddata');
                el.muted=true;el.src=URL.createObjectURL(done.file);
                await ready;
            }
            for(const i of [2,40,20]){
                ctx.clearRect(0,0,160,90);
                if(video){
                    const ready=event('seeked');
                    el.currentTime=i/60;
                    await ready;
                    ctx.drawImage(el,0,0);
                }else{
                    const image=await createImageBitmap(await done.preview(i));
                    ctx.drawImage(image,0,0);image.close();
                }
                const pixel=ctx.getImageData(80,70,1,1).data.slice(0,3);
                colors.push(pixel.indexOf(Math.max(...pixel)));
                alpha.push(ctx.getImageData(0,0,1,1).data[3]);
            }
            const duration=video?el.duration:done.duration;
            if(video){URL.revokeObjectURL(el.src);el.removeAttribute('src');el.load()}
            const bytes=Array.from(new Uint8Array(await done.file.arrayBuffer()));
            done.dispose();
            return {colors,alpha,duration,frames:done.frames,dropped:done.dropped,bytes,ext:done.extension};
        },format);
        if(result.reason){
            assert(['mp4','webm'].includes(format));
            console.log(format,'unavailable',result.reason);continue;
        }
        const {bytes,...info}=result;
        const file=Buffer.from(bytes);
        console.log(format,info,file.length);
        if(out)writeFileSync(join(out,'frames.'+result.ext),file);
        assert.equal(info.frames,45);
        assert.equal(info.dropped,0);
        assert(Math.abs(info.duration-.75)<.002);
        assert.deepEqual(info.colors,[0,2,1]);
        if(format==='png'){
            const zip=unzipSync(file);
            assert.equal(Object.keys(zip).filter(k=>k.endsWith('.png')).length,45);
            assert.deepEqual(info.alpha,[128,128,128]);
        }else if(format!=='gif')videos++;
    }
    assert(videos,'No supported video codecs on this host');
    assert.deepEqual(errors,[]);
}finally{
    await browser?.close();
    server.close();
}
