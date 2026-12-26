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
        const box=await canvas.boundingBox(),outside=await button('设置').boundingBox();
        const x=outside.x+outside.width/2,y=outside.y+outside.height/2;
        assert(x<box.x||y<box.y||x>box.x+box.width||y>box.y+box.height,'松键点必须在画布外');
        const beginRight=async()=>{
            await page.mouse.move(box.x+box.width*.52,box.y+box.height*.48);
            await page.mouse.down({button:'right'});
        };
        await page.evaluate(()=>{
            window.nativeMenus=[];
            window.addEventListener('contextmenu',e=>{if(e.isTrusted)window.nativeMenus.push(e)},true);
            window.addEventListener('pointerdown',e=>{if(e.isTrusted)window.pointer=e.pointerId},true);
        });
        await beginRight();
        await page.mouse.move(x,y,{steps:4});
        await page.mouse.up({button:'right'});
        await settle();
        const native=await page.evaluate(()=>window.nativeMenus.map(e=>e.defaultPrevented));
        assert(native.length&&native.every(Boolean),'右键拖出画布后松开弹出菜单');
        // Edge may issue the trusted menu at press time. Replay the other
        // platform order on a control, while the same real drag is active.
        for(const last of ['pointerup','pointercancel','lostpointercapture','blur','pointerdown']){
            await beginRight();
            const flags=await button('设置').evaluate((button,last)=>{
                const init={bubbles:true,cancelable:true,pointerId:window.pointer,button:2,clientX:14,clientY:26};
                const input=document.createElement('input');
                document.body.append(input);
                const menu=(target,change={})=>!target.dispatchEvent(new PointerEvent('contextmenu',{...init,...change}));
                const flags=[menu(button),menu(input,{button:0}),menu(input,{pointerId:init.pointerId+1})];
                window.dispatchEvent(last==='blur'?new Event(last):new PointerEvent(last,init));
                if(last==='pointerup')window.dispatchEvent(new PointerEvent('lostpointercapture',init));
                flags.push(menu(input,{clientX:50}),menu(button),menu(input));
                input.remove();
                return flags;
            },last);
            await page.mouse.up({button:'right'});
            assert.deepEqual(flags,[true,false,false,false,last==='pointerup',false],last);
        }
        await fit.click();
        await settle();
        console.log('画布外松键、菜单时序、取消及普通控件菜单通过');
        const rest=await canvas.screenshot();
        for(const mode of ['阅览模式','游戏模式','物理模式']){
            await page.getByRole('radio',{name:mode}).check();
            for(const modifier of ['', 'Shift','Control','Meta']){
                await fit.click();
                await settle();
                const original=await direction();
                await drag('right',modifier,modifier==='Shift'?.09:.5);
                assert.deepEqual(await direction(),original,mode+' 右键意外旋转 '+modifier);
                if(mode==='阅览模式')assert(!rest.equals(await canvas.screenshot()),'右键未平移');
                await drag('left',modifier);
                assert.notDeepEqual(await direction(),original,mode+' 左键未旋转 '+modifier);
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
