// Run from the repository root after building the viewer. No installed profile or model required.
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,statSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {strToU8} from 'fflate';
import {png} from '../src/packed/images.ts';
import {withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const root=resolve('.build-tools/qa019r2');
mkdirSync(root,{recursive:true});
const dir=mkdtempSync(join(root,'record-'));
console.log('Output',dir);
const json=value=>strToU8(JSON.stringify(value));
const solid=rgba=>png(16,16,new Uint8Array(Array.from({length:256},()=>rgba).flat()));
const frame=new Uint8Array(52*90*4);
for(let x=0;x<52;x++)frame.set([240,96,20,255],4*(89*52+x));
const fixture={
    'ysm.json':json({spec:2,metadata:{name:'\u00a7b选模测试'},properties:{preview_animation:'show',disable_preview_rotation:true,
        gui_background:'back.png',gui_foreground:'front.png'},files:{player:{model:{main:'model.json',arm:'model.json'},
            texture:['test.png'],animation:{main:'anim.json'}}}}),
    'back.png':solid([31,58,97,255]),'front.png':png(52,90,frame),'test.png':solid([245,217,125,255]),
    'model.json':json({format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.fixture',texture_width:16,
        texture_height:16},bones:[{name:'root',pivot:[0,0,0],cubes:[{origin:[-3,4,-1],size:[6,15,2],uv:[0,0]}]}]}]}),
    'anim.json':json({animations:Object.fromEntries(['idle','show','hover','hover_fadeout','focus'].map((key,i)=>
        [key,{loop:true,animation_length:key==='hover'?1.25:.75,bones:{root:{position:{0:[-5,0,0],'.375':[5,i,0],'.75':[-5,0,0]}}}}]))})
};
const models=join(dir,'fixtures');
for(const [model,bad] of [['A'],['B','front.png'],['C','back.png'],['D','model.json']]){
    mkdirSync(join(models,model),{recursive:true});
    for(const [name,bytes] of Object.entries(fixture))writeFileSync(join(models,model,name),name===bad?
        (name==='model.json'?json({'minecraft:geometry':[{bones:[]}]}):strToU8('invalid png')):bytes);
}
const sample=process.argv.slice(2).find(arg=>arg!=='--software');
const real=sample && resolve(sample);
await withPreview(async(_call,url)=>{
    const software=process.argv.includes('--software')?['--use-angle=swiftshader','--enable-unsafe-swiftshader']:[];
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio',...software]});
    const page=await browser.newPage({viewport:{width:1250,height:760},reducedMotion:'reduce',acceptDownloads:true});
    const errors=[];
    page.on('pageerror',e=>{errors.push(e.message);console.error(e.message)});
    page.on('console',m=>{if(m.type()==='error')console.error(m.text().slice(0,320))});
    page.setDefaultTimeout(15000);
    const dialog=page.getByRole('dialog',{name:'录制选模动画'});
    const btn=name=>dialog.getByRole('button',{name});
    async function tryDrop(){
        const tabs=await page.getByRole('tab').count();
        await dialog.evaluate(el=>{
            const dataTransfer=new DataTransfer();
            dataTransfer.items.add(new File(['bad'],'accidental.zip'));
            for(const type of ['dragover','drop'])el.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
        });
        assert.equal(await page.getByRole('tab').count(),tabs);
        assert(await dialog.isVisible());
    }
    const protectedResult=async value=>assert.equal(await page.evaluate(
        ()=>!window.dispatchEvent(new Event('beforeunload',{cancelable:true}))),value);
    async function earlyStop(label,total){
        await page.keyboard.press('F9');
        await page.keyboard.press('F9');
        await btn('保存 GIF').waitFor();
        const written=parseInt(await dialog.locator('.take-settings .stats').innerText());
        assert(written>0 && written<total,label+' F9 未提前停止 '+written+'/'+total);
        console.log(label,'F9',written+'/'+total);
        await protectedResult(true);
        await page.keyboard.press('Escape');await btn('返回').click();
        await protectedResult(true);
        await btn('重新录制').click();
        await btn('确认放弃').click();
        await protectedResult(false);
    }
    async function capture(path,hotkey=false){
        if(hotkey)await page.keyboard.press('F9');
        else await btn('开始录制').click();
        await dialog.getByAltText('录制成片').waitFor({timeout:60000});
        await dialog.getByAltText('录制成片').evaluate(img=>img.decode());
        const [download]=await Promise.all([page.waitForEvent('download'),btn('保存 GIF').click()]);
        assert.match(download.suggestedFilename(),/\.gif$/);
        await download.saveAs(join(dir,path));
        await protectedResult(true);
        await btn('我已保存').click();
        await protectedResult(false);
        assert.equal(readFileSync(join(dir,path)).subarray(0,6).toString(),'GIF89a');
        console.log(path,await dialog.locator('.take-settings .stats').innerText());
    }
    try{
        await page.goto(url);
        const folder=page.locator('input[webkitdirectory]');
        await folder.setInputFiles(models);
        await page.locator('.catalog-stage canvas').first().waitFor();
        const card=page.locator('.model-card').first();
        await card.click({button:'right'});
        await page.getByRole('menuitem',{name:'录制选模动画'}).click();
        await btn('开始录制').waitFor();
        await page.waitForFunction(()=>document.querySelector('.card-recorder canvas')?.height===450);
        assert.deepEqual(await dialog.locator('select').first().locator('option').evaluateAll(els=>els.map(e=>e.value)),['base','hover','fade','focus']);
        await earlyStop('打开弹窗',15);
        await dialog.getByLabel('帧率').focus();
        await dialog.getByLabel('帧率').selectOption('24');
        await earlyStop('修改帧率',18);
        await dialog.getByLabel('帧率').selectOption('20');
        await earlyStop('重新录制',15);
        await btn('暂停预览').focus();
        await earlyStop('预览按钮',15);
        await page.keyboard.press('Shift+F9');
        assert(await btn('开始录制').isVisible());
        await btn('暂停预览').click();
        const frame=()=>dialog.locator('canvas').evaluate(canvas=>canvas.toDataURL());
        const snapshot=await frame();
        await page.waitForTimeout(180);
        assert.equal(await frame(),snapshot);
        await btn('播放预览').click();
        await dialog.screenshot({path:join(dir,'dialog.png')});
        await capture('normal.gif',true);
        await btn('重新录制').click();
        await page.evaluate(()=>{
            const original=window.Worker;
            window.Worker=class extends original{
                constructor(url,options){
                    if(String(url).includes('gifWorker')){
                        window.Worker=original;
                        window.failedModule=true;
                        throw Error('module workers unavailable');
                    }
                    super(url,options);
                }
            };
        });
        await capture('compatibility.gif');
        assert(await page.evaluate(()=>window.failedModule));
        assert.deepEqual(readFileSync(join(dir,'normal.gif')),readFileSync(join(dir,'compatibility.gif')));
        await btn('重新录制').click();
        await dialog.getByLabel('原版光照',{exact:true}).check();
        await capture('lit.gif');
        assert(!readFileSync(join(dir,'normal.gif')).equals(readFileSync(join(dir,'lit.gif'))));
        await btn('重新录制').click();
        assert(await dialog.getByLabel('匹配动画时长').isChecked());
        assert(await dialog.getByRole('spinbutton').isDisabled());
        await dialog.getByLabel('选模动作').selectOption('hover');
        assert.equal(await dialog.getByRole('spinbutton').inputValue(),'1.25');
        await dialog.getByLabel('选模动作').selectOption('fade');
        assert.equal(await dialog.getByRole('spinbutton').inputValue(),'0.75');
        await dialog.getByLabel('停止在最后一帧').check();
        await dialog.getByLabel('背景与边框').uncheck();
        await dialog.getByLabel('模型名称').uncheck();
        await dialog.getByLabel('输出尺寸').selectOption('3');
        await capture('transparent.gif');
        await btn('重新录制').click();
        await dialog.getByLabel('匹配动画时长').uncheck();
        await dialog.getByRole('spinbutton').fill('');
        assert(await btn('开始录制').isDisabled());
        await dialog.getByRole('spinbutton').fill('0.10');
        await dialog.getByLabel('帧率').selectOption('12');
        const center=()=>dialog.getByAltText('录制成片').evaluate(img=>{
            const canvas=document.createElement('canvas');
            const w=canvas.width=img.naturalWidth,h=canvas.height=img.naturalHeight;
            const ctx=canvas.getContext('2d');
            ctx.drawImage(img,0,0);
            const {data}=ctx.getImageData(0,0,w,h);
            let sum=0,n=0;
            for(let i=0;i<w*h;i++)if(data[4*i+3]){sum+=i%w;n++}
            return sum/n;
        });
        await capture('held.gif');
        const endX=await center();
        await btn('重新录制').click();
        await dialog.getByLabel('循环播放').check();
        await capture('loop.gif');
        assert(Math.abs(endX-await center())>1,'单帧停止和循环的角色位置相同');
        await btn('重新录制').click();
        await dialog.getByLabel('帧率').selectOption('20');
        await dialog.getByRole('spinbutton').fill('30');
        await dialog.getByLabel('选模动作').selectOption('focus');
        assert.equal(await dialog.getByRole('spinbutton').inputValue(),'30');
        await dialog.getByLabel('输出尺寸').selectOption('10');
        await page.keyboard.down('F9');
        await page.keyboard.down('F9');
        await page.keyboard.up('F9');
        await page.waitForFunction(()=>document.querySelector('.card-recorder progress')?.value>=3);
        await tryDrop();
        await btn('取消').click();
        await btn('开始录制').click();
        await btn('取消').click();
        await btn('开始录制').click();
        await dialog.locator('progress').waitFor();
        await page.keyboard.press('F9');
        await btn('保存 GIF').waitFor();
        assert(parseInt(await dialog.locator('.take-settings .stats').innerText())<600);
        await btn('关闭').click();
        await btn('确认放弃').click();
        await page.keyboard.press('F9');
        assert.equal(await dialog.count(),0);
        for(const [index,layer] of [[1,'前景'],[2,'背景'],[3,'几何']]){
            await page.locator('.model-card').nth(index).click({button:'right'});
            await page.getByRole('menuitem',{name:'录制选模动画'}).click();
            if(index===3){
                await dialog.locator('[role=alert]',{hasText:'几何'}).waitFor();
                assert(await btn('开始录制').isDisabled());
            }else{
                await dialog.locator('[role=note]',{hasText:layer}).waitFor();
                const pixel=await dialog.locator('canvas').evaluate((canvas,front)=>Array.from(canvas.getContext('2d')
                    .getImageData(0,front?0:canvas.height-1,1,1).data),index===1);
                assert.deepEqual(pixel,index===1?[31,58,97,255]:[240,96,20,255]);
                await capture('bad-art-'+index+'.gif');
                await btn('重新录制').click();
                await dialog.getByLabel('背景与边框').uncheck();
                await capture('bad-art-clear-'+index+'.gif');
            }
            await btn('关闭').click();
        }
        await card.click();
        assert(!await page.getByLabel('启用原版光照',{exact:true}).isChecked());
        await page.getByLabel('启用原版光照',{exact:true}).check();
        await page.getByRole('button',{name:'录制选模动画',exact:true}).click();
        assert(await dialog.getByLabel('原版光照',{exact:true}).isChecked());
        await tryDrop();
        await page.setViewportSize({width:390,height:740});
        await page.waitForFunction(()=>document.querySelector('.card-recorder canvas')?.height===450);
        assert(await dialog.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
        await page.screenshot({path:join(dir,'phone.png')});
        await page.keyboard.press('Escape');
        await dialog.waitFor({state:'hidden'});
        for(const width of [320,390,540,541,580,740,890,891,1050,1091,1231,1400]){
            await page.setViewportSize({width,height:740});
            const fits=await page.locator('.viewer-bar:visible').evaluate(bar=>{
                const r=bar.getBoundingClientRect(),actions=bar.querySelector('.viewer-actions').getBoundingClientRect();
                const modes=bar.querySelector('.modes').getBoundingClientRect();
                const title=bar.querySelector('.viewer-title button').getBoundingClientRect();
                return actions.right<=r.right+1 && actions.left>=title.right &&
                    (actions.left>=modes.right||actions.bottom<=modes.top);
            });
            assert(fits,'工具栏空间不足 '+width);
        }
        if(real){
            await page.setViewportSize({width:1280,height:810});
            await (statSync(real).isDirectory()?folder:page.locator('input[type=file]:not([webkitdirectory])').first()).setInputFiles(real);
            await page.getByRole('tab').nth(3).waitFor();
            if(await page.locator('.library:visible').count())await page.locator('.model-card:visible').first().click();
            await page.getByRole('button',{name:'录制选模动画',exact:true}).click();
            await page.waitForFunction(()=>document.querySelector('.card-recorder canvas')?.height===450);
            await dialog.screenshot({path:join(dir,'model.png')});
            // Some display clips are hour-long idle loops. Verify the matched
            // mode stops promptly, then also save a short fixed-duration take.
            const length=Number(await dialog.getByRole('spinbutton').inputValue());
            if(length>30)await earlyStop('长动作 '+length+' 秒',Math.round(length*20));
            if(await dialog.getByLabel('匹配动画时长').isChecked())await dialog.getByLabel('匹配动画时长').uncheck();
            // Match the default lighting of the standalone web/Android test.
            await dialog.getByLabel('原版光照',{exact:true}).uncheck();
            await dialog.getByRole('spinbutton').fill('0.75');
            await capture('model.gif');
            assert.match(await dialog.locator('.take-settings .stats').innerText(),/^15 帧/);
        }
        assert.deepEqual(errors,[]);
    }catch(error){
        await page.screenshot({path:join(dir,'error.png')});
        console.log((await page.locator('body').innerText()).slice(0,350));
        throw error;
    }finally{await browser.close()}
},process.env.TEST_WEB_ROOT);
