// Optional browser pass. Supply a screenshot directory, a page group and test models.
import {withPreview} from './preview.mjs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {mkdirSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [out,group='home',sample,library,extraSample]=process.argv.slice(2);
assert(out,'请指定截图目录');
mkdirSync(out,{recursive:true});
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    try{
        let page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'reduce'});
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});
        const change=(width,height)=>page.setViewportSize({width,height});
        const button=name=>page.getByRole('button',{name,exact:true});
        const theme=()=>button('切换明暗主题').click();
        const vertices=()=>page.locator('.mast-mask polygon').evaluateAll(nodes=>nodes.map(p=>p.getAttribute('points')));
        async function checkDrift(){
            const frame=await vertices();
            assert(frame.some(Boolean),'没有可见的三角形');
            await page.emulateMedia({reducedMotion:'no-preference'});
            await page.waitForFunction(before=>[...document.querySelectorAll('.mast-mask polygon')].some(
                (p,i)=>p.getAttribute('points')!==before[i]),frame,{timeout:5000});
            await page.emulateMedia({reducedMotion:'reduce'});
            await delay(100);
            const still=await vertices();
            await delay(120);
            assert.deepEqual(await vertices(),still,'减少动态效果时背景仍在移动');
        }
        async function checkGalleryPause(){
            // Compare the rendered RGBA pixels independently of the moving backdrop.
            const cards=page.locator('.library:visible .catalog-stage canvas');
            const frames=()=>cards.evaluateAll(list=>Promise.all(list.map(async canvas=>{
                const {width,height}=canvas;
                const rgba=canvas.getContext('2d').getImageData(0,0,width,height).data;
                const hash=await crypto.subtle.digest('SHA-256',rgba);
                return [width,height,...new Uint8Array(hash)];
            })));
            await button('播放预览').click();
            await delay(2600); // Let the animated entrances finish before freezing the gallery.
            await button('暂停预览').click();
            await button('播放预览').waitFor();
            await delay(200);
            const frozen=await frames();
            assert(frozen.length>0);
            await checkDrift();
            const backdrop=await vertices();
            await delay(360);
            assert.deepEqual(await frames(),frozen,'暂停期间模型画布发生变化');
            const first=page.locator('.library:visible .model-card:has(canvas)').first();
            const rect=await first.boundingBox();
            await first.click({position:{x:rect.width/2,y:rect.height*80/90}});
            await page.locator('.canvas canvas:visible').waitFor({timeout:60000});
            await page.waitForFunction(()=>!document.querySelector('.catalog-stage canvas'));
            await button('返回总览').click();
            await button('播放预览').waitFor();
            await page.waitForFunction(n=>document.querySelectorAll('.catalog-stage canvas').length===n,frozen.length,{timeout:60000});
            await delay(200);
            assert.deepEqual(await frames(),frozen,'返回总览时暂停画面改变');
            assert.deepEqual(await vertices(),backdrop,'从详情返回后背景被重新随机生成');
            console.log('总览暂停和切换后逐像素一致',frozen.length);
        }
        async function capture(name){
            await page.evaluate(async()=>{
                await document.fonts.ready;
                await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
            });
            const layer=page.locator('.mast-mask');
            assert.equal(await layer.count(),1,name+' 应仅有一层三角形背景');
            assert(await layer.evaluate(el=>el.clientWidth>0 && el.clientHeight>0 &&
                getComputedStyle(el).pointerEvents==='none' && !!el.querySelector('polygon[points]')),name+' 背景尺寸或交互错误');
            const bounds=await page.evaluate(()=>{
                const targets=['html','body','main','.start','.start-body','.library','.workspace','.inspector','dialog[open]','.viewer-bar','footer','.catalog-stage','.library-head','.library-tools','.wheel-sheet','.recent-folders','.intro'];
                const faults=targets.flatMap(selector=>{
                    const el=document.querySelector(selector);
                    return el?.clientWidth && el.scrollWidth>el.clientWidth+1?[[selector,el.scrollWidth,el.clientWidth]]:[];
                });
                const rail=document.querySelector('.topbar');
                if(!rail)return [...faults,'缺少左侧导航'];
                const bar=rail.getBoundingClientRect();
                if(Math.abs(bar.left)>1 || Math.abs(bar.top)>1 || Math.abs(bar.bottom-innerHeight)>1 ||
                    !bar.width || bar.width>=bar.height || bar.right>=innerWidth)faults.push(['导航应靠左且铺满高度',bar.toJSON()]);
                // Dialog captures keep the rail visible while the modal intentionally blocks hit testing.
                const controls=[
                    ['起始页','[role=tab][aria-label="起始页"]'],
                    ['选择文件夹','button[title="选择文件夹"]'],
                    ['选择模型','button[title="选择模型"]'],
                    ['切换明暗主题','button[aria-label="切换明暗主题"]'],
                    ['设置','button[aria-label="设置"]']
                ];
                let bottom=bar.top;
                for(const [name,selector] of controls){
                    const button=rail.querySelector(selector);
                    if(!button?.checkVisibility({opacityProperty:true,visibilityProperty:true})){
                        faults.push('导航控件不可见 '+name);
                        continue;
                    }
                    const r=button.getBoundingClientRect();
                    if(!r.width || !r.height || r.left<bar.left-1 || r.right>bar.right+1 ||
                        r.top<bottom-1 || r.bottom>bar.bottom+1)faults.push(['导航控件越界或重叠',name,r.toJSON()]);
                    bottom=r.bottom;
                }
                return faults;
            });
            const wheel=page.locator('.wheel-disc:visible');
            if(await wheel.count()){
                const problems=await wheel.evaluate(disc=>{
                    const faults=[];
                    const rect=disc.getBoundingClientRect();
                    const panel=disc.closest('.wheel-sheet').getBoundingClientRect();
                    const cells=[...disc.querySelectorAll('.wheel-cell')];
                    if(cells.length!==8)faults.push('分区数量错误');
                    if(rect.top<panel.top-1||rect.bottom>panel.bottom+1)faults.push('轮盘超出可视区域');
                    if(Math.abs(rect.width-rect.height)>1)faults.push('轮盘变形');
                    const at=(t,r)=>{
                        const angle=t*Math.PI/4;
                        return document.elementFromPoint(rect.x+rect.width*(.5+Math.cos(angle)*r),
                            rect.y+rect.height*(.5+Math.sin(angle)*r));
                    };
                    if(!at(0,0)?.closest('.wheel-center'))faults.push('无法点击中心');
                    cells.forEach((cell,i)=>{
                        if(at(i,.36)?.closest('.wheel-item,.wheel-gear'))faults.push('分隔缝触发 '+i);
                        const absent=cell.classList.contains('absent');
                        for(const r of [.185,.32,.41])for(const fraction of [.17,.5,.83]){
                            const hit=at(i+fraction,r)?.closest('.wheel-item,.wheel-gear');
                            if(absent?!!hit:hit?.closest('.wheel-cell')!==cell)faults.push([i,r,fraction]);
                        }
                        const gear=cell.querySelector('.wheel-gear');
                        if(gear){
                            const box=gear.getBoundingClientRect();
                            if(document.elementFromPoint(box.x+box.width/2,box.y+box.height/2)?.closest('.wheel-gear')!==gear)
                                faults.push('齿轮不可点 '+i);
                        }
                    });
                    return faults;
                });
                bounds.push(...problems);
            }
            await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
            console.log(name,bounds);
            assert.deepEqual(bounds,[],name+' 布局或命中测试失败');
        }
        await page.addInitScript(()=>{window.showOpenFilePicker=window.showDirectoryPicker=undefined});
        await page.goto(url);
        await button('选择文件夹').waitFor();
        if(['home','all'].includes(group)){
            await page.locator('.art-stage[data-ready=true]').waitFor();
            assert.equal(await page.locator('.assembly-object').count(),0);
            await button('首页立绘').click();
            await page.locator('dialog.art-help[open]').waitFor();
            await button('重新读取立绘').click();
            await page.locator('dialog.art-help[open]').waitFor({state:'detached'});
            assert.equal(await page.locator('canvas').count(),0);
            await capture('home');
            // Verify that both tiles open the correct picker; no system dialog is shown.
            for(const [name,directory] of [['选择文件夹',true],['选择模型',false]]){
                const [picker]=await Promise.all([page.waitForEvent('filechooser'),button(name).click()]);
                assert.equal(await picker.element().evaluate(el=>el.hasAttribute('webkitdirectory')),directory);
                assert(picker.isMultiple());
            }
            await page.mouse.move(8,10);
            await change(1920,1080);
            await capture('home-wide');
            await change(1280,800);
            await theme();
            await capture('home-dark');
            await theme();
            await change(390,720);
            await capture('home-phone');
            await change(820,670);
            await capture('home-narrow');
            await change(1440,900);
        }
        if(['workspace','all'].includes(group)){
            await page.locator('input[accept]').setInputFiles(resolve(sample));
            const canvas=page.locator('.canvas canvas');
            await canvas.waitFor({timeout:60000});
            await page.locator('.resources .stats').last().waitFor();
            await checkDrift();
            const stageColor=()=>page.locator('.stage:visible').evaluate(el=>getComputedStyle(el).backgroundColor);
            assert.equal(await stageColor(),await page.locator('main').evaluate(el=>getComputedStyle(el).backgroundColor));
            await capture('viewer');
            const width=async()=>Math.round((await canvas.boundingBox()).width);
            const original=await width();
            await button('对比背景').click();
            assert.equal(await stageColor(),'rgb(35, 35, 35)');
            await button('收起面板').click();
            await page.waitForFunction(w=>document.querySelector('.canvas canvas').clientWidth>w,original);
            assert.equal(await page.locator('.inspector').isVisible(),false);
            await capture('wide');
            const wideFrame=await vertices();
            assert(wideFrame.some(Boolean));
            await page.getByRole('tab',{name:'起始页'}).click();
            await page.getByRole('tab').last().click();
            await canvas.waitFor({timeout:60000});
            assert.deepEqual(await vertices(),wideFrame,'切换标签后背景被重置');
            assert.equal(await button('对比背景').getAttribute('aria-pressed'),'true');
            await button('展开面板').click();
            await page.waitForFunction(w=>document.querySelector('.canvas canvas').clientWidth===w,original);
            await button('对比背景').click();
            const mode=name=>page.getByRole('radio',{name}).check();
            await mode('物理模式');
            await page.getByLabel('显示碰撞体').check({timeout:30000});
            await checkDrift();
            assert.equal(await page.locator('.modes input:checked + .icon').evaluate(el=>getComputedStyle(el).color),'rgb(155, 206, 255)');
            assert.equal(await page.locator('.jolt-key i').first().evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(48, 134, 239)');
            await capture('physics');
            await page.getByLabel('显示碰撞体').uncheck();
            const follow=page.getByLabel('视角跟随鼠标');
            assert(!await follow.isChecked());
            const ball=button('旋转视角');
            const axis=()=>ball.locator('.axis-Z circle').getAttribute('cx');
            const before=await axis();
            const pivot=await ball.boundingBox();
            await page.mouse.move(pivot.x+pivot.width/2,pivot.y+pivot.height/2);
            await page.mouse.down();
            await page.mouse.move(pivot.x+pivot.width*1.35,pivot.y+15,{steps:4});
            await page.mouse.up();
            assert.notEqual(await axis(),before,'旋转球拖出控件仍应转动相机');
            await ball.press('Home');
            await follow.check();
            const rect=await canvas.boundingBox();
            const move=(x,y)=>page.mouse.move(rect.x+x*rect.width,rect.y+y*rect.height);
            for(const sign of [1,-1,1,-1]){
                await move(sign>0?.94:.06,sign>0?.05:.87);
                await page.waitForFunction(sign=>{
                    const [yaw,pitch]=Array.from(document.querySelectorAll('.look-angles span'),el=>parseFloat(el.textContent.slice(3)));
                    return yaw*sign>30 && pitch*sign>10 && Math.abs(yaw)<=85 && Math.abs(pitch)<=50;
                },sign,{timeout:4000});
                assert.deepEqual(await page.locator('.motion-readout output').allTextContents(),['0.00','0.00','0.00']);
            }
            // A projected axis can be directly over the center of the ring.
            await page.getByRole('group',{name:'视角控制'}).hover();
            await page.waitForFunction(()=>Array.from(document.querySelectorAll('.look-angles span')).every(el=>el.textContent.includes(' 0.0°')));
            await follow.uncheck();
            console.log('旋转球、快速转头和回正与 XYZ 平移隔离通过');
            await button('折叠模型资源').click();
            assert.equal(await page.locator('.resource-fields').isVisible(),false);
            await button('重置物理').click();
            await mode('游戏模式');
            await page.locator('.movement-pad').waitFor();
            const lines=page.getByLabel('速度线');
            assert(!await lines.isChecked(),'减少动态效果时默认关闭速度线');
            await lines.check();
            await page.keyboard.down('d');
            await page.locator('.move-KeyD[aria-pressed=true]').waitFor({timeout:3000});
            await page.keyboard.up('d');
            await lines.uncheck();
            await checkDrift();
            await theme();
            await capture('game-dark');
            await button('模型').click();
            await page.locator('.resource-fields').waitFor();
            await button('折叠模型资源').click();
            await theme();
            const wheel=page.locator('.wheel-launch');
            if(await wheel.isVisible())await wheel.click();
            await change(1280,800);
            await page.mouse.move(1,1);
            await capture('game');
            await button('轮盘下一页').click();
            await capture('wheel-page2');
            await button('轮盘上一页').click();
            await theme();
            await capture('wheel-night');
            await theme();
            await change(820,520);
            await capture('game-compact');
            await change(390,780);
            await capture('game-phone');
            if(await wheel.isVisible())await wheel.click();
            await change(320,568);
            await capture('game-tiny');
            if(await wheel.isVisible()){
                await wheel.click();
                await capture('wheel-tiny');
                const wheelBox=await page.locator('.wheel-sheet').boundingBox();
                const dock=await page.locator('footer').boundingBox();
                assert(wheelBox.y+wheelBox.height<=dock.y+1,'轮盘与时间轴重叠');
                await page.locator('.wheel-item').first().click();
                await page.locator('.wheel-current').waitFor();
                await capture('wheel-tiny-active');
                await page.locator('.wheel-center').click();
                await wheel.click();
            }
            await change(1280,800);
            await button('游戏外导出').click();
            await page.getByLabel('导出格式').selectOption('ysm-v3');
            await page.locator('.export-review').waitFor();
            await capture('export');
            await change(360,670);
            await capture('export-phone');
            await page.keyboard.press('Escape');
            await page.getByRole('tab',{name:'起始页'}).click();
            await change(1440,900);
        }
        if(['gallery','all'].includes(group)){
            await page.locator('input[webkitdirectory]').setInputFiles(resolve(library??sample));
            await page.locator('.model-card').first().waitFor({timeout:60000});
            // Offscreen cards are lazy. Wait for the first render of every
            // visible model, not just for the directory scan to finish.
            const waitForVisibleCards=()=>page.waitForFunction(()=>{
                const grid=document.querySelector('.library:not([hidden]) .library-scroll');
                if(!grid)return false;
                const view=grid.getBoundingClientRect();
                const visible=[...grid.querySelectorAll('.model-card')].filter(card=>{
                    const box=card.querySelector('.catalog-stage').getBoundingClientRect();
                    return box.top<view.bottom && box.bottom>view.top;
                });
                return visible.length>0 && visible.every(card=>card.querySelector('canvas[data-animation],.pack-default,.pack-cover,.card-error'));
            },null,{timeout:60000});
            await waitForVisibleCards();
            await page.locator('.library:visible .catalog-stage canvas').first().waitFor();
            await checkGalleryPause();
            await capture('gallery');
            const libraryPage=page.locator('.library:visible');
            const cards=libraryPage.locator('.model-card');
            // Only the character is cropped at y=70. Both layers of artwork must
            // meet the edges of the card, even with fractional CSS pixel sizes.
            async function checkCatalogFrames(){
                const issues=await cards.evaluateAll(nodes=>nodes.flatMap(card=>{
                    const r=card.getBoundingClientRect(),bad=[];
                    const near=(a,b)=>Math.abs(a-b)<1;
                    if(!near(r.width*90/52,r.height))bad.push('卡片比例');
                    for(const el of card.querySelectorAll('.catalog-stage,img:not([hidden]),canvas,.card-name')){
                        const inner=el.getBoundingClientRect();
                        const top=r.top+(el.matches('.card-name')?70:0)*r.height/90;
                        const bottom=el.matches('canvas')?r.top+70*r.height/90:r.bottom;
                        if(!near(inner.left,r.left)||!near(inner.right,r.right)||!near(inner.top,top)||!near(inner.bottom,bottom)){
                            bad.push(el.className||el.tagName);
                        }
                    }
                    const text=card.querySelector('.card-name strong').getBoundingClientRect();
                    if(text.top<r.top+70*r.height/90-1||text.bottom>r.bottom+1)bad.push('名称越界');
                    if(/\u00a7[0-9a-fk-or]/i.test(card.querySelector('.card-name').textContent))bad.push('名称格式代码');
                    return bad.map(reason=>[card.dataset.index,reason]);
                }));
                assert.deepEqual(issues,[],'选模图层没有按 52 × 90 等比对齐');
            }
            await checkCatalogFrames();
            assert.equal(await libraryPage.getByLabel('每页数量').inputValue(),'10');
            const focusSlot=libraryPage.locator('.card-slot:has(.catalog-focus)').first();
            if(await focusSlot.count()){
                await focusSlot.hover();
                const preview=focusSlot.locator('.catalog-focus');
                for(const pressed of ['true','false']){
                    await preview.click();
                    assert.equal(await preview.getAttribute('aria-pressed'),pressed);
                    await checkCatalogFrames();
                }
                await page.mouse.move(0,0);
            }
            if(await cards.count()===10){
                const checkGrid=async()=>{
                    const layout=await libraryPage.evaluate(el=>{
                        const scroll=el.querySelector('.library-scroll');
                        const rects=[...el.querySelectorAll('.model-card')].map(card=>card.getBoundingClientRect());
                        const box=scroll.getBoundingClientRect();
                        return {columns:new Set(rects.map(r=>r.x)).size,rows:new Set(rects.map(r=>r.y)).size,
                            fits:rects.every(r=>r.bottom<=box.bottom+1 && r.right<=box.right+1),
                            overflow:scroll.scrollHeight-scroll.clientHeight};
                    });
                    assert.deepEqual(layout,{columns:5,rows:2,fits:true,overflow:0});
                    await checkCatalogFrames();
                };
                await checkGrid();
                // Reference desktop at 150% scale. Both rows fit the marked
                // 1660 × 915 physical pixels without stretching the card art.
                await change(2552,1275);
                await checkGrid();
                const grid=await libraryPage.locator('.model-grid').boundingBox();
                const area=await libraryPage.boundingBox();
                assert(Math.abs(grid.width-1106)<12 && Math.abs(grid.height-610)<12);
                assert(Math.abs(grid.x+grid.width/2-area.x-area.width/2)<2);
                assert(Math.abs(grid.y-314)<12);
                await capture('gallery-wide');
                for(const [w,h] of [[1920,1080],[1280,720],[820,520],[877,1041],[1440,900]]){
                    await change(w,h);
                    await checkGrid();
                    if(w===1280)await capture('gallery-720');
                }
                await theme();
                await checkGrid();
                await capture('gallery-dark');
                await theme();
                const next=libraryPage.getByRole('button',{name:'下一页',exact:true});
                if(await next.isEnabled()){
                    await next.click();
                    await libraryPage.locator('.model-card[data-index="11"]').waitFor();
                    await libraryPage.locator('.model-card:has(.card-pending)').first().waitFor({state:'detached',timeout:60000});
                    assert.equal(await libraryPage.locator('.card-error').count(),0);
                    const total=Number((await libraryPage.locator('.pager span').textContent()).match(/\d+/)[0]);
                    assert.equal(await cards.count(),Math.min(10,total-10));
                    await checkCatalogFrames();
                    await capture('gallery-page2');
                    await libraryPage.getByRole('button',{name:'上一页',exact:true}).click();
                    await libraryPage.locator('.model-card[data-index="1"]').waitFor();
                    await libraryPage.locator('.model-card:has(.card-pending)').first().waitFor({state:'detached',timeout:60000});
                    await checkGrid();
                }
            }
            const checkPhone=async(width,height)=>{
                await change(width,height);
                await checkCatalogFrames();
                const fits=await libraryPage.evaluate(el=>{
                    const scroll=el.querySelector('.library-scroll').getBoundingClientRect();
                    const shown=[...el.querySelectorAll('.model-card')].slice(0,4).map(card=>card.getBoundingClientRect());
                    return new Set(shown.map(r=>r.left)).size<=2 && shown.every(r=>r.bottom<=scroll.bottom+1);
                });
                assert(fits,'手机总览的前两行应完整显示名字');
            };
            await checkPhone(390,760);
            await capture('gallery-phone');
            await change(1280,800);
            await button('批量导出').click();
            await button('选择本页').click();
            await checkCatalogFrames();
            await capture('selection');
            await button('退出选择').click();
            await checkPhone(320,640);
            await capture('gallery-tiny');
            await change(820,520);
            await checkCatalogFrames();
            await capture('gallery-compact');
            for(const count of ['4','8','12','16','24','10']){
                await libraryPage.getByLabel('每页数量').selectOption(count);
                await waitForVisibleCards();
                await checkCatalogFrames();
            }
        }
        if(group==='wheel'||(group==='all'&&extraSample)){
            await page.goto(url);
            await change(1440,900);
            await page.locator('input[accept]').setInputFiles(resolve(extraSample||sample));
            await page.locator('.canvas canvas').waitFor({timeout:60000});
            await page.getByRole('radio',{name:'游戏模式'}).check();
            await button('对比背景').click();
            await button('动画轮盘').click();
            await page.locator('.wheel-item').first().waitFor();
            await page.mouse.move(1,1);
            await capture('wheel-root');
            await button('对比背景').click();
            await button('日常动作').click();
            await button('鼓掌').focus();
            await page.keyboard.press('Enter');
            await page.locator('.wheel-current').filter({hasText:'鼓掌'}).waitFor();
            assert.equal(await button('鼓掌').getAttribute('aria-pressed'),'true');
            const disc=await page.locator('.wheel-disc').boundingBox();
            for(let i=0;i<8;i++){
                const angle=i*Math.PI/4;
                await page.mouse.click(disc.x+disc.width*(.5+.36*Math.cos(angle)),disc.y+disc.height*(.5+.36*Math.sin(angle)));
                assert.equal(await button('鼓掌').getAttribute('aria-pressed'),'true','分隔缝改变了当前动作');
            }
            await page.mouse.move(1,1);
            await capture('wheel-action');
            await theme();
            await page.mouse.move(1,1);
            await capture('wheel-action-dark');
            await theme();
            await button('停止').click();
            await page.locator('.wheel-current').waitFor({state:'detached'});
            assert.equal(await button('停止').isDisabled(),true);
            await button('返回上一级').click();
            await change(820,520);
            await capture('wheel-root-compact');
            await change(390,780);
            await capture('wheel-root-phone');
            await button('☼模型配置').click();
            await capture('wheel-config-group');
            await button('配置 模型配置').click();
            await page.getByLabel('模型大小',{exact:true}).waitFor();
            await capture('wheel-config-form');
        }
        if(['recent','all'].includes(group)){
            // Simulate a full recent list; these paths never leave this isolated browser context.
            page=await browser.newPage({viewport:{width:1024,height:640},deviceScaleFactor:1.5,reducedMotion:'reduce'});
            page.on('pageerror',e=>errors.push(e.message));
            await page.addInitScript(()=>{
                const recent=Array.from({length:10},(_,i)=>'D:\\模型库\\项目资料\\'+(i?'原始模型 '+i:'演示目录与名称较长的文件夹 2026'));
                window.chrome.webview={
                    addEventListener(_type,receive){this.receive=receive},
                    postMessage({id,type,data}){
                        if(type==='settings.get')data={recent,theme:'day'};
                        this.receive({data:{id,ok:true,data}});
                    },
                };
            });
            await page.goto(url);
            const remove=page.locator('.recent-folders button[aria-label]');
            const checkRecent=async rows=>{
                const layout=await page.locator('.recent-list').evaluate(list=>{
                    const height=list.firstElementChild.getBoundingClientRect().height;
                    const box=list.closest('.intro').getBoundingClientRect();
                    return {rows:list.clientHeight/height,scrollable:list.scrollHeight>list.clientHeight,
                        fits:box.top>=0 && box.bottom<=window.innerHeight && list.scrollWidth<=list.clientWidth};
                });
                assert.deepEqual(layout,{rows,scrollable:true,fits:true},'最近目录应整行显示并独立滚动');
            };
            await remove.first().waitFor();
            assert.equal(await remove.count(),10);
            await checkRecent(3);
            await capture('recent-150');
            await remove.first().click();
            assert.equal(await remove.count(),9);
            await change(820,520);
            await checkRecent(2);
            await capture('recent-min');
            await change(390,780);
            await checkRecent(4);
            await capture('recent-phone');
            assert(await button('选择模型').isVisible());
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
});
