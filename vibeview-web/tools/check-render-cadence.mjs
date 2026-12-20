// Compare preferred vs actual GPU, and submitted draws vs simulation work.
// No forced backend. Use --software only for comparison with older traces.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,statSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,site]=process.argv.slice(2);
assert(sample&&site,'请指定带 Jolt 的模型 ZIP 和静态站点目录');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'cadence-'));
console.log('Output',out);
const software=process.argv.includes('--software');
const summaries=[];
function meter(gpu){
    localStorage.setItem('ysm-toolbox',JSON.stringify({pageSize:10,libraryLayout:2,
        preview:{gpu,detailRate:0,rate:15,activeRate:15}}));
    let draws=[],rAF=[],start=0,serial=0,physics=0;
    const contexts=new WeakMap(),devices=[];
    const prototype=WebGL2RenderingContext.prototype;
    const clear=prototype.clear;
    prototype.clear=function(mask){
        if(mask&this.COLOR_BUFFER_BIT){
            let item=contexts.get(this);
            if(!item){
                const extension=this.getExtension('WEBGL_debug_renderer_info');
                item={id:++serial,adapter:extension?this.getParameter(extension.UNMASKED_RENDERER_WEBGL):'unknown',
                    gpu:this.getContextAttributes().powerPreference,detail:!!this.canvas.closest('.canvas')};
                devices.push(item);contexts.set(this,item);
            }
            const draw={id:item.id,calls:0,t:performance.now(),detail:item.detail};
            this.lastDraw=draw;draws.push(draw);
        }
        return clear.apply(this,arguments);
    };
    for(const name of ['drawArrays','drawElements','drawArraysInstanced','drawElementsInstanced']){
        const draw=prototype[name];
        prototype[name]=function(){
            if(this.lastDraw)this.lastDraw.calls++;
            return draw.apply(this,arguments);
        };
    }
    const copy=CanvasRenderingContext2D.prototype.drawImage;
    CanvasRenderingContext2D.prototype.drawImage=function(){
        const result=copy.apply(this,arguments);
        const index=this.canvas.closest('.model-card')?.dataset.index;
        if(index&&draws.length)Object.assign(draws.at(-1),{index:+index,t:performance.now()});
        return result;
    };
    const post=Worker.prototype.postMessage;
    Worker.prototype.postMessage=function(data){
        if(data instanceof Float32Array)physics++;
        return post.apply(this,arguments);
    };
    function frame(t){rAF.push(t);requestAnimationFrame(frame)}
    requestAnimationFrame(frame);
    window.reset=()=>{draws=[];rAF=[];start=performance.now();physics=0};
    window.report=()=>({start,elapsed:performance.now()-start,rAF,draws,devices,physics,
        stats:Object.fromEntries([...document.querySelectorAll('[data-stat]')].map(e=>[e.dataset.stat,e.innerText]))});
}
const ms=n=>Math.round(n*10)/10;
function gaps(t){
    const values=t.slice(1).map((v,i)=>v-t[i]).sort((a,b)=>a-b);
    assert(values.length);
    return {mean:ms((t.at(-1)-t[0])/values.length),p95:ms(values[Math.floor(.95*values.length)]),
        max:ms(values.at(-1)),over50:values.filter(v=>v>50.5).length};
}
await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio',
        ...(software?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[])]});
    try{
        for(const gpu of ['default','high-performance']){
            const page=await browser.newPage({viewport:{width:1600,height:1000},reducedMotion:'reduce'});
            const errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            await page.addInitScript(meter,gpu);
            await page.goto(url);
            const picker=await page.evaluateHandle(()=>Object.assign(document.createElement('input'),{type:'file'}));
            await picker.asElement().setInputFiles(resolve(sample));
            await picker.evaluate(input=>{
                const file=input.files[0];
                window.showDirectoryPicker=async()=>({kind:'directory',name:'测试',
                    async *values(){
                        for(let i=0;i<50;i++){
                            const name='sample-'+i+'.zip';
                            yield {kind:'file',name,getFile:()=>new File([file],name)};
                        }
                    }});
            });
            await picker.dispose();
            const click=name=>page.getByRole('button',{name,exact:true}).first().click();
            const reset=()=>page.evaluate(()=>window.reset());
            const read=async label=>{
                const record=await page.evaluate(()=>window.report());
                writeFileSync(join(out,gpu+'-'+label+'.json'),JSON.stringify(record));
                return record;
            };
            const summary={gpu,software,bytes:statSync(sample).size};
            const turn=n=>page.locator('.pager button').getByText(String(n),{exact:true}).click();
            const step=async(label,actions)=>{
                await reset();
                await actions();
                await page.waitForFunction(()=>document.querySelector('.pager [aria-current]')?.textContent==='5'&&
                    document.querySelectorAll('.model-card canvas[data-animation]').length===10,undefined,{timeout:90000});
                const {draws,rAF,start}=await read(label);
                const cards=draws.filter(d=>d.index>=41);
                assert.equal(new Set(cards.map(c=>c.index)).size,10);
                assert.equal(new Set(cards.slice(-10).map(c=>c.id)).size,1);
                summary[label]={first:ms(cards[0].t-start),all:ms(cards.at(-1).t-start),raf:gaps(rAF)};
            };
            await step('cold',async()=>{await click('选择文件夹');await turn(5)});
            await step('rapid',async()=>{for(const n of [1,5,2,4,1,5])await turn(n)});
            async function sampleDraws(label,detail){
                await page.waitForTimeout(600);
                await reset();
                await page.waitForTimeout(2400);
                const {draws,rAF,elapsed,physics,stats,devices}=await read(label);
                const series=draws.filter(d=>detail?d.detail:d.index===41);
                const ids=new Set(draws.filter(d=>detail?d.detail:d.index).map(d=>d.id));
                assert.equal(ids.size,1,'shared renderer count '+ids.size);
                assert(series.every(d=>d.calls>0));
                const {adapter,gpu}=devices.find(device=>device.id===series[0].id);
                summary[label]={adapter,gpu,elapsed:ms(elapsed),fps:ms(series.length*1000/elapsed),
                    calls:ms(series.reduce((n,d)=>n+d.calls,0)/series.length),gap:gaps(series.map(d=>d.t)),
                    raf:gaps(rAF),physics:ms(physics*1000/elapsed),stats};
                if(!detail)assert.equal(new Set(draws.map(d=>d.index)).size,10);
            }
            await click('播放预览');await page.mouse.move(0,0);
            await sampleDraws('gallery',false);
            await click('暂停预览');
            await page.locator('.model-card').first().click();
            await page.getByRole('radio',{name:'游戏模式'}).check();
            await page.locator('.jolt-angle').waitFor({timeout:20000});
            await page.locator('.cadence summary').click();
            await sampleDraws('unlimited',true);
            await click('设置');
            const dialog=page.getByRole('dialog',{name:'设置'});
            await dialog.getByRole('button',{name:'预览与性能'}).click();
            await dialog.getByLabel('绘制帧率上限').selectOption('24');
            await dialog.getByRole('button',{name:'保存设置'}).click();
            await dialog.waitFor({state:'hidden'});
            await sampleDraws('limited',true);
            assert(summary.limited.fps<=25&&summary.gallery.fps<=16);
            assert(summary.limited.physics>0&&summary.unlimited.physics>0);
            assert.deepEqual(errors,[]);
            summaries.push(summary);
            console.log(JSON.stringify(summary));
            writeFileSync(join(out,'summary.json'),JSON.stringify(summaries,null,2));
            await page.close();
        }
    }finally{await browser.close()}
},resolve(site));
