const path=require('node:path');
const {chromium}=require(require.resolve('playwright-core',{paths:[__dirname,path.resolve(__dirname,'../.build-tools/browser')]}));
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {setTimeout:delay}=require('node:timers/promises');
const base=path.resolve(__dirname,'..');
async function load(page,url,name,source){
    await page.goto(url);
    await page.locator(typeof source==='string'&&fs.statSync(source).isDirectory()?'input[webkitdirectory]':'input[accept]').setInputFiles(source);
    if(typeof source==='string'&&fs.statSync(source).isDirectory())await page.locator('.model-card').first().click();
    await page.getByRole('heading',{name,exact:true}).waitFor({timeout:60000});
}

async function run(url,standalone){
    let browser;
    try{
        browser=await chromium.launch({executablePath:process.env.EDGE_PATH||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',headless:true,
            args:['--use-angle=swiftshader','--enable-unsafe-swiftshader']});
        const page=await browser.newPage({viewport:{width:1280,height:850},acceptDownloads:true});
        page.setDefaultTimeout(12000);
        const errors=[];
        page.on('pageerror',e=>{console.error(e.message);errors.push(e.message)});
        page.on('response',async response=>{
            if(response.status()>=400&&response.url().includes('/api/'))console.error(response.status(),await response.text());
        });
        const requests=[],opened=[],closed=[];
        page.on('worker',worker=>{
            if(!worker.url().includes('physicsWorker-'))return;
            opened.push(worker.url());
            worker.on('close',()=>closed.push(worker.url()));
        });
        page.on('request',req=>{
            if(req.url().includes('/api/physics/') || standalone && req.url().includes('/api/'))requests.push(req.url());
        });
        // Keep only the frame header, without the model's bone transforms.
        await page.addInitScript(()=>{
            window.sentFrames=[];
            const post=Worker.prototype.postMessage;
            Worker.prototype.postMessage=function(data,...rest){
                if(data instanceof Float32Array)window.sentFrames.push([...data.subarray(0,5)]);
                return post.call(this,data,...rest);
            };
        });
        const frameCount=()=>page.evaluate(()=>window.sentFrames.length);
        const mode=name=>page.getByRole('radio',{name:name+'模式'});
        const angle=()=>page.locator('.jolt-angle output').evaluate(el=>parseFloat(el.textContent));
        const ready=async()=>{
            await page.locator('.jolt-angle,.jolt-panel [role=alert]').first().waitFor();
            const info=await page.locator('.jolt-panel').innerText();
            console.log(info);
            // Baked MXC retains solver bodies and joints, not the source chains.
            if(!/\.mxc$/i.test(sample))assert.match(info,/25 条链.*12 个碰撞体/);
            assert.match(info,/46 根动态骨骼.*83 个刚体.*46 个关节/);
        };
        const sample=process.argv[2]||path.join(process.env.USERPROFILE,'Downloads/homewool_phys.zip');
        const packed=/\.(ysm|mxc)$/i.test(sample);
        await load(page,url,'羊毛毛毛~',sample);
        assert(await mode('阅览').isChecked());
        assert.equal(opened.length,0);
        if(packed)assert(await page.locator('.export-open').isDisabled(),'封装模型应当只读');
        else if(standalone)assert(await page.locator('.export-open').isEnabled(),'源模型应当可导出');
        else{
            await page.locator('.export-open').click();
            await page.getByText(/MXC 导出会编译并回读校验物理定义/).waitFor();
            await page.keyboard.press('Escape');
        }
        await mode('物理').check();
        await ready();
        await delay(1200);
        const rest=await angle();
        await page.getByLabel('显示碰撞体').check();
        await delay(500);
        const dir=path.join(base,'exports/界面预览');
        fs.mkdirSync(dir,{recursive:true});
        await page.screenshot({path:path.join(dir,'羊毛物理.png')});
        assert(await page.evaluate(()=>window.sentFrames.some(f=>f[4]===1)));
        const stage=await page.locator('canvas').boundingBox();
        const x=stage.x+stage.width/2, y=stage.y+stage.height/2;
        const angles=[],speeds=[];
        await page.mouse.move(x,y);
        await page.mouse.down();
        assert.equal(await page.locator('canvas').evaluate(el=>el.style.cursor),'grabbing');
        for(const dir of [1,-1,1,-1]){
            for(let i=1;i<=5;i++){
                await page.mouse.move(x+dir*i*26,y-dir*i*17);
                await delay(38);
                angles.push(await angle());
                speeds.push(await page.locator('footer output').evaluateAll(list=>list.map(el=>Number(el.textContent))));
            }
        }
        await page.mouse.up();
        await page.waitForFunction(()=>[...document.querySelectorAll('footer output')].every(v=>Number(v.textContent)===0));
        await delay(300);
        const peak=Math.max(...angles);
        const frames=await page.evaluate(()=>window.sentFrames);
        console.log({frames:frames.length,rest,peak,settled:await angle(),speed:speeds[2]});
        assert(frames.some(f=>Math.abs(f[1])>.05 && Math.abs(f[2])>.03));
        assert(speeds.some(s=>s[0]>.1) && speeds.some(s=>s[0]<-.1));
        assert(peak>rest+2);
        await page.getByRole('button',{name:'重置物理'}).click();
        await delay(450);
        await ready();
        await mode('游戏').check();
        await delay(550);
        await ready();
        await page.getByRole('button',{name:'暂停',exact:true}).click();
        await delay(350);
        const n=await frameCount();
        await page.getByLabel('显示碰撞体').uncheck();
        await page.getByLabel('显示碰撞体').check();
        await delay(260);
        assert.equal(await frameCount(),n);
        await mode('阅览').check();
        await delay(300);
        assert.equal(await page.locator('.jolt-panel').count(),0);
        assert.equal(opened.length,3);
        assert.equal(closed.length,opened.length);
        assert.deepEqual(requests,[]);
        console.log('Released',closed.length,'worlds');
        assert.deepEqual(errors,[]);
        if(packed)return;
        // Export to memory, then exercise both raw container import paths.
        const {zipSync,unzipSync}=require('../vibeview-web/node_modules/fflate');
        const files=unzipSync(fs.readFileSync(sample));
        const upload=Buffer.from(zipSync({model:files},{level:1}));
        for(const format of standalone?[]:['ysm-v1','ysm-v2']){
            const item=await page.request.post(url+'/api/export/'+format,{data:upload});
            if(!item.ok())throw Error(await item.text());
            await page.locator('input[accept]').first().setInputFiles({
                name:format+'.ysm',mimeType:'application/octet-stream',buffer:await item.body(),
            });
            await page.locator('.viewer-title b',{hasText:format+'.ysm'}).waitFor();
            await mode('物理').check();
            await ready();
            await delay(500);
            assert(await angle()>0);
            await mode('阅览').check();
        }
        const broken=Buffer.from(zipSync({...files,'physics.json':Buffer.from('{"chains":[{"root_bone":"no-such-bone"}]}')},{level:1}));
        await page.locator('input[accept]').first().setInputFiles({name:'bad-physics.zip',mimeType:'application/zip',buffer:broken});
        await page.locator('.viewer-title b',{hasText:'bad-physics.zip'}).waitFor();
        await mode('物理').check();
        await page.locator('.jolt-panel [role=alert]').waitFor();
        assert.match(await page.locator('.jolt-panel [role=alert]').innerText(),/no-such-bone/);
        await mode('阅览').check();
        assert(await page.locator('canvas').isVisible());
        assert.deepEqual(errors,[]);
    }finally{
        if(browser)await browser.close();
    }
}
const root=process.argv[3];
const standalone=!!root && !root.endsWith('/dist');
const {withPreview}=require('../vibeview-web/tools/preview.mjs');
withPreview((_,url)=>run(url,standalone),root).catch(error=>{console.error(error);process.exitCode=1});
