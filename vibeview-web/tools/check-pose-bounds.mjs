// Run with 176-bone and homewool source ZIPs and an independent production build.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample176,home,root='vibeview-web/dist']=process.argv.slice(2);
assert(sample176&&home,'需要 176 骨模型和 homewool 源 ZIP');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'pose-bounds-'));
console.log('Output',out);
const desktop=[
    [1360,880],[1360,879],[1360,881],
    [1280,700],[1280,720],[1280,778],[1280,779],[1280,780],[1280,800],
    [1440,899],[1440,900],[1440,901],[1440,920],[1920,960],[1920,1080]
];
await withPreview(async(_,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const errors=[];
    async function run(model,file,touch,scale,sizes){
        const page=await browser.newPage({hasTouch:touch,deviceScaleFactor:scale,reducedMotion:'reduce'});
        page.setDefaultTimeout(8000);
        page.on('pageerror',error=>errors.push(error.message));
        const panel=page.locator('.pose-panel:visible');
        const hit=el=>touch?el.tap():el.click();
        const click=name=>hit(page.getByRole('button',{name,exact:true}));
        const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
        const menus=page.locator('.pose-names:visible summary');
        let prefix='';
        const shot=name=>page.screenshot({path:join(out,prefix+'-'+name+'.png'),animations:'disabled'});
        async function endpoint(name){
            const [x,y,tag]=await page.locator('.pose-overlay:visible').evaluate((svg,key)=>{
                const line=svg.querySelector('[data-target="'+key+'"] line'),box=svg.getBoundingClientRect();
                const x=box.x+Number(line.getAttribute('x2')),y=box.y+Number(line.getAttribute('y2'));
                return [x,y,document.elementFromPoint(x,y)?.tagName];
            },name);
            assert.equal(tag,'CANVAS',prefix+' obstruction at '+name);
            if(touch)await page.touchscreen.tap(x,y);else await page.mouse.click(x,y,{button:'right'});
            await settle();
            assert.equal(await page.locator('.pose-overlay [data-active=selected]').getAttribute('data-target'),name,prefix);
        }
        async function check(state){
            await settle();
            const result=await panel.evaluate(el=>{
                const list=el.querySelector('.pose-tree'),r=list.getBoundingClientRect();
                const selected=list.querySelector('[aria-current=true]');
                const neighbors=[selected?.previousElementSibling,selected,selected?.nextElementSibling].every(item=>{
                    const box=item?.getBoundingClientRect();
                    return box&&box.top>=r.top-.5&&box.bottom<=r.bottom+.5;
                });
                const hits=Array.from(el.querySelectorAll('.pose-isolate button'),button=>{
                    const b=button.getBoundingClientRect();
                    return [b.top+1,b.top+b.height/2,b.bottom-2].every(y=>button.contains(document.elementFromPoint(b.x+b.width/2,y)));
                });
                return {neighbors,hits};
            });
            if(state==='restore'&&prefix.includes('1360x880'))await shot(state);
            assert.deepEqual(result,{neighbors:true,hits:[true,true]},prefix+' '+state);
        }
        async function mobile(){
            await click('显示骨骼名');await settle();
            const menu=await menus.boundingBox(),bar=await page.locator('.viewport-actions:visible').boundingBox();
            assert(menu.x>=bar.x+bar.width&&menu.height>=36,prefix+' closed picker');
            assert.equal(await menus.locator('span').isVisible(),page.viewportSize().width!==320);
            await shot('names');
            for(const phase of ['fk','ik','reopened']){
                if(phase==='ik')await click('切换 IK');
                if(phase==='reopened'){
                    await hit(menus);await page.locator('.pose-names[open] button').first().waitFor();
                    await hit(menus);await page.locator('.pose-names[open]').waitFor({state:'hidden'});
                }
                await endpoint('leftWrist');await endpoint('rightWrist');
            }
            await click('显示骨骼名');await click('切换 IK');
        }
        try{
            await page.goto(url);
            await page.locator('input[accept]').first().setInputFiles(resolve(file));
            await page.getByLabel('动画点播').selectOption('main/idle');
            await page.getByRole('radio',{name:'姿态模式'}).check();
            await page.locator('.pose-overlay line').first().waitFor();
            for(const [width,height] of sizes){
                prefix=model+'-'+width+'x'+height+'-'+(touch?'touch':'mouse')+'-'+scale;
                await page.setViewportSize({width,height});await settle();
                await click('适应视图');await settle();
                if(width<1000){await mobile();continue}
                await endpoint('leftAnkle');await check('fk');
                await click('恢复定格');await check('restore');
                await click('切换 IK');await check('ik');
                await hit(panel.getByLabel('锁定角度',{exact:true}));await check('locked');
                await click('全部解锁');await click('切换 IK');
            }
            console.log(prefix,'passed',sizes.length,'viewports');
        }catch(err){await shot('error');throw err}
        finally{await page.close()}
    }
    try{
        for(const [model,file] of [['sample176',sample176],['home',home]]){
            await run(model,file,true,1,desktop);
            await run(model,file,false,1,desktop);
            await run(model,file,true,2,[[320,568],[390,844],[740,360]]);
            await run(model,file,false,1.5,[[2560,1392]]);
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
},resolve(root));
