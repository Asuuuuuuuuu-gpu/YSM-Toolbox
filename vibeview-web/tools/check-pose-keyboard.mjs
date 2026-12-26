// Browser regression for control focus and explicit pose panel folding.
// Usage: node .../check-pose-keyboard.mjs sample176.zip homewool.zip [web-root]
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample176,home,root='vibeview-web/dist']=process.argv.slice(2);
assert(sample176&&home,'请指定 176 骨模型和 homewool 源 ZIP');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'pose-keys-'));
console.log('Output',out);
await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const errors=[];
    async function inspect(file,model,width,height,custom=false){
        const touch=width<900;
        const id=[model,width,height,custom?'custom':'default'].join('-');
        const page=await browser.newPage({viewport:{width,height},hasTouch:touch,reducedMotion:'reduce'});
        page.setDefaultTimeout(7000);
        page.on('pageerror',e=>errors.push(e.message));
        const shot=label=>page.screenshot({path:join(out,id+'-'+label+'.png')});
        const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const button=(name,within=page)=>within.getByRole('button',{name,exact:true});
        const tap=async locator=>{if(touch)await locator.tap();else await locator.click();await settle()};
        const click=(name,within)=>tap(button(name,within));
        const key=async name=>{await page.keyboard.press(name);await settle()};
        const pose=page.locator('.pose-panel:visible');
        const field=name=>pose.getByLabel(name,{exact:true});
        const focused=el=>el.evaluate(n=>n===document.activeElement);
        const mode=name=>tap(page.getByRole('radio',{name:name+'模式'}));
        const flow=()=>pose.locator('.pose-flow').evaluate(el=>el.scrollTop);
        const selected=()=>pose.locator('.pose-row[aria-current=true]').getAttribute('data-key');
        const history=async()=>[await button('撤销').isEnabled(),await button('重做').isEnabled()];
        const slider=field('屈膝滑块'),angle=()=>field('屈膝').inputValue();
        const undo=custom?'Control+Shift+z':'Control+z',redo=custom?'Control+Shift+y':'Control+y';
        const drag=async el=>{
            await el.scrollIntoViewIfNeeded();
            const b=await el.boundingBox();
            await page.mouse.move(b.x+7,b.y+b.height/2);await page.mouse.down();
            await page.mouse.move(b.x+b.width*.61,b.y+b.height/2,{steps:8});
            await page.mouse.up();await settle();
            assert(await focused(el));
        };
        async function selectLeft(){
            const [x,y]=await page.locator('.pose-overlay:visible').evaluate(svg=>{
                const r=svg.getBoundingClientRect(),l=svg.querySelector('[data-target="leftAnkle"] line');
                return [r.x+Number(l.getAttribute('x2')),r.y+Number(l.getAttribute('y2'))];
            });
            if(touch)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:'right'});
            await settle();
            assert.equal(await selected(),'LeftLowerLeg');
        }
        async function timeline(){
            const bar=page.getByLabel('时间轴',{exact:true});
            await drag(bar);
            assert(await button('播放').isEnabled());
            await key('p');assert(await button('暂停').isEnabled());
            await key('p');assert(await button('播放').isEnabled());
            await key('F7');
            const dialog=page.getByRole('dialog',{name:'高清截图'});
            await dialog.waitFor();
            await key('p');assert.equal(await page.locator('footer button').first().innerText(),'播放');
            await click('取消',dialog);await dialog.waitFor({state:'hidden'});
            await page.locator('.animation-debug summary').click();
            await click('动作层');
            const weight=page.getByLabel('权重倍率',{exact:true}).first();
            await weight.focus();await key('p');
            assert(await button('播放').isEnabled(),'unrelated range should not dispatch playback');
            await page.locator('.animation-debug summary').click();
            await mode('游戏');
            const light=page.locator('.inspector input[type=range]:visible').last();
            await light.focus();await page.keyboard.down('ArrowLeft');await settle();
            assert.equal(await page.locator('.move-KeyW').getAttribute('aria-pressed'),'false');
            await page.keyboard.up('ArrowLeft');
            await mode('阅览');
            await page.getByLabel('动画点播').selectOption('main/idle');
        }
        async function keyboard(){
            const entry=await angle();
            await drag(slider);
            const dragged=await angle();
            assert.notEqual(dragged,entry);
            await key(undo);assert.equal(await angle(),entry);
            assert.deepEqual(await history(),[false,true]);
            assert(await focused(slider));
            await shot('undo');
            await key(redo);assert.equal(await angle(),dragged);
            assert.deepEqual(await history(),[true,false]);
            await key(undo);
            const b=await slider.boundingBox();
            await page.mouse.click(b.x+b.width*.36,b.y+b.height/2);await settle();
            const clicked=await angle();
            assert.notEqual(clicked,entry);
            await key(undo);assert.equal(await angle(),entry);
            await key(redo);assert.equal(await angle(),clicked);
            for(const native of ['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageDown','PageUp']){
                const before=await angle();
                await key(native);
                const after=await angle();
                assert.notEqual(after,before,native);
                assert.equal(await button('切换 IK',pose).getAttribute('aria-pressed'),'false');
                assert.equal(await button('显示骨骼名',pose).getAttribute('aria-pressed'),'false');
                await key(undo);assert.equal(await angle(),before,native+' undo');
                await key(redo);assert.equal(await angle(),after,native+' redo');
            }
            const before=await slider.inputValue();
            await slider.dispatchEvent('keydown',{key:'z',code:'KeyZ',ctrlKey:true,shiftKey:custom,isComposing:true});
            await settle();assert.equal(await slider.inputValue(),before);
            await field('屈膝').focus();await key(undo);assert.equal(await slider.inputValue(),before);
            const search=field('搜索骨骼');
            await search.fill('');await search.pressSequentially('xx');await key(undo);
            assert.equal(await slider.inputValue(),before);
            await search.fill('');
            await click('设置');
            const settings=page.getByRole('dialog',{name:'设置'});
            await settings.waitFor();await key(undo);
            assert.equal(await slider.inputValue(),before);
            await click('取消',settings);
            await click('恢复定格');
        }
        async function fold(){
            const initial=await history();
            await click('收起姿态调整',pose);
            if(touch)await click('定位骨骼搜索',pose);
            await click('选择 RightLowerLeg',pose);
            assert.equal(await selected(),'RightLowerLeg');
            assert(await pose.locator('.pose-edit').isHidden());
            const position=await flow();
            await shot('row');
            await selectLeft();
            assert(await pose.locator('.pose-edit').isHidden());
            assert.equal(await flow(),position,'collapsed selection must not jump to the top');
            assert.deepEqual(await history(),initial);
            await shot('viewport');
            await click('展开姿态调整',pose);
            assert(await slider.isVisible());assert.equal(await flow(),0);
            await click('定位骨骼搜索',pose);
            await click('选择 RightLowerLeg',pose);
            assert.equal(await selected(),'RightLowerLeg');assert.equal(await flow(),0);
            assert(await slider.isVisible());
            await shot('open');
        }
        try{
            await page.goto(url);
            // Seed a throwaway profile. The reserved range keys overlap deliberate test bindings.
            await page.evaluate(custom=>localStorage.setItem('ysm-toolbox',JSON.stringify({bindings:{
                play:'KeyP',ik:'ArrowLeft',labels:'Home',forward:'ArrowLeft',
                ...custom?{undo:'Control+Shift+KeyZ',redo:'Control+Shift+KeyY'}:{}
            }})),custom);
            await page.reload();
            await page.locator('input[accept]').first().setInputFiles(resolve(file));
            await page.getByLabel('动画点播').selectOption('main/idle');
            if(!touch&&!custom)await timeline();
            await mode('姿态');
            await page.locator('.pose-overlay line').first().waitFor();
            await click('适应视图');await selectLeft();
            if(!touch)await keyboard();
            await fold();
            console.log(id,'passed');
        }catch(err){await shot('error');throw err}
        finally{await page.close()}
    }
    try{
        for(const [file,model] of [[sample176,'sample176'],[home,'home']]){
            await inspect(file,model,1280,800);
            await inspect(file,model,1280,720,true);
            await inspect(file,model,390,844);
            await inspect(file,model,740,360);
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
},resolve(root));
