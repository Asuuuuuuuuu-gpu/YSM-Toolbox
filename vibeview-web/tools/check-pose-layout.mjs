// Run with a local 176-bone model. Only the isolated browser profile is changed.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,readFileSync} from 'node:fs';
import {unzipSync} from 'fflate';
import {join,resolve} from 'node:path';
import {withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root='vibeview-web/dist',second]=process.argv.slice(2);
assert(sample,'请指定 176 骨模型的源 ZIP');
const manifests=unzipSync(readFileSync(sample),{filter:entry=>/(^|\/)ysm\.json$/i.test(entry.name)});
const [manifest]=Object.values(manifests);
const expectedTitle=JSON.parse(new TextDecoder().decode(manifest)).metadata.name.replace(/§[0-9a-z]/gi,'').trim();
assert(expectedTitle,'源模型应声明名称');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'pose-layout-'));
console.log('Output',out);
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const errors=[];
    async function inspect(width,height,scale,touch=false,panelOnly){
        const page=await browser.newPage({viewport:{width,height},hasTouch:touch,deviceScaleFactor:scale,reducedMotion:'reduce'});
        page.setDefaultTimeout(7000);
        page.on('pageerror',err=>errors.push(err.message));
        const prefix=panelOnly?(panelOnly===sample?'sample176':'second')+'-'+width+'x'+height:width;
        const shot=name=>page.screenshot({path:join(out,prefix+'-'+name+'.png'),animations:'disabled'});
        const button=(name,within=page)=>within.getByRole('button',{name,exact:true});
        const hit=locator=>touch?locator.tap():locator.click();
        const click=(name,within)=>hit(button(name,within));
        const pose=page.locator('.pose-panel:visible');
        const field=name=>pose.getByLabel(name,{exact:true});
        const edit=async(name,v)=>{await field(name).fill(String(v));await field(name).press('Enter');await settle()};
        const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        // The overlay redraws its SVG children. Read its line and bounds in a single frame.
        const ankle=()=>page.locator('.pose-overlay:visible').evaluate(svg=>{
            const line=svg.querySelector('[data-target="leftAnkle"] line'),r=svg.getBoundingClientRect();
            return {x:r.x+Number(line.getAttribute('x2')),y:r.y+Number(line.getAttribute('y2'))};
        });
        async function cleanFooter(){
            const footer=page.locator('.pose-footer:visible');
            assert.equal((await footer.innerText()).replace(/\s/g,''),'撤销重做退出姿态');
            assert.doesNotMatch(await pose.innerText(),/横拖小腿|拖动手腕|拖动连线|本次预览/);
        }
        async function checkIsolation(){
            const tree=pose.locator('.pose-tree');
            const {x,y}=await ankle();
            if(touch)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:'right'});
            await field('侧摆').waitFor();
            const reaches=async()=>pose.locator('.pose-isolate button').evaluateAll(items=>items.map(el=>{
                const b=el.getBoundingClientRect();
                return [b.top+1,b.top+b.height/2,b.bottom-2].every(y=>el.contains(document.elementFromPoint(b.x+b.width/2,y)));
            }));
            for(const state of ['fk','ik','locked']){
                if(state==='ik')await click('切换 IK',pose);
                if(state==='locked')await hit(field('锁定角度'));
                if(touch)await click('定位骨骼搜索',pose);
                await settle();await cleanFooter();
                if(!touch&&height<720){
                    // Wheel over the rows, never the inspector padding. The last row
                    // must allow subsequent wheel events to reach the outer scroll area.
                    const [x,y]=await tree.evaluate(el=>{
                        const r=el.getBoundingClientRect(),f=el.closest('.pose-flow').getBoundingClientRect();
                        return [r.x+r.width/2,(r.top+Math.min(r.bottom,f.bottom))/2];
                    });
                    await page.mouse.move(x,y);
                    for(let i=0;i<3;i++){await page.mouse.wheel(0,750);await page.waitForTimeout(150)}
                }else{
                    const nearby=await tree.evaluate(el=>{
                        const r=el.getBoundingClientRect(),f=el.closest('.pose-flow').getBoundingClientRect();
                        const current=el.querySelector('[aria-current=true]');
                        return [current?.previousElementSibling,current,current?.nextElementSibling].every(row=>{
                            const a=row?.getBoundingClientRect();
                            return a&&a.top>=Math.max(f.top,r.top)-.5&&a.bottom<=Math.min(f.bottom,r.bottom)+.5;
                        });
                    });
                    assert(nearby,prefix+' '+state+' must show adjacent joints');
                }
                await shot(state);
                assert.deepEqual(await reaches(),[true,true],prefix+' '+state+' isolate action hit targets');
                if(!touch&&height<720)await pose.locator('.pose-flow').evaluate(el=>el.scrollTop=0);
            }
            console.log('isolate controls passed',prefix);
        }
        const fits=async()=>{
            await settle();
            const problems=await page.evaluate(()=>['main','.quick-actions','.viewer-bar','.workspace','.inspector','.pose-row','.pose-modes',
                '.pose-tools','.pose-header','.pose-selection','.pose-options','.pose-columns','.pose-browser','.pose-tree','.knee-controls',
                '.pose-footer','.viewport-actions','.settings-dialog','.settings-body','.resource-tools'].flatMap(s=>
                [...document.querySelectorAll(s)].filter(el=>el.offsetWidth&&(el.scrollWidth>el.clientWidth+2
                    ||el.getBoundingClientRect().right>innerWidth+2)).map(el=>[s,el.clientWidth,el.scrollWidth])));
            assert.deepEqual(problems,[],width+'px overflow');
            assert(await page.locator('.topbar').evaluate(el=>[...el.querySelectorAll('button:not(.tabs *)')]
                .filter(b=>b.offsetWidth).every(b=>b.getBoundingClientRect().right<=el.offsetWidth+1&&b.getBoundingClientRect().bottom<=innerHeight+1)));
        };
        try{
            await page.goto(url);
            await page.locator('input[accept]').first().setInputFiles(resolve(panelOnly||sample));
            await page.locator('.canvas canvas').waitFor();
            if(!panelOnly)assert.equal(await page.locator('.resources h2').textContent(),expectedTitle);
            assert.doesNotMatch(await page.locator('.resources h2').textContent(),/§[0-9a-f]/i);
            const clip=page.getByLabel('动画点播');
            if(await clip.locator('option[value="main/idle"]').count())await clip.selectOption('main/idle');
            await fits();
            if(!panelOnly&&width===1280){
                await shot('resources');
                await click('展开导航');await fits();await shot('rail-open');await click('收起导航');
                await click('折叠模型资源');
                assert(!await page.getByRole('combobox',{name:'几何',exact:true}).isVisible());
                await click('模型',page.locator('.inspector-nav'));
                await page.getByRole('combobox',{name:'几何',exact:true}).waitFor();
            }
            await page.getByRole('radio',{name:'姿态模式'}).check();
            await page.locator('.pose-overlay:visible line').first().waitFor({state:'attached'});
            await fits();
            await cleanFooter();
            if(panelOnly){await checkIsolation();return}
            await shot('pose');
            assert.equal(await button('基础人体').getAttribute('aria-pressed'),'true');
            assert.equal(await page.locator('.viewport-actions .pose-tool').count(),0);
            await click('切换 IK',pose);
            await click('显示骨骼名',pose);
            assert(await button('显示骨骼名',pose).getAttribute('aria-pressed')==='true');
            await click('显示骨骼名',pose);
            await click('所有骨骼');
            const total=await pose.locator('.pose-row').count();
            assert(total>60);
            await click('显示骨架 RightSideHair');
            await click('当前显示');
            await button('隐藏骨架 RightSideHair',pose).waitFor();
            await pose.locator('[data-key="RightSideHair"] .pose-extra').waitFor();
            assert(await pose.getByLabel('部件含子组').isChecked());
            assert(!await pose.getByLabel('骨架含子组').isChecked());
            await pose.locator('[data-key="RightSideHair"] button[data-channel=model]').click();
            await click('恢复预设');
            assert.equal(await pose.locator('[data-key="RightSideHair"]').count(),0);
            await click('定位骨骼搜索');
            await field('搜索骨骼').fill('RightSideHair');
            assert.equal(await pose.locator('[data-key="RightSideHair"] button[data-channel=model]').getAttribute('aria-pressed'),'false');
            await click('选择 RightSideHair',pose);
            await button('隐藏骨架 RightSideHair',pose).waitFor();
            await click('全部显示');
            await click('恢复预设');
            await field('搜索骨骼').fill('左膝');
            const left=await pose.locator('.pose-row').getAttribute('data-key');
            await click('选择 '+left,pose);
            await field('搜索骨骼').fill('');
            await pose.locator('.pose-flow').evaluate(el=>el.scrollTop=0);
            await fits();
            await shot('knee');
            const visibleRows=()=>pose.locator('.pose-tree').evaluate(el=>{
                const rect=el.getBoundingClientRect(),flow=el.closest('.pose-flow').getBoundingClientRect();
                return [...el.children].filter(item=>{
                    const r=item.getBoundingClientRect();
                    return r.top>=Math.max(rect.top,flow.top)&&r.bottom<=Math.min(flow.bottom,rect.bottom);
                }).map(item=>item.dataset.key);
            });
            const rows=await visibleRows();
            console.log(width,'knee neighbors',rows);
            if(width===1280)assert(rows.includes(left)&&rows.length>=4);
            if(touch){
                await click('定位骨骼搜索');await settle();await shot('tree');
                const neighbors=await visibleRows();
                assert(neighbors.includes(left)&&neighbors.length>=3,'the knee and nearby bones should be in view');
                console.log(width,'tree neighbors',neighbors);
                await click('选择 '+left,pose);await settle();
            }
            await edit('侧摆',10);
            assert(Math.abs(+await field('侧摆').inputValue()-10)<.2);
            await edit('转向',-10);
            assert(Math.abs(+await field('转向').inputValue()+10)<.2);
            if(!touch){
                const slider=field('侧摆滑块');
                await slider.scrollIntoViewIfNeeded();
                const {x,y,width:w,height:h}=await slider.boundingBox();
                await page.mouse.move(x+w*.85,y+h/2);await page.mouse.down();
                await page.mouse.move(x+w*.2,y+h/2,{steps:8});await page.mouse.up();
                assert(+await field('侧摆').inputValue()<0);
                await click('撤销');
                assert(Math.abs(+await field('侧摆').inputValue()-10)<.2,'slider is one action');
            }else{
                const slider=field('侧摆滑块');
                await slider.scrollIntoViewIfNeeded();
                const {x,y,width:w,height:h}=await slider.boundingBox();
                await page.touchscreen.tap(x+w*.2,y+h/2);await settle();
                assert(+await field('侧摆').inputValue()<0,'touch should adjust the slider');
                await click('撤销');
                assert.equal(+await field('侧摆').inputValue(),10);
            }
            await click('膝盖回正');
            assert.equal(+await field('转向').inputValue(),0);
            assert.equal(+await field('侧摆').inputValue(),0);
            if(!touch){
                await click('切换 IK',pose);
                // Search still has keyboard focus when the next drag starts.
                await field('搜索骨骼').fill('xxnohitsxx');
                assert.equal(await pose.locator('.pose-row').count(),0);
                const {x,y}=await ankle();
                await page.mouse.move(x,y);await page.mouse.down({button:'right'});
                await page.mouse.move(x+85,y,{steps:6});await page.mouse.up({button:'right'});await settle();
                assert.equal(await field('搜索骨骼').inputValue(),'');
                assert(Math.abs(+await field('侧摆').inputValue())>3);
                await page.keyboard.press('Control+z');await settle();
                assert.equal(+await field('侧摆').inputValue(),0,'Ctrl+Z must undo the drag after editing search');
                // Number edits must finish before the next drag and never overwrite it on a later blur.
                await field('侧摆').fill('7.4');
                await page.mouse.move(x,y);await page.mouse.down({button:'right'});
                await page.mouse.move(x+95,y,{steps:6});await page.mouse.up({button:'right'});await settle();
                const dragged=+await field('侧摆').inputValue();
                assert(dragged<0,'drag should win over a pending numeric edit');
                await click('显示骨骼名',pose);
                assert.equal(+await field('侧摆').inputValue(),dragged);
                await click('显示骨骼名',pose);
                await click('撤销');
                assert.equal(+await field('侧摆').inputValue(),7.4);
                await click('重做');
                assert.equal(+await field('侧摆').inputValue(),dragged);
                await click('膝盖回正');
                await click('切换 IK',pose);
            }
            await hit(field('锁定角度'));
            assert(await field('转向').isDisabled());
            await hit(field('取消角度锁定'));
            assert(await field('锁定角度').isChecked());
            assert.equal(await field('侧摆').count(),0);
            await click('全部解锁');
            assert(!await field('锁定角度').isChecked());
            await hit(field('人体限角'));
            await fits();
            await click('设置');
            const dialog=page.locator('.settings-dialog');
            await fits();await shot('settings');
            await click('预览与性能',dialog);await fits();
            await click('截图与录制',dialog);await fits();
            await click('取消',dialog);
            if(!touch){
                // Free posing can exceed a knee limit. Re-enabling the limits is not an edit.
                const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
                await click('切换 IK',pose);
                await hit(field('取消角度锁定'));
                const start=await ankle();
                await page.mouse.move(start.x,start.y);await page.mouse.down({button:'right'});
                await page.mouse.move(start.x+94,start.y-10,{steps:5});await page.mouse.up({button:'right'});await settle();
                const free=await ankle();
                await hit(field('人体限角'));await settle();
                const actual=+await field('侧摆').inputValue(),limit=10*Math.sign(actual);
                assert(Math.abs(actual)>10,'numeric field must display the actual out-of-range value');
                assert.equal(+await field('侧摆滑块').inputValue(),limit);
                const flex=+await field('屈膝').inputValue();
                await field('侧摆').focus();await field('侧摆').blur();
                await edit('转向',3);
                assert.equal(+await field('侧摆').inputValue(),actual);
                assert.equal(+await field('屈膝').inputValue(),flex);
                assert(distance(free,await ankle())<1,'switching limits, focusing and editing turn must preserve the ankle');
                await shot('outside');
                await edit('侧摆',limit);
                assert.equal(+await field('侧摆').inputValue(),limit);
                assert(distance(free,await ankle())>1,'explicit correction to the nearest boundary must move the ankle');
                await edit('侧摆',-limit);
                assert.equal(+await field('侧摆').inputValue(),-limit);
                assert.equal(+await field('屈膝').inputValue(),flex);
                assert.equal(+await field('转向').inputValue(),3);
                await click('撤销');await settle();
                assert.equal(+await field('侧摆').inputValue(),limit);
                await click('撤销');await settle();
                assert.equal(+await field('侧摆').inputValue(),actual);
                await click('重做');await settle();
                assert.equal(+await field('侧摆').inputValue(),limit);
                await click('撤销');await settle();
                await click('膝盖回正');
                assert.equal(+await field('侧摆').inputValue(),0);
                assert.equal(+await field('转向').inputValue(),0);
                assert.equal(+await field('屈膝').inputValue(),flex);
            }
            console.log('passed',{width,height,scale,touch,total,left});
        }catch(err){await shot('error');console.error(errors);throw err}
        finally{await page.close()}
    }
    try{
        for(const file of [sample,second].filter(Boolean)){
            for(const h of [720,800,640])await inspect(1280,h,1,false,file);
        }
        await inspect(2560,1392,1.5,false,sample);
        await inspect(390,844,1,true,sample);
        await inspect(1280,800,1);
        await inspect(2560,1392,1.5);
        await inspect(390,844,1,true);
        await inspect(740,360,1,true);
        await inspect(320,568,1,true);
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
},resolve(root));
