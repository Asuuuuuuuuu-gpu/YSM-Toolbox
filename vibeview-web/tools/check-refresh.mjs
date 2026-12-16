// Local integration check. All files belong to temporary test directories or a
// throwaway browser storage partition. No user models or real file pickers.
import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {mkdirSync,mkdtempSync,renameSync,statSync,utimesSync,writeFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {join,resolve} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {pixel,withPreview} from './preview.mjs';
import {png} from '../src/packed/images.ts';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const out=resolve(process.argv[2]??'.build-tools/browser/refresh');
mkdirSync(out,{recursive:true});
const folder=mkdtempSync(join(out,'测试目录-'));
const json=value=>strToU8(JSON.stringify(value));
const manifest=name=>json({spec:2,metadata:{name},files:{player:{
    model:{main:'模型.json',arm:'模型.json'},texture:['默认.png','备用.png'],animation:{main:'动作.json'}
}}});
const fixture=name=>({
    'ysm.json':manifest(name),'默认.png':png(16,16,new Uint8Array(16*16*4).fill(255)),'备用.png':pixel,
    '模型.json':json({format_version:'1.12.0','minecraft:geometry':[{description:{identifier:'geometry.fixture',
        texture_width:16,texture_height:16},bones:[{name:'root',pivot:[0,0,0],cubes:[
            {origin:[-1,0,-1],size:[2,6,3],uv:[0,0]}]}]}]}),
    '动作.json':json({animations:Object.fromEntries(['idle','climbing','climb','fly','swim','walk'].map(key=>
        [key,{loop:true,animation_length:2}]))})
});
const zip=(...names)=>zipSync(Object.fromEntries(names.flatMap((name,index)=>
    Object.entries(fixture(name)).map(([key,value])=>['第'+index+'组/'+key,value]))));
function put(dir,name){
    const path=join(folder,dir);
    mkdirSync(path,{recursive:true});
    for(const [file,bytes] of Object.entries(fixture(name)))writeFileSync(join(path,file),bytes);
    return join(path,'ysm.json');
}
const first=put('模型1','初版');
for(let i=2;i<=5;i++)put('模型'+i,'角色'+i);
const session=randomBytes(32).toString('hex');
process.env.YSM_TOOLBOX_SESSION=session;
const errors=[];
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    try{
        const create=async()=>{
            const page=await browser.newPage({viewport:{width:1280,height:800},reducedMotion:'reduce'});
            page.setDefaultTimeout(10000);
            page.on('pageerror',error=>errors.push(error.message));
            const button=name=>page.getByRole('button',{name,exact:true});
            const title=name=>page.locator('.resources h2').filter({hasText:name}).waitFor();
            return {page,button,title};
        };
        // Exercise the real Java scope checks. Only the native picker is substituted.
        {
            const {page,button,title}=await create();
            const scans=[];
            const file=join(folder,'原文件.zip');
            let singleGrant;
            page.on('request',req=>{
                if(req.url().endsWith('/api/desktop/scan'))scans.push(decodeURIComponent(req.headers()['x-ysm-path']??''));
            });
            const locations=[];
            await page.exposeFunction('testHost',async({type,data})=>{
                if(type==='settings.get')return {pageSize:4};
                if(type==='settings.set')return {};
                if(type==='reveal.model'){
                    const response=await fetch(url+'/api/desktop/locate',{method:'POST',
                        headers:{'Content-Type':'application/json','X-YSM-Session':session},body:JSON.stringify(data)});
                    assert(response.ok);
                    locations.push((await response.json()).path);
                    return null;
                }
                assert(['choose.folder','choose.model'].includes(type));
                const response=await fetch(url+'/api/desktop/register',{method:'POST',
                    headers:{'Content-Type':'application/json','X-YSM-Session':session},
                    body:JSON.stringify({type,paths:[type==='choose.folder'?folder:file]})});
                assert(response.ok);
                const grants=await response.json();
                if(type==='choose.model')singleGrant=grants[0].id;
                return grants;
            });
            await page.addInitScript(()=>{
                const handlers=[];
                window.chrome??={};
                window.chrome.webview={addEventListener:(_,fn)=>handlers.push(fn),postMessage:msg=>
                    window.testHost(msg).then(data=>handlers.forEach(fn=>fn({data:{id:msg.id,ok:true,data}})))};
            });
            await page.goto(url);
            await button('选择文件夹').click();
            const card=name=>page.locator('.model-card').filter({hasText:name});
            const list=page.getByRole('tab',{name:/总览/});
            const option=page.getByRole('menuitem',{name:'打开模型所在文件夹'});
            await card('初版').click({button:'right'});
            await option.waitFor();
            await page.keyboard.press('Escape');
            await option.waitFor({state:'hidden'});
            await card('初版').press('Shift+F10');
            await option.click();
            await page.waitForFunction(()=>document.querySelectorAll('[role=menuitem]').length===0);
            await card('初版').click();
            await title('初版');
            await button('打开模型所在文件夹').click();
            const vanilla=page.getByRole('checkbox',{name:'启用原版光照'});
            assert(!await vanilla.isChecked());
            // The static viewport no longer redraws continuously and WebGL
            // may discard its drawing buffer. Read the displayed pixels.
            const checkLight=async lit=>{
                const stage=page.locator('.canvas canvas');
                await stage.waitFor();
                const pixel=await page.evaluate(async image=>{
                    const bmp=await createImageBitmap(await (await fetch('data:image/png;base64,'+image)).blob());
                    const ctx=new OffscreenCanvas(1,1).getContext('2d');
                    ctx.drawImage(bmp,bmp.width>>1,bmp.height>>1,1,1,0,0,1,1);
                    return [...ctx.getImageData(0,0,1,1).data];
                },(await stage.screenshot({animations:'disabled'})).toString('base64'));
                assert(pixel[3]===255 && (lit?pixel[0]>100&&pixel[0]<242:pixel[0]>250),'原版光照 '+lit+' 取色异常 '+pixel);
            };
            await checkLight(false);
            await vanilla.check();
            await checkLight(true);
            await page.screenshot({path:join(out,'lighting.png')});
            await vanilla.uncheck();
            await checkLight(false);
            assert.deepEqual(locations,[join(folder,'模型1'),join(folder,'模型1')]);
            console.log('右键菜单、快捷键、侧栏定位与原版光照前后像素检查通过');
            const skin=page.getByRole('combobox',{name:'皮肤'});
            await skin.selectOption('备用');
            await page.getByRole('radio',{name:'游戏模式'}).check();
            await page.keyboard.press('c');
            const scenario=page.getByLabel('模拟场景');
            assert.equal(await scenario.inputValue(),'climbing');
            const canvas=page.locator('.canvas canvas');
            await canvas.waitFor();
            const original=await canvas.elementHandle();
            const frame=await canvas.boundingBox();
            const cx=frame.x+frame.width/2,cy=frame.y+frame.height/2;
            await page.mouse.move(cx,cy);
            await page.mouse.down({button:'right'});
            await page.mouse.move(cx+100,cy+24,{steps:12});
            await page.mouse.up({button:'right'});
            // Measure only the black fixture. Background decoration and a
            // fraction of a pixel of orbit damping should not fail the test.
            const view=async()=>page.evaluate(async image=>{
                const bmp=await createImageBitmap(await (await fetch('data:image/png;base64,'+image)).blob());
                const {width:w,height:h}=bmp,ctx=new OffscreenCanvas(w,h).getContext('2d');
                ctx.drawImage(bmp,0,0);
                const data=ctx.getImageData(0,0,w,h).data;
                let left=w,top=h,right=0,bottom=0;
                for(let y=0;y<h;y++)for(let x=0;x<w;x++){
                    if(data[(y*w+x)*4]>10)continue;
                    left=Math.min(x,left);right=Math.max(x,right);
                    top=Math.min(y,top);bottom=Math.max(y,bottom);
                }
                return [left,top,right,bottom];
            },(await canvas.screenshot({animations:'disabled'})).toString('base64'));
            await page.waitForTimeout(1400);
            const rotated=await view();
            writeFileSync(first,manifest('第二版'));
            await page.keyboard.press('F5');
            await title('第二版');
            assert.equal(await scenario.inputValue(),'climbing');
            assert.equal(await skin.inputValue(),'备用');
            assert(await original.evaluate(el=>el===document.querySelector('.canvas canvas')));
            const refreshed=await view();
            assert(rotated[0]<rotated[2] && rotated.every((n,i)=>Math.abs(n-refreshed[i])<4),
                '刷新后应保留旋转视角 '+rotated+' -> '+refreshed);
            assert.deepEqual(scans,['','模型1']);
            writeFileSync(first,'{');
            await button('刷新模型').click();
            await page.getByRole('alert').filter({hasText:'刷新失败'}).waitFor();
            await title('第二版');
            assert.equal(await scenario.inputValue(),'climbing');
            writeFileSync(first,manifest('修复版'));
            await button('刷新模型').click();
            await title('修复版');
            assert.equal(await page.getByRole('alert').count(),0);
            await page.screenshot({path:join(out,'after-refresh.png')});
            await list.click();
            await card('初版').waitFor();
            const search=page.getByLabel('筛选模型');
            await search.fill('模型');
            await button('下一页').click();
            await card('角色5').waitFor();
            const fifth=join(folder,'模型5','ysm.json');
            const stamp=statSync(fifth);
            writeFileSync(fifth,manifest('改动5'));
            utimesSync(fifth,stamp.atime,stamp.mtime);
            put('模型6','角色6');
            await button('刷新列表').click();
            await card('改动5').waitFor();
            await card('角色6').waitFor();
            assert.equal(await search.inputValue(),'模型');
            assert.equal(await page.locator('.pager [aria-current=page]').innerText(),'2');
            renameSync(join(folder,'模型6','ysm.json'),join(folder,'模型6','隐藏.json'));
            await page.keyboard.press('F5');
            await page.getByText(/共 5 个模型 · 第 2/).waitFor();
            assert.equal(await card('角色6').count(),0);
            assert.deepEqual(scans,['','模型1','模型1','模型1','','']);
            await page.getByRole('tab',{name:'修复版'}).click();
            await button('关闭 '+await page.locator('.library-head h1 span').textContent()).click();
            writeFileSync(first,manifest('独立刷新'));
            await page.keyboard.press('F5');
            await title('独立刷新');
            assert.equal(scans.at(-1),'模型1');
            writeFileSync(file,zip('压缩包'));
            await button('选择模型').click();
            await title('压缩包');
            writeFileSync(file,zip('已保存'));
            await button('刷新模型').click();
            await title('已保存');
            // Simulate a lost grant explicitly. On some file systems replacing
            // the file at the same path can preserve its creation timestamp.
            const released=await page.evaluate(async id=>(await fetch('/api/desktop/release',{
                method:'POST',headers:{'X-YSM-Grant':id}
            })).status,singleGrant);
            assert.equal(released,204);
            writeFileSync(file,zip('替换后'));
            await page.keyboard.press('F5');
            await page.getByRole('alert').filter({hasText:'重新选择'}).waitFor();
            await title('已保存');
            await button('选择模型').click();
            await title('替换后');
            assert.equal(await page.getByRole('tab').count(),3);
            await page.close();
            console.log('桌面授权范围、单页刷新、失败回退、分页筛选、增删、关闭父标签与替换文件重新授权通过');
        }
        // Exercise real handles from browser-private storage, with a nested ZIP.
        {
            const {page,button,title}=await create();
            await page.goto(url);
            const write=async bytes=>page.evaluate(async data=>{
                const root=await navigator.storage.getDirectory();
                const dir=await root.getDirectoryHandle('临时目录',{create:true});
                const f=await dir.getFileHandle('合集.zip',{create:true});
                const writer=await f.createWritable();
                await writer.write(new Uint8Array(data));
                await writer.close();
                window.showDirectoryPicker=async()=>dir;
                window.showOpenFilePicker=async options=>{
                    if(options.startIn){window.startIn=options.startIn.name;return []}
                    return [f];
                };
            },[...bytes]);
            await write(zip('初稿','草稿'));
            await button('选择文件夹').click();
            const collection=page.getByRole('button',{name:'合集 · 合集',exact:true});
            await collection.locator('.pack-archive').waitFor();
            await collection.click();
            const openLibrary=page.locator('.library:visible');
            await openLibrary.locator('.model-card').filter({hasText:'初稿'}).waitFor();
            await write(zip('合并','备用','新增'));
            await button('刷新列表').click();
            await openLibrary.locator('.model-card').filter({hasText:'新增'}).waitFor();
            await openLibrary.locator('.model-card').filter({hasText:'合并'}).click();
            await title('合并');
            await button('打开模型所在文件夹').click();
            await page.waitForFunction(()=>window.startIn==='临时目录');
            await write(zip('缩减后'));
            await button('刷新模型').click();
            await title('缩减后');
            await button('选择模型').click();
            await page.getByRole('tab',{name:/缩减后/}).nth(1).waitFor();
            await write(zip('新版本'));
            await page.keyboard.press('F5');
            await title('新版本');
            await page.getByRole('tab',{name:'缩减后'}).click();
            await title('缩减后');
            // Hold an actual file read pending. Auto-repeat must not start
            // another scan, and closing the tab must discard the late result.
            await page.evaluate(()=>{
                const get=FileSystemFileHandle.prototype.getFile;
                window.readCount=0;
                FileSystemFileHandle.prototype.getFile=async function(){
                    window.readCount++;
                    await new Promise(resolve=>{window.finishRead=resolve});
                    return get.call(this);
                };
            });
            await page.keyboard.down('F5');
            await page.keyboard.down('F5');
            await page.keyboard.up('F5');
            await page.waitForFunction(()=>window.readCount>0);
            assert(await button('刷新模型').isDisabled());
            await button('关闭 缩减后').click();
            await page.getByRole('tab',{name:'新版本'}).click();
            await page.evaluate(()=>window.finishRead());
            await title('新版本');
            assert.equal(await page.evaluate(()=>window.readCount),1);
            assert.equal(await page.getByRole('tab',{name:'缩减后'}).count(),0);
            await page.close();
            console.log('网页目录句柄、单文件句柄、合集内刷新、成员减少和标签隔离通过');
        }
        {
            const {page,button,title}=await create();
            await page.goto(url);
            const file=(name,model)=>({name,mimeType:'application/zip',buffer:Buffer.from(zip(model))});
            await page.locator('input[accept]').setInputFiles(file('临时.zip','旧内容'));
            await title('旧内容');
            const pick=async()=>{
                const [chooser]=await Promise.all([page.waitForEvent('filechooser'),button('刷新模型').click()]);
                return chooser;
            };
            await (await pick()).setFiles([]);
            await button('刷新模型').and(page.locator(':enabled')).waitFor();
            await title('旧内容');
            await (await pick()).setFiles(file('另一个.zip','不要打开'));
            await page.getByRole('alert').filter({hasText:'请选择原来的文件'}).waitFor();
            await title('旧内容');
            await (await pick()).setFiles(file('临时.zip','新内容'));
            await title('新内容');
            assert.equal(await page.getByRole('tab').count(),2);
            assert.equal(await page.locator('body>input').count(),0);
            await page.close();
            console.log('一次性文件重选、取消、错误文件拦截与原位恢复通过');
        }
        assert.deepEqual(errors,[]);
    }finally{await browser.close()}
});
