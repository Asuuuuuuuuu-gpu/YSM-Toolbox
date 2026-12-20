// Offline synthetic stress test. The strip at the top of each frame is its
// original frame number in binary, allowing verification after random seeks.
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {build} from 'vite';
import {unzipSync} from 'fflate';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const root=resolve(import.meta.dirname,'..');
const base=join(root,'../.build-tools/browser');
mkdirSync(base,{recursive:true});
const dir=mkdtempSync(join(base,'record-stress-'));
console.log('Synthetic output',dir);
const {output}=await build({root,configFile:false,logLevel:'error',base:'/',worker:{format:'es'},
    build:{write:false,target:'es2022',rollupOptions:{preserveEntrySignatures:'strict',
        input:join(root,'src/recordEncoder.ts'),output:{entryFileNames:'encoder.js'}}}});
const args=process.argv.slice(2);
const formats=args.filter(s=>['png','webm','mp4','gif'].includes(s));
if(!formats.length)formats.push('gif','webm','mp4','png');
const rounds=args.includes('--once')?1:2;
const checks=[],memory=[];
const report=()=>writeFileSync(join(dir,'stress.json'),JSON.stringify({checks,memory},null,2));
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
try{
    const page=await browser.newPage({acceptDownloads:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    await page.context().route('http://127.0.0.1/**',route=>{
        const path=new URL(route.request().url()).pathname;
        if(path==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><title>Recording stress</title>'});
        const file=output.find(f=>'/'+f.fileName===path);
        return file?route.fulfill({contentType:'text/javascript',body:file.code??file.source}):route.fulfill({status:404});
    });
    await page.goto('http://127.0.0.1/');
    const client=await page.context().newCDPSession(page);
    const cdp=await browser.newBrowserCDPSession();
    async function measure(step,collect=true){
        if(collect){
            await client.send('HeapProfiler.collectGarbage');
            await new Promise(done=>setTimeout(done,300));
        }
        const {usedSize,backingStorageSize}=await client.send('Runtime.getHeapUsage');
        const processInfo=(await cdp.send('SystemInfo.getProcessInfo')).processInfo;
        const mib=n=>Math.round(n/104857.6)/10;
        const reading={step,heap:mib(usedSize),buffers:mib(backingStorageSize)};
        if(process.platform==='win32'){
            const ids=processInfo.map(p=>p.id).filter(id=>Number.isSafeInteger(id)&&id>0);
            const values=execFileSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',
                'Get-Process -Id '+ids.join(',')+' -ErrorAction SilentlyContinue | Select-Object Id,PrivateMemorySize64 | ConvertTo-Json -Compress'],
                {windowsHide:true,encoding:'utf8'});
            const processes=[JSON.parse(values)].flat();
            const total=group=>mib(processes.reduce((n,p)=>n+(group&&!group.some(g=>g.id===p.Id)?0:p.PrivateMemorySize64),0));
            Object.assign(reading,{private:total(),renderers:total(processInfo.filter(p=>p.type==='renderer'))});
        }
        memory.push(reading);report();console.log(reading);
        return reading;
    }
    function inspect(file,info){
        const data=JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_entries',
            'format=duration:stream=width,height,codec_name:packet=pts_time,duration_time,flags','-of','json',file],
            {encoding:'utf8',maxBuffer:4*1024*1024,windowsHide:true}));
        const streams=execFileSync('ffprobe',['-v','error','-show_entries','stream=codec_type','-of','csv=p=0',file],
            {encoding:'utf8',windowsHide:true}).trim();
        assert.equal(streams,'video','recordings must have exactly one silent video track');
        const {packets,format,streams:[track]}=data;
        assert.equal(track.width,info.width);assert.equal(track.height,info.height);
        assert.equal(packets.length,info.times.length);
        assert(Math.abs(+format.duration-info.duration)<2e-6,'container duration '+format.duration+' / '+info.duration);
        let last=-1,lastKey=-1,keys=0,gap=0;
        for(const [i,p] of packets.entries()){
            const time=+p.pts_time;
            assert(time>last&&Math.abs(time-info.times[i])<1e-6,'PTS '+[i,time,info.times[i]]);
            if(p.duration_time)assert(Math.abs(+p.duration_time-(info.times[i+1]??info.duration)+time)<2e-6,'duration '+[i,p.duration_time]);
            if(p.flags.includes('K')){
                if(lastKey>=0)gap=Math.max(gap,time-lastKey);
                keys++;lastKey=time;
            }
            assert(lastKey>=0,'missing initial keyframe');
            last=time;
        }
        assert(gap<=2.25,'excessive keyframe gap');
        // ffmpeg seeks forward to the next displayed frame. Seek just before
        // a known timestamp to avoid rounding at a microsecond boundary.
        const seeks=[];
        for(const spot of info.times.length>1?[38.2,12.1,32.76,4.8,40.8]:[0]){
            const index=info.times.findIndex(t=>t>=spot);
            const time=Math.max(0,info.times[index]-.001);
            const strip=execFileSync('ffmpeg',['-v','error','-ss',time.toFixed(6),'-i',file,'-frames:v','1',
                '-vf','crop=768:2:0:32','-pix_fmt','gray','-f','rawvideo','pipe:1'],{windowsHide:true});
            assert.equal(strip.length,1536,'seek did not decode '+time);
            let id=0;
            for(let bit=0;bit<12;bit++)if(strip[bit*64+32]>128)id|=1<<bit;
            assert.equal(id,info.numbers[index],'ffmpeg seek '+time);
            seeks.push(id);
        }
        return {codec:track.codec_name,keys,maxGap:gap,ffmpeg:seeks,streams};
    }
    await page.evaluate(async()=>{
        const {createRecordingEncoder,recordingSupport}=await import('/encoder.js');
        window.encodeTest=async({format,single})=>{
            const video=format==='webm'||format==='mp4',fps=30;
            const width=single?800:1920,height=single?120:1080;
            const duration=single?1/fps:video?41:30;
            const settings={width,height,fps,format,transparent:!video,loop:false};
            const reason=await recordingSupport(settings);
            if(reason)return {reason};
            const control=new AbortController(),signal=control.signal;
            if(single){
                const empty=await createRecordingEncoder(settings,signal);
                let rejected=false;
                try{await empty.finish(.1)}catch{rejected=true}
                if(!rejected)throw Error('empty take produced a file');
            }
            const sink=await createRecordingEncoder(settings,signal);
            const stamp=i=>Math.max(0,i/fps+(video?((i%5)-2)*.0007:0));
            const numbers=[];
            const draw=i=>{
                const canvas=document.createElement('canvas');
                canvas.width=width;canvas.height=height;
                const ctx=canvas.getContext('2d');
                ctx.fillStyle='#14202a';ctx.fillRect(0,0,width,height);
                ctx.fillStyle='white';
                for(let bit=0;bit<12;bit++)if(i&(1<<bit))ctx.fillRect(bit*64+4,2,56,60);
                ctx.font='32px monospace';ctx.fillText(stamp(i).toFixed(5)+'  '+i,20,102);
                ctx.fillStyle='#30c6ff';ctx.fillRect(i%(width-24),110,20,20);
                numbers.push(i);
                return canvas;
            };
            for(let i=0;i<Math.round(duration*fps);i++){
                if(video&&!single){
                    if(i%11===10||(i>977&&i<1010))continue;
                    if(i%300===0){
                        for(let j=0;j<3;j++,i++)sink.offer(()=>draw(i),stamp(i));
                        i--;continue;
                    }
                }
                await sink.write(draw(i),stamp(i));
            }
            const result=await sink.finish(duration);
            if(result.times.length!==numbers.length||result.times.some((t,i)=>t!==stamp(numbers[i])))
                throw Error('encoder did not preserve frame timestamps');
            if(!single&&video&&!result.dropped)throw Error('burst did not saturate queue');
            const url=URL.createObjectURL(result.file);
            const seek=[];
            if(video){
                const el=document.createElement('video');
                const wait=name=>new Promise((resolve,reject)=>{
                    const timer=setTimeout(()=>reject(Error('media timeout '+name)),8000);
                    el.addEventListener(name,()=>{clearTimeout(timer);resolve()},{once:true});
                    el.onerror=()=>reject(Error(el.error?.message||'decode error'));
                });
                const ready=wait('loadeddata');
                el.muted=true;el.src=url;await ready;
                if(Math.abs(el.duration-duration)>.002)throw Error('video duration '+el.duration);
                const probe=document.createElement('canvas');
                probe.width=768;probe.height=1;
                const ctx=probe.getContext('2d',{willReadFrequently:true});
                for(const time of single?[0]:[39.2,12.1,32.76,34.28,4.87]){
                    if(time){
                        const ready=wait('seeked');el.currentTime=time+.005;await ready;
                    }
                    ctx.drawImage(el,0,32,768,1,0,0,768,1);
                    const strip=ctx.getImageData(0,0,768,1).data;
                    let id=0;
                    for(let bit=0;bit<12;bit++)if(strip[(bit*64+32)*4]>128)id|=1<<bit;
                    const expected=numbers[result.times.findLastIndex(t=>t<=time+.005)];
                    if(id!==expected)throw Error(format+' browser seek '+time+' read '+id+' expected '+expected);
                    seek.push(id);
                }
                el.removeAttribute('src');el.load();
            }
            window.lastTake={url,result,control};
            return {format,width,height,duration,frames:result.frames,dropped:result.dropped,size:result.file.size,
                times:result.times,numbers,seek,extension:result.extension};
        };
        window.releaseTest=()=>{
            const {url,result,control}=window.lastTake;
            URL.revokeObjectURL(url);result.dispose();control.abort();
            delete window.lastTake;
        };
        window.downloadTest=name=>{
            const link=document.createElement('a');
            link.download=name;link.href=window.lastTake.url;link.click();
        };
        window.gifTest=async()=>{
            const reports=[];
            const settings={format:'gif',fps:60,width:8,height:8,loop:false,transparent:true};
            const life=new AbortController();
            const empty=await createRecordingEncoder(settings,life.signal);
            await empty.finish(0).then(()=>{throw Error('empty GIF accepted')},()=>{});
            for(const duration of [.001,.014,.015,.016,59.999]){
                const single=await createRecordingEncoder(settings,life.signal);
                const canvas=document.createElement('canvas');
                canvas.width=canvas.height=8;
                await single.write(canvas,0);
                const result=await single.finish(duration);
                const raw=new Uint8Array(await result.file.arrayBuffer());
                const offset=13+(6<<(raw[10]&7))+4;
                const ticks=raw[offset]+raw[offset+1]*256;
                if(ticks!==Math.max(1,Math.round(duration*100)))throw Error('GIF boundary '+[duration,ticks]);
                const image=await createImageBitmap(await result.preview(0));
                image.close();result.dispose();
                reports.push({single:duration,ticks});
            }
            life.abort();
            for(const fps of [24,30,60]){
                const control=new AbortController();
                const sink=await createRecordingEncoder({format:'gif',fps,width:8,height:8,loop:true,transparent:true},control.signal);
                for(let i=0;i<fps;i++){
                    const canvas=document.createElement('canvas');
                    canvas.width=canvas.height=8;
                    const ctx=canvas.getContext('2d');
                    ctx.fillRect(i%8,3,1,1);
                    await sink.write(canvas,i/fps);
                }
                const result=await sink.finish(1);
                const bytes=new Uint8Array(await result.file.arrayBuffer());
                const delays=[];
                for(let i=0;i<bytes.length-7;i++)if(bytes[i]===33&&bytes[i+1]===249&&bytes[i+2]===4&&bytes[i+7]===0)
                    delays.push(bytes[i+4]+bytes[i+5]*256);
                if(delays.length!==fps||delays.reduce((n,d)=>n+d,0)!==100||delays.some(d=>d<=0))
                    throw Error('GIF timing '+delays.join());
                reports.push({fps,min:Math.min(...delays),max:Math.max(...delays),ticks:100});
                result.dispose();control.abort();
            }
            return reports;
        };
    });
    await measure('start');
    for(const format of formats){
        if(format==='gif'){
            const gif=await page.evaluate(()=>window.gifTest());
            console.log('gif',gif);checks.push({gif});report();continue;
        }
        for(let round=0;round<=rounds;round++){
            const label=format+'-'+round;
            console.log('encoding',label);
            const data=await page.evaluate(options=>window.encodeTest(options),{format,single:round===0});
            if(data.reason){console.log('unsupported',format,data.reason);checks.push({format,reason:data.reason});break}
            const {times,numbers,...summary}=data;
            if(round)await measure(label+'-ready',false);
            if(round<2){
                const name=label+'.'+data.extension;
                const pending=page.waitForEvent('download',{timeout:30000});
                await page.evaluate(name=>window.downloadTest(name),name);
                const file=await pending,path=join(dir,name);
                await file.saveAs(path);
                await file.delete();
                if(format==='png'){
                    const zip=unzipSync(readFileSync(path));
                    const timing=JSON.parse(new TextDecoder().decode(zip['timing.json']));
                    assert.equal(Object.keys(zip).length,data.frames+1);
                    assert.deepEqual(timing.times,times);
                    assert.equal(timing.duration,data.duration);
                }else Object.assign(summary,inspect(path,data));
            }
            console.log(label,summary);checks.push({label,...summary});
            await page.evaluate(()=>window.releaseTest());
            const after=await measure(label+'-released');
            assert(after.heap<32&&after.buffers<32,'unexpected retained JS allocations');
        }
    }
    assert.deepEqual(errors,[]);
    report();
}finally{await browser.close()}
