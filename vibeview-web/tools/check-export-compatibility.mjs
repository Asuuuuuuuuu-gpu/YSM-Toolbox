// Run against a local installDist or the portable release via YSM_TEST_PACKAGE.
// All inputs are synthetic, apart from the optional read-only Jolt ZIP.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync,readdirSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join,resolve} from 'node:path';
import {strToU8,zipSync,unzipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const json=value=>strToU8(JSON.stringify(value));
const root=fileURLToPath(new URL('../../.build-tools/desktop',import.meta.url));
mkdirSync(root,{recursive:true});
const output=mkdtempSync(join(root,'格式选择-'));
const sample=process.argv[2];
function fixture(name,{physics=false,timing=false,delay=false,thumbnail=true}={}){
    const entries={
        'ysm.json':json({spec:2,metadata:{name},properties:{thumbnail:thumbnail?'皮肤.png':undefined},
            files:{player:{model:{main:'g.json',arm:'g.json'},texture:['皮肤.png'],
                physics:physics?'配置/物理.json':undefined,animation:{main:'动作.json'}}}}),
        'g.json':json({format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.fixture',
            texture_width:16,texture_height:16},bones:[{name:'root',pivot:[0,0,0],cubes:[
                {origin:[-1,0,-1],size:[2,5,2],uv:[0,0]}]},{name:'hair',parent:'root',pivot:[0,12,0]}]}]}),
        '皮肤.png':pixel,
        '动作.json':json({animations:{idle:{loop:true,animation_length:1,anim_time_update:timing?'q.anim_time+0.2':undefined,
            timeline:{'0.25':'v.step=4;'}},run:{animation_length:1,start_delay:delay?0.5:undefined}}}),
        '未引用/备用.json':json({animations:{unused:{anim_time_update:42}}})
    };
    if(physics)entries['配置/物理.json']=json({chains:[{root_bone:'hair',endpoint_offset:[0,-.25,0],radius:.025,limit_angle:55}]});
    return entries;
}
function nested(prefix,entries){
    return Object.fromEntries(Object.entries(entries).map(([key,value])=>[prefix+'/'+key,value]));
}
const source=fixture('选择测试',{physics:true,timing:true,delay:true});
const simple=fixture('基础模型');
const jolt=fixture('带物理',{physics:true});
const upload=zipSync(nested('model',source));
const session=randomBytes(32).toString('hex');
process.env.YSM_TOOLBOX_SESSION=session;
console.log('Test directory',output);
await withPreview(async(call,url)=>{
    const check=async body=>(await call('export/check',body)).json();
    const normalize=async bytes=>(await call('normalize',bytes)).json();
    const report=await check(upload);
    assert.deepEqual(report.v3.issues.map(i=>i.code),['physics','animation']);
    assert.deepEqual(report.mxc.issues.map(i=>i.field),['anim_time_update','start_delay']);
    const safe=await check(zipSync(nested('model',simple)));
    assert.deepEqual(safe,{mxc:{issues:[],confirmation:''},v3:{issues:[],confirmation:''}});
    const grant=await fetch(url+'/api/desktop/register',{method:'POST',
        headers:{'Content-Type':'application/json','X-YSM-Session':session},
        body:JSON.stringify({type:'choose.output',paths:[output]})});
    assert(grant.ok);
    const [destination]=await grant.json();
    for(const [body,approval] of [[upload,null],[upload,report.mxc.confirmation],
        [zipSync(nested('model',{...source,'a.txt':strToU8('edited')})),report.v3.confirmation]]){
        const headers={'Content-Type':'application/octet-stream','Origin':url,'X-YSM-Output':destination.id,'X-YSM-Name':'guard.ysm'};
        if(approval)headers['X-YSM-Accept-Loss']=approval;
        const res=await fetch(url+'/api/export/ysm-v3',{method:'POST',body,headers});
        assert.equal(res.status,409);
        assert.equal((await res.json()).v3.issues.length,2);
        assert.equal(readdirSync(output).length,0);
    }
    console.log('Missing, cross-format and stale desktop confirmations refused before writing');
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    try{
        const page=await browser.newPage({viewport:{width:1280,height:840},acceptDownloads:true});
        page.setDefaultTimeout(25000);
        const errors=[],writes=[],downloads=[];
        page.on('pageerror',e=>errors.push(String(e)));
        page.on('download',event=>downloads.push(event.suggestedFilename()));
        await page.addInitScript(()=>{
            const send=Worker.prototype.postMessage;
            window.compilations=[];
            Worker.prototype.postMessage=function(job,...args){
                if(job?.action==='inspect'&&window.failCheck){
                    window.failCheck=false;
                    throw Error('测试私有路径：检查失败');
                }
                if(job?.action==='inspect'&&window.holdCheck){
                    window.checkStarted=true;
                    return; // abort must terminate this worker and still settle the dialog
                }
                if(job?.action==='compile')window.compilations.push([job.format,job.confirmation]);
                return send.call(this,job,...args);
            };
        });
        page.on('request',r=>{
            if(!/\/api\/export\/(?:mxc|ysm-v[123])$/.test(r.url()))return;
            const headers=r.headers();
            const verifying=headers['x-ysm-verify-compiled']==='1';
            if(verifying)assert(headers['x-ysm-model-id']&&!headers['x-ysm-accept-loss']);
            writes.push([r.url().split('/').pop(),verifying?'verified':headers['x-ysm-accept-loss']]);
        });
        const button=name=>page.getByRole('button',{name,exact:true});
        const notice=page.locator('dialog[open] .feedback-note');
        async function feedback(kind,pattern){
            if(!kind){assert.equal(await notice.count(),0);return}
            await notice.waitFor({timeout:3000});
            assert.equal(await notice.getAttribute('data-kind'),kind,await notice.textContent());
            const text=await notice.textContent();
            assert.match(text,pattern);
            assert.doesNotMatch(text,/测试私有路径|Error:|[\\/]|\n/);
            assert(await notice.locator('span').evaluate(el=>el.scrollWidth<=el.clientWidth+1),'truncated: '+text);
        }
        const choose=async (data,name='测试.zip')=>{
            await page.goto(url);
            await page.locator('input[accept]').setInputFiles({name,mimeType:'application/zip',buffer:Buffer.from(data)});
        };
        const open=async data=>{
            await choose(data);
            await button('游戏外导出').click();
        };
        const select=page.getByLabel('导出格式');
        const warning=page.getByRole('region',{name:'导出兼容性'});
        const download=async control=>{
            const [event]=await Promise.all([page.waitForEvent('download'),control.click()]);
            return {bytes:readFileSync(await event.path()),name:event.suggestedFilename()};
        };
        const capture=async name=>{
            const dialog=page.locator('dialog[open]');
            assert(await dialog.evaluate(e=>e.scrollWidth<=e.clientWidth+1),'dialog overflow');
            for(const selector of ['.switch-format','.discard-export']){
                assert(await dialog.locator(selector).evaluate(el=>{
                    const r=el.getBoundingClientRect();
                    return el.contains(document.elementFromPoint(r.left+r.width/2,r.top+r.height/2));
                }),name+' hidden control '+selector);
            }
            if(process.env.YSM_TEST_SHOTS)await page.screenshot({path:join(output,name+'.png')});
        };
        await open(upload);
        await warning.filter({hasText:'start_delay'}).waitFor();
        await feedback('warning',/2 项.*MXC/);
        assert.match(await warning.innerText(),/anim_time_update/);
        assert.doesNotMatch(await warning.innerText(),/备用|unused/);
        await page.getByLabel('输出文件名').fill('保留命名');
        await select.selectOption('ysm-v3');
        await warning.filter({hasText:'配置/物理.json'}).waitFor();
        assert.doesNotMatch(await warning.innerText(),/start_delay/);
        assert.match(await warning.innerText(),/idle/);
        assert.equal(await button('下载 .ysm').count(),0);
        await page.getByLabel('输出文件名').press('Enter');
        await capture('single');
        await page.setViewportSize({width:390,height:720});
        await capture('narrow');
        await page.setViewportSize({width:1280,height:840});
        await button('改用 YSM v2').click();
        await feedback('warning',/YSM v2.*目录结构/);
        assert.equal(await select.inputValue(),'ysm-v2');
        assert.equal(await page.getByLabel('输出文件名').inputValue(),'保留命名');
        assert.equal(await warning.count(),0);
        assert.deepEqual(writes,[]);
        await page.getByRole('region',{name:'旧版结构检查'}).getByText(/根目录缺少/).waitFor();
        await page.getByLabel('输出文件名').press('Enter');
        assert.deepEqual(writes,[]);
        const raw=await download(button('仅封装源文件 .ysm'));
        await feedback('warning',/请求下载.*仅封装/);
        assert.equal(raw.name,'保留命名.ysm');
        assert.equal(raw.bytes[7],2);
        assert((await normalize(raw.bytes)).targets[0].physics.json);
        assert.deepEqual(writes.at(-1),['ysm-v2',undefined]);
        await select.selectOption('ysm-v3');
        const legacy=await download(button('舍弃并导出 .ysm'));
        await feedback('warning',/请求下载.*舍弃 2 项/);
        const bundle=await normalize(legacy.bytes);
        assert.equal(bundle.legacyInnerVersion,32);
        assert(!bundle.targets[0].physics);
        assert.equal(bundle.targets[0].animations['main/idle'].timeline.length,1);
        const shared=writes.at(-1)[1]==='verified';
        assert.deepEqual(writes.at(-1),['ysm-v3',shared?'verified':report.v3.confirmation]);
        await select.selectOption('mxc');
        const modern=await download(button('舍弃并导出 .mxc'));
        await feedback('warning',/请求下载.*舍弃 2 项/);
        assert((await normalize(modern.bytes)).targets[0].physics.compiled);
        assert.deepEqual(writes.at(-1),['mxc',shared?'verified':report.mxc.confirmation]);
        if(shared){
            const jobs=await page.evaluate(()=>window.compilations);
            assert.deepEqual(jobs.map(([format])=>format),['ysm-v3','mxc']);
            for(const [,key] of jobs)assert.match(key,/^[a-f0-9]{64}$/);
            assert.notEqual(jobs[0][1],jobs[1][1]);
            for(const [format,body] of [['ysm-v3',legacy.bytes],['mxc',modern.bytes],['mxc',legacy.bytes]]){
                const headers={'Content-Type':'application/octet-stream','Origin':url,'X-YSM-Output':destination.id,
                    'X-YSM-Name':'wrong.'+(format==='mxc'?'mxc':'ysm'),'X-YSM-Verify-Compiled':'1','X-YSM-Model-Id':'wrong'};
                const result=await fetch(url+'/api/export/'+format,{method:'POST',body,headers});
                assert(!result.ok);
                assert.equal(readdirSync(output).filter(file=>file.startsWith('wrong.')).length,0);
            }
        }
        console.log('Single model: Enter blocked, format switch and selective V3/MXC confirmed in browser');

        const many=fixture('长列表');
        many['动作.json']=json({animations:Object.fromEntries(Array.from({length:72},(_,i)=>[
            '动画.'+i+'.演示循环和时间调整',{loop:true,animation_length:1,anim_time_update:'q.anim_time + 0.1'}]))});
        many['sounds/通知.wav']=Buffer.from('UklGRiYAAABXQVZFZm10IBAAAAABAAEAQB8AAIA+AAACABAAZGF0YQIAAAAAAA==','base64');
        await open(zipSync(many));
        await warning.filter({hasText:'通知.wav'}).waitFor();
        assert.equal(await warning.locator('.loss-path').count(),73);
        await page.setViewportSize({width:390,height:720});
        await warning.locator('.loss-list').evaluate(el=>{el.scrollTop=el.scrollHeight});
        await capture('long-list');
        await page.setViewportSize({width:1280,height:840});
        const filtered=await normalize((await download(button('舍弃并导出 .mxc'))).bytes);
        assert.equal(filtered.soundCount,0);
        assert.equal(Object.keys(filtered.targets[0].animations).length,72);
        console.log('72 animation time fields discarded, all actions retained, unplayable WAV omitted');

        await open(sample?readFileSync(sample):zipSync(jolt));
        await select.selectOption('ysm-v3');
        await warning.filter({hasText:'Jolt'}).waitFor();
        if(sample)assert.match(await warning.innerText(),/physics\.json/);
        await capture('physics');
        const count=writes.length;
        await button('改用 MXC').click();
        if(!sample)await feedback();
        assert.equal(await warning.count(),0);
        assert.equal(await select.inputValue(),'mxc');
        assert.equal(writes.length,count);
        const kept=await download(page.getByRole('button',{name:/^(下载|仍要导出) \.mxc$/}));
        if(!sample)await feedback('success',/^已请求下载模型$/);
        assert((await normalize(kept.bytes)).targets[0].physics.compiled);
        assert.deepEqual(writes.at(-1),['mxc',shared?'verified':undefined]);
        console.log('Jolt kept via switch to MXC without implicit export');
        await choose(zipSync(simple));
        if(shared)await page.evaluate(()=>window.failCheck=true);
        else await page.route('**/api/export/check',route=>route.fulfill({status:500}),{times:1});
        await button('游戏外导出').click();
        await button('重新检查').waitFor();
        await feedback('error',/格式检查失败/);
        await select.selectOption('ysm-v3');
        await page.locator('dialog [type=submit]:enabled').waitFor();
        await feedback();
        const beforeStale=downloads.length;
        await page.route('**/api/export/ysm-v3',route=>route.fulfill({status:409,json:report}),{times:1});
        await button('下载 .ysm').click();
        await warning.filter({hasText:'Jolt'}).waitFor();
        await feedback('warning',/2 项.*YSM v3/);
        assert.equal(downloads.length,beforeStale);
        console.log('Failed check recovered on format switch, stale approval requested fresh review');

        // Keep the actual viewport, texture and PNG encoder. Fail or hold only
        // the thumbnail callback, so a retry must produce a real image and MXC.
        await choose(zipSync(fixture('预览重试',{thumbnail:false})));
        await page.evaluate(()=>{
            const encode=HTMLCanvasElement.prototype.toBlob;
            window.previewCalls=0;
            window.previewMode='fail';
            HTMLCanvasElement.prototype.toBlob=function(callback,...args){
                if(this.width===156&&this.height===270&&args[0]==='image/png'){
                    window.previewCalls++;
                    if(window.previewMode==='fail')return callback(null);
                    if(window.previewMode==='hold'){
                        window.resumePreview=success=>{
                            delete window.resumePreview;
                            if(success)return new Promise(done=>encode.call(this,blob=>{callback(blob);done()},...args));
                            else callback(null);
                        };
                        return;
                    }
                }
                return encode.call(this,callback,...args);
            };
        });
        const previewRetry=button('重试预览图'),saveMxc=button('下载 .mxc');
        const previewError=page.locator('dialog [role=alert]').filter({hasText:'编码失败'});
        const mode=value=>page.evaluate(value=>window.previewMode=value,value);
        const settle=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
        const previewFailed=async calls=>{
            await previewError.waitFor();
            await settle();
            await feedback('error',/无法生成模型预览图/);
            assert(await previewRetry.isEnabled());
            assert(await saveMxc.isDisabled());
            assert.equal(await page.evaluate(()=>window.previewCalls),calls);
        };
        const holdRetry=async()=>{
            await mode('hold');
            await previewRetry.evaluate(el=>{el.click();el.click()});
            await page.waitForFunction(()=>!!window.resumePreview);
            await feedback();
            assert.equal(await previewError.count()+await previewRetry.count(),0);
            assert(await saveMxc.isDisabled());
        };
        await button('游戏外导出').click();
        await previewFailed(1);
        if(process.env.YSM_TEST_SHOTS)await page.screenshot({path:join(output,'preview-error.png')});
        await holdRetry();
        await page.evaluate(()=>window.resumePreview(true));
        const image=page.getByAltText('模型预览图');
        assert.deepEqual(await image.evaluate(async el=>{await el.decode();return [el.naturalWidth,el.naturalHeight]}),[156,270]);
        assert.equal(await page.evaluate(()=>window.previewCalls),2);
        await feedback();
        const recovered=await download(saveMxc);
        await feedback('success',/^已请求下载模型$/);
        await page.getByText(/已嵌入生成预览图/).waitFor();
        assert.equal((await normalize(recovered.bytes)).targets[0].animations['main/idle'].timeline.length,1);
        if(process.env.YSM_TEST_SHOTS){
            writeFileSync(join(output,'preview-recovered.mxc'),recovered.bytes);
            await page.screenshot({path:join(output,'preview-recovered.png')});
        }
        await page.keyboard.press('Escape');
        const beforeFailedPreview=writes.length;
        await mode('fail');
        await button('游戏外导出').click();
        await previewFailed(3);
        await previewRetry.click();
        await previewFailed(4);
        await holdRetry();
        await select.selectOption('ysm-v3');
        await mode('fail');
        await select.selectOption('mxc');
        await previewFailed(6);
        await page.evaluate(()=>window.resumePreview(true));
        await previewFailed(6);
        await holdRetry();
        await page.keyboard.press('Escape');
        await mode('normal');
        await page.locator('input[accept]').setInputFiles({name:'新目标.zip',mimeType:'application/zip',
            buffer:Buffer.from(zipSync(fixture('新目标',{thumbnail:false})))});
        await page.locator('[role=tab][aria-selected=true][title="新目标.zip"]').waitFor();
        await button('游戏外导出').click();
        await image.waitFor();
        assert.equal(await page.getByLabel('输出文件名').inputValue(),'新目标');
        await page.evaluate(()=>window.resumePreview(false));
        await settle();
        await feedback();
        assert.equal(await previewError.count(),0);
        await page.keyboard.press('Escape');
        await mode('fail');
        await button('游戏外导出').click();
        await previewFailed(9);
        await page.keyboard.press('Escape');
        await settle();
        assert.equal(await page.locator('.feedback-note:visible').count(),0);
        assert.equal(writes.length,beforeFailedPreview);
        console.log('MXC thumbnail: one retry produced a readable model, repeated failures, switches and dismissals stayed isolated');

        const unbound=fixture('轨道测试');
        unbound['动作.json']=json({animations:{idle:{loop:true,animation_length:1,bones:{missing:{rotation:[0,45,0]}}}}});
        await page.setViewportSize({width:320,height:568});
        await open(zipSync(unbound));
        await feedback('warning',/1 条动画轨道未匹配/);
        await select.selectOption('ysm-v3');
        await feedback('warning',/1 条动画轨道未匹配/);
        const retained=await download(button('仍要导出 .ysm'));
        await feedback('warning',/请求下载.*1 条动画轨道未匹配/);
        assert((await normalize(retained.bytes)).targets[0].animations['main/idle'].bones.missing);
        await page.setViewportSize({width:1280,height:840});
        // Keep two selectable siblings. Plain subdirectories now open as nested galleries.
        const batch=zipSync({'1-正常.zip':zipSync(nested('同名',simple)),'2-物理.zip':zipSync(nested('同名',jolt))});
        const openBatch=async(format='ysm-v3')=>{
            await choose(batch);
            await button('批量导出').click();
            await button('全部源模型').click();
            await button('导出所选 · 2').click();
            await select.selectOption(format);
            await button('开始导出').click();
            if(format!=='ysm-v3')return;
            await warning.filter({hasText:'2-物理.zip'}).waitFor();
            assert.doesNotMatch(await warning.innerText(),/1-正常/);
        };
        const beforeBatch=writes.length;
        await choose(batch);
        await button('批量导出').click();
        await button('全部源模型').click();
        await button('导出所选 · 2').click();
        await select.selectOption('ysm-v3');
        let resume;
        const waiting=new Promise(resolve=>{resume=resolve});
        if(shared){
            await page.evaluate(()=>window.holdCheck=true);
            await button('开始导出').click();
            await page.waitForFunction(()=>window.checkStarted);
        }else{
            await page.route('**/api/export/check',async route=>{
                await waiting;
                await route.continue().catch(()=>{});
            },{times:1});
            await Promise.all([page.waitForRequest('**/api/export/check'),button('开始导出').click()]);
        }
        await button('取消导出').click();
        resume();
        await page.getByText(/已取消检查，未导出文件/).waitFor();
        await feedback();
        assert.equal(writes.length,beforeBatch);
        await openBatch();
        await feedback('warning',/1 个模型不兼容/);
        assert.equal(writes.length,beforeBatch);
        await capture('batch');
        await select.selectOption('ysm-v1');
        await button('开始导出').click();
        const layout=page.getByRole('region',{name:'旧版结构检查'});
        await layout.filter({hasText:'2-物理.zip'}).waitFor();
        assert.match(await layout.innerText(),/1-正常/);
        assert.equal(writes.length,beforeBatch);
        await button('全部改用 MXC').click();
        assert.equal(await select.inputValue(),'mxc');
        assert.equal(await warning.count(),0);
        await button('开始导出').click();
        await page.getByText(/2 成功 · 0 失败/).waitFor();
        await feedback('success',/已打包 2 个模型/);
        const pack=await download(page.locator('.pack-download'));
        await feedback('success',/^已请求下载压缩包$/);
        assert.deepEqual(Object.keys(unzipSync(pack.bytes)).sort(),['同名 (2).mxc','同名.mxc']);
        assert.deepEqual(writes.slice(beforeBatch),Array(2).fill(['mxc',shared?'verified':undefined]));
        await openBatch();
        assert.equal(writes.length,beforeBatch+2);
        await button('舍弃并批量导出').click();
        await page.getByText(/2 成功 · 0 失败/).waitFor();
        await feedback('warning',/舍弃 1 项/);
        const ysm=unzipSync((await download(page.locator('.pack-download'))).bytes);
        await feedback('warning',/请求下载.*舍弃 1 项/);
        assert.deepEqual(Object.keys(ysm).sort(),['同名 (2).ysm','同名.ysm']);
        for(const data of Object.values(ysm))assert.equal((await normalize(data)).legacyInnerVersion,32);
        const batchJobs=shared?await page.evaluate(()=>window.compilations):writes.slice(-2);
        assert.equal(batchJobs.length,2);
        assert.equal(batchJobs.filter(([,key])=>!!key).length,1);
        console.log('Batch: checked both models before writing, switched formats, accepted one loss, preserved duplicate names');
        const writeFailure=route=>route.fulfill({status:500,contentType:'text/plain; charset=utf-8',
            body:'没有权限访问该文件或目录 D:\\测试私有路径\\诊断.log\nError: '+'.'.repeat(500)});
        await page.route('**/api/export/mxc',writeFailure,{times:1});
        await openBatch('mxc');
        await page.getByText(/1 成功 · 1 失败/).waitFor();
        await feedback('warning',/1 个失败/);
        const partial=unzipSync((await download(page.locator('.pack-download'))).bytes);
        await feedback('warning',/请求下载.*1 个失败/);
        assert.equal(Object.keys(partial).length,1);
        assert((await normalize(Object.values(partial)[0])).targets[0].physics.compiled);
        const beforeRetry=downloads.length;
        await page.route('**/api/export/mxc',writeFailure,{times:2});
        await button('再次导出').click();
        await page.getByText(/0 成功 · 2 失败/).waitFor();
        await feedback('error',/2 个模型导出失败/);
        assert.equal(await page.locator('.pack-download').count(),0);
        assert.equal(downloads.length,beforeRetry);
        console.log('Mixed batch: one verified model delivered, failed retry cleared previous ZIP');

        await choose(batch);
        await button('制作模型包').click();
        await page.getByLabel('默认名称').fill('导出测试');
        await page.locator('.pack-dialog summary').click();
        await button('添加语言').click();
        await page.getByLabel('翻译名称').fill('Export');
        await page.getByLabel('语言代码').fill('bad code');
        await button('下载 ZIP').click();
        await feedback('error',/语言代码/);
        assert.equal(downloads.length,beforeRetry);
        await page.getByLabel('语言代码').fill('en_us');
        await feedback();
        const published=await download(button('下载 ZIP'));
        await feedback('success',/^已请求下载模型包$/);
        assert.equal(published.name,'导出测试.zip');
        const contents=unzipSync(published.bytes);
        assert.deepEqual(JSON.parse(new TextDecoder().decode(contents['ysm-pack.json'])),
            {name:'导出测试',description:'',lang:{en_us:{name:'Export'}}});
        for(const [path,bytes] of Object.entries(unzipSync(batch)))assert.deepEqual(contents[path],bytes);
        console.log('Pack validation blocked delivery, corrected manifest and both original ZIPs verified');
        let picks=0;
        let pick=()=>[destination];
        await page.exposeFunction('host',async({type})=>{
            if(type==='settings.get'||type==='settings.set')return {};
            if(type==='choose.output'){picks++;return pick()}
            throw Error(type);
        });
        await page.addInitScript(()=>{
            const handlers=[];
            window.chrome??={};
            window.chrome.webview={addEventListener:(_,fn)=>handlers.push(fn),
                postMessage:msg=>window.host(msg).then(data=>handlers.forEach(fn=>fn({data:{ok:true,data,id:msg.id}})))};
        });
        await open(upload);
        await select.selectOption('ysm-v3');
        await warning.filter({hasText:'Jolt'}).waitFor();
        await page.getByLabel('输出文件名').fill('原模型');
        await page.getByLabel('输出文件名').press('Enter');
        assert.equal(picks,0);
        await button('舍弃并导出 .ysm').click();
        await page.getByText(/已保存 ·/).waitFor();
        await feedback('warning',/已保存.*舍弃 2 项/);
        assert.equal(picks,1);
        assert.equal((await normalize(readFileSync(join(output,'原模型.ysm')))).legacyInnerVersion,32);
        await select.selectOption('ysm-v2');
        await button('仅封装源文件 .ysm').click();
        await page.getByText(/已保存 · .+原模型 \(2\)\.ysm/).waitFor();
        assert.equal(readFileSync(join(output,'原模型 (2).ysm'))[7],2);
        assert.equal(picks,1);
        console.log('Desktop bridge: explicit approval before choosing a folder and no overwrite on format switch');

        await open(zipSync(simple));
        await page.getByLabel('输出文件名').fill('重试');
        const save=button('保存 .mxc');
        const beforeCancel=writes.length;
        pick=()=>null;
        await save.click();
        await save.waitFor();
        assert.equal(picks,2);
        await feedback();
        assert.equal(writes.length,beforeCancel);
        // A directory returned after cancellation must be released, never used for the retry.
        let releaseChoice;
        const delayed=new Promise(resolve=>{releaseChoice=resolve});
        pick=()=>delayed;
        await save.click();
        await button('取消导出').click();
        const released=page.waitForRequest('**/api/desktop/release');
        releaseChoice([destination]);
        await released;
        await save.waitFor();
        await feedback();
        assert.equal(writes.length,beforeCancel);
        const fresh=await fetch(url+'/api/desktop/register',{method:'POST',
            headers:{'Content-Type':'application/json','X-YSM-Session':session},
            body:JSON.stringify({type:'choose.output',paths:[output]})});
        assert(fresh.ok);
        const choices=await fresh.json();
        pick=()=>choices;
        await page.route('**/api/export/mxc',writeFailure,{times:1});
        await save.click();
        await page.locator('dialog [role=alert]').filter({hasText:'测试私有路径'}).waitFor();
        await feedback('error',/访问被拒绝/);
        assert.equal(picks,4);
        assert(!readdirSync(output).includes('重试.mxc'));
        await save.click();
        await page.getByText(/已保存 · .+重试\.mxc/).waitFor();
        await feedback('success',/^模型已保存$/);
        assert.equal(picks,4);
        assert((await normalize(readFileSync(join(output,'重试.mxc')))).targets[0].animations['main/idle']);
        assert.deepEqual(errors,[]);
        console.log('Picker cancellation, late grant, write error and confirmed desktop retry verified');
    }finally{await browser.close()}
},process.env.TEST_WEB_ROOT?resolve(process.env.TEST_WEB_ROOT):undefined);
