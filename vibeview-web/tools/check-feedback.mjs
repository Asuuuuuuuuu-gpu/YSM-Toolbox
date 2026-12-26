// Local Edge regression for the shared notices. Model downloads are confined
// to Playwright's temporary context. The failed service reply is deliberate.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {zipSync,strToU8} from 'fflate';
import {pixel,withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2);
if(!sample)throw Error('Pass a humanoid source ZIP with main/idle and optionally the local web build');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'notices-'));
console.log('Output',out);
const json=value=>strToU8(JSON.stringify(value));
function source(name,incompatible=false){
    const files={
        'ysm.json':json({spec:2,metadata:{name},properties:{thumbnail:'solid.png'},
            files:{player:{model:{main:'geo.json',arm:'geo.json'},texture:['solid.png'],animation:{main:'anim.json'}}}}),
        'geo.json':json({format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.test',
            texture_width:16,texture_height:16},bones:[{name:'root',pivot:[0,0,0],
                cubes:[{origin:[-1,0,-1],size:[2,5,2],uv:[0,0]}]}]}]}),
        'solid.png':pixel,
        'anim.json':json({animations:{idle:{animation_length:1,loop:true,
            anim_time_update:incompatible?'q.anim_time+0.2':undefined}}})
    };
    return {name:name+'.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(files))};
}

await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1360,height:880},hasTouch:true,acceptDownloads:true});
    page.setDefaultTimeout(9000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const button=name=>page.getByRole('button',{name,exact:true});
    const click=name=>button(name).click();
    const mode=name=>page.getByRole('radio',{name:name+'模式'}).check();
    const note=page.locator('.feedback-note');
    const open=async sample=>{
        await page.locator('input[accept]').first().setInputFiles(sample);
        if(sample.name)await page.getByRole('tab',{name:sample.name.slice(0,-4)}).waitFor();
        await button('游戏外导出').waitFor();
    };
    const dialog=page.locator('dialog.export-dialog[open]');
    const panel=page.locator('.pose-panel:visible');
    const shot=name=>page.screenshot({path:join(out,name+'.png')});
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const silent=async()=>{await settle();assert.equal(await note.count(),0)};
    const timing=()=>note.evaluate(el=>{
        const a=el.querySelector('.feedback-track>div').getAnimations()[0];
        return [a.startTime,a.effect.getTiming().duration];
    });
    async function measure(){
        const {elapsed,samples}=await note.evaluate(async el=>{
            const fill=el.querySelector('.feedback-track>div'),track=fill.parentElement;
            const animation=fill.getAnimations()[0],start=animation.startTime;
            const duration=animation.effect.getTiming().duration;
            const ended=new Promise(resolve=>{
                const observer=new MutationObserver(()=>{
                    if(!el.isConnected){observer.disconnect();resolve(performance.now()-start)}
                });
                observer.observe(el.parentElement,{childList:true});
            });
            const samples=[];
            for(const part of [.25,.6,.94]){
                await new Promise(r=>setTimeout(r,start+duration*part-performance.now()));
                await new Promise(r=>requestAnimationFrame(r));
                const box=fill.getBoundingClientRect(),full=track.getBoundingClientRect();
                samples.push({ms:performance.now()-start,left:box.left,offset:box.left-full.left,width:box.width,full:full.width});
            }
            return {elapsed:await ended,samples};
        });
        console.log('Green elapsed (ms)',elapsed,'error',elapsed-1500,'progress samples',samples);
        assert(Math.abs(elapsed-1500)<100);
        for(const s of samples){
            assert.equal(s.offset,0);
            assert.equal(s.left,samples[0].left);
            assert(Math.abs(s.width/s.full-(1-s.ms/1500))<.06);
        }
    }
    async function check(kind,pattern,name,modal=false){
        await page.locator('.feedback-note[data-kind='+kind+']').waitFor();
        await settle();
        assert.equal(await note.count(),1);
        const text=await note.innerText();
        assert.match(text,pattern);
        const result=await note.evaluate(el=>{
            const d=el.closest('dialog'),stage=document.querySelector('.stage');
            const rect=n=>n?.getBoundingClientRect(),r=rect(el);
            const x=r.left+r.width/2,y=r.top+r.height/2;
            const clear=t=>!t||r.bottom<=t.top||r.top>=t.bottom||r.left>=t.right||r.right<=t.left;
            return {modal:!!d,readable:r.top>=0&&r.right<=innerWidth&&r.bottom<=innerHeight&&r.left>=0,
                free:getComputedStyle(el).pointerEvents==='none'&&!el.contains(document.elementFromPoint(x,y))&&!el.contains(document.activeElement),
                accessible:!!el.closest('[aria-live]'),dialog:clear(rect(d)),toolbar:clear(rect(stage?.querySelector('.viewport-actions'))),
                offset:stage?[Math.round(r.left-rect(stage).left),Math.round(r.top-rect(stage).top)]:[]};
        });
        assert.equal(result.modal,modal);
        assert(result.free&&result.readable&&result.accessible&&result.dialog&&result.toolbar,JSON.stringify(result));
        if(!modal)assert.deepEqual(result.offset,[10,page.viewportSize().width<1000?52:10]);
        console.log(name,text,result.offset);
        await shot(name);
    }
    try{
        await page.goto(url);
        await open(resolve(sample));
        await page.getByLabel('动画点播').selectOption('main/idle');
        await mode('姿态');
        await click('适应视图');
        await click('切换 IK');await click('切换 IK');
        await panel.getByRole('radio',{name:'取消角度锁定'}).check();
        await settle();
        const point=await page.locator('.pose-overlay:visible').evaluate(el=>{
            const l=el.querySelector('[data-target=leftAnkle] line');
            const r=el.getBoundingClientRect();
            return {x:r.left+Number(l.getAttribute('x2')),y:r.top+Number(l.getAttribute('y2'))};
        });
        await page.mouse.move(point.x,point.y);
        await page.mouse.down({button:'right'});await page.mouse.move(point.x+95,point.y-10,{steps:6});await page.mouse.up({button:'right'});
        await click('撤销');await click('重做');await silent();
        await panel.getByRole('radio',{name:'人体限角'}).check();
        await check('warning',/膝盖.*保留/,'pose-warning');
        assert.equal((await timing())[1],5200);
        await click('恢复定格');
        const start=await timing();
        assert.equal(start[1],1500);
        await click('恢复定格');
        assert.deepEqual(await timing(),start);
        await check('success',/已恢复/,'pose-success');
        await measure();
        await click('恢复定格');
        await mode('阅览');await silent();
        await mode('姿态');await click('恢复定格');
        await click('高清截图');
        await page.getByRole('dialog',{name:'高清截图'}).waitFor();
        await silent();
        await click('取消');await silent();
        await page.emulateMedia({reducedMotion:'reduce'});
        await page.setViewportSize({width:390,height:844});
        await click('切换明暗主题');
        await click('恢复定格');
        await check('success',/已恢复/,'pose-mobile');
        assert.equal(await note.evaluate(n=>getComputedStyle(n).animationName),'none');
        await note.waitFor({state:'detached',timeout:4500});
        await click('恢复定格');
        await open(source('兼容测试',true));await silent();
        await click('游戏外导出');
        await check('warning',/不兼容/,'export-mobile',true);
        await page.setViewportSize({width:320,height:568});
        await check('warning',/不兼容/,'export-small',true);
        await page.setViewportSize({width:1360,height:880});
        await check('warning',/不兼容/,'export-warning',true);
        const warning=await timing();
        await dialog.getByRole('button',{name:'关闭'}).click();
        await check('warning',/不兼容/,'after-close');
        assert.deepEqual(await timing(),warning);
        await page.getByRole('tab').first().click();await silent();
        await page.getByRole('tab').last().click();await silent();
        await click('游戏外导出');
        await note.waitFor();
        await note.waitFor({state:'detached',timeout:6500});
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});await silent();

        await click('切换明暗主题');
        await open(source('导出测试'));await click('游戏外导出');
        const send=dialog.locator('button[type=submit]');
        await page.route('**/api/export/mxc',route=>route.fulfill({status:503,body:'Local service unavailable'}),{times:1});
        await send.click();
        await check('error',/失败/,'export-error',true);
        assert.equal((await timing())[1],5200);
        assert(await dialog.locator('[role=alert]').count()>0);
        const [download]=await Promise.all([page.waitForEvent('download'),send.click()]);
        assert.equal(await download.failure(),null);
        await check('success',/已请求下载/,'export-success',true);
        await dialog.getByRole('button',{name:'关闭'}).click();
        await check('success',/已请求下载/,'export-result');
        await note.waitFor({state:'detached',timeout:4500});
        assert.deepEqual(errors,[]);
    }catch(e){
        console.log(errors,await dialog.allTextContents());
        await shot('error');
        throw e;
    }finally{await browser.close()}
},root?resolve(root):undefined);
