// Tiny synthetic clips exercise the product controls, not the artwork pipeline.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {strToU8,unzipSync} from 'fflate';
import {withPreview} from './preview.mjs';
import {png} from '../src/packed/images.ts';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [root]=process.argv.slice(2);
mkdirSync('.build-tools/browser',{recursive:true});
const out=mkdtempSync(resolve('.build-tools/browser/studio-'));
const folder=join(out,'models','A');
mkdirSync(folder,{recursive:true});
console.log('Output',out);
const json=v=>strToU8(JSON.stringify(v));
const graphic=(w,h,color)=>png(w,h,new Uint8Array(Array.from({length:w*h},()=>color).flat()));
for(const [name,bytes] of Object.entries({
    'ysm.json':json({spec:2,metadata:{name:'动作测试'},properties:{preview_animation:'show',
        disable_preview_rotation:true,gui_background:'back.png'},files:{player:{
            model:{main:'model.json',arm:'model.json'},texture:['test.png'],animation:{main:'anim.json'}}}}),
    'back.png':graphic(16,16,[31,58,97,255]),'test.png':graphic(16,16,[245,217,125,255]),
    'model.json':json({format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.fixture',texture_width:16,
        texture_height:16},bones:[{name:'root',pivot:[0,0,0],cubes:[{origin:[-3,4,-1],size:[6,15,2],uv:[0,0]}]}]}]}),
    'anim.json':json({animations:Object.fromEntries(['idle','show','hover','hover_fadeout','focus'].map((key,i)=>
        [key,{loop:true,animation_length:key==='show'?2400:.75,bones:{root:{position:{0:[-5,0,0],'.375':[5,i,0],'.75':[-5,0,0]}}}}]))}),
}))writeFileSync(join(folder,name),bytes);
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1200,height:800},reducedMotion:'reduce',hasTouch:true,acceptDownloads:true});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.log('Error',e.message)});
    page.setDefaultTimeout(10000);
    const dialog=page.getByRole('dialog',{name:'动画录制',exact:true});
    const button=(name,scope=dialog)=>scope.getByRole('button',{name,exact:true});
    const click=(name,scope)=>button(name,scope).click();
    const field=name=>dialog.getByLabel(name,{exact:true});
    const select=(name,value)=>field(name).selectOption(value);
    const press=key=>page.keyboard.press(key);
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const screen=name=>page.screenshot({path:join(out,name+'.png')});
    const studio=async()=>{
        await click('动画录制',page);
        await dialog.waitFor();
        await dialog.locator('.capture-frame canvas').first().waitFor();
    };
    const ready=async(type='ZIP')=>{
        await button('保存 '+type).waitFor({timeout:20000});
        return parseInt(await dialog.locator('h3 small').innerText());
    };
    const save=async(name,type='ZIP',retry=false)=>{
        const [file]=await Promise.all([page.waitForEvent('download'),click(retry?'重新下载':'保存 '+type)]);
        assert(file.suggestedFilename().endsWith('.'+type.toLowerCase()));
        const path=join(out,name+'.'+type.toLowerCase());
        await file.saveAs(path);
        await protects(true);
        await click('我已保存');await protects(false);
        return readFileSync(path);
    };
    const zip=data=>{
        const parts=unzipSync(data);
        const timing=JSON.parse(new TextDecoder().decode(parts['timing.json']));
        const files=Object.keys(parts).filter(name=>name.endsWith('.png')).sort().map(k=>Buffer.from(parts[k]));
        assert.equal(files.length,timing.times.length);
        return {timing,files};
    };
    const custom=async(width=160,height=90)=>{
        await select('输出尺寸','custom');
        await field('输出宽度').fill(String(width));
        if(height)await field('输出高度').fill(String(height));
        await settle();
    };
    const protects=async value=>assert.equal(await page.evaluate(()=>{
        const event=new Event('beforeunload',{cancelable:true});
        return !window.dispatchEvent(event);
    }),value);
    const layout=async()=>assert.deepEqual(await dialog.evaluate(el=>[el,...el.querySelectorAll('.capture-fields,.capture-stage,.export-buttons')]
        .filter(box=>box.scrollWidth>box.clientWidth+2||box.scrollHeight>box.clientHeight+2&&!box.matches('.capture-fields'))
        .map(box=>[box.className,box.clientWidth,box.scrollWidth,box.clientHeight,box.scrollHeight])),[]);
    try{
        await page.goto(url);
        await page.locator('input[webkitdirectory]').setInputFiles(join(out,'models'));
        await page.locator('.catalog-stage canvas').first().waitFor();
        await page.locator('.model-card').first().click({button:'right'});
        await page.getByRole('menuitem',{name:'动画录制',exact:true}).click();
        await dialog.waitFor();
        assert.deepEqual(await field('录制动作').locator('option').evaluateAll(els=>els.map(e=>e.value)),['base','hover','fade','focus']);
        await select('录制帧率','60');await custom(104,0);
        const slider=field('动作预览');
        assert.equal(await slider.getAttribute('max'),'2400');
        await slider.focus();await settle();
        const seekDuration=await page.evaluate(async()=>{
            const time=performance.now();
            const input=document.querySelector('input[aria-label=动作预览]');
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,input.max);
            input.dispatchEvent(new Event('input',{bubbles:true}));
            await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>requestAnimationFrame(r))));
            return performance.now()-time;
        });
        assert(seekDuration<1000,'卡片长动作拖动阻塞 '+seekDuration+' ms');
        assert.equal(await slider.inputValue(),'2400');
        await field('起点秒数').fill('2399.95');
        await click('开始录制');assert.equal(await ready(),3);
        await click('重新录制');await click('确认放弃');
        await field('起点秒数').fill('3');await select('录制动作','fade');await settle();
        assert.equal(await slider.inputValue(),'0');
        console.log('Long card seek, 3-frame trim and change',seekDuration);
        await screen('card');
        await click('开始录制');
        assert.equal(await ready(),45);
        const card=zip(await save('card'));
        assert.equal(card.timing.duration,.75);
        assert.equal(card.files[0].readUInt32BE(16),104);
        assert.equal(card.files[0].readUInt32BE(20),180);
        assert(!card.files[0].equals(card.files[20]));
        await click('重新录制');
        await click('自由录制');
        await click('开始录制');
        const area=button('互动选模卡片');
        await area.hover();await page.waitForTimeout(160);await area.click();
        await page.waitForTimeout(100);await page.mouse.move(0,0);await page.waitForTimeout(110);
        await press('F9');
        assert((await ready())>1);
        const interactive=zip(await save('interactive'));
        assert(interactive.files.some(p=>!p.equals(interactive.files[0])));
        await click('关闭');
        assert.equal(await page.getByRole('tab').count(),2);
        console.log('Card 45 frames, 104×180, interactive',interactive.files.length);
        await page.locator('.model-card').first().click();
        await page.getByLabel('动画点播').selectOption('main/idle');
        await settle();await studio();
        await select('画幅','1:1');
        for(const [label,value] of [['宽','240'],['左','10'],['上','0']]){
            const el=field('选区'+label);await el.fill(value);await el.press('Enter');
        }
        await click('锁定镜头');await custom(400,400);
        assert.deepEqual(await Promise.all(['左','上','宽','高'].map(k=>field('选区'+k).inputValue())),['10','0','240','240']);
        await click('跟随视角');await click('整个视口');
        await custom();await select('录制帧率','60');
        await screen('clip');await layout();
        await field('起点秒数').focus();await press('F9');assert(await button('开始录制').isVisible());
        await field('动作预览').focus();await press('ArrowRight');
        await press('F9');
        assert.equal(await ready(),45);
        await protects(true);
        await field('回放进度').focus();await press('End');await settle();
        assert.equal(await field('回放进度').inputValue(),'44');
        await click('播放回放');await page.waitForTimeout(150);await click('暂停回放');
        await click('放弃');await click('返回');
        await page.evaluate(()=>{const old=HTMLAnchorElement.prototype.click;
            HTMLAnchorElement.prototype.click=function(){HTMLAnchorElement.prototype.click=old;throw Error('重试测试')}});
        await click('保存 ZIP');await dialog.getByText('重试测试').waitFor();
        await protects(true);
        const [aborted]=await Promise.all([page.waitForEvent('download'),click('保存 ZIP')]);
        await aborted.cancel();
        await protects(true);
        await click('重新录制');await button('确认放弃').waitFor();await press('Escape');
        await protects(true);
        await press('Escape');await click('返回');await protects(true);
        const clip=zip(await save('clip','ZIP',true));
        await protects(false);
        assert.equal(clip.timing.duration,.75);
        assert.deepEqual(clip.timing.times,Array.from({length:45},(_,i)=>i/60));
        assert(!clip.files[0].equals(clip.files[18]));
        await click('重新录制');
        await field('起点秒数').fill('.1');await field('终点秒数').fill('.35');
        await field('循环次数').fill('2');await select('录制格式','gif');
        await field('录制格式').focus();await press('F9');assert.equal(await ready('GIF'),30);
        assert.equal((await save('loop','GIF')).subarray(0,6).toString(),'GIF89a');
        await click('重新录制');
        await field('循环次数').fill('50');await button('开始录制').focus();
        await page.keyboard.down('F9');await page.keyboard.down('F9');await page.keyboard.up('F9');
        await button('停止录制').waitFor();await press('F9');
        const early=await ready('GIF');
        assert(early>0&&early<750);
        await click('重新录制');await click('确认放弃');
        await select('倒计时','3');await press('F9');await button('取消倒计时').waitFor();await press('F9');
        await button('开始录制').waitFor();await protects(false);
        await select('倒计时','0');await select('录制格式','png');
        await field('终点秒数').fill('.11');await field('循环次数').fill('1');
        await button('开始录制').tap();assert.equal(await ready(),1);
        await dialog.locator('img[alt="录制预览"]').evaluate(img=>img.decode());
        await click('重新录制');await click('确认放弃');
        console.log('Clip, trim ×2, hold F9, early',early,'countdown, one frame, retry passed');
        const videoOption=fmt=>field('录制格式').locator('option[value='+fmt+']');
        assert(await videoOption('mp4').isDisabled());
        await field('透明背景').uncheck();
        await custom(853,481);
        await dialog.getByText(/视频宽高须为偶数/).waitFor();
        assert(await videoOption('webm').isDisabled());
        await custom(160,90);
        await field('起点秒数').fill('0');await field('终点秒数').fill('.75');
        for(const fmt of ['mp4','webm']){
            if(await videoOption(fmt).isDisabled()){console.log('No encoder',fmt);continue}
            await select('录制格式',fmt);await click('开始录制');
            assert.equal(await ready(fmt.toUpperCase()),45);
            await dialog.locator('video').evaluate(async el=>{
                if(!el.readyState)await new Promise(r=>el.addEventListener('loadeddata',r,{once:true}));
                el.currentTime=.4;
            });
            const data=await save('video',fmt.toUpperCase());
            console.log('Video',fmt,data.length);
            await click('重新录制');
        }
        await select('录制格式','png');
        await page.evaluate(()=>{Object.defineProperty(window,'VideoEncoder',{value:undefined,configurable:true})});
        await select('录制帧率','24');await settle();
        assert(await videoOption('mp4').isDisabled());assert(await videoOption('webm').isDisabled());
        await screen('unsupported');
        for(const [width,height] of [[320,568],[320,640],[375,430],[393,450],[390,760],[740,360]]){
            await page.setViewportSize({width,height});await settle();await screen('mobile-'+width);await layout();
            for(const label of ['缩小','还原初始镜头']){
                const {x,y,width:w,height:h}=await button(label).boundingBox();
                assert(x>=0&&y>=0&&x+w<=width&&y+h<=height,label+' '+width+'×'+height);
                await button(label).tap();
            }
        }
        await page.setViewportSize({width:1200,height:800});
        await click('关闭');
        await click('设置',page);await page.getByLabel('搜索绑定').fill('录制窗口');await click('改绑录制窗口内开始或停止',page);
        await press('Space');await page.getByRole('alert').filter({hasText:'跳跃或上升'}).waitFor();
        await click('保留原绑定',page);await click('改绑录制窗口内开始或停止',page);
        await press('F8');await click('保存设置',page);
        for(const mode of ['游戏','物理','姿态']){
            await page.getByRole('radio',{name:mode+'模式'}).check();
            await settle();await studio();await custom();
            assert.equal(await button('自由录制').getAttribute('aria-pressed'),'true');
            await button('开始录制').focus();
            await press('F9');assert(await button('开始录制').isVisible());
            await press('F8');await page.locator('.record-hud').waitFor();
            await page.locator('[data-unsaved-recording]').waitFor({state:'attached'});await protects(true);
            assert(await page.locator('.topbar').evaluate(el=>el.inert));
            await press('F5');assert(await page.locator('.record-hud').isVisible());
            if(mode==='游戏'){
                await page.keyboard.down('Space');await page.waitForTimeout(90);
                assert(await page.locator('.record-hud').isVisible());
                await page.keyboard.up('Space');
            }
            await page.mouse.move(300,300);await page.mouse.down({button:'right'});await page.mouse.move(460,325,{steps:8});
            await page.mouse.up({button:'right'});await settle();
            await screen('live-'+mode);
            await press('F8');const n=await ready();assert(n>1);
            await click('放弃');await click('确认放弃');await protects(false);
            console.log(mode,'free recording',n);
        }
        assert.deepEqual(errors,[]);
    }catch(e){
        console.log('Dialog',await dialog.textContent({timeout:500}).catch(()=>'closed'));
        await screen('failure');
        throw e;
    }finally{await browser.close()}
},root?resolve(root):undefined);
