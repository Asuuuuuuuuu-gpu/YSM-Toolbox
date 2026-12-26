// End-to-end Playwright check for group visibility in viewer, pose, capture, recording, refresh and narrow layouts.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,readFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {strToU8,unzipSync,zipSync} from 'fflate';
import {withPreview} from './preview.mjs';
import {png} from '../src/packed/images.ts';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const [root]=process.argv.slice(2);
const base=resolve(process.env.YSM_VISUAL_OUTPUT||'.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'part-visibility-'));
console.log('Output',out);

function quadTexture(){
    const w=64,h=64,data=new Uint8Array(w*h*4);
    for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        const i=(y*w+x)*4;
        const c=y<32?(x<32?[240,30,30,255]:[30,230,40,255]):(x<32?[30,90,245,255]:[245,225,20,255]);
        data[i]=c[0];data[i+1]=c[1];data[i+2]=c[2];data[i+3]=c[3];
    }
    return png(w,h,data);
}

function makeArchive({title='组显隐测试',refreshed=false,compact=false}={}){
    const json=value=>strToU8(JSON.stringify(value));
    const bone=(name,parent,pivot,cube)=>({name,parent,pivot,cubes:cube?[cube]:[]});
    const bones=[
        bone('body',undefined,[0,0,0],{origin:[-4,0,-1],size:[8,6,2],uv:[0,0]}),
        bone('head','body',[0,10,0]),
        bone('hair','head',[-11,10,0],{origin:[-14,10,-1],size:[6,6,2],uv:[32,0]}),
        bone('hat','head',[0,10,0],{origin:[-3,10,-1],size:[6,6,2],uv:[0,32]}),
        refreshed
            ? bone('bow','body',[11,10,0],{origin:[8,10,-1],size:[6,6,2],uv:[32,32]})
            : bone('ribbon','hat',[11,10,0],{origin:[8,10,-1],size:[6,6,2],uv:[32,32]}),
    ];
    return zipSync({
        'ysm.json':json({
            spec:2,
            metadata:{name:title},
            files:{player:{model:'geo.json',texture:['quad.png'],animation:'anim.json'}},
        }),
        'geo.json':json({
            format_version:'1.12.0',
            'minecraft:geometry':[{
                description:{identifier:'geometry.part_vis',texture_width:64,texture_height:64},
                bones:compact?bones.slice(0,3):bones,
            }],
        }),
        'quad.png':quadTexture(),
        'anim.json':json({
            animations:{
                idle:{
                    animation_length:1,
                    loop:true,
                    timeline:{
                        '0':"ysm.bone_transparency('hair', 160); ysm.bone_transparency('hat', 120);",
                        '0.3':"ysm.bone_transparency('hair', 255); ysm.bone_transparency('hat', 255);",
                        '0.6':"ysm.bone_transparency('hair', 180);",
                    },
                    bones:{
                        body:{position:{'0':[0,0,0],'0.5':[0,1.2,0],'1':[0,0,0]}},
                    },
                },
            },
        }),
    });
}

await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    const page=await browser.newPage({
        viewport:{width:1280,height:800},
        hasTouch:true,
        acceptDownloads:true,
        reducedMotion:'reduce',
    });
    page.setDefaultTimeout(12000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    const settle=()=>page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
    const button=(name,scope=page)=>scope.getByRole('button',{name,exact:true});
    const click=(name,scope)=>button(name,scope).click();
    const screen=name=>page.screenshot({path:join(out,name+'.png'),animations:'disabled'});
    const canvas=page.locator('.canvas:visible canvas');
    const countPngColors=async base64=>page.evaluate(async b64=>{
        const blob=await (await fetch('data:image/png;base64,'+b64)).blob();
        const bmp=await createImageBitmap(blob);
        const ctx=new OffscreenCanvas(bmp.width,bmp.height).getContext('2d');
        ctx.drawImage(bmp,0,0);
        const {data}=ctx.getImageData(0,0,bmp.width,bmp.height);
        let red=0,green=0,blue=0,yellow=0;
        for(let i=0;i<data.length;i+=4){
            const r=data[i],g=data[i+1],b=data[i+2],a=data[i+3];
            if(a<180)continue;
            if(r>180&&g<95&&b<95)red++;
            else if(g>165&&r<95&&b<105)green++;
            else if(b>180&&r<95&&g<145)blue++;
            else if(r>190&&g>170&&b<95)yellow++;
        }
        return {red,green,blue,yellow};
    },base64);
    const canvasBytes=async()=>{
        const mask=await page.addStyleTag({content:'.stage > :not(.canvas),.pose-overlay {visibility:hidden!important}'});
        await settle();
        const bytes=await canvas.screenshot({animations:'disabled'});
        await mask.evaluate(el=>el.remove());
        return bytes;
    };
    const canvasColors=async()=>countPngColors((await canvasBytes()).toString('base64'));
    const writeModel=async bytes=>page.evaluate(async data=>{
        const rootDir=await navigator.storage.getDirectory();
        const fileHandle=await rootDir.getFileHandle('part-vis.zip',{create:true});
        const writer=await fileHandle.createWritable();
        await writer.write(new Uint8Array(data));
        await writer.close();
        window.showOpenFilePicker=async()=>[fileHandle];
    },[...bytes]);
    const checkOverflow=()=>page.evaluate(()=>[
        'main','.viewer-bar','.workspace','.inspector','.part-visibility','.part-controls','.part-tree','.part-row',
        '.pose-inspector','.pose-panel','.pose-columns','.pose-tree','.pose-row','.pose-footer',
    ].flatMap(s=>[...document.querySelectorAll(s)]
        .filter(el=>el.offsetWidth && (el.scrollWidth>el.clientWidth+2 || el.getBoundingClientRect().right>innerWidth+2))
        .map(el=>[s,el.clientWidth,el.scrollWidth,el.getBoundingClientRect().right])));

    try{
        await page.goto(url);
        await writeModel(makeArchive());
        await page.locator('.entry-cube').click();
        await page.locator('.resources h2').filter({hasText:'组显隐测试'}).waitFor();
        await canvas.waitFor();
        // Turn off floor grid so color counts reflect model geometry cleanly.
        await click('地面网格');
        await settle();

        // 1. Open viewer part-visibility panel, cascade-hide head and restore all.
        const partPanel=page.locator('[role="tabpanel"]:visible .part-visibility');
        await partPanel.locator('summary').click();
        // Depth >= 2 branch (hat) starts folded; expand all to inspect every descendant row.
        assert.equal(await partPanel.locator('.part-row[data-key="ribbon"]').count(),0);
        await click('全部展开',partPanel);
        const initial=await canvasColors();
        assert(initial.red>150&&initial.green>150&&initial.blue>150&&initial.yellow>150,'初始四组均应可见 '+JSON.stringify(initial));
        assert(await partPanel.getByLabel('连同子组').isChecked());
        await click('隐藏组 head 和子组',partPanel);
        await settle();
        assert.match(await partPanel.locator('summary').innerText(),/已隐藏 4 \/ 5/);
        for(const key of ['head','hair','hat','ribbon']){
            assert.equal(await partPanel.locator(`.part-row[data-key="${key}"] .part-eye`).getAttribute('aria-pressed'),'false');
        }
        const headHidden=await canvasColors();
        assert(headHidden.red>150,'隐藏 head 后 body 应保持可见 '+JSON.stringify(headHidden));
        assert.deepEqual([headHidden.green,headHidden.blue,headHidden.yellow],[0,0,0],'隐藏 head 后子组像素应清空 '+JSON.stringify(headHidden));
        await click('显示组 head 和子组',partPanel);
        await settle();
        const restored=await canvasColors();
        assert(restored.red>150&&restored.green>150&&restored.blue>150&&restored.yellow>150,'恢复 head 后全部子组应可见 '+JSON.stringify(restored));
        console.log('1. 阅览模式级联隐藏与恢复通过');

        // 2. Partial state: hide head -> open hair -> head is mixed -> click head restores all.
        await click('隐藏组 head 和子组',partPanel);
        await click('显示组 hair',partPanel);
        await settle();
        assert.equal(await partPanel.locator('.part-row[data-key="head"] .part-eye').getAttribute('aria-pressed'),'mixed');
        const onlyHair=await canvasColors();
        assert(onlyHair.red>150&&onlyHair.green>150&&onlyHair.blue===0&&onlyHair.yellow===0,'仅打开 hair 像素异常 '+JSON.stringify(onlyHair));
        await screen('partial');
        await click('显示组 head 和子组',partPanel);
        await settle();
        assert.equal(await partPanel.locator('.part-row[data-key="head"] .part-eye').getAttribute('aria-pressed'),'true');
        const afterPartial=await canvasColors();
        assert(afterPartial.green>150&&afterPartial.blue>150&&afterPartial.yellow>150);

        // Also verify empty container parent recovery when all meshed children are hidden individually.
        const headEye=partPanel.locator('.part-row[data-key="head"] .part-eye');
        await click('隐藏组 hair',partPanel);
        assert.equal(await headEye.getAttribute('aria-pressed'),'mixed');
        await click('隐藏组 hat 和子组',partPanel);
        assert.equal(await headEye.getAttribute('aria-pressed'),'false');
        await click('显示组 head 和子组',partPanel);
        await settle();
        assert.equal(await headEye.getAttribute('aria-pressed'),'true');

        // Reverse direction: the empty head's own flag must not consume the next click.
        await click('隐藏组 head 和子组',partPanel);
        await click('显示组 hair',partPanel);
        await click('显示组 hat 和子组',partPanel);
        assert.equal(await headEye.getAttribute('aria-pressed'),'true');
        assert.doesNotMatch(await partPanel.locator('summary').innerText(),/已隐藏/);
        await partPanel.getByLabel('连同子组').uncheck();
        assert.equal(await headEye.getAttribute('aria-label'),'显示组 head');
        assert.match(await partPanel.locator('summary').innerText(),/已隐藏 1 \/ 5/);
        await partPanel.getByLabel('连同子组').check();
        await click('隐藏组 head 和子组',partPanel);
        const rehidden=await canvasColors();
        assert.deepEqual([rehidden.green,rehidden.blue,rehidden.yellow],[0,0,0]);
        await click('全部显示',partPanel);

        // Verify search reveals ancestors and restores fold state when cleared.
        await click('全部折叠',partPanel);
        assert.equal(await partPanel.locator('.part-row').count(),1);
        await partPanel.getByLabel('搜索组名').fill('ribbon');
        const searched=await partPanel.locator('.part-row').evaluateAll(els=>els.map(el=>el.dataset.key));
        assert.deepEqual(searched,['body','head','hat','ribbon']);
        await partPanel.getByLabel('搜索组名').fill('');
        assert.equal(await partPanel.locator('.part-row').count(),1);
        await click('全部展开',partPanel);
        assert.equal(await partPanel.locator('.part-row').count(),5);
        console.log('2. 部分隐藏三态、空父组一键恢复与搜索祖先路径通过');

        // 3. Uncheck 连同子组 -> hiding hat hides hat only without hiding ribbon.
        await partPanel.getByLabel('连同子组').uncheck();
        await click('隐藏组 hat',partPanel);
        await settle();
        assert.equal(await partPanel.locator('.part-row[data-key="hat"] .part-eye').getAttribute('aria-pressed'),'mixed');
        assert.equal(await partPanel.locator('.part-row[data-key="ribbon"] .part-eye').getAttribute('aria-pressed'),'true');
        const hatOnly=await canvasColors();
        assert(hatOnly.red>150&&hatOnly.green>150&&hatOnly.blue===0&&hatOnly.yellow>150,'单组隐藏 hat 应保留 ribbon '+JSON.stringify(hatOnly));
        await click('显示组 hat',partPanel);
        await partPanel.getByLabel('连同子组').check();
        await settle();
        console.log('3. 取消连同子组单组微调通过');

        // 4. Animation script ysm.bone_transparency must never override manually hidden parts.
        await page.getByLabel('动画点播').selectOption('main/idle');
        await settle();
        await click('隐藏组 head 和子组',partPanel);
        const timeline=page.getByLabel('时间轴');
        for(const t of ['0','0.35','0.7']){
            await timeline.evaluate((el,val)=>{
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,val);
                el.dispatchEvent(new Event('input',{bubbles:true}));
                el.dispatchEvent(new Event('change',{bubbles:true}));
            },t);
            await settle();
            const c=await canvasColors();
            assert(c.red>150&&c.green===0&&c.blue===0&&c.yellow===0,'脚本透明覆写了手动隐藏 t='+t+' '+JSON.stringify(c));
        }
        console.log('4. 动画脚本 ysm.bone_transparency 不覆写手动隐藏通过');

        // 5. Viewer hidden head -> Pose keeps hidden -> Pose default cascade restores -> Exit Pose stays visible.
        await page.getByRole('radio',{name:'姿态模式'}).check();
        const posePanel=page.locator('.pose-inspector:visible');
        await page.locator('.pose-overlay:visible line').first().waitFor({state:'attached'});
        await settle();
        assert(await posePanel.getByLabel('部件含子组').isChecked());
        assert(!await posePanel.getByLabel('骨架含子组').isChecked());
        assert.equal(await posePanel.locator('.pose-row[data-key="head"] button[data-channel=model]').getAttribute('aria-pressed'),'false');
        const poseHidden=await canvasColors();
        assert(poseHidden.red>150&&poseHidden.green===0&&poseHidden.blue===0&&poseHidden.yellow===0,'进入姿态应保持隐藏 '+JSON.stringify(poseHidden));
        await click('显示模型 head 和子组',posePanel);
        await settle();
        for(const key of ['head','hair','hat','ribbon']){
            assert.equal(await posePanel.locator(`.pose-row[data-key="${key}"] button[data-channel=model]`).getAttribute('aria-pressed'),'true');
        }
        const poseRestored=await canvasColors();
        assert(poseRestored.green>150&&poseRestored.blue>150&&poseRestored.yellow>150,'姿态级联恢复失败 '+JSON.stringify(poseRestored));
        const poseHead=posePanel.locator('.pose-row[data-key="head"] button[data-channel=model]');
        await click('隐藏模型 head 和子组',posePanel);
        await click('显示模型 hair',posePanel);
        assert.equal(await poseHead.getAttribute('aria-pressed'),'mixed');
        await click('显示模型 hat 和子组',posePanel);
        assert.equal(await poseHead.getAttribute('aria-pressed'),'true');
        await posePanel.getByLabel('部件含子组').uncheck();
        assert.equal(await poseHead.getAttribute('aria-label'),'显示模型 head');
        await posePanel.getByLabel('部件含子组').check();
        await click('隐藏模型 head 和子组',posePanel);
        await click('所有骨骼',posePanel);
        await click('隐藏骨架 head',posePanel);
        assert.equal(await poseHead.getAttribute('aria-pressed'),'false');
        await click('全部显示',posePanel);
        assert.equal(await poseHead.getAttribute('aria-pressed'),'true');
        await page.keyboard.press('Control+z');
        assert.equal(await poseHead.getAttribute('aria-pressed'),'false');
        assert.equal(await button('显示骨架 head',posePanel).getAttribute('aria-pressed'),'false');
        await page.keyboard.press('Control+y');
        assert.equal(await poseHead.getAttribute('aria-pressed'),'true');
        assert.equal(await button('隐藏骨架 head',posePanel).getAttribute('aria-pressed'),'true');
        await click('退出姿态');
        await settle();
        const afterExit=await canvasColors();
        assert(afterExit.green>150&&afterExit.blue>150&&afterExit.yellow>150,'退出姿态应同步保持可见 '+JSON.stringify(afterExit));
        assert.equal(await partPanel.locator('.part-row[data-key="head"] .part-eye').getAttribute('aria-pressed'),'true');

        // Verify 恢复定格 inside Pose reverts hidden parts back to entry state on exit.
        await click('隐藏组 head 和子组',partPanel);
        await page.getByRole('radio',{name:'姿态模式'}).check();
        await page.locator('.pose-overlay:visible line').first().waitFor({state:'attached'});
        await click('显示模型 head 和子组',posePanel);
        await click('恢复定格',posePanel);
        await settle();
        assert.equal(await posePanel.locator('.pose-row[data-key="head"] button[data-channel=model]').getAttribute('aria-pressed'),'false');
        await click('退出姿态');
        await settle();
        assert.equal(await partPanel.locator('.part-row[data-key="head"] .part-eye').getAttribute('aria-pressed'),'false');
        console.log('5. 阅览与姿态双向同步及恢复定格通过');

        // 6. High-res screenshot and single-clip recording preserve hidden head.
        await click('高清截图');
        const shotDialog=page.getByRole('dialog',{name:'高清截图'});
        await shotDialog.locator('.capture-frame canvas').waitFor();
        await shotDialog.getByLabel('输出尺寸',{exact:true}).selectOption('720');
        await click('预览 PNG',shotDialog);
        const shotImg=shotDialog.getByAltText('截图预览');
        await shotImg.waitFor({timeout:25000});
        const shotBase64=await shotImg.evaluate(async el=>{
            await el.decode();
            const bytes=new Uint8Array(await (await fetch(el.src)).arrayBuffer());
            let bin='';
            for(let i=0;i<bytes.length;i++)bin+=String.fromCharCode(bytes[i]);
            return btoa(bin);
        });
        const shotColors=await countPngColors(shotBase64);
        assert(shotColors.red>100&&shotColors.green===0&&shotColors.blue===0&&shotColors.yellow===0,'高清截图应保持隐藏 '+JSON.stringify(shotColors));
        await click('取消',shotDialog);
        await shotDialog.waitFor({state:'hidden'});

        await click('动画录制');
        const recDialog=page.getByRole('dialog',{name:'动画录制',exact:true});
        await recDialog.waitFor();
        await recDialog.locator('.capture-frame canvas').first().waitFor();
        await click('单动画录制',recDialog);
        await recDialog.getByLabel('输出尺寸',{exact:true}).selectOption('custom');
        await recDialog.getByLabel('输出宽度',{exact:true}).fill('240');
        await recDialog.getByLabel('输出高度',{exact:true}).fill('180');
        await recDialog.getByLabel('录制帧率',{exact:true}).selectOption('24');
        await recDialog.getByLabel('起点秒数',{exact:true}).fill('0');
        await recDialog.getByLabel('终点秒数',{exact:true}).fill('0.25');
        await recDialog.getByLabel('录制格式',{exact:true}).selectOption('png');
        await click('开始录制',recDialog);
        await button('保存 ZIP',recDialog).waitFor({timeout:25000});
        const [dl]=await Promise.all([page.waitForEvent('download'),click('保存 ZIP',recDialog)]);
        const zipPath=join(out,'clip.zip');
        await dl.saveAs(zipPath);
        await click('我已保存',recDialog);
        await click('关闭',recDialog);
        await recDialog.waitFor({state:'hidden'});
        const entries=unzipSync(readFileSync(zipPath));
        const frames=Object.keys(entries).filter(k=>k.endsWith('.png')).sort();
        assert(frames.length>=4,'单动画录制帧数异常 '+frames.length);
        for(const frameName of frames){
            const fc=await countPngColors(Buffer.from(entries[frameName]).toString('base64'));
            assert(fc.red>50&&fc.green===0&&fc.blue===0&&fc.yellow===0,'单动画录制帧未保持隐藏 '+frameName+' '+JSON.stringify(fc));
        }
        console.log('6. 高清截图与单动画录制保持隐藏通过，共检查',frames.length,'帧');

        // 7. F5 refresh retains existing hidden bones, prunes removed bones, and desktop + 320px have no overflow.
        await writeModel(makeArchive({title:'组显隐刷新版',refreshed:true}));
        await page.keyboard.press('F5');
        await page.locator('.resources h2').filter({hasText:'组显隐刷新版'}).waitFor();
        await settle();
        assert.match(await partPanel.locator('summary').innerText(),/已隐藏 3 \/ 5/);
        for(const key of ['head','hair','hat']){
            assert.equal(await partPanel.locator(`.part-row[data-key="${key}"] .part-eye`).getAttribute('aria-pressed'),'false');
        }
        assert.equal(await partPanel.locator('.part-row[data-key="bow"] .part-eye').getAttribute('aria-pressed'),'true');
        const refreshedColors=await canvasColors();
        assert(refreshedColors.red>150&&refreshedColors.green===0&&refreshedColors.blue===0&&refreshedColors.yellow>150,
            'F5 刷新后应保留旧隐藏并显示新组 '+JSON.stringify(refreshedColors));

        assert.deepEqual(await checkOverflow(),[],'1280px 阅览模式溢出');
        await screen('desktop-viewer');
        await page.setViewportSize({width:320,height:640});
        await settle();
        assert.deepEqual(await checkOverflow(),[],'320px 阅览模式溢出');
        await screen('narrow-viewer');
        await page.getByRole('radio',{name:'姿态模式'}).check();
        await page.locator('.pose-overlay:visible line').first().waitFor({state:'attached'});
        await settle();
        assert.deepEqual(await checkOverflow(),[],'320px 姿态模式溢出');
        await screen('narrow-pose');
        await page.setViewportSize({width:1280,height:800});
        await settle();
        assert.deepEqual(await checkOverflow(),[],'1280px 姿态模式溢出');
        console.log('7. F5 刷新保留隐藏组与桌面/320px 窄屏无横向溢出通过');

        // 8. Refresh during pose uses the live edit, not its initial viewer mask.
        await click('显示模型 head 和子组',posePanel);
        await click('隐藏模型 hair',posePanel);
        await writeModel(makeArchive({title:'姿态刷新版'}));
        await page.keyboard.press('F5');
        await page.locator('.resources h2').filter({hasText:'姿态刷新版'}).waitFor();
        assert.match(await partPanel.locator('summary').innerText(),/已隐藏 1 \/ 5/);
        assert.equal(await headEye.getAttribute('aria-pressed'),'mixed');
        const poseRefresh=await canvasColors();
        assert(poseRefresh.green===0&&poseRefresh.blue>150&&poseRefresh.yellow>150,'姿态编辑中刷新应保留隐藏 hair '+JSON.stringify(poseRefresh));
        console.log('8. 姿态编辑中刷新保留实时显隐通过');

        // 9. Same hierarchy in another tab has a separate mask, even while editing pose.
        await page.getByRole('radio',{name:'姿态模式'}).check();
        await click('隐藏模型 head 和子组',posePanel);
        await page.locator('main > input[accept]').setInputFiles({
            name:'another-model.zip',mimeType:'application/zip',buffer:Buffer.from(makeArchive({title:'显隐独立副本'})),
        });
        await page.locator('.resources h2').filter({hasText:'显隐独立副本'}).waitFor();
        await click('地面网格');
        await partPanel.locator('summary').click();
        assert.equal(await headEye.getAttribute('aria-pressed'),'true');
        const whole=await canvasColors();
        await click('仅显示 hair',partPanel);
        const second=await canvasColors();
        assert(second.green>150&&second.red===0&&second.blue===0&&second.yellow===0,'第二个标签仅显 hair '+JSON.stringify(second));
        assert.equal(second.green,whole.green,'仅显不应改变目标部件大小');
        await page.getByRole('tab',{name:'姿态刷新版'}).click();
        assert.equal(await poseHead.getAttribute('aria-pressed'),'false');
        await click('退出姿态');
        assert.match(await partPanel.locator('summary').innerText(),/已隐藏 4 \/ 5/);
        const first=await canvasColors();
        assert(first.red>150&&first.green===0&&first.blue===0&&first.yellow===0,'第一个标签应只保留 body '+JSON.stringify(first));
        await page.getByRole('tab',{name:'显隐独立副本'}).click();
        if(!await partPanel.evaluate(el=>el.open))await partPanel.locator('summary').click();
        assert.equal(await headEye.getAttribute('aria-pressed'),'mixed');
        assert.equal(await partPanel.locator('.part-row[data-key="hair"] .part-eye').getAttribute('aria-pressed'),'true');
        assert.equal(await partPanel.locator('.part-row[data-key="body"] .part-eye').getAttribute('aria-label'),'显示组 body 和子组');
        console.log('9. 同名骨骼的模型标签间隔离及仅显通过');
        // 10. Hiding geometry is not a camera command, even if no visible
        // meshes remain when the WebGL view is recreated for this tab.
        const tab=async name=>{
            await page.getByRole('tab',{name}).click();
            await canvas.waitFor();
            if(!await partPanel.evaluate(el=>el.open))await partPanel.locator('summary').click();
        };
        const roundTrip=async()=>{await tab('姿态刷新版');await tab('显隐独立副本')};
        assert.deepEqual(await canvasColors(),second,'切回时不应自动放大仅显部件');
        await click('全部显示',partPanel);
        assert.deepEqual(await canvasColors(),whole,'仅显后切回标签再全部显示');
        await click('隐藏组 body 和子组',partPanel);
        await roundTrip();
        assert.deepEqual(await canvasColors(),{red:0,green:0,blue:0,yellow:0});
        await click('全部显示',partPanel);
        assert.deepEqual(await canvasColors(),whole,'全隐藏后切回标签再全部显示');
        await click('仅显示 hair',partPanel);
        await page.getByRole('radio',{name:'游戏模式'}).check();
        await settle();
        await page.getByRole('radio',{name:'阅览模式'}).check();
        assert.deepEqual(await canvasColors(),second,'切模式不应自动放大仅显部件');
        await click('全部显示',partPanel);
        assert.deepEqual(await canvasColors(),whole,'切模式再全部显示');
        await click('仅显示 hair',partPanel);
        await page.setViewportSize({width:970,height:680});
        await settle();
        await click('全部显示',partPanel);
        const resized=await canvasColors();
        await click('适应视图');
        assert.deepEqual(resized,await canvasColors(),'改变尺寸应适应完整模型');
        await page.setViewportSize({width:1280,height:800});await settle();
        await click('仅显示 hair',partPanel);
        await click('适应视图');
        const focused=await canvasColors();
        assert(focused.green>second.green*2,'主动适应视图应以可见部件为准');
        await roundTrip();
        assert.deepEqual(await canvasColors(),focused,'切回后保留主动取景');
        await click('全部显示',partPanel);
        await click('适应视图');
        const normal=await canvasBytes(),rect=await canvas.boundingBox();
        await page.mouse.move(rect.x+rect.width/2,rect.y+rect.height/2);
        await page.mouse.down({button:'right'});
        await page.mouse.move(rect.x+rect.width/2+31,rect.y+rect.height/2+12,{steps:4});
        await page.mouse.up({button:'right'});
        const panned=await canvasBytes();
        assert(!normal.equals(panned),'右键平移没有改变取景');
        await click('仅显示 hair',partPanel);
        await roundTrip();
        await click('全部显示',partPanel);
        assert(panned.equals(await canvasBytes()),'显隐、切标签应保留手动平移');
        await tab('姿态刷新版');
        await click('全部显示',partPanel);await click('适应视图');
        const original=await canvasColors();
        await click('仅显示 hair',partPanel);
        await writeModel(makeArchive({title:'仅改标题'}));
        await page.keyboard.press('F5');
        await page.locator('.resources h2').filter({hasText:'仅改标题'}).waitFor();
        assert.equal((await canvasColors()).green,original.green,'刷新不应放大仅显部件');
        await click('全部显示',partPanel);
        assert.deepEqual(await canvasColors(),original,'刷新再全部显示');
        console.log('10. 仅显、全隐藏、切页、模式、尺寸、主动取景、手动平移与 F5 逐色检查通过',whole,second,focused);
        // A taller model also detects a fit with the previous mode's padding
        // when the game controls disappear without resizing the canvas.
        // Clear the idle clip's scripted transparency before comparing pixels.
        await page.getByLabel('动画点播').selectOption('');
        await settle();
        await click('隐藏组 body 和子组',partPanel);
        await writeModel(makeArchive({title:'两色取景',compact:true}));
        await page.keyboard.press('F5');
        await page.locator('.resources h2').filter({hasText:'两色取景'}).waitFor();
        await click('全部显示',partPanel);
        const compact=await canvasColors();
        assert(compact.red>whole.red && compact.green>whole.green && !compact.blue && !compact.yellow);
        await click('适应视图');
        assert.deepEqual(await canvasColors(),compact,'全隐藏后更换几何应重新适应模型');
        await click('仅显示 hair',partPanel);
        await page.getByRole('radio',{name:'游戏模式'}).check();await settle();
        await page.getByRole('radio',{name:'阅览模式'}).check();await settle();
        await click('全部显示',partPanel);
        assert.deepEqual(await canvasColors(),compact,'切回阅览应按当前视口留白取景');
        console.log('11. 全隐藏刷新几何，游戏与阅览切换后保持两色取景',compact);
        assert.deepEqual(errors,[]);
    }catch(e){
        console.log('Errors',errors,'Overflow',await checkOverflow().catch(()=>[]));
        await screen('error');
        throw e;
    }finally{
        await browser.close();
    }
},root?resolve(root):undefined);
