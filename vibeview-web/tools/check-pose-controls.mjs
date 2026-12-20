// Offline regression for the pose inspector and per-topology preferences.
// Run from YSM-Tools with homewool_phys.zip and a built web directory.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {basename,join,resolve} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root='vibeview-web/dist']=process.argv.slice(2);
assert(sample,'请指定 homewool_phys.zip');
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'pose-controls-'));
console.log('Output',out);
function otherRig(){
    const json=x=>strToU8(JSON.stringify(x));
    const bones=[{name:'base',pivot:[0,0,0],cubes:[{origin:[-2,0,-2],size:[4,8,4],uv:[0,0]}]},
        {name:'tip',parent:'base',pivot:[0,8,0]}];
    return {name:basename(sample),mimeType:'application/zip',buffer:Buffer.from(zipSync({
        'ysm.json':json({spec:2,metadata:{name:'同路径异骨架'},files:{player:{model:'geo.json',texture:['test.png']}}}),
        'geo.json':json({'format_version':'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.test',texture_width:32,texture_height:32},bones}]}),
        'test.png':pixel,
    }))};
}
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1320,height:900},reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(10000);
    const button=name=>page.getByRole('button',{name,exact:true});
    const click=name=>button(name).click();
    const panel=page.locator('.pose-panel:visible');
    const field=name=>panel.getByLabel(name,{exact:true});
    const choose=(name,value)=>field(name).selectOption(value);
    const read=()=>page.evaluate(()=>JSON.parse(localStorage.getItem('ysm-toolbox'))?.posePresets);
    const screen=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const enter=async(source=resolve(sample))=>{
        await page.goto(url);
        await page.locator('input[accept]').first().setInputFiles(source);
        if(typeof source==='string'){
            await page.getByLabel('动画点播').selectOption('main/idle');
            await settle();
        }
        await page.getByRole('radio',{name:'姿态模式'}).check();
        await page.locator('.pose-overlay:visible line').first().waitFor({state:'attached'});
        await settle();
    };
    const advanced=()=>panel.locator('summary').click();
    const edit=async(name,value)=>{await field(name).fill(String(value));await field(name).press('Enter');await settle()};
    const fits=()=>page.evaluate(()=>['main','.workspace','.pose-inspector','.pose-panel','.pose-fields','.pose-selection','.pose-options','.pose-tree',
        '.pose-footer','.viewport-actions','.pose-advanced'].flatMap(s=>[...document.querySelectorAll(s)].filter(el=>
        el.offsetWidth&&(el.scrollWidth>el.clientWidth+2||el.getBoundingClientRect().right>innerWidth+2)).map(el=>[s,el.clientWidth,el.scrollWidth])));
    try{
        await enter();
        await screen('initial');
        assert.equal(await button('基础人体').getAttribute('aria-pressed'),'true');
        assert(await field('人体限角').isChecked());
        assert(!await panel.locator('details').evaluate(d=>d.open));
        const rows=()=>panel.locator('.pose-row').count();
        const basic=await rows();
        assert(basic>=13&&basic<=17);
        await click('扩展骨架');const expanded=await rows();
        await click('完整骨架');const full=await rows();
        assert(full>expanded&&expanded>=basic);
        await click('基础人体');
        await button('切换 IK').focus();
        await page.keyboard.press('Enter');
        assert.equal(await button('切换 IK').getAttribute('aria-pressed'),'true');
        await field('搜索骨骼').fill('左肘');
        assert.equal(await rows(),1);
        const left=await panel.locator('.pose-row').getAttribute('data-key');
        assert.match(await button('选择 '+left).innerText(),/^左肘/);
        await field('搜索骨骼').fill(left);
        assert(await button('选择 '+left).isVisible());
        await click('选择 '+left);
        assert.equal(await panel.locator('.pose-selection small').innerText(),left);
        await field('搜索骨骼').fill('');
        await field('锁定角度').focus();
        await page.keyboard.press('Space');
        assert(await field('锁定角度').isChecked());
        await screen('selected-elbow');
        await button('调整弯曲方向').focus();
        await page.keyboard.press('Enter');
        assert(await field('弯曲方向').evaluate(el=>el===document.activeElement));
        assert(await field('X 轴').isDisabled());
        await field('锁定角度').uncheck();
        await field('取消角度锁定').check();
        assert(await field('弯曲方向').isDisabled());
        const original=await field('X 轴').inputValue();
        await edit('X 轴',8.5);
        assert.equal(await field('X 轴').inputValue(),'8.5');
        await click('撤销');
        assert.equal(await field('X 轴').inputValue(),original);
        await field('人体限角').check();
        await choose('IK 链起点',left);
        assert.equal(await field('IK 链起点').inputValue(),left);
        await edit('弯曲方向',-35);
        await edit('最大弯曲',128);
        await choose('人体关节','leftElbow');
        await choose('对应骨骼',left);
        await settle();
        const stored=Object.values(await read())[0];
        assert.equal(stored.mapping.leftElbow,left);
        assert.equal(stored.limbs.leftShoulder.pole,-35);
        assert.equal(stored.limbs.leftShoulder.max,128);
        await screen('advanced');
        await click('切换明暗主题');
        for(const [width,height] of [[320,568],[390,780],[740,360],[940,720],[1320,900]]){
            await page.setViewportSize({width,height});
            await settle();
            assert.deepEqual(await fits(),[],width+' px');
            await field('弯曲方向').scrollIntoViewIfNeeded();
            if(width===390||width===740)await screen('dark-'+width);
        }
        await enter(otherRig());
        assert.equal(await button('完整骨架').getAttribute('aria-pressed'),'true');
        assert(await button('基础人体').isDisabled());
        await click('手动指定');
        assert(await field('人体关节').isVisible());
        await choose('人体关节','leftElbow');
        assert.equal(await field('对应骨骼').inputValue(),'');
        await choose('对应骨骼','tip');
        await settle();
        assert.equal(Object.keys(await read()).length,2);
        await screen('fallback');
        await click('恢复自动');
        await settle();
        assert.equal(Object.keys(await read()).length,1);
        await enter();
        await click('选择 '+left);
        assert(!await field('锁定角度').isChecked());
        await advanced();
        await choose('人体关节','leftElbow');
        assert.equal(await field('对应骨骼').inputValue(),left);
        assert.equal(await field('弯曲方向').inputValue(),'-35');
        await click('恢复自动');
        assert.equal(await field('对应骨骼').inputValue(),'');
        assert.equal(await field('弯曲方向').inputValue(),'-35');
        await panel.getByRole('button',{name:'恢复默认',exact:true}).click();
        await settle();
        assert.equal(await field('弯曲方向').inputValue(),'0');
        assert.deepEqual(await read(),{});
        assert.deepEqual(errors,[]);
        console.log('Pose UI, locks, editing, undo, preferences, topology isolation and reset passed',{basic,expanded,full,left});
    }catch(e){console.error(errors);await screen('error');throw e}
    finally{await browser.close()}
},resolve(root));
