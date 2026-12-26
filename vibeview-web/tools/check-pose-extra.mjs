// Supplement check-pose.mjs with a 176-bone source archive. The
// side hair and both tail pivots exercise coincident bones in the viewport.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2);
if(!sample)throw Error('Pass the 176-bone source archive and optionally the preview build directory');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'pose-sample176-'));
console.log('Output',out);
const diff=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const same=(a,b)=>assert(a.every((p,i)=>diff(p,b[i])<1e-5),JSON.stringify([a,b]));

await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const errors=[];
    try{
        for(const [width,height,dpr] of [[1440,920,2],[3840,2080,1],[390,844,2]]){
            const small=width<500;
            const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:dpr,hasTouch:true,reducedMotion:'reduce'});
            page.on('pageerror',e=>errors.push(e.message));
            page.setDefaultTimeout(9000);
            const button=name=>page.getByRole('button',{name,exact:true});
            const click=name=>button(name).click();
            const panel=page.locator('.pose-inspector:visible');
            const search=panel.getByLabel('搜索骨骼');
            const overlay=page.locator('.pose-overlay:visible');
            const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
            const line=async selector=>{
                await settle();
                return overlay.locator(selector+' line').first().evaluate(el=>{
                    const box=el.ownerSVGElement.getBoundingClientRect();
                    return [1,2].map(i=>({x:box.x+Number(el.getAttribute('x'+i)),y:box.y+Number(el.getAttribute('y'+i))}));
                });
            };
            const handle=name=>line('[data-kind=handle][data-joint="'+name+'"]');
            const limb=target=>line('[data-target="'+target+'"]');
            const selected=()=>overlay.locator('[data-active=selected]').getAttribute('data-joint');
            const rows=()=>panel.locator('.pose-row').count();
            const shot=(name,clip)=>page.screenshot({path:join(out,width+'-'+name+'.png'),scale:'css',clip});
            const drag=async(point,dx,dy,{button='right',alt=false}={})=>{
                await page.mouse.move(point.x,point.y);
                if(alt)await page.keyboard.down('Alt');
                await page.mouse.down({button});
                await page.mouse.move(point.x+dx,point.y+dy,{steps:5});
                await settle();
                assert.equal(await overlay.getAttribute('data-dragging'),String(button==='right'));
                if(alt)assert.match(await overlay.locator('.pose-label[data-focus="1"]').allTextContents().then(x=>x.join()),/转向/);
                await page.mouse.up({button});
                if(alt)await page.keyboard.up('Alt');
                await settle();
            };
            const cdp=await page.context().newCDPSession(page);
            const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
            try{
                await page.goto(url);
                await page.locator('input[accept]').first().setInputFiles(resolve(sample));
                await page.getByLabel('动画点播').selectOption('main/idle');
                await page.getByRole('radio',{name:'姿态模式'}).check();
                await overlay.locator('line').first().waitFor();
                await click('适应视图');
                await settle();
                assert.equal(await rows(),17);
                const baseWrist=await limb('leftWrist');
                const box=await overlay.boundingBox();
                const targets=[];
                for(const side of ['left','right']){
                    for(const part of ['Wrist','Elbow','Ankle','Knee']){
                        const name=side+part;
                        const [,p]=await limb(name);
                        assert(p.x>box.x&&p.x<box.x+box.width&&p.y>box.y&&p.y<box.y+box.height);
                        targets.push(p);
                        if(small)await page.touchscreen.tap(p.x,p.y);else await page.mouse.click(p.x,p.y,{button:'right'});
                        await settle();
                        assert.equal(await overlay.locator('[data-active=selected]').getAttribute('data-target'),name);
                    }
                }
                assert(await button('撤销').isDisabled(),'taps must never edit the pose');
                same(await limb('leftWrist'),baseWrist);
                console.log(width,dpr,'fit',box,'8 limb targets',Math.round(Math.max(...targets.map(p=>p.y))-Math.min(...targets.map(p=>p.y))));
                await click('所有骨骼');
                assert.equal(await rows(),176);
                await click('当前显示');
                const hair='RightSideHair',parent='MRightSideHair';
                await search.fill(hair);
                await click('显示骨架 '+parent);
                await click('选择 '+hair);
                await click('当前显示');
                assert.equal(await rows(),19);
                assert.equal(await selected(),hair);
                for(const mode of ['扩展骨架','完整骨架','基础人体']){
                    await click(mode);
                    await settle();
                    assert.equal(await selected(),hair);
                    assert.equal(await button('隐藏骨架 '+parent).getAttribute('aria-pressed'),'true');
                    same(await limb('leftWrist'),baseWrist);
                    if(mode==='完整骨架'){
                        const handles=await overlay.evaluate(el=>{
                            const lines=[...el.querySelectorAll('[data-kind=handle] line')];
                            return lines.map(l=>({x:+l.getAttribute('x2'),y:+l.getAttribute('y2')}));
                        });
                        const crowded=handles.filter((p,i)=>handles.some((q,j)=>i!==j&&diff(p,q)<6)).length;
                        console.log(width,'full handles',handles.length,'less than 6px apart',crowded);
                        assert.equal(crowded,0);
                    }
                }
                const hairLine=await handle(hair),other=await handle(parent);
                console.log(width,'hair, parent',hairLine,other);
                assert(diff(hairLine[0],other[0])<1);
                assert(diff(hairLine[1],other[1])>10);
                await click('展开或折叠 '+parent);
                assert.equal(await button('选择 '+hair).count(),0);
                for(const [name,pt] of [[parent,other[1]],[hair,hairLine[1]]]){
                    if(small)await page.touchscreen.tap(pt.x,pt.y);
                    else{
                        await page.mouse.move(pt.x,pt.y);
                        assert.equal(await overlay.locator('[data-active=hover]').getAttribute('data-joint'),name);
                        await page.mouse.click(pt.x,pt.y,{button:'right'});
                    }
                    await settle();
                    assert.equal(await selected(),name);
                    assert.equal(await panel.locator('.pose-row[aria-current=true]').getAttribute('data-key'),name);
                    assert(await panel.locator('.pose-row[aria-current=true]').evaluate(row=>{
                        const list=row.parentElement.getBoundingClientRect(),b=row.getBoundingClientRect();
                        return b.top>=list.top-1&&b.bottom<=list.bottom+1;
                    }));
                }
                await shot('hair');
                await click('显示骨骼名');
                await settle();
                await shot('named');
                const focused=overlay.locator('.pose-label[data-focus="1"][data-name="'+hair+'"]');
                assert.equal(await focused.count(),1);
                const occluded=await overlay.locator('.pose-label rect').evaluateAll((labels,points)=>
                    labels.some(label=>{
                        const r=label.getBoundingClientRect();
                        return points.some(p=>r.left<p.x+5&&r.right>p.x-5&&r.top<p.y+5&&r.bottom>p.y-5);
                    }),[hairLine[1],other[1]]);
                assert(!occluded,'bone names must leave the active handles visible');
                await click('显示骨骼名');
                const [a,b]=hairLine,dx=a.x-b.x+a.y-b.y,dy=a.y-b.y+b.x-a.x;
                if(small){
                    await touch('touchStart',{...b,id:1});
                    await touch('touchMove',{x:b.x+dx,y:b.y+dy,id:1});
                    await touch('touchEnd');
                }else await drag(b,dx,dy);
                assert.equal(await selected(),hair);
                assert(diff((await handle(hair))[1],b)>12);
                same(await handle(parent),other);
                same(await limb('leftWrist'),baseWrist);
                await shot('posed');
                await click('撤销');same(await handle(hair),hairLine);
                await panel.locator('.pose-row[data-key="'+hair+'"] button[data-channel=model]').click();
                await click('隐藏骨架 '+hair);
                await settle();
                assert.equal(await overlay.locator('[data-joint="'+hair+'"]').count(),0);
                await click('恢复预设');
                assert.equal(await rows(),17);
                await search.fill(hair);
                assert.equal(await panel.locator('.pose-row[data-key="'+hair+'"] button[data-channel=model]').getAttribute('aria-pressed'),'false');
                await click('全部显示');
                await click('当前显示');
                await click('恢复定格');
                await settle();
                same(await limb('leftWrist'),baseWrist);
                // The hidden parent has the *same* rest pivot as its tip.
                // Visiting the larger presets must not leave cached handles
                // with an identical direction when the parent is later added.
                await search.fill('Tail7');
                await click('选择 Tail7');
                for(const mode of ['扩展骨架','完整骨架','基础人体'])await click(mode);
                const before=await handle('Tail7');
                await search.fill('Tail6');
                await click('显示骨架 Tail6');
                await click('当前显示');
                const tip=await handle('Tail7'),base=await handle('Tail6');
                same(tip,before);
                assert(diff(tip[1],base[1])>10);
                for(const [name,p] of [['Tail6',base[1]],['Tail7',tip[1]],['Tail7',tip[1]]]){
                    await search.fill('missing-name');
                    if(small)await page.touchscreen.tap(p.x,p.y);
                    else await page.mouse.click(p.x,p.y,{button:'right'});
                    await settle();
                    assert.equal(await selected(),name);
                    assert.equal(await search.inputValue(),'');
                    assert.equal(await panel.locator('.pose-row[aria-current=true]').getAttribute('data-key'),name);
                }
                console.log(width,'tail handles separated by',diff(tip[1],base[1]),'CSS pixels');
                await shot('tail');
                await click('恢复预设');
                if(!small){
                    const ankle=()=>limb('rightAnkle');
                    const original=await ankle();
                    await drag(original[1],85,0,{alt:true});
                    const turn=panel.getByRole('spinbutton',{name:'转向'});
                    assert.equal(Math.abs(+await turn.inputValue()),10);
                    await shot('knee');
                    await click('撤销');
                    same(await ankle(),original);
                    await drag(original[1],85,0);
                    const side=panel.getByRole('spinbutton',{name:'侧摆'});
                    assert(Math.abs(+await side.inputValue())>3&&Math.abs(+await side.inputValue())<=10);
                    await click('撤销');
                    same(await ankle(),original);
                    await panel.getByLabel('锁定角度').check();
                    await drag(original[1],85,0);
                    same(await ankle(),original);
                    await panel.getByLabel('锁定角度').uncheck();
                    await panel.getByRole('radio',{name:'取消角度锁定'}).check();
                    assert.equal(await side.count(),0);
                    await drag(original[1],100,-35);
                    assert(diff((await ankle())[1],original[1])>24);
                    await click('撤销');
                    same(await ankle(),original);
                    await panel.getByRole('radio',{name:'人体限角'}).check();
                    await drag({x:box.x+box.width*.14,y:box.y+box.height*.36},120,30,{button:'left'});
                    assert(diff((await ankle())[1],original[1])>2);
                    await click('适应视图');same(await ankle(),original);
                    const span=points=>diff(...points);
                    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
                    await page.mouse.wheel(0,-820);
                    await page.waitForTimeout(250);
                    const close=await limb('leftWrist');
                    assert(span(close)>1.18*span(baseWrist));
                    await click('扩展骨架');await click('基础人体');
                    await click('收起面板');await settle();await click('展开面板');
                    same(await limb('leftWrist'),close);
                    await click('切换 IK');
                    await drag(close[1],41,-58);
                    const moved=await limb('leftWrist');
                    assert(diff(moved[1],close[1])>8);
                    assert.equal(await overlay.locator('[data-active=selected]').getAttribute('data-target'),'leftWrist');
                    await shot('close');
                    if(width>2000)await shot('crop',{x:Math.round(box.x+box.width/2)-560,y:Math.round(box.y+box.height/2)-540,width:1120,height:1080});
                    await click('撤销');
                    same(await limb('leftWrist'),close);
                    await click('适应视图');
                    same(await limb('leftWrist'),baseWrist);
                }
                console.log(width,'preset overrides, coincident handles, exact selection and undo passed');
            }catch(e){
                await shot('error');
                console.log('Errors',errors);
                throw e;
            }finally{await page.close()}
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
},root?resolve(root):undefined);
