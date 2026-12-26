// Isolated Edge profile, real model and a single disposable gallery entry.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2);
assert(sample,'请指定带物理和 idle 动作的模型 ZIP');
mkdirSync('.build-tools/browser',{recursive:true});
const out=mkdtempSync(resolve('.build-tools/browser/capture-'));
const folder=join(out,'models');
mkdirSync(folder);
copyFileSync(sample,join(folder,'model.zip'));
console.log('Output',out);
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1160,height:794},reducedMotion:'reduce',deviceScaleFactor:1.5,hasTouch:true});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(15000);
    const shot=page.getByRole('dialog',{name:'高清截图'});
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
    const click=(name,scope)=>button(name,scope).click();
    const mode=name=>page.getByRole('radio',{name:name+'模式'}).check();
    const screen=name=>page.screenshot({path:join(out,name+'.png'),scale:'css'});
    const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const stage=shot.locator('.capture-frame canvas');
    const img=shot.getByAltText('截图预览');
    const choose=(name,value)=>shot.getByLabel(name,{exact:true}).selectOption(value);
    async function preview(){
        await click('预览 PNG',shot);
        await img.waitFor();
        return img.evaluate(async img=>{
            await img.decode();
            const c=document.createElement('canvas');
            const w=c.width=img.naturalWidth,h=c.height=img.naturalHeight;
            const ctx=c.getContext('2d');
            ctx.drawImage(img,0,0);
            const p=ctx.getImageData(0,0,w,h).data;
            const counts=[0,0,0];
            for(let i=3;i<p.length;i+=4)counts[p[i]===0?0:p[i]===255?2:1]++;
            return [w,h,...counts];
        });
    }
    async function save(name){
        const [download]=await Promise.all([page.waitForEvent('download'),click('保存 PNG',shot)]);
        assert.match(download.suggestedFilename(),/\.png$/);
        const path=join(out,name+'.png');
        await download.saveAs(path);
        const data=readFileSync(path);
        assert.equal(data.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        assert.equal(data.toString('base64'),await img.evaluate(async el=>{
            const buffer=await (await fetch(el.src)).blob();
            return new Promise(resolve=>{
                const r=new FileReader();
                r.onload=()=>resolve(r.result.split(',')[1]);
                r.readAsDataURL(buffer);
            });
        }));
    }
    const layout=()=>shot.evaluate(el=>[el,...el.querySelectorAll('.capture-fields,.capture-stage,.export-buttons')]
        .filter(box=>box.scrollWidth>box.clientWidth+2||box.scrollHeight>box.clientHeight+2&&!box.matches('.capture-fields'))
        .map(box=>[box.className,box.clientWidth,box.scrollWidth,box.clientHeight,box.scrollHeight]));
    const cancel=async()=>{await click('取消',shot);await shot.waitFor({state:'hidden'});await settle()};
    try{
        await page.goto(url);
        await page.locator('input[webkitdirectory]').setInputFiles(folder);
        const card=page.locator('.model-card').first();
        await page.locator('.catalog-stage canvas').first().waitFor();
        await card.click({button:'right'});
        await page.getByRole('menuitem',{name:'高清截图'}).click();
        await stage.waitFor();
        await screen('card-crop');
        const opaque=await preview();
        assert.deepEqual(opaque.slice(0,4),[624,1080,0,0]);
        await click('重新取景',shot);
        await choose('输出尺寸','custom');
        await shot.getByLabel('输出宽度').fill('260');
        assert.equal(await shot.getByLabel('输出高度').inputValue(),'450');
        await shot.getByLabel('模型名称').uncheck();
        await shot.getByLabel('背景与边框').uncheck();
        const clear=await preview();
        assert.deepEqual(clear.slice(0,2),[260,450]);
        assert(clear[2]&&clear[4]);
        await save('card-clear');
        await cancel();
        await card.hover();await page.keyboard.press('F7');await stage.waitFor();await cancel();
        console.log('Gallery',opaque,clear);
        await card.click();
        await page.getByLabel('动画点播').selectOption('main/idle');
        await settle();
        await click('设置');
        await click('键鼠操作');await page.getByLabel('搜索绑定').fill('高清截图');
        await click('改绑高清截图');await page.keyboard.press('F8');
        await click('截图与录制');await page.getByLabel('输出尺寸').selectOption('720');
        await click('保存设置');
        await settle();
        await page.getByLabel('动画点播').focus();await page.keyboard.press('F8');
        assert(!await shot.isVisible());
        await button('高清截图').focus();await page.keyboard.press('F7');
        assert(!await shot.isVisible());
        const still=async()=>{
            const mask=await page.addStyleTag({content:'.stage > :not(.canvas),.pose-overlay {visibility:hidden!important}.canvas{background:#777!important}'});
            await settle();
            const bytes=await page.locator('.canvas:visible canvas').screenshot();
            await mask.evaluate(el=>el.remove());
            return bytes;
        };
        const before=await still();
        await page.keyboard.press('F8');await stage.waitFor();
        assert.equal(await shot.getByLabel('输出尺寸').inputValue(),'720');
        await screen('wide');
        const frame=shot.locator('.capture-frame');
        const bounds=await frame.boundingBox();
        const x=Math.round(bounds.x+bounds.width/2),y=Math.round(bounds.y+bounds.height/2);
        const pixels=()=>stage.evaluate(el=>{
            const rgba=el.getContext('2d').getImageData(0,0,el.width,el.height).data;
            return new Uint32Array(rgba.buffer).reduce((sum,p)=>Math.imul(sum^p,16777619),0);
        });
        await frame.evaluate(el=>{
            window.framePress=[];
            window.addEventListener('pointerdown',e=>{
                if(el.contains(e.target))window.framePress.push([e.pointerType,e.button,e.defaultPrevented]);
            });
        });
        const initial=await pixels();
        const gesture=async(tool,button)=>{
            await click('还原初始镜头',shot);
            await click(tool,shot);await settle();
            assert.equal(await pixels(),initial);
            if(button==='touch'){
                const cdp=await page.context().newCDPSession(page);
                const touch=(type,touchPoints=[])=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints});
                await touch('touchStart',[{x,y}]);
                await touch('touchMove',[{x:x+46,y:y+19}]);
                await touch('touchEnd');await cdp.detach();
            }else{
                await page.mouse.move(x,y);await page.mouse.down({button});
                await page.mouse.move(x+46,y+19);await page.mouse.up({button});
            }
            await settle();
            return pixels();
        };
        const rotated=await gesture('旋转','left'),panned=await gesture('平移','left');
        assert.equal(new Set([initial,rotated,panned]).size,3);
        assert.equal(await gesture('选区','middle'),rotated);
        assert.equal(await gesture('选区','right'),panned);
        assert.equal(await gesture('旋转','touch'),rotated);
        assert.deepEqual(await page.evaluate(()=>window.framePress),[
            ['mouse',0,true],['mouse',0,true],['mouse',1,true],['mouse',2,true],['touch',0,true],
        ]);
        const filtered=await frame.evaluate(el=>{
            const flags=[1,2].map(button=>!el.dispatchEvent(new MouseEvent('auxclick',{button,bubbles:true,cancelable:true})));
            for(const button of [3,4]){
                const options={button,isPrimary:true,pointerType:'mouse',pointerId:1,bubbles:true,cancelable:true};
                flags.push(!el.dispatchEvent(new PointerEvent('pointerdown',options)));
                el.dispatchEvent(new PointerEvent('pointermove',{...options,clientX:60}));
                el.dispatchEvent(new PointerEvent('pointerup',options));
            }
            return flags;
        });
        assert.deepEqual(filtered,[true,true,false,false]);
        await settle();assert.equal(await pixels(),rotated);
        await click('还原初始镜头',shot);await click('选区',shot);
        console.log('取景左右中键、默认行为、侧键过滤与单指旋转通过');
        const region=async(label,value)=>{
            const input=shot.getByLabel('选区'+label);
            await input.fill(String(value));await input.press('Enter');
        };
        const rect=()=>Promise.all(['左','上','宽','高'].map(async k=>Number(await shot.getByLabel('选区'+k).inputValue())));
        await choose('画幅','1:1');await region('宽',240);await region('左',10);await region('上',0);
        assert.deepEqual(await rect(),[10,0,240,240]);
        await click('锁定镜头',shot);
        await choose('输出尺寸','custom');
        for(const label of ['输出宽度','输出高度']){
            const input=shot.getByLabel(label);
            await input.fill('');await input.pressSequentially('400');
        }
        assert.deepEqual(await rect(),[10,0,240,240]);
        await shot.getByLabel('输出高度').fill('200');
        assert.deepEqual(await rect(),[10,60,240,120]);
        await shot.getByLabel('输出高度').fill('400');
        assert.deepEqual(await rect(),[10,0,240,240]);
        assert.deepEqual((await preview()).slice(0,2),[400,400]);
        await click('重新取景',shot);await click('跟随视角',shot);
        await region('左',25);
        await shot.getByLabel('输出宽度').fill('800');await shot.getByLabel('输出高度').fill('800');
        assert.deepEqual(await rect(),[25,0,240,240]);
        await click('整个视口',shot);
        await choose('画幅','9:16');
        await choose('输出尺寸','1080');
        await click('锁定镜头');
        const locked=shot.locator('.capture-inset canvas');
        const image=c=>c.evaluate(el=>el.toDataURL());
        const fixed=await image(locked),original=await image(stage);
        await click('对齐 X 轴',shot);await settle();
        assert.notEqual(await image(stage),original);assert.equal(await image(locked),fixed);
        await screen('lock');
        const portrait=await preview();
        assert.deepEqual(portrait.slice(0,2),[1080,1920]);assert(portrait.slice(2).every(n=>n>0));
        await page.evaluate(()=>{const old=HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click=function(){HTMLAnchorElement.prototype.click=old;throw Error('写入失败测试')}});
        await click('保存 PNG');await shot.getByText('写入失败测试').waitFor();
        await save('portrait');
        await click('重新取景');
        await click('跟随视角');await click('还原初始镜头');await click('选区');
        await click('整个视口');await settle();
        const corner=await shot.locator('[data-corner=se]').boundingBox();
        const crop=shot.locator('.capture-box');
        const full=await crop.boundingBox();
        await page.mouse.move(corner.x+10,corner.y+10);await page.mouse.down();
        await page.mouse.move(corner.x-80,corner.y-40,{steps:4});await page.mouse.up();
        const resized=await crop.boundingBox();
        assert(resized.width<full.width-70&&resized.height<full.height-30);
        await page.mouse.move(resized.x+30,resized.y+30);await page.mouse.down();
        await page.mouse.move(resized.x+66,resized.y+39);await page.mouse.up();
        assert((await crop.boundingBox()).x>full.x+30);
        await shot.getByLabel('选区宽').fill('260');await shot.getByLabel('选区宽').press('Enter');
        assert.equal(await shot.getByLabel('选区宽').inputValue(),'260');
        await choose('输出尺寸','custom');
        await shot.getByLabel('输出宽度').fill('9000');assert(await button('预览 PNG').isDisabled());
        await shot.getByLabel('输出宽度').fill('511');await shot.getByLabel('输出高度').fill('416');
        await shot.getByLabel('透明背景').uncheck();await shot.getByLabel('地面网格').check();
        assert.deepEqual((await preview()).slice(0,4),[511,416,0,0]);
        await cancel();
        assert(before.equals(await still()),'Paused viewport changed');
        console.log('Remap, camera lock, drag, custom, retry, byte-identical PNG, paused frame',portrait);
        for(const key of ['游戏','物理','姿态']){
            await mode(key);
            if(key==='物理')await page.locator('.jolt-title .check').waitFor({timeout:30000});
            if(key==='姿态'){
                await page.locator('.pose-overlay:visible line').first().waitFor();
                await click('显示骨骼名');
            }
            await settle();
            const prior=key==='姿态'?await still():undefined;
            await click('高清截图');await stage.waitFor();
            if(prior){
                for(const [width,height] of [[320,640],[390,760],[740,360]]){
                    await page.setViewportSize({width,height});await settle();
                    await screen('mobile-'+width);
                    assert.deepEqual(await layout(),[],String(width));
                }
                await page.setViewportSize({width:1160,height:794});await settle();
            }
            await choose('画幅','16:9');
            const view=await preview();
            assert.deepEqual(view.slice(0,2),[1280,720]);assert(view[2]&&view[4]);
            await cancel();
            if(prior)assert(prior.equals(await still()),'Frozen pose changed');
            console.log(key,view);
        }
        assert.deepEqual(errors,[]);
    }catch(e){
        console.log('Errors',errors,'Dialog',await shot.textContent({timeout:500}).catch(()=>'closed'));
        await screen('failure');
        throw e;
    }finally{await browser.close()}
},root?resolve(root):undefined);
