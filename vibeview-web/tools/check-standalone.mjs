// Exercise a project subpath without a Java server. No request may carry model data.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,readdirSync} from 'node:fs';
import {resolve,join,extname} from 'node:path';
import assert from 'node:assert/strict';
const {chromium}=createRequire(import.meta.url)('playwright-core');
// Optional last argument points at the desktop-generated homewool test archives.
const [folder,sample,output,kind='pages',fixtures]=process.argv.slice(2);
assert(folder&&sample&&output);
mkdirSync(output,{recursive:true});
const prefix='/YSM-Toolbox/viewer/';
const root=resolve(folder);
const portable=readdirSync(join(root,'assets')).some(file=>file.startsWith('physicsWorker-'));
const homewool=/homewool_phys\.zip$/i.test(sample);
const errors=[];
const server=createServer((req,res)=>{
    const path=req.url.slice(prefix.length)||'index.html';
    if(req.method!=='GET'||!req.url.startsWith(prefix)||!/^(index\.html|assets\/[\w-]+\.(js|css|svg))$/.test(path)){
        errors.push(req.method+' '+req.url);
        res.writeHead(403).end();
        return;
    }
    try{
        const bytes=readFileSync(join(root,path));
        const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.svg':'image/svg+xml'}[extname(path)];
        res.writeHead(200,{'Content-Type':mime+'; charset=utf-8'}).end(bytes);
    }catch{errors.push('Missing '+path);res.writeHead(404).end()}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    const touch=kind==='android';
    const page=await browser.newPage({viewport:touch?{width:390,height:780}:{width:1280,height:800},
        isMobile:touch,hasTouch:touch,reducedMotion:'reduce'});
    const origin='http://127.0.0.1:'+server.address().port;
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',e=>{if(e.type()==='error')errors.push(e.text().slice(0,190))});
    await page.route('**/*',async route=>{
        const req=route.request();
        if(req.method()==='GET'&&!req.postDataBuffer()&&req.url().startsWith(origin+prefix))return route.continue();
        errors.push(req.method()+' '+req.url().slice(0,140));
        await route.abort();
    });
    await page.goto(origin+prefix);
    const entry=page.getByRole('button',{name:'打开模型',exact:true});
    await entry.waitFor();
    const edition=kind==='win32'?'32位兼容版':'轻量版';
    assert((await page.locator('.start-version').innerText()).startsWith(edition+' · v'));
    if(kind==='win32')await page.screenshot({path:join(output,'win32-start.png')});
    const input=page.locator('input[accept]');
    const accept=(await input.getAttribute('accept')).split(',').map(s=>s.trim().toLowerCase());
    for(const suffix of ['.ysm','.zip'])assert(accept.includes(suffix),'missing '+suffix+' in file chooser');
    const load=file=>input.setInputFiles(file);
    async function expectRejected(file,text){
        await load(file);
        await page.locator('[role=alert]').filter({hasText:text}).waitFor({timeout:10000});
        await page.getByRole('button',{name:'关闭标签页'}).click();
        await entry.waitFor();
        assert.deepEqual(errors,[]);
    }
    for(const [name,text] of [['sample.ysm','YSM'],['sample.mxc','MXC']]){
        await expectRejected({name,mimeType:'application/octet-stream',buffer:Buffer.from([0,1,2])},text);
    }
    if(fixtures){
        await expectRejected(resolve(fixtures,'homewool-v3.ysm'),'YSM v3');
        await expectRejected(resolve(fixtures,'homewool.mxc'),'MXC');
    }
    if(!touch){
        const dir=mkdtempSync(join(resolve(output),'目录测试-'));
        const save=(name,data)=>writeFileSync(join(dir,name),JSON.stringify(data));
        save('ysm.json',{metadata:{name:'本地模型'},files:{player:{model:'m.json',animation:'a.json'}}});
        save('m.json',{'minecraft:geometry':[{bones:[{name:'root',cubes:[{origin:[-2,0,-2],size:[4,6,4],uv:[0,0]}]}]}]});
        save('a.json',{animations:{idle:{loop:true,animation_length:1,bones:{root:{rotation:[0,0,0]}}}}});
        await page.locator('input[webkitdirectory]').setInputFiles(dir);
        await page.locator('.model-card').waitFor({timeout:7000});
        await page.locator('.card-pending').waitFor({state:'detached'});
        assert.equal(await page.locator('.card-error,.choose-batch').count(),0);
        await page.locator('.model-card').click();
        await page.locator('.canvas canvas').waitFor({timeout:7000});
        await page.locator('.tabs .tab-close').last().click();
        await page.locator('.tabs .tab-close').click();
        console.log(kind,'local folder, gallery and detail OK');
    } else assert.equal(await page.locator('.entry-row button').count(),1);
    async function confirmJolt(){
        const panel=page.locator('.jolt-panel');
        await panel.locator('.jolt-angle,[role=alert]').first().waitFor({state:'attached',timeout:15000});
        assert.match(await panel.textContent(),/46 根动态骨骼.*83 个刚体.*46 个关节/);
        assert.equal(page.workers().filter(w=>w.url().includes('physicsWorker-')).length,1);
    }
    async function openGame(file,label){
        await load(file);
        await page.locator('.canvas canvas').waitFor({timeout:30000});
        assert.equal(await page.locator('.export-open,.choose-batch').count(),0);
        await page.getByRole('radio',{name:'游戏模式'}).check();
        await page.locator('.stage[data-mode=game] canvas').waitFor();
        if(portable && (homewool || label!=='zip'))await confirmJolt();
        assert(await page.locator('.modes input[value=game]').isChecked());
        if(label!=='zip'){
            await page.locator('.resources .stats').filter({hasText:/265 根骨骼.*710 个立方体/}).waitFor({state:'attached'});
            const grid=page.getByRole('button',{name:'地面网格'});
            if(await grid.getAttribute('aria-pressed')==='true')await grid.click();
            // A canvas alone may be empty. Inspect actual model pixels in a frame
            // after disabling the grid, without reading any UI overlays.
            await page.waitForFunction(()=>{
                const view=document.querySelector('.stage[data-mode=game] .canvas canvas');
                if(!view?.width||!view.height)return false;
                const thumb=document.createElement('canvas');
                thumb.width=thumb.height=96;
                const ctx=thumb.getContext('2d');
                ctx.drawImage(view,0,0,96,96);
                const data=ctx.getImageData(0,0,96,96).data;
                let colored=0;
                for(let i=0;i<data.length;i+=4){
                    if(data[i+3]>180&&data[i]>data[i+1]+16)colored++;
                }
                return colored>20;
            },null,{timeout:12000});
        }
        assert.equal(await page.locator('.stage [role=alert],.export-open,.choose-batch').count(),0);
        await page.screenshot({path:join(output,kind+(label==='zip'?'':'-'+label)+'-game.png')});
        assert.deepEqual(errors,[]);
    }
    if(fixtures){
        for(const version of ['v1','v2']){
            await openGame(resolve(fixtures,'homewool-'+version+'.ysm'),version);
            await page.locator('.tabs .tab-close').click();
            await entry.waitFor();
            assert.equal(await page.locator('.canvas canvas,.tabs .tab-close').count(),0);
            console.log(kind,'YSM',version,'read-only local rendering and game mode OK');
        }
    }
    await openGame(resolve(sample),'zip');
    await page.getByRole('radio',{name:'物理模式'}).check();
    if(portable && homewool)await confirmJolt();
    else if(!portable)assert.equal(await page.locator('.jolt-panel').count(),0);
    await page.getByRole('radio',{name:'阅览模式'}).check();
    await page.waitForFunction(()=>!document.querySelector('.jolt-panel'));
    await page.waitForTimeout(250);
    assert.equal(page.workers().filter(w=>w.url().includes('physicsWorker-')).length,0);
    assert.deepEqual(errors,[]);
    console.log(kind,'source ZIP, local-only, unsupported container, viewer, game and drag modes OK');
}finally{
    if(errors.length)console.error(errors);
    await browser?.close();
    server.close();
}
