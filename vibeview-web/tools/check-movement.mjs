// Optional local test with a player that supplies a 0.75 s main/jump.
// Measure the rendered silhouette in the WebGL canvas, independent of the UI.
import {withPreview} from './preview.mjs';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {mkdirSync,statSync} from 'node:fs';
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
            if(statSync(model).isDirectory()){
                await page.locator('input[webkitdirectory]').setInputFiles(resolve(model));
                await page.locator('.model-card').first().click();
            }else await page.locator('input[accept]').setInputFiles(resolve(model));
            await page.locator('.canvas canvas').waitFor({timeout:60000});
            await page.getByRole('radio',{name:'游戏模式'}).check();
            await page.locator('.movement-pad').waitFor();
            await page.getByRole('button',{name:'地面网格'}).click();
            // The high-contrast streaks also pass the alpha threshold.
            // Only measure geometry when determining the player's center.
            await page.getByRole('checkbox',{name:'速度线'}).uncheck();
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
                    // A moving tail can change the outer box by tens of
                    // pixels without moving the player. Compare the median
                    // scanline center while retaining the full clip bounds.
                    const centers=[];
                    for(let y=top;y<=bottom;y+=2){
                        let a=left,b=right;
                        while(a<=b && data[(y*w+a)*4+3]<170)a+=2;
                        while(b>=a && data[(y*w+b)*4+3]<170)b-=2;
                        if(a<=b)centers.push((a+b)/2);
                    }
                    centers.sort((a,b)=>a-b);
                    window.playerBounds={left,right,top,bottom,w,h,center:centers[Math.floor(centers.length/2)]};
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
                await page.screenshot({path:join(out,index+'-'+name+'.png')});
                assert(r.left>0 && r.left<r.right && r.right<r.w-2 && r.top>0 && r.top<r.bottom && r.bottom<r.h-2,name+' 模型超出视口或未渲染');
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
            // The 0.75 s loop stays folded through its endpoint. Ground
            // contact occurs between ticks 17 and 18 (0.561 s, 0.594 s).
            assert(times.length && times.every((v,i)=>!i||v>=times[i-1]));
            assert(times.at(-1)>=.49 && times.at(-1)<=.57,'跳跃应持续到接近触地，不能在地面继续播放');
            const contact=trace.slice(18-9);
            assert(contact.every(r=>r.name==='main/idle'),'触地时没有切回待机');
            assert(contact.slice(1).every(r=>Math.abs(r.bottom-origin.bottom)<=8),'触地后脚底未回到站立高度');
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
            const center=r=>r.center;
            console.log('横向中心',...[origin,walk,run,fly,held,returned].map(center));
            assert(center(walk)<center(origin)-15 && center(run)<center(walk)-5 && center(fly)<center(run)-5);
            assert(Math.abs(center(fly)-center(held))<15,'持续按键时未停在有限距离内');
            assert(Math.abs(center(returned)-center(origin))<15,'松开后未回到起点');
            const scene=page.getByLabel('模拟场景');
            const check=async name=>{
                await tick();
                assert.equal(await scene.inputValue(),name);
            };
            const refit=async name=>{
                await page.getByRole('button',{name:'适应视图'}).press('Enter');
                await sample(name+'-refit',12);
            };
            const stayVisible=async(count,name)=>{
                for(let i=0;i<count;i++){
                    const p=await tick();
                    assert(p.bottom<p.h-2 && p.top>0 && p.left>0 && p.right<p.w-2 && p.right>p.left,name+'时碰到边缘，第 '+i+' 帧');
                }
            };
            for(const [key,still,moving] of [['f','fly','fly'],['v','swim_stand','swim'],['c','climbing','climb']]){
                await page.keyboard.down(key);
                await page.keyboard.down(key); // OS repeat should not toggle it off.
                await page.keyboard.up(key);
                await check(still);
                if(key==='f'){
                    const hover=await sample('hover',30);
                    assert(hover.bottom<origin.bottom-10,'静止飞行没有离地');
                    assert.equal(await page.locator('.travel-speed output').nth(1).innerText(),'0.00');
                }
                await page.keyboard.down('w');
                await check(moving);
                if(key==='c'){
                    await stayVisible(35,'匍匐移动');
                    await sample('crawl-forward',1);
                }
                if(key==='v'){
                    await sample('swim',20);
                    await refit('swim');
                }
                await page.keyboard.up('w');
                await check(still);
                if(key==='c'){
                    await sample('crawl',10);
                    await refit('crawl');
                }
                if(key==='f'){
                    await page.keyboard.press('f');
                    await check('elytra_fly');
                    await sample('elytra',21);
                    await page.keyboard.down('Shift');
                    await stayVisible(26,'鞘翅下降');
                    await sample('elytra-dive',1);
                    await page.keyboard.up('Shift');
                    await refit('elytra');
                    await page.keyboard.down('a');
                    await check('elytra_fly');
                    await page.keyboard.up('a');
                    await check('elytra_fly');
                }
                await page.keyboard.press(key);
                await check('idle');
                await sample(key==='c'?'stand':key==='f'?'land':'shore',24);
            }
            await scene.focus();
            await page.keyboard.press('c');
            await check('idle');
            await scene.blur();
            await page.keyboard.press('Control+c');
            await check('idle');
            // WebView2 can deliver the correct letter without a physical scan code.
            for(const [key,expected] of [['f','fly'],['F','elytra_fly'],['f','idle'],['c','climbing'],['c','idle']]){
                await page.evaluate(key=>{
                    for(const type of ['keydown','keyup']){
                        document.body.dispatchEvent(new KeyboardEvent(type,{key,code:'',cancelable:true,bubbles:true}));
                    }
                },key);
                await check(expected);
            }
            console.log('F 三档循环、V / C 切换、缺失键码、长按去重、松手保持和输入焦点隔离通过');
            assert.deepEqual(errors,[]);
            await page.close();
        }
    }finally{await browser.close()}
},process.env.YSM_TEST_WEB_ROOT);
