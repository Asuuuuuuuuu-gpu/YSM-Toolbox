// Run against a disposable copy. The user's web/portraits is never queried or written.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {cpSync,mkdirSync,mkdtempSync,renameSync,writeFileSync} from 'node:fs';
import {join,resolve,basename} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {pixel,withPreview} from './preview.mjs';
import {version as buildVersion} from '../../tools/project.mjs';
const {chromium}=createRequire(import.meta.url)('playwright-core');
const out=resolve(process.argv[2]||'.build-tools/browser/check-start');
const release=process.env.YSM_TEST_PACKAGE;
const source=resolve(release?join(release,'web'):'vibeview-web/dist');
mkdirSync(out,{recursive:true});
const web=mkdtempSync(join(out,'首页测试-')),art=join(web,'portraits');
cpSync(source,web,{recursive:true,filter:path=>basename(path)!=='portraits'});
mkdirSync(art);
const first='02 中文 + # %.PNG',second='10 测试.png',bad='03 空文件.png';
await withPreview(async(_call,url)=>{
    const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
    try{
        const page=await browser.newPage({viewport:{width:1440,height:900},reducedMotion:'no-preference'});
        page.setDefaultTimeout(9000);
        const errors=[];
        page.on('pageerror',e=>errors.push(e.message));
        page.on('response',r=>{if(r.status()>=400)errors.push(r.status()+' '+r.url())});
        const control=name=>page.getByRole('button',{name,exact:true});
        const refresh=async()=>{
            await control('首页立绘').click();
            await control('重新读取立绘').click();
        };
        // Exercise browsers without the File System Access pickers.
        await page.addInitScript(()=>{window.showOpenFilePicker=window.showDirectoryPicker=undefined});
        await page.goto(url);
        const empty=page.locator('.art-stage[data-ready=true][data-art=false]');
        await empty.waitFor({state:'attached'});
        const start=page.locator('.start');
        const vertices=()=>page.locator('.mast-mask polygon').evaluateAll(nodes=>nodes.map(n=>n.getAttribute('points')));
        const firstFrame=await vertices();
        assert(firstFrame.filter(Boolean).length>=5);
        await page.waitForFunction(frame=>[...document.querySelectorAll('.mast-mask polygon')].some(
            (p,i)=>p.getAttribute('points')!==frame[i]),firstFrame);
        assert.equal(await page.locator('.masthead,.band,.hero-description,.start-foot').count(),0);
        assert.doesNotMatch(await start.innerText(),/模型阅览|游戏模拟|物理测试|支持格式|模型源目录|仅在本机处理/);
        assert.match(await start.locator('h1').innerText(),/YSM\s*工具箱/);
        assert(await start.locator('.drop-hint').isVisible());
        assert.doesNotMatch(await page.locator('.wordmark').innerText(),/YSM/i);
        assert.equal(await start.evaluate(el=>getComputedStyle(el).backgroundColor),'rgb(241, 242, 244)');
        const checkLayout=async()=>{
            const {panel,intro,title,version,buttons,overflow}=await start.evaluate(async el=>{
                await document.fonts.ready;
                const rect=node=>node.getBoundingClientRect().toJSON();
                const badge=el.querySelector('.start-version');
                const version=badge?.checkVisibility({opacityProperty:true,visibilityProperty:true}) &&
                    {...rect(badge),text:badge.innerText.trim()};
                const buttons=[...el.querySelectorAll('.entry')].map(node=>{
                    const b=rect(node),style=getComputedStyle(node);
                    const corners=[b.left+2,b.right-2].every(x=>[b.top+2,b.bottom-2].every(y=>
                        node.contains(document.elementFromPoint(x,y))));
                    const layer=pseudo=>{
                        const s=getComputedStyle(node,pseudo);
                        const move=s.transform==='none'?new DOMMatrix():new DOMMatrix(s.transform);
                        return {clip:s.clipPath,x:move.m41,y:move.m42,z:Number(s.zIndex),
                            visible:s.content!=='none' && s.display!=='none' && s.visibility==='visible' && +s.opacity>0};
                    };
                    const label=node.querySelector('b'),caption=node.querySelector('small');
                    const icons=[...node.querySelectorAll('svg.icon')];
                    const fits=part=>{
                        if(!part?.checkVisibility({opacityProperty:true,visibilityProperty:true}))return false;
                        const r=rect(part);
                        return r.width>0 && r.height>0 && r.left>=b.left && r.right<=b.right && r.top>=b.top && r.bottom<=b.bottom;
                    };
                    const contentFits=icons.length===2 && [label,caption,...icons].every(fits) &&
                        rect(label).bottom<=rect(caption).top && rect(icons[0]).right<=rect(label).left &&
                        rect(icons[1]).left>=rect(caption).right;
                    return {...b,radius:style.borderRadius,clip:style.clipPath,corners,
                        back:layer('::before'),face:layer('::after'),contentFits,text:[label?.innerText,caption?.innerText]};
                });
                return {panel:rect(el),intro:rect(el.querySelector('.intro')),title:rect(el.querySelector('.intro h1')),
                    version,buttons,overflow:el.scrollWidth>el.clientWidth+1 || el.scrollHeight>el.clientHeight+1};
            });
            assert(!overflow,'首页入口布局不应需要滚动');
            assert.equal(version?.text,'v'+buildVersion,'首页应显示当前版本号');
            assert(version.width>0 && version.height>0 && version.right<=panel.right && version.bottom<=panel.bottom &&
                panel.right-version.right<=Math.max(48,panel.width*.06) && panel.bottom-version.bottom<=Math.max(48,panel.height*.06),
                '版本号应位于首页可视区域右下角');
            assert(version.top>=intro.bottom || version.left>=intro.right,'版本号不应遮挡首页入口');
            for(const key of ['x','y']){
                const size=key==='x'?'width':'height';
                const center=box=>box[key]+box[size]/2;
                assert(Math.abs(center(panel)-center(intro))<2,'启动区未居中 '+key);
            }
            assert.equal(buttons.length,2);
            assert.deepEqual(buttons.map(b=>b.text),[['选择文件夹','浏览目录中的全部模型'],['选择模型','在独立标签页中打开']]);
            assert(title.width>0 && title.width<=240 && intro.height<panel.height,'标题或入口尺寸异常');
            assert(title.bottom<buttons[0].top && buttons[0].bottom<buttons[1].top,'按钮应在标题下纵排');
            for(const b of buttons){
                assert(Math.abs(title.width-b.width)<title.width*.1,'按钮宽度与标题不符');
                assert(b.height>=32 && b.height<=50 && b.left>=panel.left && b.right<=panel.right,'按钮高度或边界异常');
                assert.equal(b.radius,'0px','首页按钮应保留直角');
                assert.equal(b.clip,'none','切角不能裁掉首页按钮的点击区');
                assert(b.corners,'首页按钮四角向内 2px 处均应可点击');
                assert(b.contentFits,b.text[0]+' 应显示两行文字和左右图标，内容不可重叠或越界');
                const {face,back}=b;
                assert(face.visible && back.visible && face.clip.startsWith('polygon(') && back.clip===face.clip,
                    b.text[0]+' 正面与背板应有相同的斜切角');
                assert(back.z<face.z && back.x>face.x && back.y>face.y,b.text[0]+' 背板应在正面下层并向右下偏移');
            }
        };
        for(const [width,height] of [[320,568],[820,520],[1920,1080],[1440,900]]){
            await page.setViewportSize({width,height});
            await checkLayout();
        }
        await control('切换明暗主题').click();
        await page.locator('main[data-theme=night]').waitFor();
        await page.waitForFunction(()=>{
            const color=getComputedStyle(document.querySelector('.start')).backgroundColor;
            const rgb=color.match(/\d+/g).map(Number);
            return rgb.length===3 && Math.min(...rgb)>=20 && Math.max(...rgb)<70 && Math.max(...rgb)-Math.min(...rgb)<=8;
        });
        await checkLayout();
        await control('切换明暗主题').click();
        await page.emulateMedia({reducedMotion:'reduce'});
        await delay(200);
        assert.equal(await page.locator('canvas,.art-frames img,.art-controls').count(),0);
        const paused=await vertices();
        await delay(200);
        assert.deepEqual(await vertices(),paused,'减少动态效果后应静止');

        const shortcut=async(keys,directory)=>{
            const entry=control(directory?'选择文件夹':'选择模型');
            assert.equal((await entry.getAttribute('aria-keyshortcuts'))?.toLowerCase(),keys.toLowerCase());
            const [picker]=await Promise.all([page.waitForEvent('filechooser'),page.keyboard.press(keys)]);
            assert.equal(await picker.element().evaluate(el=>el.hasAttribute('webkitdirectory')),directory,keys);
            return picker;
        };
        const assertInactive=async()=>{
            const intercepted=await page.evaluate(()=>[false,true].map(shiftKey=>{
                const key=new KeyboardEvent('keydown',{key:'o',code:'KeyO',ctrlKey:true,shiftKey,bubbles:true,cancelable:true});
                return !document.activeElement.dispatchEvent(key);
            }));
            assert.deepEqual(intercepted,[false,false],'非首页或弹窗打开时不应拦截快捷键');
        };
        await shortcut('Control+o',false);
        const folder=await shortcut('Control+Shift+o',true);
        const sample=mkdtempSync(join(out,'空模型库-'));
        writeFileSync(join(sample,'readme.txt'),'');
        await folder.setFiles(sample);
        await page.locator('.library:visible').waitFor();
        await assertInactive();
        // The home tab and the document strip share one keyboard navigation order.
        const libraryTab=page.locator('.tabs [role=tab]').first();
        await libraryTab.focus();
        await page.keyboard.press('ArrowLeft');
        await start.waitFor();
        assert(await page.locator('#tab-0').evaluate(b=>b===document.activeElement));
        await page.keyboard.press('ArrowRight');
        await page.locator('.library:visible').waitFor();
        assert(await libraryTab.evaluate(b=>b===document.activeElement));
        await page.locator('.tab-close').click();
        await start.waitFor();
        await checkLayout();
        await control('首页立绘').click();
        await assertInactive();
        await page.screenshot({path:join(out,'portrait-guide.png')});
        await page.keyboard.press('Escape');
        await page.locator('dialog[open]').waitFor({state:'detached'});
        console.log('Centered start, light/dark themes, scoped file shortcuts, drift, reduced motion and empty folder passed');
        // Tiny PNG fixtures exercise the real local server without any artwork.
        const expectFile=async name=>page.waitForFunction(name=>{
            const img=document.querySelector('.art-frames .displayed');
            return img?.naturalWidth===1 && decodeURIComponent(new URL(img.src).pathname)==='/portraits/'+name;
        },name);
        writeFileSync(join(art,first),pixel);
        await refresh();
        await expectFile(first);
        assert.equal(await page.locator('.art-controls').count(),0);
        writeFileSync(join(art,second),pixel);
        writeFileSync(join(art,bad),'invalid');
        await refresh();
        await control('播放轮播').waitFor();
        await control('下一张立绘').click();
        await expectFile(second);
        assert.equal(await page.locator('.art-controls span').textContent(),'02 / 02');
        await control('上一张立绘').click();
        await expectFile(first);
        await control('上一张立绘').click();
        await expectFile(second);
        await control('播放轮播').click();
        await expectFile(first);
        await control('暂停轮播').click();
        await delay(7250);
        await expectFile(first);
        assert.equal(await page.locator('.art-frames img').count(),1);
        await page.setViewportSize({width:320,height:568});
        await control('下一张立绘').click();
        await expectFile(second);
        assert(await page.locator('.start').evaluate(el=>el.scrollWidth<=el.clientWidth));
        await delay(600);
        for(const name of [first,second])renameSync(join(art,name),join(web,name));
        await refresh();
        await empty.waitFor({state:'attached'});
        await checkLayout();
        await page.locator('.art-frames img,.art-controls').waitFor({state:'detached'});
        assert.deepEqual(errors,[]);
        console.log('Real folder, sorting, image decoding, skip on error, next/previous, autoplay, pause, 320px and fallback passed');
    }finally{await browser.close()}
},web);
