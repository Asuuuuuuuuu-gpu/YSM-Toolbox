import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync, mkdirSync} from 'node:fs';
import {join,resolve,extname} from 'node:path';
import assert from 'node:assert/strict';
import {packageNames} from '../tools/packages.mjs';
import {repo,version} from '../tools/project.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const root=resolve(process.argv[2]),out=resolve(process.argv[3]);
mkdirSync(out,{recursive:true});
const prefix='/YSM-Toolbox/';
const server=createServer((req,res)=>{
    const path=req.url.slice(prefix.length);
    if(!req.url.startsWith(prefix)||path.includes('..')||!/^[\w./-]*$/.test(path))return res.writeHead(404).end();
    const file=join(root,path,path.endsWith('/')||!path?'index.html':'');
    try{
        const bytes=readFileSync(file);
        const mime={'.css':'text/css','.html':'text/html','.js':'text/javascript','.svg':'image/svg+xml'}[extname(file)];
        res.writeHead(200,{'Content-Type':(mime||'text/plain')+'; charset=utf-8'}).end(bytes);
    }catch{res.writeHead(404).end()}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try{
    browser=await chromium.launch({channel:'msedge',headless:true});
    const page=await browser.newPage();
    const issues=[];
    page.on('pageerror',e=>issues.push(e.message));
    page.on('response',r=>{if(!r.ok())issues.push(r.url())});
    await page.goto('http://127.0.0.1:'+server.address().port+prefix);
    const html=await page.content();
    assert.doesNotMatch(html,/\{\{|Android-Lite|32bit-Compat|轻量版/);
    assert(html.includes('网页版 v'+version));
    assert.equal(await page.locator('#downloads a[href="https://asu.pugua.net/Asu/YSM-Tools/"]').count(),1);
    assert.equal(await page.locator('#downloads a[href="viewer/"]').count(),1);
    const downloads=await page.locator('a[href*="/releases/download/"]').evaluateAll(a=>[...new Set(a.map(t=>t.href))]);
    const tag=downloads[0]?.split('/download/')[1]?.split('/')[0];
    assert(tag==='v0.2.2' || tag==='v'+version);
    const names=packageNames(false).assets.map(name=>name.replace('YSMToolbox-v'+version+'-','YSMToolbox-'+tag+'-'));
    assert.deepEqual(downloads.sort(),names.map(n=>'https://github.com/'+repo+'/releases/download/'+tag+'/'+n).sort());
    for(const width of [1440,960,768,390,320]){
        await page.setViewportSize({width,height:900});
        await page.emulateMedia({colorScheme:width===960?'dark':'light'});
        assert(await page.evaluate(()=>document.body.scrollWidth<=innerWidth));
        if(width<=430){
            assert(await page.locator('.hero .label').filter({hasText:'网页版 v'+version}).isVisible());
            assert.equal(await page.locator('.hero .blueprint').evaluate(el=>getComputedStyle(el).display),
                'none',width+'px 的装饰图会遮挡版本号');
        }
        await page.screenshot({path:join(out,'site-'+width+'.png'),fullPage:true});
    }
    await page.getByRole('link',{name:/打开网页版/}).click();
    await page.getByRole('button',{name:'打开模型',exact:true}).waitFor({timeout:6000});
    assert.equal(await page.getByText('文件仅在本机处理').count(),0);
    await page.getByRole('link',{name:'查看桌面版'}).click();
    await page.getByRole('heading',{name:'YSM 工具箱'}).waitFor({timeout:6000});
    assert.deepEqual(issues,[]);
    console.log('Landing page and return links OK');
} finally {await browser?.close();server.close()}
