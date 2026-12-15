import {readFileSync,writeFileSync,readdirSync,copyFileSync,mkdirSync,mkdtempSync} from 'node:fs';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';

const root=fileURLToPath(new URL('../',import.meta.url));
const web=join(root,'vibeview-web');
const client=join(web,'dist-pages');
const dir=join(root,'.build-tools','pages');
mkdirSync(dir,{recursive:true});
const out=mkdtempSync(join(dir,'site-'));
mkdirSync(join(out,'viewer','assets'),{recursive:true});
// The public download page stays on the current stable tag during local previews.
const matrix=process.argv.includes('--matrix');
const tag=matrix?'v'+JSON.parse(readFileSync(join(web,'package.json'),'utf8')).version:'v0.1.7-r2';
if(!/^v\d+\.\d+\.\d+(?:-r\d+)?$/.test(tag))throw Error('无效的发行版本');
const download='https://github.com/2428591372asu-cpu/YSM-Toolbox/releases/download/'+tag+'/YSMToolbox-'+tag+'-';
function option(name,description,suffix){
    const target=download+suffix;
    const links=suffix==='Android-Lite'
        ?'<a href="'+target+'.apk">下载 APK ↓</a>'
        :'<a href="'+target+'-Setup.exe">安装包 ↓</a><a href="'+target+'.zip">便携 ZIP ↓</a>';
    return '<div class="option"><h3>'+name+'</h3><p>'+description+'</p><div>'+links+'</div></div>';
}
const platforms=matrix?[
    option('Windows ARM64','Windows 11 ARM64 · 界面为 ARM64，模型服务通过系统的 x64 仿真运行。','Windows-arm64'),
    option('Windows 32位兼容版','适用于 32 位 Windows 10 · 支持 YSM v1/v2、源模型目录和 ZIP。','Windows-32bit-Compat'),
    option('Android 轻量版','Android 9 以上 · 需要新版系统 WebView 和 WebGL 2，支持 YSM v1/v2 与源模型 ZIP。','Android-Lite')
].join('\n      '):'<p class="upcoming">Windows 32位兼容版、ARM64 兼容版与 Android 轻量版正在适配，测试完成后将在发行页提供。</p>';
const landing=readFileSync(join(root,'pages','index.html'),'utf8').replaceAll('{{tag}}',tag).replace('{{platforms}}',platforms);
writeFileSync(join(out,'index.html'),landing);
copyFileSync(join(root,'pages','site.css'),join(out,'site.css'));
copyFileSync(join(web,'src','mark.svg'),join(out,'mark.svg'));
writeFileSync(join(out,'.nojekyll'),'');
const index=readFileSync(join(client,'index.html'),'utf8');
if(!index.includes('connect-src')||!index.includes('./assets/'))throw Error('请先运行 npm run build:pages');
writeFileSync(join(out,'viewer','index.html'),index);
for(const name of readdirSync(join(client,'assets'))){
    if(!/^[\w-]+\.(js|css|svg)$/.test(name))throw Error('意外资源 '+name);
    copyFileSync(join(client,'assets',name),join(out,'viewer','assets',name));
}
const licenses=['three','fflate','react','react-dom','scheduler','@noble/hashes'].map(name=>
    name+'\n\n'+readFileSync(join(web,'node_modules',name,'LICENSE'),'utf8'));
licenses.unshift('YSM Toolbox · Copyright 2026 YSM Toolbox contributors · Apache-2.0\n\n'+readFileSync(join(root,'LICENSE'),'utf8'));
writeFileSync(join(out,'viewer','licenses.txt'),licenses.join('\n\n'));
console.log(out);
