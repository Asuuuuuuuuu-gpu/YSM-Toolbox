// Offline Vite builds in a temporary directory. Do not touch dist or releases.
import assert from 'node:assert/strict';
import {appendFileSync,readFileSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {copyNew,root,run,temp,text,version,web} from './project.mjs';
import {webAssets} from './web.mjs';
import {verifyWebBuild,webSourceDigest,webSourceFiles} from './web-build.mjs';

const work=temp('web','构建验收-'),mirror=join(work,'mirror');
for(const name of webSourceFiles())copyNew(join(root,name),join(mirror,name));
assert.equal(webSourceDigest(mirror),webSourceDigest());
appendFileSync(join(mirror,'vibeview-web/src/main.tsx'),'\n// test change, same version\n');
for(const platform of ['local','android','pages']){
    const mode=platform==='local'?'':platform;
    const dir=join(work,platform),stamp=join(dir,'.ysm-build.json'),entry=join(dir,'index.html');
    const build=()=>run(process.execPath,['node_modules/vite/bin/vite.js','build','--mode',mode||'production',
        '--outDir',dir,'--logLevel','error'],{cwd:web});
    const read=()=>webAssets(mode,dir);
    build();
    const info=JSON.parse(text(stamp)),original=readFileSync(entry);
    assert.equal(info.version,version);
    assert.equal(info.platform,platform);
    assert(!read().has('.ysm-build.json'));
    assert.throws(()=>verifyWebBuild(dir,platform,mirror),/前端源码.*重新运行/);
    renameSync(stamp,stamp+'.saved');
    assert.throws(read,/缺少前端构建记录.*重新运行/);
    writeFileSync(stamp,JSON.stringify({...info,version:'0.1.9rc3'}));
    assert.throws(read,/前端版本不匹配.*重新运行/);
    writeFileSync(stamp,JSON.stringify({...info,platform:mode?'local':'android'}));
    assert.throws(read,/前端平台不匹配.*重新运行/);
    writeFileSync(stamp,JSON.stringify(info));
    const script=[...read().values()].find(path=>path.endsWith('.js'));
    appendFileSync(script,'\n// stale output');
    assert.throws(read,/前端输出文件已变化.*重新运行/);
    assert.deepEqual(readFileSync(entry),original);
    build();
    assert.deepEqual(JSON.parse(text(stamp)),info);
    assert(read().has('index.html'));
    console.log(platform,version,'已验证缺失记录、版本、平台、同版源码、输出变更和重新构建');
}
console.log(work);
