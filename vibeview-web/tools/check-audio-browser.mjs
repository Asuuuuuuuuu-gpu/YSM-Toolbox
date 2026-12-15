// Optional real-browser integration. Resolve playwright-core from the local
// developer setup (NODE_PATH). The Edge process is hidden and muted.
import assert from 'node:assert/strict';
import {readdirSync} from 'node:fs';
import {join} from 'node:path';
import {createRequire} from 'node:module';
import {unzipSync} from 'fflate';
import {check,fixture} from './check-audio.mjs';
import {withPreview} from './preview.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const body=fixture(process.argv[2]);
const web=process.env.YSM_TEST_PACKAGE?join(process.env.YSM_TEST_PACKAGE,'web'):join(import.meta.dirname,'../dist');
const shared=readdirSync(join(web,'assets')).some(file=>file.startsWith('ysm-codec-'));
await withPreview(async(call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,
        args:['--mute-audio','--use-angle=swiftshader','--enable-unsafe-swiftshader']});
    try{
        const page=await browser.newPage({viewport:{width:1280,height:850}});
        page.setDefaultTimeout(10000);
        const errors=[];
        page.on('pageerror',e=>errors.push(String(e)));
        let requests=0,normalizations=0;
        page.on('request',r=>{
            if(r.url().startsWith(url+'/api/audio'))requests++;
            if(r.url().startsWith(url+'/api/normalize'))normalizations++;
        });
        await page.addInitScript(()=>{
            const original=window.Audio;
            window.voices=[];
            window.Audio=class extends original {
                constructor(url){
                    super(url);
                    this.started=false;
                    this.addEventListener('playing',()=>{this.started=true});
                    window.voices.push(this);
                }
            };
        });
        async function preview(format,data){
            await page.goto(url);
            requests=normalizations=0;
            const serviceReads=(!shared&&(format==='ysm-v3'||format==='mxc'))?1:0;
            if(format==='folder'){
                // Emulate the chosen directory using only the test fixture
                // in memory. Exercise the actual folder -> gallery -> detail UI.
                const entries=Object.entries(unzipSync(data)).map(([path,bytes])=>[path,Buffer.from(bytes).toString('base64')]);
                await page.locator('input[webkitdirectory]').evaluate((input,entries)=>{
                    const transfer=new DataTransfer();
                    for(const [path,encoded] of entries){
                        const file=new File([Uint8Array.from(atob(encoded),c=>c.charCodeAt(0))],path.split('/').pop());
                        Object.defineProperty(file,'webkitRelativePath',{value:path});
                        transfer.items.add(file);
                    }
                    input.files=transfer.files;
                    input.dispatchEvent(new Event('change',{bubbles:true}));
                },entries);
                await page.locator('.model-card canvas').waitFor();
                assert.equal(await page.evaluate(()=>window.voices.length),0);
                assert.equal(requests,0);
                await page.locator('.model-card').click();
            }else{
                const name='test.'+(format.startsWith('ysm')?'ysm':format);
                await page.locator('input[accept]').setInputFiles({name,mimeType:'application/octet-stream',buffer:Buffer.from(data)});
            }
            const sound=page.getByRole('checkbox',{name:/预览模型音效/});
            await sound.waitFor();
            assert.equal(requests,0);
            assert.equal(await sound.isChecked(),false);
            await page.getByLabel('动画点播').selectOption('main/idle');
            await sound.check();
            await page.getByText('正在载入音效…').waitFor({state:'hidden'});
            assert.equal(normalizations,serviceReads,format);
            assert.equal(requests,serviceReads,format);
            assert.equal(await page.evaluate(()=>window.voices.length),0);
            await page.getByRole('button',{name:'播放',exact:true}).click();
            await page.waitForFunction(()=>window.voices.filter(v=>v.started).length===3);
            await page.getByRole('button',{name:'暂停',exact:true}).click();
            await page.waitForFunction(()=>window.voices.every(v=>v.paused));
            await page.getByLabel('时间轴').fill('1.5');
            await page.waitForFunction(()=>window.voices.every(v=>!v.getAttribute('src')));
            await page.getByRole('radio',{name:'游戏模式'}).check();
            await page.waitForFunction(()=>window.voices.filter(v=>v.started).length>=6);
            await page.locator('#tab-0').click();
            await page.waitForFunction(()=>window.voices.every(v=>v.paused && !v.getAttribute('src')));
            assert.deepEqual(errors,[]);
            assert.equal(normalizations,serviceReads,format);
            assert.equal(requests,serviceReads,format);
            console.log('Edge',format,'decoded, played, paused, sought, entered state, released on tab switch');
        }
        await preview('folder',body);
        await preview('zip',body);
        await check(call,body,preview);
        if(shared){
            // Compile from source with the portable codec, then check both the
            // desktop reader and playback in the browser without an audio API.
            const {compilePacked}=await import('../src/packed/produce.ts');
            const files=new Map(Object.entries(unzipSync(body)).map(([path,data])=>
                [path.slice('model/'.length),new File([data],path.split('/').at(-1))]));
            await check(call,body,preview,async format=>{
                const result=await compilePacked({action:'compile',files,format});
                assert(!('review' in result),'unexpected compatibility warning for audio fixture');
                return result.file;
            });
        }
    }finally{await browser.close()}
});
