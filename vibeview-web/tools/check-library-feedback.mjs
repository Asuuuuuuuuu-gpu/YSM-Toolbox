// Exercise both library modals with synthetic source models. No user content
// or existing preferences are used. All downloads stay in a temporary profile.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'gallery-notices-'));
console.log(out);
const json=o=>strToU8(JSON.stringify(o));
function fixture(){
    const files={};
    for(let i=1;i<=8;i++){
        const name='测试方块 '+i;
        files[name+'.zip']=zipSync({
            'ysm.json':json({spec:2,metadata:{name},properties:{thumbnail:'square.png'},
                files:{player:{model:{main:'geo.json',arm:'geo.json'},texture:['square.png'],animation:{main:'anim.json'}}}}),
            'geo.json':json({format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.cube',
                texture_width:16,texture_height:16},bones:[{name:'root',pivot:[0,0,0],
                    cubes:[{origin:[-1,0,-1],size:[2,2,2],uv:[0,0]}]}]}]}),
            'anim.json':json({animations:{idle:{animation_length:1,loop:true,anim_time_update:i===1?'q.anim_time+0.2':undefined}}}),
            'square.png':pixel,
        });
    }
    return {name:'模型样例.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(files))};
}
await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({acceptDownloads:true,reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    const results=[],errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const click=name=>page.getByRole('button',{name,exact:true}).click();
    const sample=async(kind,file)=>{
        const note=page.locator('.feedback-note[data-kind='+kind+']');
        await note.waitFor();
        const data=await note.evaluate(el=>{
            const rect=n=>n.getBoundingClientRect();
            const rail=rect(document.querySelector('.topbar')),library=rect(document.querySelector('.library:not([hidden])'));
            const dialog=el.closest('dialog');
            const frame=rect(el),bar=el.querySelector('.feedback-track>div'),animation=bar.getAnimations()[0];
            const clear=n=>{
                const other=rect(n);
                return !other.width||frame.right<=other.left||frame.left>=other.right||frame.top>=other.bottom||frame.bottom<=other.top;
            };
            return {x:frame.left,y:frame.top,rail:rail.right,origin:[library.left,library.top],
                modal:!!dialog,clear:dialog?clear(dialog):[...document.querySelectorAll('.library-head button,.library-tools button')].every(clear),
                pointer:getComputedStyle(el).pointerEvents,start:animation.startTime,duration:animation.effect.getTiming().duration,
                remaining:rect(bar).width/rect(bar.parentElement).width,scroll:document.querySelector('.library-scroll').scrollTop};
        });
        if(file)await page.screenshot({path:join(out,file+'.png')});
        return data;
    };
    try{
        await page.goto(url);
        await page.locator('input[accept]').first().setInputFiles(fixture());
        await page.locator('.library:visible').waitFor();
        for(const [width,height,open] of [[1280,840,false],[1280,840,true],[1440,920,false],[1440,920,true],
            [1920,1080,false],[1920,1080,true],[390,844,false],[320,568,false]]){
            await page.setViewportSize({width,height});
            const rail=page.locator('.rail-toggle');
            if(await rail.isVisible()&&await rail.getAttribute('aria-expanded')!==String(open))await rail.click();
            const day=width>500?!open:width===390;
            if(await page.locator('main').getAttribute('data-theme')!==(day?'day':'night'))await click('切换明暗主题');
            const save=async kind=>{
                const id=width+'-'+(open?'expanded':'compact')+'-'+kind;
                const during=await sample(kind,id+'-open');
                await click('关闭');
                const after=await sample(kind,id+'-closed');
                console.log(id,during.x,during.y,'->',after.x,after.y,'rail',after.rail);
                results.push({id,width,kind,during,after});
            };
            await click('批量导出');await click('全部源模型');await click('导出所选 · 8');
            await click('开始导出');await save('warning');
            if(width<=500){
                const scroller=page.locator('.library-scroll');
                await scroller.evaluate(el=>el.scrollTop=el.scrollHeight);
                const moved=await sample('warning');
                assert(moved.scroll>0);
                assert.equal(moved.y,results.at(-1).after.y);
            }
            await click('退出选择');
            await click('制作模型包');
            if(!open){
                await page.locator('.pack-dialog summary').click();
                await click('添加语言');await page.getByLabel('翻译名称').fill('Demo');
                await page.getByLabel('语言代码').fill('bad code');await click('下载 ZIP');
                await save('error');
            }else{
                const [download]=await Promise.all([page.waitForEvent('download'),click('下载 ZIP')]);
                assert.equal(await download.failure(),null);
                await save('success');
            }
        }
        for(const {width,id,during,after,kind} of results){
            assert(during.modal&&!after.modal,id);
            assert.equal(during.start,after.start,id);
            assert.equal(during.duration,kind==='success'?1500:5200);
            assert(during.remaining>after.remaining,id);
            for(const position of [during,after]){
                assert(position.clear,id);
                assert.equal(position.pointer,'none');
                assert(position.x>=position.rail,id);
            }
            if(width>=1280){
                assert.deepEqual([during.x,during.y],[after.x,after.y],id);
                assert.deepEqual([after.x,after.y],after.origin.map(n=>n+10),id);
            }
        }
        assert.deepEqual(errors,[]);
    }finally{
        writeFileSync(join(out,'positions.json'),JSON.stringify({results,errors},null,2));
        await browser.close();
    }
},process.argv[2]?resolve(process.argv[2]):undefined);
