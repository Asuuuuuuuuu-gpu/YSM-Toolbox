// Optional browser benchmark. Use a local File as a template for three
// pages of independent entries. Only the file picker is simulated.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {statSync} from 'node:fs';
import {resolve} from 'node:path';
import {withPreview} from './preview.mjs';
import {MiB,maxBytes} from '../src/archive.ts';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2);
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
        },perPage*3);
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
            const start=performance.now();
            const old=await page.locator('.model-card').first().elementHandle({timeout:400}).catch(()=>null);
            await operation();
            if(old){
                await page.waitForFunction(card=>!card.isConnected,old);
                await old.dispose();
            }
            await page.waitForFunction(([n,count])=>document.querySelector('.pager [aria-current]')?.textContent===String(n)
                && (document.querySelector('.card-error')||document.querySelectorAll('.model-card canvas[data-animation]').length===count),
                [expected,perPage],{timeout:90000});
            assert.equal(await page.locator('.card-error').count(),0);
            assert.deepEqual(errors,[]);
            const elapsed=Math.round(performance.now()-start);
            console.log(label,elapsed+'ms',await collect(),'MiB after GC');
        };
        const button=name=>page.getByRole('button',{name,exact:true}).first().click();
        try{
            console.log('Model MiB',+(statSync(sample).size/MiB).toFixed(2),'[JS heap, backing storage] baseline',baseline);
            await step('open',()=>button('选择文件夹'),1);
            for(const n of [2,3,1])await step('page '+n,()=>page.locator('.pager button').getByText(String(n),{exact:true}).click(),n);
            for(const i of [1,2,3])await step('refresh '+i,()=>button('刷新列表'),1);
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
