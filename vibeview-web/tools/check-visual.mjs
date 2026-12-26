// Run the browser regressions against this checkout without touching dist.
import {spawnSync} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {delimiter,join,resolve} from 'node:path';
import {build} from 'vite';
import {copyNew,inside,mkdir,root,tools,web} from '../../tools/project.mjs';
import {verifyWebBuild} from '../../tools/web-build.mjs';

const browser=join(tools,'browser');
const base=resolve(process.env.YSM_VISUAL_OUTPUT||browser);
if(!inside(tools,base))throw Error('请将 YSM_VISUAL_OUTPUT 设为 .build-tools 下的测试目录');
const out=mkdtempSync(join(mkdir(base),'visual-'));
const site=join(out,'web');
console.log('图形回归输出',out);

// The local server needs a built site. Copy just the tracked placeholder,
// never the developer's private portrait images.
const notice=join('portraits','使用说明.txt');
copyNew(join(web,'public',notice),join(site,notice));
await build({root:web,configLoader:'runner',publicDir:false,cacheDir:join(out,'vite'),
    logLevel:'error',build:{outDir:site,emptyOutDir:false}});
function verifySite(){
    try{verifyWebBuild(site,'local')}
    catch(error){throw Error((error.cause?.message??error.message)+'。请重新运行 check-visual.mjs')}
}
verifySite();

const env={...process.env,YSM_VISUAL_OUTPUT:out,TMP:out,TEMP:out,TMPDIR:out,
    NODE_PATH:[join(browser,'node_modules'),process.env.NODE_PATH].filter(Boolean).join(delimiter)};
delete env.YSM_APK_PASSWORD;
delete env.YSM_TEST_PACKAGE;
for(const name of ['check-effect-render','check-effect-shaders','check-part-visibility']){
    const args=[join(import.meta.dirname,name+'.mjs')];
    if(name==='check-part-visibility')args.push(site);
    console.log('开始',name);
    const result=spawnSync(process.execPath,args,{cwd:root,env,stdio:'inherit',windowsHide:true});
    if(result.error)throw result.error;
    if(result.status!==0){
        console.error('图形回归失败',name,result.signal??result.status);
        process.exitCode=result.status??1;
        break;
    }
}
if(!process.exitCode){
    verifySite();
    console.log('三项图形回归已通过',out);
}
