// Run against a local installDist or the portable release via YSM_TEST_PACKAGE.
// All inputs are synthetic, apart from the optional read-only Jolt ZIP.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {createRequire} from 'node:module';
import {readFileSync,readdirSync,mkdirSync,mkdtempSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {join} from 'node:path';
import {strToU8,zipSync,unzipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const json=value=>strToU8(JSON.stringify(value));
const root=fileURLToPath(new URL('../../.build-tools/desktop',import.meta.url));
mkdirSync(root,{recursive:true});
const output=mkdtempSync(join(root,'格式选择-'));
const sample=process.argv[2];
function fixture(name,{physics=false,timing=false,delay=false}={}){
    const entries={
        'ysm.json':json({spec:2,metadata:{name},properties:{thumbnail:'皮肤.png'},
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
        const errors=[],writes=[];
        page.on('pageerror',e=>errors.push(String(e)));
        await page.addInitScript(()=>{
            const send=Worker.prototype.postMessage;
            window.compilations=[];
            Worker.prototype.postMessage=function(job,...args){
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
        assert.equal(await select.inputValue(),'ysm-v2');
        assert.equal(await page.getByLabel('输出文件名').inputValue(),'保留命名');
        assert.equal(await warning.count(),0);
        assert.deepEqual(writes,[]);
        await page.getByRole('region',{name:'旧版结构检查'}).getByText(/根目录缺少/).waitFor();
        await page.getByLabel('输出文件名').press('Enter');
        assert.deepEqual(writes,[]);
        const raw=await download(button('仅封装源文件 .ysm'));
        assert.equal(raw.name,'保留命名.ysm');
        assert.equal(raw.bytes[7],2);
        assert((await normalize(raw.bytes)).targets[0].physics.json);
        assert.deepEqual(writes.at(-1),['ysm-v2',undefined]);
        await select.selectOption('ysm-v3');
        const legacy=await download(button('舍弃并导出 .ysm'));
        const bundle=await normalize(legacy.bytes);
        assert.equal(bundle.legacyInnerVersion,32);
        assert(!bundle.targets[0].physics);
        assert.equal(bundle.targets[0].animations['main/idle'].timeline.length,1);
        const shared=writes.at(-1)[1]==='verified';
        assert.deepEqual(writes.at(-1),['ysm-v3',shared?'verified':report.v3.confirmation]);
        await select.selectOption('mxc');
        const modern=await download(button('舍弃并导出 .mxc'));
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
        assert.equal(await warning.count(),0);
        assert.equal(await select.inputValue(),'mxc');
        assert.equal(writes.length,count);
        const kept=await download(page.getByRole('button',{name:/^(下载|仍要导出) \.mxc$/}));
        assert((await normalize(kept.bytes)).targets[0].physics.compiled);
        assert.deepEqual(writes.at(-1),['mxc',shared?'verified':undefined]);
        console.log('Jolt kept via switch to MXC without implicit export');
        // Keep two selectable siblings. Plain subdirectories now open as nested galleries.
        const batch=zipSync({'1-正常.zip':zipSync(nested('同名',simple)),'2-物理.zip':zipSync(nested('同名',jolt))});
        const openBatch=async()=>{
            await choose(batch);
            await button('批量导出').click();
            await button('全部源模型').click();
            await button('导出所选 · 2').click();
            await select.selectOption('ysm-v3');
            await button('开始导出').click();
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
        assert.equal(writes.length,beforeBatch);
        await openBatch();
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
        const pack=await download(page.locator('.pack-download'));
        assert.deepEqual(Object.keys(unzipSync(pack.bytes)).sort(),['同名 (2).mxc','同名.mxc']);
        assert.deepEqual(writes.slice(beforeBatch),Array(2).fill(['mxc',shared?'verified':undefined]));
        await openBatch();
        assert.equal(writes.length,beforeBatch+2);
        await button('舍弃并批量导出').click();
        await page.getByText(/2 成功 · 0 失败/).waitFor();
        const ysm=unzipSync((await download(page.locator('.pack-download'))).bytes);
        assert.deepEqual(Object.keys(ysm).sort(),['同名 (2).ysm','同名.ysm']);
        for(const data of Object.values(ysm))assert.equal((await normalize(data)).legacyInnerVersion,32);
        const batchJobs=shared?await page.evaluate(()=>window.compilations):writes.slice(-2);
        assert.equal(batchJobs.length,2);
        assert.equal(batchJobs.filter(([,key])=>!!key).length,1);
        console.log('Batch: checked both models before writing, switched formats, accepted one loss, preserved duplicate names');
        let picks=0;
        await page.exposeFunction('host',async({type})=>{
            if(type==='settings.get'||type==='settings.set')return {};
            if(type==='choose.output'){picks++;return [destination]}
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
        assert.equal(picks,1);
        assert.equal((await normalize(readFileSync(join(output,'原模型.ysm')))).legacyInnerVersion,32);
        await select.selectOption('ysm-v2');
        await button('仅封装源文件 .ysm').click();
        await page.getByText(/已保存 · .+原模型 \(2\)\.ysm/).waitFor();
        assert.equal(readFileSync(join(output,'原模型 (2).ysm'))[7],2);
        assert.equal(picks,1);
        assert.deepEqual(errors,[]);
        console.log('Desktop bridge: explicit approval before choosing a folder and no overwrite on format switch');
    }finally{await browser.close()}
});
