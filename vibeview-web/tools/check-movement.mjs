// Optional local test with a player that supplies a 0.75 s main/jump.
// Measure the rendered silhouette in the WebGL canvas, independent of the UI.
import {withPreview} from './v3-probe.mjs';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {mkdirSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [out,...models]=process.argv.slice(2);
assert(out && models.length,'请指定截图目录和模型文件');
mkdirSync(out,{recursive:true});
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    try{
        for(const [index,model] of models.entries()){
            const page=await browser.newPage({viewport:{width:1200,height:780}});
            const errors=[];
            page.on('pageerror',e=>errors.push(e.message));
            const t=Date.now();
            await page.clock.install({time:new Date(t)});
            // Test-only readback. The normal compositor may discard the drawing
            // buffer before Playwright advances the next clock callback.
            await page.addInitScript(()=>{
                const get=HTMLCanvasElement.prototype.getContext;
                HTMLCanvasElement.prototype.getContext=function(kind,options){
                    return get.call(this,kind,kind==='webgl2'?{...options,preserveDrawingBuffer:true}:options);
                };
            });
            await page.goto(url);
            await page.locator('input[accept]').setInputFiles(resolve(model));
            await page.locator('.canvas canvas').waitFor({timeout:60000});
            await page.getByRole('radio',{name:'游戏模式'}).check();
            await page.locator('.movement-pad').waitFor();
            await page.getByRole('button',{name:'地面网格'}).click();
            await page.mouse.click(100,230);
            await delay(700);
            await page.clock.pauseAt(new Date(t+120000));
            await page.evaluate(()=>{
                const canvas=document.querySelector('.canvas canvas');
                const copy=document.createElement('canvas');
                const w=copy.width=canvas.width,h=copy.height=canvas.height;
                const ctx=copy.getContext('2d',{willReadFrequently:true});
                function measure(){
                    ctx.clearRect(0,0,w,h);
                    ctx.drawImage(canvas,0,0);
                    const data=ctx.getImageData(0,0,w,h).data;
                    let left=w,top=h,right=0,bottom=0;
                    for(let y=0;y<h;y+=2)for(let x=0;x<w;x+=2){
                        if(data[(y*w+x)*4+3]<170)continue;
                        left=Math.min(left,x);right=Math.max(right,x);
                        top=Math.min(top,y);bottom=Math.max(bottom,y);
                    }
                    window.playerBounds={left,right,top,bottom,w,h};
                    requestAnimationFrame(measure);
                }
                requestAnimationFrame(measure);
            });
            const tick=async(ms=33)=>{
                await page.clock.fastForward(ms);
                await delay(16);
                return page.evaluate(()=>({...window.playerBounds,
                    name:document.querySelector('.simulation .stats').textContent.split(' ')[0],
                    clip:parseFloat(document.querySelector('footer output').textContent)}));
            };
            const sample=async(name,count)=>{
                let r;
                for(let i=0;i<count;i++)r=await tick();
                console.log(index,name,r.name,r.clip,r.left,r.right,r.top,r.bottom);
                assert(r.left>0 && r.left<r.right && r.right<r.w-2 && r.top>0 && r.top<r.bottom && r.bottom<r.h-2,name+' 模型超出视口或未渲染');
                await page.screenshot({path:join(out,index+'-'+name+'.png')});
                return r;
            };
            const origin=await sample('idle',14);
            await page.keyboard.press('Space');
            const apex=await sample('jump',9);
            assert(apex.bottom<origin.bottom-25,'起跳高度不足');
            const trace=[apex];
            for(let i=0;i<19;i++)trace.push(await tick());
            const times=trace.filter(r=>r.name==='main/jump').map(r=>r.clip);
            console.log('跳跃进度',times.join(','));
            assert(times.length && times.every((v,i)=>!i||v>=times[i-1]) && times.at(-1)===.75);
            await page.keyboard.down('d');
            const walk=await sample('walk',20);
            await page.keyboard.press('r');
            const run=await sample('run',21);
            await page.keyboard.press('Space');
            await sample('running-jump',9);
            await page.keyboard.press('f');
            const fly=await sample('fly',30);
            const held=await sample('held',28);
            await page.keyboard.up('d');
            await page.keyboard.down('w');
            await page.keyboard.down('Shift');
            await sample('descent',22);
            await page.keyboard.up('Shift');
            await page.keyboard.up('w');
            await page.keyboard.press('g');
            const returned=await sample('rest',35);
            const center=r=>(r.left+r.right)/2;
            console.log('横向中心',...[origin,walk,run,fly,held,returned].map(center));
            assert(center(walk)<center(origin)-15 && center(run)<center(walk)-5 && center(fly)<center(run)-5);
            assert(Math.abs(center(fly)-center(held))<15,'持续按键时未停在有限距离内');
            assert(Math.abs(center(returned)-center(origin))<15,'松开后未回到起点');
            assert.deepEqual(errors,[]);
            await page.close();
        }
    }finally{await browser.close()}
});
