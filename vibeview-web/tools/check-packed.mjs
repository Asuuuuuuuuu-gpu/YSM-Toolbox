// Exercise a project subpath without a Java server. No request may carry model data.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,statSync,readdirSync} from 'node:fs';
import {resolve,join,extname} from 'node:path';
import assert from 'node:assert/strict';
import {zipSync} from 'fflate';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const [folder,output,kind,...models]=process.argv.slice(2);
assert(folder&&output&&models.length);
mkdirSync(output,{recursive:true});
const prefix='/YSM-Toolbox/viewer/';
const root=resolve(folder);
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
    page.setDefaultTimeout(45000);
    page.on('pageerror',e=>errors.push(String(e)));
    page.on('console',e=>{if(e.type()==='error')errors.push(e.text().slice(0,360))});
    page.on('request',req=>{
        if(req.url().startsWith('http')&&(!req.url().startsWith(origin+prefix)||req.method()!=='GET'))errors.push(req.url());
    });
    await page.goto(origin+prefix);
    const parts=models.flatMap(m=>statSync(m).isDirectory()?
        readdirSync(m).filter(n=>/\.(ysm|mxc)$/i.test(n)).map(n=>join(m,n)):[m]);
    const zip=zipSync(Object.fromEntries(parts.map((m,i)=>[String(i+1).padStart(3,'0')+extname(m),readFileSync(m)])),{level:0});
    await page.locator('input[accept]').first().setInputFiles({name:'本地对照.zip',mimeType:'application/zip',buffer:Buffer.from(zip)});
    const cards=page.locator('.model-card');
    await cards.first().waitFor();
    let seen=0,index=0;
    do{
        await page.locator('.card-pending').first().waitFor({state:'detached'});
        assert.deepEqual(await page.locator('.card-error').allTextContents(),[]);
        const n=await cards.count();
        seen+=n;
        console.log('Gallery',++index,n);
        if(!touch)await cards.first().hover();
        await page.screenshot({path:join(output,'cards-'+index+'.png')});
        for(const pos of [...new Set([0,n-1])]){
            await cards.nth(pos).click();
            await page.locator('.canvas canvas').waitFor();
            assert(await page.getByRole('button',{name:'游戏外导出',exact:true}).isDisabled());
            await page.screenshot({path:join(output,'model-'+index+'-'+pos+'.png')});
            await page.locator('.tabs .tab-close').last().click();
            await cards.first().waitFor();
        }
        const next=page.getByRole('button',{name:'下一页',exact:true});
        if(!await next.isEnabled())break;
        const old=await cards.first().getAttribute('data-index');
        await next.click();
        await page.waitForFunction(value=>document.querySelector('.model-card')?.getAttribute('data-index')!==value,old);
    }while(index<parts.length);
    assert.equal(seen,parts.length);
    assert.deepEqual(errors,[]);
    console.log(kind,seen,'packed files, preview, tabs, pagination, local assets only OK');
}catch(e){
    console.error(errors);
    const page=browser?.contexts()[0]?.pages()[0];
    if(page)console.error((await page.locator('body').innerText()).slice(-760));
    throw e;
}finally{await browser?.close();server.close()}
