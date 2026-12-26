// Local Edge touch emulation. Keep pointer capture, browser hit testing and
// second-finger events in the input pipeline instead of calling UI handlers.
import assert from 'node:assert/strict';
import {mkdirSync} from 'node:fs';
import {createRequire} from 'node:module';
import {resolve,join} from 'node:path';
import {withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [out,model,webRoot]=process.argv.slice(2);
assert(out && model,'请指定截图目录和玩家模型文件');
mkdirSync(out,{recursive:true});

await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    try{
        const page=await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,
            deviceScaleFactor:2,reducedMotion:'reduce'});
        page.setDefaultTimeout(8000);
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        const cdp=await page.context().newCDPSession(page);
        const touch=(type,...touchPoints)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
        const pad=page.locator('.touch-pad');
        const stick=pad.locator('.touch-stick');
        const thumb=pad.locator('.touch-stick-thumb');
        const action=name=>pad.getByRole('button',{name,exact:true});
        const mode=name=>page.getByRole('radio',{name,exact:true}).check();
        const center=async node=>{
            const box=await node.boundingBox();
            assert(box && box.width && box.height,'触控区不可见 '+node);
            return {x:box.x+box.width/2,y:box.y+box.height/2};
        };
        const hold=async name=>touch('touchStart',{...await center(action(name)),id:1});
        const toggle=async(name,on)=>{
            await action(name).tap();
            await pad.getByRole('button',{name,exact:true,pressed:on}).waitFor();
        };
        // Check the runtime's scene and velocity together. Positive X means
        // left in model space, matching the desktop A key.
        const expectMotion=async(scene,x=0,y=0,z=0)=>{
            const expected=[scene,x,y,z];
            try{
                const result=await page.waitForFunction(([scene,...signs])=>{
                    const data=document.querySelector('.touch-pad')?.dataset;
                    if(data?.scene!==scene)return;
                    const v=[+data.vx,+data.vy,+data.vz];
                    // CSS-pixel rounding can leave a small cross-axis component.
                    const tolerance=signs[0]||signs[2] ? .12 : .001;
                    if(v.every((n,i)=>signs[i]?n*signs[i]>.1:Math.abs(n)<tolerance))return v;
                },expected,{timeout:4000});
                const [vx,,vz]=await result.jsonValue();
                await result.dispose();
                return Math.hypot(vx,vz);
            }catch(error){
                const actual=await pad.evaluate(el=>({...el.dataset})).catch(()=>null);
                throw new Error('预期动作和方向 '+expected+'，实际 '+JSON.stringify(actual),{cause:error});
            }
        };
        const shot=async name=>{
            const faults=await pad.evaluate(el=>{
                const stage=el.closest('.stage').getBoundingClientRect();
                const page=document.scrollingElement;
                const faults=[];
                const ball=el.closest('.stage').querySelector('.camera-ball');
                const rect=ball.getBoundingClientRect();
                if(!ball.contains(document.elementFromPoint(rect.x+rect.width/2,rect.y+rect.height/2))
                    || rect.top<stage.top || rect.bottom>stage.bottom)faults.push('旋转球超出视口或被遮挡');
                if(rect.left<stage.left || rect.right>stage.left+stage.width*.4)
                    faults.push('旋转球侵入角色所在的中央区域');
                if(page.scrollWidth>page.clientWidth+1 || page.scrollHeight>page.clientHeight+1)
                    faults.push('页面出现滚动条');
                const time=document.querySelector('.playback-dock output');
                if(time && time.scrollWidth>time.clientWidth+1)faults.push('时间文字挤入进度条');
                // A short screen must leave both toolbar groups usable as
                // well as the joystick. A wheel above Jump can still cover
                // the neighbouring panel toggle even when Jump itself fits.
                for(const item of document.querySelectorAll('.viewer-title button,.modes label,.viewport-actions button,.wheel-launch')){
                    const b=item.getBoundingClientRect();
                    if(!b.width)continue;
                    for(const x of [b.left+2,b.right-2])for(const y of [b.top+2,b.bottom-2]){
                        if(!item.contains(document.elementFromPoint(x,y)))
                            faults.push((item.ariaLabel||item.innerText)+' 控件被遮挡 '+x+','+y);
                    }
                }
                for(const node of el.querySelectorAll('.touch-stick,.touch-stick-thumb,button')){
                    const b=node.getBoundingClientRect();
                    const style=getComputedStyle(node);
                    const label=node.getAttribute('aria-label')||node.textContent.trim()||node.className;
                    const hit=(x,y)=>node.contains(document.elementFromPoint(x,y));
                    if(rect.left<b.right && rect.right>b.left && rect.top<b.bottom && rect.bottom>b.top)
                        faults.push('旋转球与移动控制重叠 '+label);
                    if(node.matches('button')){
                        if(style.borderRadius!=='0px' || style.clipPath!=='none')faults.push(label+' 按键本体应为完整直角矩形');
                        for(const x of [b.left+2,b.right-2])for(const y of [b.top+2,b.bottom-2]){
                            if(!hit(x,y))faults.push(label+' 按键角落无法命中 '+x+','+y);
                        }
                    }else{
                        if(style.borderRadius!=='50%' || Math.abs(b.width-b.height)>1)faults.push(label+' 应为圆形');
                        // The visual thumb intentionally delegates input to the base.
                        if(node.matches('.touch-stick-thumb'))continue;
                    }
                    if(b.left<stage.left-1 || b.right>stage.right+1 || b.top<stage.top-1 || b.bottom>stage.bottom+1 ||
                        !hit(b.left+b.width/2,b.top+b.height/2))faults.push(label+' 超出视口或被遮挡');
                }
                return faults;
            });
            assert.deepEqual(faults,[],name+' 触控布局或命中检查失败');
            await page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
        };
        await page.goto(url);
        await page.locator('input[accept]').setInputFiles(resolve(model));
        await page.locator('.canvas canvas').waitFor({timeout:60000});
        await mode('游戏模式');
        await stick.waitFor();
        await expectMotion('idle');
        await shot('touch-ground');

        const ball=page.locator('.camera-ball');
        const pose=()=>ball.locator('.axis-X circle').getAttribute('cx');
        const before=await pose();
        const pivot=await center(ball);
        await touch('touchStart',{...pivot,id:1});
        await touch('touchMove',{x:pivot.x+81,y:pivot.y-15,id:1});
        // Stop the finger on the rotated view before lifting. Releasing a fast
        // swipe immediately can suppress the browser click on the next tap.
        await page.waitForFunction(({start,x})=>performance.now()-start>=150 &&
            document.querySelector('.camera-ball .axis-X circle').getAttribute('cx')!==x,
            {start:await page.evaluate(()=>performance.now()),x:before});
        await touch('touchEnd');
        assert.notEqual(await pose(),before,'拖出旋转球后仍应能转动');
        await expectMotion('idle');
        await page.getByRole('button',{name:'适应视图'}).tap();
        // The rear view reverses yaw. Verify the actual reset before testing
        // forward-facing touch input, independently of the angle readout.
        await page.waitForFunction(x=>Math.abs(Number(document.querySelector('.camera-ball .axis-X circle')
            .getAttribute('cx'))-x)<.001,Number(before));
        const follow=page.getByLabel('视角跟随鼠标');
        await follow.tap();
        await page.locator('.look-angles span').first().waitFor();
        const canvas=await page.locator('.canvas canvas').boundingBox();
        assert(await page.evaluate(({x,y,width,height})=>document.elementFromPoint(x+.84*width,y+.32*height)===document.querySelector('.canvas canvas'),canvas),
            '触屏跟随落点被界面遮挡');
        await page.touchscreen.tap(canvas.x+.84*canvas.width,canvas.y+.32*canvas.height);
        await page.waitForFunction(()=>parseFloat(document.querySelector('.look-angles span').textContent.slice(3))>15);
        await page.waitForFunction(()=>document.querySelector('.look-angles span').textContent.includes(' 0.0°'));
        await follow.tap();
        assert.equal(await follow.isChecked(),false,'触屏关闭视角跟随失败');
        console.log('触屏旋转、轻点跟随、自动回正和摇杆隔离通过');

        const origin=await center(stick);
        const size=(await stick.boundingBox()).width;
        const point=(x,y)=>({id:1,x:origin.x+x*size,y:origin.y+y*size});
        const start=()=>touch('touchStart',point(0,0));
        const move=(x,y)=>touch('touchMove',point(x,y));
        const centered=async()=>{
            const p=await center(thumb);
            assert(Math.hypot(p.x-origin.x,p.y-origin.y)<2,'摇杆未回中');
        };
        await start();
        await move(0,-.16);
        const partial=await expectMotion('walk',0,0,1);
        await move(0,-.45);
        await page.waitForFunction(s=>Number(document.querySelector('.touch-pad').dataset.vz)>s,partial);
        const full=await expectMotion('walk',0,0,1);
        assert(partial>0 && partial<full,'摇杆速度应随推杆幅度变化');
        assert((await center(thumb)).y<origin.y-5,'摇杆未跟手');
        await move(-.45,0);
        await expectMotion('walk',1);
        await move(0,.45);
        await expectMotion('walk',0,0,-1);
        await move(.45,-.45);
        const diagonal=await expectMotion('walk',-1,0,1);
        assert(Math.abs(diagonal-full)<.03,'斜向移动速度异常');
        await shot('touch-walk');
        await touch('touchStart',point(.45,-.45),{...await center(action('跳跃')),id:2});
        await expectMotion('jump',-1,1,1);
        await touch('touchEnd');
        await expectMotion('idle');
        await centered();
        console.log('摇杆方向、半推与全推、斜向限速、双指跳跃和回中通过',partial,full);

        await hold('下蹲');
        await expectMotion('sneaking');
        await touch('touchEnd');
        await expectMotion('idle');
        await toggle('潜行',true);
        await expectMotion('sneaking');
        await start();
        await move(.45,0);
        await expectMotion('sneak',-1);
        await touch('touchEnd');
        await expectMotion('sneaking');
        await toggle('潜行',false);
        await toggle('疾跑',true);
        await start();
        await move(0,-.45);
        assert(await expectMotion('run',0,0,1)>full);
        await touch('touchCancel');
        await expectMotion('idle');
        await centered();
        await toggle('疾跑',false);
        console.log('按住下蹲、锁定潜行、疾跑和系统取消触控通过');

        await toggle('匍匐',true);
        await expectMotion('climbing');
        await start();
        await move(0,-.45);
        const crawl=await expectMotion('climb',0,0,1);
        assert(crawl>0 && crawl<full);
        await shot('touch-crawl');
        await touch('touchEnd');
        await expectMotion('climbing');
        await toggle('匍匐',false);
        await expectMotion('idle');
        console.log('匍匐静止、推杆移动、松手保持与再次点击退出通过');

        await page.getByRole('button',{name:'切换明暗主题'}).tap();
        for(const [name,ascend,descend,rest,moving] of [
            ['飞行','上升','下降','fly','fly'],['游泳','上浮','下潜','swim_stand','swim']
        ]){
            if(name==='飞行'){
                await action('飞行').tap();
                await pad.getByRole('button',{name:'创造',pressed:true}).waitFor();
            }else await toggle(name,true);
            await expectMotion(rest);
            await hold(ascend);
            await expectMotion(rest,0,1);
            await touch('touchEnd');
            await expectMotion(rest);
            await start();
            await move(0,-.45);
            await expectMotion(moving,0,0,1);
            await touch('touchStart',point(0,-.45),{...await center(action(descend)),id:2});
            await expectMotion(moving,0,-1,1);
            await shot('touch-'+moving+'-dark');
            await touch('touchCancel');
            await expectMotion(rest);
            if(name==='飞行'){
                await action('创造').tap();
                await expectMotion('elytra_fly',0,-1,1);
                await hold('上升');
                await expectMotion('elytra_fly',0,1,1);
                await touch('touchEnd');
                await shot('touch-elytra');
                await action('鞘翅').tap();
                await pad.getByRole('button',{name:'飞行',pressed:false}).waitFor();
            }else await toggle(name,false);
            await expectMotion('idle');
        }
        console.log('创造飞行、鞘翅飞行、游泳、双指升降和返回地面通过');

        // A non-primary finger must switch modes without releasing the stick.
        const secondFinger=async name=>touch('touchStart',point(0,-.45),{...await center(action(name)),id:2});
        await toggle('潜行',true);
        for(const [name,from,to,rest] of [['飞行','sneak','fly','fly'],['游泳','fly','swim','swim_stand'],
            ['匍匐','swim','climb','climbing'],['停止移动','climb','idle','idle']]){
            await start();
            await move(0,-.45);
            await expectMotion(from,0,0,1);
            await secondFinger(name);
            await expectMotion(to,0,0,to==='idle'?0:1);
            assert.equal(await action('潜行').getAttribute('aria-pressed'),'false');
            await touch('touchEnd');
            await expectMotion(rest);
            await centered();
        }
        console.log('持续推杆时第二指切换飞行、游泳、停止通过');

        // Open the wheel while a real finger is still down. Reopen controls
        // before releasing it to ensure the interruption itself stopped travel.
        const wheel=page.getByRole('button',{name:'动画轮盘',exact:true});
        await start();
        await move(0,-.45);
        await expectMotion('walk',0,0,1);
        await wheel.press('Enter');
        await page.locator('.wheel-sheet').waitFor();
        await stick.waitFor({state:'hidden'});
        await wheel.press('Enter');
        await stick.waitFor();
        await expectMotion('idle');
        await centered();
        await touch('touchEnd');
        await wheel.evaluate(button=>button.blur());

        await page.setViewportSize({width:844,height:390});
        await shot('touch-landscape');
        await page.setViewportSize({width:568,height:320});
        await shot('touch-short');
        // Keep both sides of the stacked-panel and compact camera thresholds.
        // A visible title or an unobstructed button centre alone is not enough.
        const button=name=>page.getByRole('button',{name,exact:true});
        for(const [width,height] of [[320,320],[360,512],[390,360],[479,320],[480,320],[500,320],
            [500,571],[501,560],[512,384],[559,320],[560,320],[640,360],[640,366]]){
            await page.setViewportSize({width,height});
            await shot('touch-'+width+'x'+height);
            if(width===320){
                const panel=page.locator('.inspector:visible');
                await panel.getByRole('button',{name:'模型',exact:true}).tap();
                await button('折叠模型资源').tap();
                await button('展开模型资源').tap();
            }
            if(width===320 || width===390 || width===501){
                for(const label of ['收起面板','展开面板']){
                    const box=await button(label).boundingBox();
                    await page.touchscreen.tap(box.x+box.width-3,box.y+3);
                    await button(label==='收起面板'?'展开面板':'收起面板').waitFor();
                }
            }
            if(width===501){
                await page.locator('.viewer-title button').tap();
                await page.locator('.start:visible').waitFor();
                await page.getByRole('tab').last().tap();
                await stick.waitFor();
                assert(await page.getByRole('radio',{name:'游戏模式'}).isChecked());
            }
        }
        console.log('分屏控件边缘、角色中央留空、面板开合、返回起始页并重新打开通过');
        await page.setViewportSize({width:320,height:568});
        await shot('touch-small');
        const smallBall=await ball.boundingBox(),smallStick=await stick.boundingBox();
        const tools=await page.locator('.viewport-actions').boundingBox();
        assert(smallBall.width>=50 && smallBall.y>=tools.y+tools.height &&
            smallBall.y+smallBall.height<=smallStick.y && smallBall.x<smallStick.x,
            '短屏旋转球应在摇杆上方，避开中央模型和顶部工具');
        const jump=await action('跳跃').boundingBox();
        await touch('touchStart',{x:jump.x+2,y:jump.y+2,id:1});
        await expectMotion('jump',0,1,0);
        await touch('touchEnd');
        await expectMotion('idle');
        await mode('阅览模式');
        await pad.waitFor({state:'hidden'});
        await mode('物理模式');
        await pad.waitFor({state:'hidden'});
        assert.deepEqual(errors,[]);
        console.log('轮盘打断、横屏、窄屏及模式隔离通过');
    }finally{await browser.close()}
},webRoot&&resolve(webRoot),resolve(out));
