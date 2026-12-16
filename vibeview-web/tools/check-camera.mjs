// Exercise the built viewer without injecting application state. Optional
// arguments select the web root and screenshots for the same desktop test.
import {createRequire} from 'node:module';
import {mkdirSync} from 'node:fs';
import {join,resolve} from 'node:path';
import assert from 'node:assert/strict';
import {withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [model,root='vibeview-web/dist',out]=process.argv.slice(2);
assert(model,'请指定可使用游戏与物理模式的玩家模型');
if(out)mkdirSync(out,{recursive:true});
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    try{
        const errors=[];
        const page=await browser.newPage({viewport:{width:1200,height:780},reducedMotion:'reduce'});
        page.on('pageerror',e=>errors.push(e.message));
        page.on('console',e=>{if(e.type()==='error')errors.push(e.text().slice(0,500))});
        const button=name=>page.getByRole('button',{name,exact:true});
        await page.addInitScript(()=>{
            const prototype=WebGL2RenderingContext.prototype,draw=prototype.drawElements;
            window.draws=0;
            prototype.drawElements=function(...args){
                if(this.canvas.closest('.canvas'))window.draws++;
                return draw.apply(this,args);
            };
        });
        await page.goto(url);
        await page.locator('input[accept]').first().setInputFiles(resolve(model));
        const canvas=page.locator('.canvas canvas');
        await canvas.waitFor({timeout:60000});
        await page.waitForFunction(()=>window.draws>0);
        const count=()=>page.evaluate(()=>window.draws);
        const settle=()=>page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(()=>done()))));
        const idle=async()=>{
            await page.waitForTimeout(350);
            const before=await count();
            await page.waitForTimeout(260);
            assert.equal(await count(),before,'静止画面没有停止重绘');
        };
        const axis=name=>button('对齐 '+name+' 轴');
        const direction=()=>page.locator('.axis-orbit g circle').evaluateAll(nodes=>
            nodes.map(n=>['cx','cy'].map(a=>Number(n.getAttribute(a)).toFixed(3))));
        const drag=async(button,modifier,x=.5)=>{
            const rect=await canvas.boundingBox();
            await page.mouse.move(rect.x+rect.width*x,rect.y+rect.height*.45);
            if(modifier)await page.keyboard.down(modifier);
            await page.mouse.down({button});
            await page.mouse.move(rect.x+rect.width*x+60,rect.y+rect.height*.45+18,{steps:5});
            await page.mouse.up({button});
            if(modifier)await page.keyboard.up(modifier);
            await settle();
        };
        const fit=button('适应视图');
        await button('地面网格').click();
        await idle();
        const rest=await canvas.screenshot();
        for(const mode of ['阅览模式','游戏模式','物理模式']){
            await page.getByRole('radio',{name:mode}).check();
            for(const modifier of ['', 'Shift','Control','Meta']){
                await fit.click();
                await settle();
                const original=await direction();
                await drag('left',modifier,modifier==='Shift'?.09:.5);
                assert.deepEqual(await direction(),original,mode+' 左键意外旋转 '+modifier);
                if(mode==='阅览模式')assert(!rest.equals(await canvas.screenshot()),'左键未平移');
                await drag('right',modifier);
                assert.notDeepEqual(await direction(),original,mode+' 右键未旋转 '+modifier);
            }
            for(const name of ['X','Y','Z']){
                const point=axis(name);
                await point.click();
                await settle();
                assert.equal(await point.getAttribute('aria-pressed'),'true');
                assert.equal(await point.textContent(),name);
                await point.click();
                await settle();
                assert.equal(await point.textContent(),'−'+name);
                await point.press('Enter');
                await settle();
                assert.equal(await point.textContent(),name);
            }
            await button('旋转视角').press('Home');
            await settle();
            assert.equal(await page.locator('.axis-point[aria-pressed=true]').count(),0);
            if(out)await page.screenshot({path:join(out,mode+'.png')});
            if(mode==='游戏模式'){
                await button('暂停').click();
                await idle();
                const initial=await count();
                await axis('X').click();
                await settle();
                assert(await count()>initial,'暂停后相机操作没有重绘');
                await button('播放').click();
            }
            console.log(mode,'左右键、组合键、六向对齐与复位通过');
        }
        await page.getByRole('radio',{name:'阅览模式'}).check();
        await idle();
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
},resolve(root));
