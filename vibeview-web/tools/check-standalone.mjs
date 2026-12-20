// Exercise a project subpath without a Java server. No request may carry model data.
import {createRequire} from 'node:module';
import {createServer} from 'node:http';
import {readFileSync,mkdirSync,mkdtempSync,writeFileSync,readdirSync} from 'node:fs';
import {resolve,join,extname} from 'node:path';
import assert from 'node:assert/strict';
import {unzipSync,zipSync} from 'fflate';
import {readLegacyArchive} from '../src/legacyArchive.ts';
import {writeLegacyArchive} from '../src/legacyWriter.ts';
import {unpack} from '../src/unpack.ts';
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
    const origin=touch?'https://appassets.androidplatform.net':'http://127.0.0.1:'+server.address().port;
    const treeId='1'.repeat(32),tree=new Map(),treeRequests=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',e=>{if(e.type()==='error')errors.push(e.text().slice(0,190))});
    await page.context().route('**/*',async route=>{
        const req=route.request();
        if(req.method()==='GET'&&!req.postDataBuffer()&&req.url().startsWith(origin+prefix)){
            if(!touch)return route.continue();
            // Intercept all Android requests locally, including worker scripts.
            const asset=req.url().slice((origin+prefix).length)||'index.html';
            if(/^(index\.html|assets\/[\w-]+\.(js|css|svg))$/.test(asset))return route.fulfill({path:join(root,asset)});
        }
        if(touch && req.method()==='GET' && req.headers()['x-ysm-grant']===treeId){
            const path=decodeURIComponent(req.headers()['x-ysm-path']??'');
            if(req.url()===origin+'/_device/scan'){
                treeRequests.push(['scan',path]);
                const lines=Array.from(tree,([key,data])=>!path || key.startsWith(path+'/') || key===path?
                    JSON.stringify([key,data.length,91]):'');
                return route.fulfill({body:lines.join('\n')});
            }
            if(req.url()===origin+'/_device/read' && tree.has(path)){
                const bytes=tree.get(path);
                if(req.headers()['x-ysm-stamp']===bytes.length+'-91'){
                    treeRequests.push(['read',path]);
                    return route.fulfill({body:bytes});
                }
            }
        }
        errors.push(req.method()+' '+req.url().slice(0,140));
        await route.abort();
    });
    await page.goto(origin+prefix);
    const entry=page.getByRole('button',{name:'打开模型',exact:true});
    await entry.waitFor();
    // Exercise the real APK bundle and port protocol, with a simulated system
    // document picker in Edge. The first selection is always cancelled.
    if(touch)await page.evaluate(()=>{
        const {port1,port2}=new MessageChannel();
        let nextCancel=true,remaining=0;
        window.blocks=[];
        port1.onmessage=({data})=>{
            const [id,command,payload,name]=data.split(':');
            const ack=state=>port1.postMessage(id+':'+state);
            if(command==='create'){
                if(nextCancel){nextCancel=false;return ack('cancel')}
                if(!/\.(ysm|mxc|zip|gif|png)$/.test(name))return ack('error');
                if(window.cancelPicker){window.cancelPicker=false;return ack('cancel')}
                window.blocks=[];
                remaining=Number(payload);
                return ack('ready');
            }
            if(command==='write'){
                const length=atob(payload).length;
                if(length!==Math.min(remaining,96*1024))return ack('error');
                window.blocks.push(payload);
                remaining-=length;
                if(window.holdWrite){window.holdWrite=false;return}
                ack(remaining?'next':'done');
            }
        };
        window.postMessage('ysm-save-v1',location.origin,[port2]);
    });
    async function saveExport(button){
        if(touch){
            await button.click();
            await page.locator('.export-dialog [role=status]').filter({hasText:'已保存'}).waitFor();
            return Buffer.from(await page.evaluate(()=>window.blocks.join('')),'base64');
        }
        const [download]=await Promise.all([page.waitForEvent('download'),button.click()]);
        return readFileSync(await download.path());
    }
    const edition=touch?'安卓版':'网页版';
    assert((await page.locator('.start-version').innerText()).startsWith(edition+' · v'));
    const input=page.locator('input[accept]');
    assert(await input.evaluate(el=>el.multiple));
    const accept=(await input.getAttribute('accept')).split(',').map(s=>s.trim().toLowerCase());
    for(const suffix of ['.ysm','.mxc','.zip','.7z'])assert(accept.includes(suffix),'missing '+suffix+' in file chooser');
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
    // Legacy roots have no ysm.json. Exercise the same UI for the source
    // and both read-only containers without any local model service.
    const geometry={'minecraft:geometry':[{bones:[{name:'root',cubes:[{origin:[0,0,0],size:[4,4,4],uv:[0,0]}]}]}]};
    const old=zipSync(Object.fromEntries(Object.entries({
        'main.json':geometry,'arm.json':geometry,'info.json':{name:'旧版测试'},
        'main.animation.json':{animations:{idle:{loop:true,animation_length:1}}}
    }).map(([name,value])=>[name,Buffer.from(JSON.stringify(value))])));
    const {files}=await unpack(new File([old],'old.zip'));
    for(const version of [0,1,2]){
        const buffer=version?Buffer.from(await (await writeLegacyArchive({files,version})).arrayBuffer()):Buffer.from(old);
        await load({name:version?'old.ysm':'old.zip',mimeType:'application/octet-stream',buffer});
        await page.locator('.canvas canvas').waitFor({timeout:10000});
        assert.match(await page.locator('.actions-block .stats').first().textContent(),/^1 个动作/);
        assert.equal(await page.locator('.export-open').isDisabled(),!!version);
        await page.locator('.tabs .tab-close').click();
        await entry.waitFor();
    }
    console.log(kind,'pre-manifest ZIP and read-only YSM v1/v2 OK');
    if(!touch){
        const dropPath=join(mkdtempSync(join(resolve(output),'拖放测试-')),'含注释.zip');
        writeFileSync(dropPath,zipSync({
            '示例/ysm.json':Buffer.from('{"files":{ // model\n"player":{"model":"模型.json"}}}'),
            '示例/模型.json':Buffer.from(JSON.stringify(geometry))
        }));
        const drag=await page.context().newCDPSession(page);
        try{
            const data={items:[],files:[dropPath],dragOperationsMask:1};
            for(const type of ['dragEnter','dragOver','drop'])
                await drag.send('Input.dispatchDragEvent',{type,x:200,y:200,data});
            await page.locator('.canvas canvas').waitFor({timeout:10000});
            assert.equal(await page.locator('.resources h2').textContent(),'示例');
            await page.locator('.tabs .tab-close').click();
            await entry.waitFor();
        }finally{await drag.detach()}
        console.log(kind,'dropped ZIP with comments and Chinese filenames OK');
        const dir=mkdtempSync(join(resolve(output),'目录测试-'));
        const save=(name,data)=>writeFileSync(join(dir,name),JSON.stringify(data));
        save('ysm.json',{metadata:{name:'本地模型'},files:{player:{model:'m.json',animation:'a.json'}}});
        save('m.json',{'minecraft:geometry':[{bones:[{name:'root',cubes:[{origin:[-2,0,-2],size:[4,6,4],uv:[0,0]}]}]}]});
        save('a.json',{animations:{idle:{loop:true,animation_length:1,bones:{root:{rotation:[0,0,0]}}}}});
        await page.locator('input[webkitdirectory]').setInputFiles(dir);
        await page.locator('.model-card').waitFor({timeout:7000});
        await page.locator('.card-pending').waitFor({state:'detached'});
        assert.equal(await page.locator('.card-error').count(),0);
        await page.locator('.choose-batch').click();
        await page.getByRole('button',{name:'选择本页'}).click();
        await page.locator('.batch-tools .accent').click();
        await page.locator('.batch-dialog select').selectOption('ysm-v2');
        await page.locator('.batch-dialog .accent').click();
        await page.getByRole('button',{name:'仅批量封装源文件'}).click();
        const batch=unzipSync(await saveExport(page.locator('.pack-download')));
        assert.equal(Object.keys(batch).length,1);
        const [name]=Object.keys(batch);
        assert(name.endsWith('.ysm'));
        const packed=await readLegacyArchive(new File([batch[name]],name));
        assert.equal(packed.version,2);
        assert.deepEqual([...packed.files.keys()].sort(),['a.json','m.json','ysm.json']);
        await page.locator('.batch-dialog').getByRole('button',{name:'关闭',exact:true}).click();
        await page.locator('.choose-batch').click();
        await page.locator('.model-card').click();
        await page.locator('.canvas canvas').waitFor({timeout:7000});
        await page.locator('.tabs .tab-close').last().click();
        await page.locator('.tabs .tab-close').click();
        console.log(kind,'local folder, gallery and detail OK');
    } else {
        const update=name=>tree.set('角色 + 1/ysm.json',Buffer.from(JSON.stringify({
            metadata:{name},files:{player:{model:'m.json'}}
        })));
        update('目录角色');
        tree.set('角色 + 1/m.json',Buffer.from(JSON.stringify(geometry)));
        tree.set('组别/未打开.zip',old);
        await page.evaluate(id=>{
            const channel=new MessageChannel();
            window.folderMessages=[];
            channel.port1.onmessage=({data})=>{
                window.folderMessages.push(data);
                if(data==='choose')channel.port1.postMessage(JSON.stringify(window.folderMessages.length===1?
                    {cancel:true}:{id,name:'作品集'}));
            };
            window.postMessage('ysm-folder-v1',location.origin,[channel.port2]);
        },treeId);
        const pick=page.getByRole('button',{name:'选择文件夹',exact:true});
        await pick.click();
        await page.waitForFunction(()=>window.folderMessages.length===1);
        await entry.waitFor();
        assert.equal(treeRequests.length,0);
        await pick.click();
        const card=page.locator('.model-card').filter({hasText:'目录角色'});
        await card.waitFor({timeout:10000});
        await page.locator('.pack-default').waitFor();
        assert.deepEqual(treeRequests[0],['scan','']);
        assert(!treeRequests.some(([,path])=>path.includes('未打开')),'未打开的文件夹应保留惰性读取');
        await page.getByRole('button',{name:'刷新列表'}).click();
        await page.getByRole('button',{name:'刷新列表'}).filter({hasText:'已刷新'}).waitFor();
        await card.click();
        await page.locator('.resources h2').filter({hasText:'目录角色'}).waitFor();
        await page.locator('.tabs .tab-close').first().click();
        update('刷新后的角色');
        await page.getByRole('button',{name:'刷新模型'}).click();
        await page.locator('.resources h2').filter({hasText:'刷新后的角色'}).waitFor();
        assert.deepEqual(treeRequests.filter(([type])=>type==='scan').map(([,path])=>path),['','','角色 + 1']);
        await page.locator('.tabs .tab-close').click();
        await page.waitForFunction(id=>window.folderMessages.includes('release:'+id),treeId);
        assert.deepEqual(await page.evaluate(()=>window.folderMessages),['choose','choose','release:'+treeId]);
        await entry.waitFor();
        console.log(kind,'folder cancel, lazy read, scoped refresh after parent closed and grant release OK');
    }
    async function confirmJolt(){
        const panel=page.locator('.jolt-panel');
        await panel.locator('.jolt-angle,[role=alert]').first().waitFor({state:'attached',timeout:15000});
        assert.match(await panel.textContent(),/46 根动态骨骼.*83 个刚体.*46 个关节/);
        assert.equal(page.workers().filter(w=>w.url().includes('physicsWorker-')).length,1);
    }
    async function openGame(file,label){
        await load(file);
        await page.locator('.canvas canvas').waitFor({timeout:30000});
        assert.equal(await page.locator('.export-open').isDisabled(),label!=='zip');
        await page.getByRole('radio',{name:'游戏模式'}).check();
        await page.locator('.stage[data-mode=game] canvas').waitFor();
        if(label.startsWith('v3'))assert.equal(await page.locator('.jolt-panel').count(),0);
        else if(portable && (homewool || label!=='zip'))await confirmJolt();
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
        assert.equal(await page.locator('.stage [role=alert]').count(),0);
        assert.equal(await page.locator('.export-open').isDisabled(),label!=='zip');
        await page.screenshot({path:join(output,kind+(label==='zip'?'':'-'+label)+'-game.png')});
        assert.deepEqual(errors,[]);
    }
    if(fixtures){
        for(const version of ['v1','v2','v3','mxc']){
            await openGame(resolve(fixtures,version==='mxc'?'homewool.mxc':'homewool-'+version+'.ysm'),version);
            await page.locator('.tabs .tab-close').click();
            await entry.waitFor();
            assert.equal(await page.locator('.canvas canvas,.tabs .tab-close').count(),0);
            console.log(kind,'YSM',version,'read-only local rendering and game mode OK');
        }
    }
    await openGame(resolve(sample),'zip');
    // Switching modes replaces the world asynchronously. Do not accept the
    // game's last angle readout as evidence that drag mode has finished loading.
    const gameAngle=portable && homewool?await page.locator('.jolt-angle').elementHandle():null;
    await page.getByRole('radio',{name:'物理模式'}).check();
    if(gameAngle){
        await page.waitForFunction(node=>!node.isConnected,gameAngle,{timeout:15000});
        await gameAngle.dispose();
        await confirmJolt();
    }
    else if(!portable)assert.equal(await page.locator('.jolt-panel').count(),0);
    await page.getByRole('radio',{name:'阅览模式'}).check();
    await page.waitForFunction(()=>!document.querySelector('.jolt-panel'));
    await page.waitForTimeout(250);
    assert.equal(page.workers().filter(w=>w.url().includes('physicsWorker-')).length,0);
    await page.locator('.export-open').click();
    const dialog=page.locator('.export-dialog');
    const submit=dialog.locator('button[type=submit]');
    assert.deepEqual(await dialog.locator('option').evaluateAll(opts=>opts.map(o=>o.value)),['mxc','ysm-v3','ysm-v2','ysm-v1']);
    const original=await unpack(new File([readFileSync(sample)],'sample.zip'));
    // The gallery deliberately isolates nested containers from a model's
    // source list, including the sample's separate animations backup ZIP.
    if(homewool)original.files.delete('animations/animation.zip');
    for(const version of [2,1]){
        await dialog.locator('select').selectOption('ysm-v'+version);
        const wrap=dialog.getByRole('button',{name:'仅封装源文件 .ysm'});
        const first=await wrap.count()?wrap:submit;
        if(touch && version===2){
            await first.click();
            await dialog.getByText('已取消保存').waitFor();
            assert.match(await submit.textContent(),/再次保存/);
        }
        const bytes=await saveExport(touch&&version===2?submit:first);
        const out=await readLegacyArchive(new File([bytes],'saved.ysm'));
        assert.equal(out.version,version);
        if(homewool){
            assert.equal(out.files.size,original.files.size);
            for(const [name,file] of original.files){
                assert(out.files.has(name),name);
                assert.deepEqual(await out.files.get(name).arrayBuffer(),await file.arrayBuffer(),name);
            }
        }
        assert.equal(page.workers().filter(w=>w.url().includes('unpackWorker-')).length,0);
        console.log(kind,'saved and reopened YSM v'+version,out.files.size,'files',bytes.length,'bytes');
    }
    const saved=[];
    if(homewool)for(const format of ['ysm-v3','mxc']){
        await dialog.locator('select').selectOption(format);
        const v3=format==='ysm-v3';
        if(v3)await dialog.getByRole('region',{name:'导出兼容性'}).filter({hasText:'Jolt'}).waitFor();
        const bytes=await saveExport(v3?dialog.locator('.discard-export'):submit);
        assert(bytes.length>10000,format+' appears empty');
        const name=join(output,kind+(v3?'-v3.ysm':'.mxc'));
        writeFileSync(name,bytes);
        saved.push([name,v3?'v3-roundtrip':'mxc-roundtrip']);
        console.log(kind,'saved',format,bytes.length,'bytes');
    }
    await dialog.getByRole('button',{name:'关闭',exact:true}).click();
    if(homewool){
        const settings=page.getByRole('dialog',{name:'设置',exact:true});
        await page.getByRole('button',{name:'设置',exact:true}).click();
        await settings.getByRole('button',{name:'预览与性能',exact:true}).click();
        await settings.getByLabel('绘制帧率上限').selectOption('30');
        await settings.getByRole('button',{name:'键鼠操作',exact:true}).click();
        await settings.getByLabel('搜索绑定').fill('录制窗口');
        await settings.getByRole('button',{name:'改绑录制窗口内开始或停止'}).click();
        await page.keyboard.press('F8');
        await settings.getByRole('button',{name:'保存设置'}).click();
        await page.getByRole('button',{name:'录制选模动画',exact:true}).click();
        const take=page.locator('.card-recorder');
        await page.waitForFunction(()=>document.querySelector('.card-recorder canvas')?.height===450);
        const match=take.getByLabel('匹配动画时长');
        if(await match.isChecked())await match.uncheck();
        await take.getByRole('spinbutton').fill('0.75');
        await take.getByRole('button',{name:/开始录制/}).focus();
        await page.keyboard.press('F8');
        const save=take.getByRole('button',{name:'保存 GIF'});
        await save.waitFor({timeout:60000});
        assert.match(await take.locator('.take-settings .stats').innerText(),/^15 帧/);
        const gif=await saveExport(save);
        assert.equal(gif.subarray(0,6).toString(),'GIF89a');
        assert.equal(gif.at(-1),59);
        assert.deepEqual([gif.readUInt16LE(6),gif.readUInt16LE(8)],[260,450]);
        await take.getByAltText('录制成片').evaluate(img=>img.decode());
        writeFileSync(join(output,kind+'-card.gif'),gif);
        if(!touch)await take.getByRole('button',{name:'我已保存',exact:true}).click();
        await take.getByRole('button',{name:'关闭',exact:true}).click();
        const prefs=await page.evaluate(()=>JSON.parse(localStorage.getItem('ysm-toolbox')));
        assert.equal(prefs.bindings.record,'F8');
        assert.equal(prefs.preview.detailRate,30);
        assert.equal(page.workers().filter(w=>w.url().includes('gifWorker-')).length,0);
        console.log(kind,'saved settings and GIF',gif.length,'bytes');
        if(touch){
            await page.keyboard.press('F7');
            const shot=page.getByRole('dialog',{name:'高清截图'});
            const png=shot.getByRole('button',{name:'保存 PNG'});
            const cancel=shot.getByRole('button',{name:'取消'});
            await shot.getByLabel('输出尺寸').selectOption('custom');
            await shot.getByLabel('输出宽度').fill('400');await shot.getByLabel('输出高度').fill('400');
            await shot.getByRole('button',{name:'预览 PNG'}).click();
            await png.waitFor();
            await page.evaluate(()=>{window.cancelPicker=true});
            await png.click();await shot.getByText('已取消保存').waitFor();
            assert.equal(await shot.getByRole('alert').count(),0);
            await page.evaluate(()=>{window.holdWrite=true});
            await png.click();await page.waitForFunction(()=>!window.holdWrite);
            await cancel.click();
            await shot.getByRole('alert').filter({hasText:'可能留下不完整文件'}).waitFor();
            const retry=await saveExport(png);
            assert.equal(retry.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
            assert.deepEqual([retry.readUInt32BE(16),retry.readUInt32BE(20)],[400,400]);
            await cancel.click();
            console.log(kind,'PNG picker cancellation, interrupted write warning and retry passed');
        }
    }
    await page.locator('.tabs .tab-close').click();
    for(const [file,label] of saved){
        await openGame(file,label);
        await page.locator('.tabs .tab-close').click();
        await entry.waitFor();
        console.log(kind,label,'reopened with pixels and expected physics');
    }
    // A tiny synthetic 7Z containing ysm.json and a single-cube m.json.
    // This exercises the worker under the packaged app's offline CSP.
    const seven=Buffer.from('N3q8ryccAANIEwswAwEAAAAAAAAiAAAAAAAAAPVuO84APYiJppRkrp7VGgaSDpuQTDHbS/MI6c4Q8sWJlfQveVU3tE3zMSMA0lQ0y+f0Yl97P+SI5VLXd04E63sOOznHJc+izrF1zGzUTKECqybDcYrGMq0bM+SHd9VDk/jLXa8Lf1BmMK2ShQXi1rFg0fSR3dwmYrm/JZyDLdZfC63nRLOcXO6WX9XxUC2p/dcigAAAgTMHrg/VL/yI1mwpH0grQTJoxsBM00cWPci9FU+6HZJCJpzkB/KQR3nbw9q0DwLA9IM/IF3GZFZg45/MBvbu07So7lUzQ5bZTqzZM2VPnkQD4pUVvvYHJdEM7n5IzqT9yQwIL92/vBMJTPCBn/9jZgAAFwaAjwEJdAAHCwEAASMDAQEFXQAAgAAMgJwKASRd1ZEAAA==','base64');
    const pack=zipSync({
        'ysm-pack.json':Buffer.from('{"name":"Pack","lang":{"zh_cn":{"name":"测试包"}}}'),
        '普通文件夹/旧版.zip':old,'七号.7z':seven
    });
    const openPack=async bytes=>{
        await load({name:'合集.zip',mimeType:'application/zip',buffer:Buffer.from(bytes)});
        await page.getByRole('tab',{name:'总览 · 测试包'}).waitFor();
        const gallery=page.locator('.library:visible');
        await gallery.locator('.pack-default').waitFor();
        await gallery.locator('.model-card').filter({hasText:'SEVEN'}).locator('canvas').waitFor({timeout:12000});
        return gallery;
    };
    const gallery=await openPack(pack);
    await gallery.getByRole('button',{name:'制作模型包'}).click();
    const bytes=await saveExport(page.locator('.pack-dialog .accent'));
    const result=unzipSync(bytes);
    assert.deepEqual(Buffer.from(result['七号.7z']),seven);
    assert.deepEqual(result['普通文件夹/旧版.zip'],old);
    await page.locator('.pack-dialog').getByRole('button',{name:'关闭',exact:true}).click();
    await page.locator('.tabs .tab-close').click();
    await openPack(bytes);
    await gallery.locator('.model-card').filter({hasText:'普通文件夹'}).click();
    await gallery.locator('.model-card canvas').waitFor();
    await gallery.getByRole('button',{name:'返回上一级'}).click();
    await gallery.locator('.pack-default').waitFor();
    console.log(kind,'localized pack, folder, 7Z, ZIP, save and reopen OK');
    assert.deepEqual(errors,[]);
    console.log(kind,'source ZIP, local-only, malformed input, viewer, game and drag modes OK');
}finally{
    if(errors.length)console.error(errors);
    await browser?.close();
    server.close();
}
