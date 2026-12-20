// Exercise the same compressed model import, WebGL renderer, configuration
// and refresh UI as an author. Fixtures and prefs live only in this test.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [sample,root]=process.argv.slice(2);
const base=resolve('.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'animation-'));
console.log('Output',out);
const json=value=>strToU8(JSON.stringify(value));
const key='workshop/spin.alpha',ctrl='controller.animation.hat',fn='player.mycustom';
function fixture(reduced=false){
    const action=angle=>({animation_length:2,loop:true,bones:{root:{rotation:[0,0,angle]}}});
    const actions=reduced?{}:{'spin.alpha':action(36)};
    const states={
        idle:{animations:['spin.alpha'],transitions:[{turn:'v.turn'},{empty:'v.wait'}]},
        turn:{animations:['other'],blend_transition:.8,transitions:[{idle:'v.return'}]},
        empty:{transitions:[{idle:'1'}]},
        'ysm-entry-hat':{transitions:[{idle:'v.back'}]}
    };
    const entries={
        'ysm.json':json({spec:2,metadata:{name:reduced?'删减版':'动画调试样本'},files:{player:{
            model:'test.json',texture:['root.png'],animation:{main:'a.json',workshop:'b.json'},animation_controllers:['ctrl.json']
        }}}),
        'test.json':json({'format_version':'1.12.0','minecraft:geometry':[{
            description:{identifier:'geometry.test',texture_width:16,texture_height:16,ysm_width_scale:.5,ysm_height_scale:.9},
            bones:[{name:'root',pivot:[0,7,0],cubes:[{origin:[-2,0,-2],size:[4,14,4],uv:[0,0]}]}]
        }]}),
        'root.png':pixel,
        'a.json':json({animations:{idle:action(-9),other:action(-60)}}),
        'b.json':json({animations:actions}),
        'ctrl.json':json({animation_controllers:reduced?{}:{
            [ctrl]:{initial_state:'idle',states},
            [ctrl+'.hat']:{initial_state:'sub',states:{sub:{animations:['idle']}}}
        }}),
        'functions/sample@player_ctrl_mycustom.molang':strToU8("ctrl.set_animation('other',ctrl.loop);return ctrl.state_continue;")
    };
    return {name:'debug.zip',mimeType:'application/zip',buffer:Buffer.from(zipSync(entries))};
}
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({viewport:{width:1300,height:900},reducedMotion:'reduce'});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.setDefaultTimeout(9000);
    const panel=page.locator('.animation-debug:visible');
    const graph=page.getByRole('dialog',{name:'控制器状态图'});
    const button=(name,scope=panel)=>scope.getByRole('button',{name,exact:true});
    const click=(name,scope)=>button(name,scope).click();
    const screen=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    const search=panel.getByRole('searchbox');
    const file=page.locator('input[accept]').first();
    const player=page.locator('.canvas:visible canvas');
    const select=page.getByLabel('动画点播');
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const pose=async()=>{await settle();return player.screenshot()};
    const rows=()=>panel.locator('.player-row').evaluateAll(list=>list.map(row=>row.dataset.source));
    const choose=async name=>{await search.fill(name);await panel.getByLabel('并行层来源').selectOption(name)};
    const open=async()=>{
        await panel.waitFor();
        if(!(await panel.evaluate(d=>d.open)))await panel.locator('summary').first().click();
        await click('自定义');
    };
    const checkWidth=async selector=>{
        const dims=await selector.evaluate(el=>[el.scrollWidth,el.clientWidth]);
        assert(dims[0]<=dims[1]+1,'overflow '+dims);
    };
    try{
        await page.goto(url);
        await file.setInputFiles(fixture());
        await open();
        await player.waitFor();
        await choose(key);
        await click('点播');
        assert.equal(await select.inputValue(),key);
        const direct=await pose();
        await select.selectOption('main/idle');
        const idle=await pose();
        assert(!direct.equals(idle),'two clips must draw different pixels');
        await click('加入前置');
        await click('动作层');
        assert.deepEqual(await rows(),[key,'main/idle']);
        assert(idle.equals(await pose()),'main must cover preceding rotation');
        await click('自定义');
        await click('移到后置');
        await click('动作层');
        assert.deepEqual(await rows(),['main/idle',key]);
        assert(!idle.equals(await pose()),'post rotation must be visible');
        const row=panel.locator('.player-row').last();
        await click('静音',row);
        assert(idle.equals(await pose()),'muting restores the paused main pose');
        await click('独播',row);
        assert(direct.equals(await pose()),'solo reproduces the custom action');
        await row.getByRole('slider').press('Home');
        await row.getByRole('slider').press('ArrowRight');
        assert.equal(await row.locator('output').textContent(),'0.05×');
        await click('还原混音');
        await screen('layers');
        await click('自定义');
        await choose('main/other');
        await click('加入后置');
        await button('上移').last().click();
        await click('动作层');
        assert.deepEqual(await rows(),['main/idle','main/other',key]);
        await click('自定义');
        await button('移除').first().click();
        await click('运行控制器');
        await choose(ctrl);
        await click('加入前置');
        assert.match(await panel.innerText(),/已跳过/);
        await button('移除').last().click();
        await click('移到后置');
        assert(direct.equals(await pose()),'controller replaces the main channels');
        await click('保存测试配置');
        await button('配置已保存').waitFor();
        const stored=await page.evaluate(()=>JSON.parse(localStorage.getItem('ysm-toolbox')).animationLayers);
        assert.deepEqual(Object.values(stored),[[{side:'after',kind:'controller',name:ctrl}]]);
        console.log('Direct, pre, post, order, mute, solo, weight, duplicate suppression and controller pixels passed');
        await click('控制器');
        await panel.getByLabel('控制器来源').selectOption(ctrl);
        await click('跟踪条件');
        await click('播放',page.locator('footer:visible'));
        await panel.locator('.condition-trace').waitFor();
        await click('暂停',page.locator('footer:visible'));
        assert.match(await panel.locator('.condition-trace').innerText(),/v.turn = 未定义/);
        await click('跟踪条件');
        await click('展开状态图');
        await graph.waitFor();
        const node=name=>button(name,graph);
        await node('empty').click();
        await click('锁定状态',graph);
        assert.match(await graph.locator('.controller-summary').innerText(),/empty · 已锁定/);
        await click('放大状态图',graph);
        assert.equal(await graph.locator('output').innerText(),'125%');
        const svg=graph.locator('svg');
        const pos=await svg.boundingBox();
        const transform=()=>svg.locator(':scope>g').getAttribute('transform');
        const before=await transform();
        await page.mouse.move(pos.x+24,pos.y+35);
        await page.mouse.down();
        await page.mouse.move(pos.x+110,pos.y+85,{steps:5});
        await page.mouse.up();
        assert.notEqual(await transform(),before);
        await click('定位当前',graph);
        await screen('graph');
        await click('恢复自动',graph);
        assert.match(await graph.locator('.controller-summary').innerText(),/当前 · idle/);
        await node('turn').click();
        await click('切换一次',graph);
        await graph.getByRole('progressbar').waitFor();
        assert.match(await graph.locator('.debug-blend').innerText(),/idle → turn/);
        await node('ysm-entry-hat').click();
        await click('切换一次',graph);
        await click('展开子控制器 · sub',graph);
        assert.match(await graph.locator('.controller-summary').innerText(),/当前 · sub/);
        await page.keyboard.press('Escape');
        await graph.waitFor({state:'hidden'});
        await click('自定义');
        await click('运行控制器');
        await choose(fn);
        await click('加入前置');
        await click('控制器');
        await panel.getByLabel('控制器来源').selectOption(fn);
        assert.equal(await button('展开状态图').count(),0);
        assert.match(await panel.locator('.function-state').innerText(),/ctrl.set_animation\("other", 10\)/);
        await panel.getByLabel('控制器来源').selectOption(ctrl);
        await panel.getByLabel('状态列表').selectOption('empty');
        await click('锁定状态');
        for(const width of [320,390,740,1280]){
            await page.setViewportSize({width,height:810});
            await panel.getByLabel('状态列表').scrollIntoViewIfNeeded();
            await checkWidth(panel);
            if(width===390)await screen('list-touch');
            await click('展开状态图');
            await settle();
            await checkWidth(graph);
            await checkWidth(graph.locator('.graph-info'));
            const visible=await graph.locator('.state-node[data-current=true]').evaluate(el=>{
                const node=el.getBoundingClientRect(),box=el.ownerSVGElement.getBoundingClientRect();
                return node.left>=box.left && node.top>=box.top && node.right<=box.right && node.bottom<=box.bottom;
            });
            assert(visible,'current state must be inside the diagram on first open at '+width);
            if(width===320)await screen('graph-touch');
            await click('关闭状态图',graph);
        }
        console.log('Graph zoom, pan, locate, nested entry, empty lock, auto, interrupted blend, command log, narrow list passed');
        const [chooser]=await Promise.all([page.waitForEvent('filechooser'),page.keyboard.press('F5')]);
        await chooser.setFiles(fixture(true));
        await page.getByRole('heading',{name:'删减版'}).waitFor();
        await open();
        assert.match(await panel.innerText(),/引用失效/);
        assert.doesNotMatch(await panel.locator('summary').first().innerText(),/锁定/);
        await page.reload();
        await file.setInputFiles(fixture());
        await open();
        assert.equal(await panel.locator('.debug-item').count(),1);
        await select.selectOption('main/idle');
        await click('控制器');
        await panel.getByLabel('控制器来源').selectOption(ctrl);
        assert.match(await panel.locator('.controller-summary').innerText(),/当前 · idle/);
        await click('重置本次调试');
        await click('动作层');
        assert.deepEqual(await rows(),['main/idle']);
        console.log('F5 invalid refs, cleared lock, persistence, reopen and reset passed');
        if(sample){
            await page.reload();
            await file.setInputFiles(resolve(sample));
            await open();
            await select.selectOption('main/idle');
            const actions=await select.locator('option').evaluateAll(list=>list.map(e=>e.value));
            const extra=actions.find(k=>k && !k.startsWith('main/') && !/parallel/.test(k))??'main/walk';
            await choose(extra);
            await click('加入后置');
            await click('动作层');
            assert((await rows()).includes(extra));
            await click('播放',page.locator('footer:visible'));
            await page.waitForFunction(()=>Number(document.querySelector('footer input[type=range]')?.value)>0);
            await click('暂停',page.locator('footer:visible'));
            await screen('sample');
            await click('重置本次调试');
            assert(!(await rows()).includes(extra));
            console.log('Real model',actions.length-1,'actions, played',extra);
        }
        assert.deepEqual(errors,[]);
    }catch(error){
        console.log('Page errors',errors,await panel.innerText({timeout:500}).catch(()=>''));
        await screen('error');
        throw error;
    }finally{await browser.close()}
},root?resolve(root):undefined);
