// Optional browser benchmark. Use a local File as a template for five
// pages of independent entries. Only the file picker is simulated.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {statSync} from 'node:fs';
import {resolve} from 'node:path';
import {withPreview} from './preview.mjs';
import {MiB,maxBytes} from '../src/archive.ts';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2).filter(arg=>arg!=='--timing-only');
const timingOnly=process.argv.includes('--timing-only');
assert(sample && statSync(sample).size<=maxBytes,'请提供单个可预览的测试模型');
const perPage=10;
await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader','--enable-precise-memory-info']});
    try{
        const page=await browser.newPage({viewport:{width:1600,height:1000},reducedMotion:'reduce'});
        const errors=[];
        let requests=0,workers=0,live=0,concurrency=0;
        page.on('worker',worker=>{
            workers++;
            concurrency=Math.max(concurrency,++live);
            worker.on('close',()=>live--);
        });
        page.on('pageerror',e=>errors.push(e.message));
        page.on('request',r=>{if(r.url().startsWith(url+'/api/normalize'))requests++});
        await page.goto(url);
        // Count actual copies of rendered frames, not animation names or UI
        // labels. Do not retain a DOM node after its gallery is gone.
        await page.evaluate(()=>{
            const copy=CanvasRenderingContext2D.prototype.drawImage;
            const meter=window.cardMeter={};
            window.startMeter=()=>{
                meter.start=meter.last=performance.now();
                meter.first=meter.max=meter.long=0;
                meter.draws={};
            };
            window.startMeter();
            CanvasRenderingContext2D.prototype.drawImage=function(...args){
                const result=copy.apply(this,args);
                const index=this.canvas.closest('.model-card')?.dataset.index;
                if(index){
                    meter.first ||= Math.round(performance.now()-meter.start);
                    meter.draws[index]=(meter.draws[index]||0)+1;
                }
                return result;
            };
            function frame(t){
                const dt=t-meter.last;
                meter.max=Math.max(meter.max,Math.round(dt));
                if(dt>50.5)meter.long++;
                meter.last=t;
                requestAnimationFrame(frame);
            }
            requestAnimationFrame(frame);
        });
        const client=await page.context().newCDPSession(page);
        const picker=await page.evaluateHandle(()=>{
            const input=document.createElement('input');
            input.type='file';
            return input;
        });
        await picker.asElement().setInputFiles(resolve(sample));
        await picker.evaluate((input,n)=>{
            const template=input.files[0];
            let stamp=0;
            window.showDirectoryPicker=async()=>({
                name:'内存测试',kind:'directory',async *values(){
                    stamp++;
                    for(let i=0;i<n;i++){
                        const name=i+'-'+template.name;
                        yield {kind:'file',name,getFile:()=>new File([template],name,{lastModified:stamp})};
                    }
                }
            });
        },perPage*5);
        await picker.dispose();
        const metrics=async()=>{
            const {usedSize,backingStorageSize=0}=await client.send('Runtime.getHeapUsage');
            return [usedSize,backingStorageSize].map(n=>+(n/MiB).toFixed(1));
        };
        const collect=async()=>{
            await client.send('HeapProfiler.collectGarbage');
            return metrics();
        };
        const baseline=await collect(),peak=[...baseline];
        let sampling=false;
        const timer=setInterval(async()=>{
            if(sampling)return;
            sampling=true;
            try{
                const values=await metrics();
                values.forEach((n,i)=>peak[i]=Math.max(peak[i],n));
            }catch(e){if(!page.isClosed())errors.push(e.message)}
            finally{sampling=false}
        },100);
        const step=async(label,operation,expected)=>{
            const old=await page.$('.model-card');
            await page.evaluate(()=>window.startMeter());
            const start=performance.now();
            await operation();
            if(old){
                await page.waitForFunction(card=>!card.isConnected,old);
                await old.dispose();
            }
            await page.waitForFunction(([n,count])=>document.querySelector('.pager [aria-current]')?.textContent===String(n)
                && (document.querySelector('.card-error')||document.querySelectorAll('.model-card canvas[data-animation]').length===count),
                [expected,perPage],{timeout:90000});
            assert.equal(await page.locator('.card-error').count(),0);
            assert.deepEqual(await page.locator('.model-card').evaluateAll(cards=>cards.map(c=>+c.dataset.index)),
                Array.from({length:perPage},(_,i)=>(expected-1)*perPage+i+1));
            assert.deepEqual(errors,[]);
            const elapsed=Math.round(performance.now()-start);
            const timings=await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>{
                const {first,max,long}=window.cardMeter;
                resolve({first,max,long});
            }))));
            console.log(label,elapsed+'ms',timings,await collect(),'MiB after GC');
        };
        const button=name=>page.getByRole('button',{name,exact:true}).first().click();
        async function checkPlayback(){
            const mode=async strategy=>{
                await button('设置');
                const dialog=page.getByRole('dialog',{name:'设置'});
                await dialog.getByRole('button',{name:'预览与性能'}).click();
                await dialog.getByLabel('播放策略').selectOption(strategy);
                if(strategy!=='still')await dialog.getByRole('combobox',{name:'悬停或选中',exact:true}).selectOption('20');
                await dialog.getByRole('button',{name:'保存设置'}).click();
                await dialog.waitFor({state:'hidden'});
                assert.equal(await page.locator('.pager [aria-current]').innerText(),'5');
            };
            const measure=async()=>{
                await page.evaluate(()=>window.startMeter());
                await page.waitForTimeout(550);
                return page.evaluate(()=>window.cardMeter.draws);
            };
            await mode('interactive');
            await button('播放预览');
            await page.mouse.move(0,0);
            assert.deepEqual(await measure(),{});
            const card=page.locator('.model-card').first();
            await card.hover();
            const hover=await measure();
            assert.deepEqual(Object.keys(hover),['41']);
            assert(hover[41]>0 && hover[41]<=14,'未正确应用悬停帧率');
            await page.mouse.move(0,0);
            await page.locator('.model-card').nth(1).focus();
            const focus=await measure();
            assert(focus[42]>0);
            assert(Object.keys(focus).every(k=>k==='41'||k==='42'));
            await mode('still');
            await card.hover();
            assert.deepEqual(await measure(),{});
            assert(await page.getByRole('button',{name:'静态预览'}).isDisabled());
            await mode('all');
            const all=await measure();
            assert.equal(Object.keys(all).length,perPage);
            await button('暂停预览');
            assert.deepEqual(await measure(),{});
            console.log('Playback: interactive hover',hover[41],'focus',focus[42],'all',Object.keys(all).length,'static and paused 0');
        }
        try{
            console.log('Timings in ms, first card drawn / max RAF gap / gaps over 50 ms');
            console.log('Model MiB',+(statSync(sample).size/MiB).toFixed(2),'[JS heap, backing storage] baseline',baseline);
            const turn=n=>page.locator('.pager button').getByText(String(n),{exact:true}).click();
            await step('cold open to page 5',async()=>{await button('选择文件夹');await turn(5)},5);
            await step('rapid turns to page 5',async()=>{
                for(const n of [1,5,2,4,1,5])await turn(n);
            },5);
            if(!timingOnly)await checkPlayback();
            for(const n of [2,3,1])await step('page '+n,()=>page.locator('.pager button').getByText(String(n),{exact:true}).click(),n);
            for(const i of [1,2,3])await step('refresh '+i,()=>button('刷新列表'),1);
            await turn(5);
            await page.locator('.tabs .tab-close').first().click();
            await page.locator('.model-grid').waitFor({state:'detached'});
            // Viewport retains the shared renderer for 200 ms across page turns.
            // Sample again after the grace period and any queued canvas disposal.
            const immediate=await collect();
            await page.waitForTimeout(500);
            const closed=await collect();
            console.log('peak',peak,'at close',immediate,'after disposal',closed,'MiB, native normalizations',requests,{workers,concurrency,live});
            assert(closed[0]<baseline[0]+32,'closed gallery retained a page of models');
            assert.equal(live,0,'worker did not terminate');
            assert.deepEqual(errors,[]);
        }finally{clearInterval(timer)}
    }finally{await browser.close()}
},root?resolve(root):undefined);
