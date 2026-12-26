// Offline WebGL and pointer regression. The authoring fixture uses real
// parent pivots, an opaque sleeve, a coincident pivot, and a multi-child arm.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2);
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'pose-'));
console.log('Output',out);
function fixture(tips=false){
    const json=value=>strToU8(JSON.stringify(value));
    const bone=(name,parent,pivot,origin,size)=>({name,parent,pivot,cubes:origin?[{origin,size,uv:[0,0]}]:[]});
    const bones=tips?[bone('arc',undefined,[0,0,0],[-2,0,-2],[4,8,4]),
        bone('link','arc',[0,7,0],[-2,7,-2],[4,2,4]),
        ...[1,2,3].map(i=>bone('leaf'+i,'link',[0,9,0]))]:
        [bone('body',undefined,[0,0,0],[-3,0,-1],[6,12,2]),
        bone('shoulder','body',[3,10,0],[3,9,-1],[5,2,2]),
        bone('pivot','shoulder',[8,10,0]),bone('elbow','pivot',[8,10,0],[8,9,-1],[5,2,2]),
        bone('wrist','elbow',[13,10,0],[13,9,-1],[2,2,2]),
        bone('sleeve','shoulder',[4,9,0],[6,7,-2],[7,6,4]),
        bone('neck','body',[0,12,0]),bone('head','neck',[0,13,0],[-2,12,-2],[4,4,4])];
    return {name:tips?'tips.zip':'pose.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync({
        'ysm.json':json({spec:2,metadata:{name:tips?'端点测试':'关节测试'},files:{player:{model:'geo.json',texture:['test.png'],animation:'anim.json'}}}),
        'geo.json':json({'format_version':'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.arm',texture_width:32,texture_height:32},bones}]}),
        'test.png':pixel,'anim.json':json({animations:{idle:{animation_length:2,loop:true,bones:{shoulder:{rotation:{0:[0,0,0],1:[0,0,18],2:[0,0,0]}}}}}})
    }))};
}
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1320,height:900},hasTouch:true,reducedMotion:'reduce'});
    page.setDefaultTimeout(9000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const cdp=await page.context().newCDPSession(page);
    const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
    const file=page.locator('input[accept]').first();
    const button=name=>page.getByRole('button',{name,exact:true});
    const click=name=>button(name).click();
    const mode=name=>page.getByRole('radio',{name:name+'模式'}).check();
    const screen=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const overlay=page.locator('.pose-overlay:visible');
    const panel=page.locator('.pose-inspector:visible');
    const canvas=page.locator('.canvas:visible canvas');
    const geometry=async name=>{
        // Exclude UI, transparent decorative plates and hover focus rings.
        const mask=await page.addStyleTag({content:'.stage > :not(.canvas),.pose-overlay {visibility:hidden!important}.canvas{background:#777!important}'});
        await settle();
        const image=await canvas.screenshot({path:join(out,name+'.png')});
        await mask.evaluate(el=>el.remove());
        return image;
    };
    const axis=()=>page.locator('.axis-orbit g circle').evaluateAll(all=>all.map(n=>['cx','cy'].map(a=>n.getAttribute(a))));
    const line=(a,b)=>overlay.locator('g[data-joint="'+a+'"][data-end="'+b+'"] line').first();
    const link=async(a='elbow',b='wrist')=>{
        await settle();
        return line(a,b).evaluate(el=>{
            const rect=el.ownerSVGElement.getBoundingClientRect();
            return [1,2].map(i=>({x:rect.left+Number(el.getAttribute('x'+i)),y:rect.top+Number(el.getAttribute('y'+i))}));
        });
    };
    const mid=([a,b])=>({x:a.x+(b.x-a.x)*.72,y:a.y+(b.y-a.y)*.72});
    const distance=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
    // Model bounds affect camera projection rounding at ~1e-13 CSS px.
    const sameLine=(a,b,reason)=>assert(a.every((p,i)=>distance(p,b[i])<1e-6),reason);
    const drag=async(point,dx,dy,button='right')=>{
        await page.mouse.move(point.x,point.y);
        await page.mouse.down({button});
        await page.keyboard.down('Shift');
        await page.mouse.move(point.x+dx,point.y+dy,{steps:5});
        await page.keyboard.up('Shift');
        await page.mouse.up({button});
        await settle();
    };
    const time=page.getByLabel('时间轴');
    const confirmPose=async()=>{await overlay.locator('line').first().waitFor();await settle()};
    const dimensions=()=>page.evaluate(()=>['main','.viewer-bar','.modes','.workspace','.pose-inspector','.viewport-actions','.pose-footer']
        .flatMap(s=>[...document.querySelectorAll(s)].filter(el=>el.offsetWidth && (el.scrollWidth>el.clientWidth+2 || el.getBoundingClientRect().right>innerWidth+2))
            .map(el=>[s,el.clientWidth,el.scrollWidth,el.getBoundingClientRect().right])));
    try{
        await page.goto(url);
        await file.setInputFiles(fixture());
        await page.getByLabel('动画点播').selectOption('main/idle');
        await time.focus();
        await time.press('End');
        await time.press('PageDown');
        await settle();
        const paused=await time.inputValue();
        assert(+paused>0 && +paused<2);
        const baseline=await geometry('entry');
        const measure=()=>page.evaluate(()=>['footer','.stage','canvas'].map(s=>{
            const el=document.querySelector(s);
            const {x,y,width,height}=el.getBoundingClientRect();
            return [s,x,y,width,height];
        }));
        const frameDimensions=await measure();
        const view=await axis();
        await mode('姿态');
        await confirmPose();
        assert.deepEqual(await measure(),frameDimensions,'entering pose must not resize the viewport');
        assert(baseline.equals(await geometry('frozen')),'entry must retain the visible frame');
        assert.equal(await button('切换 IK').getAttribute('aria-pressed'),'false');
        const initial=await link();
        await page.mouse.move(...Object.values(mid(initial)));
        await overlay.locator('.pose-label[data-name=elbow]').waitFor();
        assert(await overlay.locator('.pose-label[data-name=wrist]').isVisible());
        await drag(mid(initial),25,70);
        const result=await link();
        assert(distance(result[0],initial[0])<.01,'FK must keep its elbow');
        assert(distance(result[1],initial[1])>15,'FK moves wrist through the sleeve');
        assert.deepEqual(view,await axis());
        await panel.locator('.pose-advanced summary').click();
        assert.equal(await panel.getByLabel('操作组').inputValue(),'elbow');
        await click('撤销');
        assert.deepEqual(await link(),initial);
        await click('重做');
        assert.deepEqual(await link(),result);
        await click('切换 IK');
        assert.deepEqual(await link(),result);
        await click('恢复定格');
        await click('显示骨骼名');
        await click('隐藏模型 sleeve');
        await drag(mid(initial),40,-85);
        const paired=await link();
        assert(distance(paired[0],initial[0])>3,'IK must also move elbow');
        assert.deepEqual(view,await axis());
        await screen('ik');
        await click('撤销');
        assert.deepEqual(await link(),initial,'one undo must restore the entire chain');
        await panel.getByLabel('IK 链起点').selectOption('elbow');
        await drag(mid(initial),-20,-130);
        assert(distance((await link())[0],initial[0])<.01);
        await click('撤销');
        await click('隐藏骨架 elbow');
        await settle();
        assert.equal(await line('elbow','wrist').count(),0);
        await click('全部显示');
        await click('选择 wrist');
        assert.equal(await panel.getByLabel('操作组').inputValue(),'wrist');
        await click('选择 shoulder');
        assert.equal(await panel.getByLabel('分支端点').count(),1);
        assert(await panel.getByLabel('部件含子组').isChecked());
        assert(!await panel.getByLabel('骨架含子组').isChecked());
        await click('隐藏模型 shoulder 和子组');
        assert.equal(await panel.locator('.pose-row[data-key=elbow] button[data-channel=model]').getAttribute('aria-pressed'),'false');
        assert.equal(await panel.locator('.pose-row[data-key=wrist] button[data-channel=model]').getAttribute('aria-pressed'),'false');
        await click('显示模型 shoulder 和子组');
        assert.equal(await panel.locator('.pose-row[data-key=wrist] button[data-channel=model]').getAttribute('aria-pressed'),'true');
        await panel.getByLabel('骨架含子组').check();
        await click('仅显选中骨架');
        await settle();
        assert.equal(await overlay.locator('[data-joint=body]').count(),0);
        await panel.getByLabel('骨架含子组').uncheck();
        await click('全部显示');
        await panel.getByLabel('搜索骨骼').fill('wrist');
        assert.equal(await panel.locator('.pose-row').count(),1);
        await panel.getByLabel('搜索骨骼').fill('');
        await click('展开或折叠 shoulder');
        assert.equal(await panel.locator('.pose-row[data-key=wrist]').count(),0);
        await click('展开或折叠 shoulder');
        await click('恢复定格');
        await click('退出姿态');
        assert.equal(await time.inputValue(),paused);
        assert.equal(await overlay.count(),0);
        await settle();
        assert(baseline.equals(await geometry('exit')),'leaving pose must restore the original paused image');
        console.log('Frozen frame, FK, IK, specified anchor, one-step undo/redo, tree and paused pixel restoration passed');
        await mode('姿态');
        await confirmPose();
        assert.equal(await button('切换 IK').getAttribute('aria-pressed'),'true');
        await click('切换 IK');
        const point=mid(await link());
        const start=await link();
        await touch('touchStart',{...point,id:1});
        await touch('touchMove',{x:point.x+18,y:point.y+75,id:1});
        await touch('touchEnd');
        assert(distance((await link())[1],start[1])>10);
        await click('撤销');
        assert.deepEqual(await link(),start);
        const rect=await canvas.boundingBox();
        await drag({x:rect.x+45,y:rect.y+55},60,2);
        assert(distance((await link())[0],start[0])>25,'empty space pans view');
        await drag(mid(await link()),80,20,'left');
        assert.notDeepEqual(await axis(),view);
        await screen('side');
        await click('适应视图');
        await click('设置');
        await click('键鼠操作');
        const assign=button('改绑拖动骨骼或平移');
        await assign.click();
        await assign.click({button:'left'});
        await click('交换');
        await click('保存设置');
        await confirmPose();
        const beforeSwap=await link(),axes=await axis();
        await drag(mid(beforeSwap),10,-55,'left');
        assert(distance((await link())[1],beforeSwap[1])>10);
        assert.deepEqual(await axis(),axes);
        await click('撤销');
        await drag(mid(beforeSwap),90,20);
        assert.notDeepEqual(await axis(),axes);
        await click('设置');
        await click('键鼠操作');
        await click('重置全部键鼠');
        await click('保存设置');
        await click('适应视图');
        // The eight-bone fixture is deliberately incomplete. Assign just
        // one valid arm through the coincident parent, then restore auto.
        assert(await button('基础人体').isDisabled());
        await click('手动指定');
        for(const [role,name] of [['leftShoulder','shoulder'],['leftElbow','elbow'],['leftWrist','wrist']]){
            await panel.getByLabel('人体关节',{exact:true}).selectOption(role);
            await panel.getByLabel('对应骨骼',{exact:true}).selectOption(name);
        }
        assert(await panel.getByRole('radio',{name:'人体限角'}).isChecked());
        await click('切换 IK');
        const assigned=await link();
        await drag(assigned[1],-35,-50);
        const solved=await link();
        assert(distance(assigned[0],solved[0])>3&&distance(assigned[1],solved[1])>8);
        await click('撤销');
        sameLine(await link(),assigned);
        await click('切换 IK');
        await click('恢复自动');
        assert.equal(await panel.getByRole('radio',{name:'人体限角'}).count(),0);
        await panel.locator('.pose-advanced summary').click();
        for(const width of [320,390,740,900,1040,1280]){
            await page.setViewportSize({width,height:810});
            await settle();
            assert.deepEqual(await dimensions(),[],String(width));
            if(width===390)await screen('phone');
        }
        console.log('Touch drag, empty-space pan, left orbit, swapped gestures and narrow controls passed');
        if(sample){
            await file.setInputFiles(resolve(sample));
            await page.getByLabel('动画点播').selectOption('main/idle');
            await click('播放');
            await page.waitForFunction(()=>Number(document.querySelector('footer input[type=range]')?.value)>.1);
            await mode('姿态');
            await confirmPose();
            assert.equal(await button('切换 IK').getAttribute('aria-pressed'),'false');
            assert.equal(await button('基础人体').getAttribute('aria-pressed'),'true');
            const basic=await panel.locator('.pose-row').count();
            assert(basic>=16&&basic<=18);
            assert.equal(await overlay.locator('.pose-target').count(),4);
            await screen('human');
            for(const side of ['Left','Right']){
                for(const [joint,end] of [['ForeArm','Hand'],['Arm','ForeArm'],['LowerLeg','Foot'],['Leg','LowerLeg']]){
                    const [,p]=await link(side+joint,side+end);
                    await page.mouse.click(p.x,p.y,{button:'right'});await settle();
                    const selected=overlay.locator('[data-active=selected]');
                    assert.equal(await selected.getAttribute('data-joint'),side+joint);
                    assert.equal(await selected.getAttribute('data-end'),side+end);
                }
            }
            await click('切换 IK');
            const wrist=()=>link('LeftForeArm','LeftHand');
            const ankle=()=>link('RightLowerLeg','RightFoot');
            const original=await wrist(),foot=await ankle();
            await drag(original[1],36,-47);
            const moved=await wrist();
            assert(distance(moved[1],original[1])>12&&distance(moved[0],original[0])>2,'IK arm must follow the wrist');
            sameLine(await ankle(),foot,'arm drag must not touch the leg');
            await touch('touchStart',{...foot[1],id:1});
            await touch('touchMove',{x:foot[1].x-24,y:foot[1].y-41,id:1});
            await touch('touchEnd');
            const bent=await ankle();
            assert(distance(bent[1],foot[1])>12&&distance(bent[0],foot[0])>2,'touch ankle drag must bend knee');
            sameLine(await wrist(),moved);
            await screen('human-posed');
            const beforeCapture=await geometry('human-before-capture');
            await page.getByRole('tab',{name:'关节测试'}).click();
            await confirmPose();
            await page.getByRole('tab').last().click();
            await confirmPose();
            sameLine(await wrist(),moved,'returning to an edited pose must not reframe the wrist');
            sameLine(await ankle(),bent,'returning to an edited pose must not reframe the ankle');
            assert(beforeCapture.equals(await geometry('human-restored')),'same-size tabs must retain the model and grid');
            const preview=async()=>{
                await click('高清截图');
                const shot=page.getByRole('dialog',{name:'高清截图'});
                await shot.locator('.capture-frame canvas').waitFor();
                await shot.getByLabel('输出尺寸',{exact:true}).selectOption('720');
                await shot.getByRole('button',{name:'预览 PNG'}).click();
                const img=shot.getByAltText('截图预览');
                await img.waitFor({timeout:25000});
                const bytes=await img.evaluate(async el=>{
                    await el.decode();
                    const data=await (await fetch(el.src)).arrayBuffer();
                    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)));
                });
                await shot.getByRole('button',{name:'取消'}).click();
                await shot.waitFor({state:'hidden'});
                await settle();
                return bytes;
            };
            const image=await preview();
            assert(beforeCapture.equals(await geometry('human-after-capture')),'screenshot must preserve the posed frame');
            await click('显示骨骼名');
            await overlay.locator('.pose-label[data-name=LeftHand]').waitFor();
            await screen('human-labels');
            assert.equal(await overlay.locator('.pose-label').count(),basic);
            for(const [width,height] of [[1280,810],[390,800],[320,640]]){
                await page.setViewportSize({width,height});
                await settle();
                assert.deepEqual(await dimensions(),[]);
                await screen('human-'+width);
                const index=page.locator('.pose-names:visible');
                await page.waitForTimeout(550);
                await index.locator('summary').tap();
                await index.locator('button[data-endpoint=LeftHand]').waitFor();
                assert.match(await index.locator('button[data-endpoint=LeftHand]').innerText(),/LeftHand/);
                await index.locator('summary').tap();
                await index.locator('button').first().waitFor({state:'hidden'});
            }
            await page.setViewportSize({width:1280,height:810});await settle();
            await click('扩展骨架');
            assert(await panel.locator('.pose-row').count()>basic);
            assert.deepEqual(await preview(),image,'labels and extended rig must be absent from capture');
            sameLine(await ankle(),bent);
            await click('显示骨骼名');
            await click('基础人体');
            await click('撤销');sameLine(await ankle(),foot);
            await click('撤销');sameLine(await wrist(),original);
            const pos=original[1];
            await page.mouse.move(pos.x,pos.y);await page.mouse.down({button:'right'});
            await page.mouse.move(pos.x+30,pos.y-30,{steps:4});
            await page.keyboard.press('Escape');await page.mouse.up({button:'right'});
            sameLine(await wrist(),original,'Escape cancels a drag');
            await click('切换 IK');
            await panel.getByLabel('锁定角度').check();
            await overlay.locator('[data-locked=LeftForeArm]').waitFor();
            await drag(pos,30,-45);
            sameLine(await wrist(),original,'locked elbow must hold under FK drag');
            await panel.getByLabel('锁定角度').uncheck();
            assert(await panel.getByLabel('部件含子组').isChecked());
            await panel.getByLabel('骨架含子组').check();
            await click('隐藏模型 LeftArm 和子组');
            const hidden=await geometry('human-hidden');
            await click('隐藏骨架 LeftArm 和子组');
            await settle();
            assert.equal(await overlay.locator('[data-joint=LeftArm],[data-end=LeftArm],[data-end=LeftHand]').count(),0);
            await click('扩展骨架');
            assert(hidden.equals(await geometry('human-hidden-extended')),'changing profile must not reveal actual hidden parts');
            await click('基础人体');
            await drag(pos,35,3);
            assert(distance((await ankle())[1],foot[1])>20,'hidden wrist should leave pan available');
            await click('适应视图');
            await click('全部显示');
            await panel.getByLabel('骨架含子组').uncheck();
            await click('完整骨架');
            await panel.getByRole('radio',{name:'取消角度锁定'}).check();
            assert.equal(await button('完整骨架').getAttribute('aria-pressed'),'true');
            console.log('Human rig, hand, touch ankle, lock, mode visibility, Escape and capture passed');
            const total=await panel.locator('.pose-row').count();
            assert(total>100);
            await click('显示骨骼名');
            await screen('real');
            const coverage=[];
            for(const width of [1280,390,320]){
                await page.setViewportSize({width,height:width===320?640:800});
                await settle();
                const stats=await overlay.evaluate(el=>{
                    const {width:w,height:h}=el.getBoundingClientRect();
                    const names=new Set();
                    for(const group of el.querySelectorAll('g[data-joint]')){
                        const line=group.querySelector('line');
                        for(const [end,key] of [[1,'joint'],[2,'end']]){
                            if(end===2&&group.dataset.kind==='handle')continue;
                            const x=+line.getAttribute('x'+end),y=+line.getAttribute('y'+end);
                            if(x>=0&&x<=w&&y>=0&&y<=h)names.add(group.dataset[key]);
                        }
                    }
                    const labels=[...el.querySelectorAll('.pose-label')];
                    const boxes=labels.map(g=>g.querySelector('rect').getBoundingClientRect());
                    const collision=boxes.some((a,i)=>boxes.slice(0,i).some(b=>
                        a.left<b.right&&b.left<a.right&&a.top<b.bottom&&b.top<a.bottom));
                    return {names:[...names].sort(),labels:labels.map(g=>g.dataset.name),collision};
                });
                assert(!stats.collision);
                assert(stats.names.length>100&&stats.labels.length>2);
                const index=page.locator('.pose-names:visible');
                await index.locator('summary').tap();
                const rows=index.locator('button');
                await rows.first().waitFor();
                const read=await rows.evaluateAll(list=>list.map(item=>item.dataset.endpoint).sort());
                assert.deepEqual(read,stats.names,'all projected endpoints must be addressable at '+width);
                const hidden=read.find(name=>name&&!stats.labels.includes(name));
                assert(hidden);
                const search=index.locator('input');
                if(await search.isVisible())await search.fill(hidden);
                const selected=index.getByRole('button',{name:hidden,exact:true}).first();
                await selected.scrollIntoViewIfNeeded();
                assert(await selected.evaluate(row=>row.scrollWidth<=row.clientWidth+1));
                if(width===320)await screen('endpoint-list');
                await selected.tap();
                await settle();
                assert.equal(await index.locator('button:visible').count(),0);
                assert(await overlay.locator('.pose-label[data-focus="1"]').evaluateAll((list,name)=>
                    list.some(group=>group.dataset.name===name),hidden),'selection has first claim on a label');
                if(width===320)await screen('endpoint-selected');
                coverage.push({width,projected:read.length,labels:stats.labels.length});
            }
            console.log('Projected endpoints, complete list, touch selection and selected label',coverage);
            writeFileSync(join(out,'endpoints.json'),JSON.stringify(coverage,null,2));
            await page.setViewportSize({width:1280,height:810});
            await settle();
            await click('显示骨骼名');
            await settle();
            const choice=await overlay.evaluate(el=>{
                // Draw replaces SVG children on each frame. Read and use the
                // live lines in the same task so no detached geometry is queried.
                const lines=[...el.querySelectorAll('g[data-kind=bone] line')];
                const l=lines.sort((a,b)=>b.getTotalLength()-a.getTotalLength())[0];
                const rect=l.getBoundingClientRect();
                return {x:rect.x+rect.width/2,y:rect.y+rect.height/2};
            });
            await drag(choice,36,17);
            assert(await button('撤销').isEnabled());
            await page.getByRole('tab',{name:'关节测试'}).click();
            await confirmPose();
            assert.equal(await panel.locator('.pose-row').count(),8);
            await page.getByRole('tab').last().click();
            await confirmPose();
            assert(await button('撤销').isEnabled());
            await page.keyboard.press('Control+z');
            assert(await button('重做').isEnabled());
            await click('退出姿态');
            await button('暂停').waitFor();
            const value=+await time.inputValue();
            await page.waitForFunction(v=>Number(document.querySelector('footer input[type=range]').value)!==v,value);
            await mode('物理');
            await page.locator('.jolt-title .check').waitFor({timeout:20000});
            await mode('姿态');
            await confirmPose();
            await page.mouse.move(0,0);
            await settle();
            const still=await geometry('physics-frozen');
            await page.waitForTimeout(250);
            assert(still.equals(await geometry('physics-later')),'late Jolt replies cannot overwrite pose');
            await click('退出姿态');
            await button('重置物理').waitFor();
            console.log('Real model',total,'bones, playing freeze, tab isolation, keyboard undo, resume and Jolt freeze passed');
        }
        // Three coincident tips at the top of a fitted model. The first
        // upward handle used to land inside the mobile toolbar.
        await page.setViewportSize({width:390,height:844});
        await cdp.send('Emulation.setDeviceMetricsOverride',{...page.viewportSize(),deviceScaleFactor:2,mobile:false});
        await file.setInputFiles(fixture(true));
        await page.getByRole('tab',{name:'端点测试'}).waitFor();
        await mode('姿态');
        await overlay.locator('[data-joint=leaf1] circle').first().waitFor();
        await button('适应视图').tap();
        await click('隐藏骨架 link');
        const tip=()=>link('leaf1','');
        const [a,p]=await tip();
        assert(await canvas.evaluate((canvas,p)=>document.elementFromPoint(p.x,p.y)===canvas,p));
        assert.equal(await page.evaluate(()=>devicePixelRatio),2);
        await touch('touchStart',{...p,id:1});
        await touch('touchMove',{x:a.x+a.y-p.y,y:a.y+p.x-a.x,id:1});
        await settle();
        assert.equal(await overlay.getAttribute('data-dragging'),'true');
        assert.equal(await overlay.locator('[data-active=selected]').getAttribute('data-joint'),'leaf1');
        await touch('touchEnd');
        assert(distance((await tip())[1],p)>10);
        await click('撤销');
        sameLine(await tip(),[a,p]);
        await screen('touch-tips');
        console.log('Mobile toolbar clearance, touch rotation and undo passed');
        assert.deepEqual(errors,[]);
    }catch(e){
        console.log('Errors',errors,'Layout',await dimensions());
        await screen('error');
        throw e;
    }finally{await browser.close()}
},root?resolve(root):undefined);
