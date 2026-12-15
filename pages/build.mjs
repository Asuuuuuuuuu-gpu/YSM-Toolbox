import {writeFileSync,copyFileSync,mkdirSync} from 'node:fs';
import {join} from 'node:path';
import {options,repo,root,temp,text,version,web} from '../tools/project.mjs';
import {notices,webAssets} from '../tools/web.mjs';

const {matrix}=options([],['matrix']);
const out=temp('pages','site-');
mkdirSync(join(out,'viewer','assets'),{recursive:true});
// The public download page stays on the current stable tag during local previews.
const tag=matrix?'v'+version:'v0.1.7-r2';
const download='https://github.com/'+repo+'/releases/download/'+tag+'/YSMToolbox-'+tag+'-';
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
const landing=text(join(root,'pages','index.html')).replaceAll('{{repo}}',repo).replaceAll('{{tag}}',tag).replace('{{platforms}}',platforms);
writeFileSync(join(out,'index.html'),landing);
copyFileSync(join(root,'pages','site.css'),join(out,'site.css'));
copyFileSync(join(web,'src','mark.svg'),join(out,'mark.svg'));
writeFileSync(join(out,'.nojekyll'),'');
for(const [name,path] of webAssets('pages'))copyFileSync(path,join(out,'viewer',name));
writeFileSync(join(out,'viewer','licenses.txt'),notices());
console.log(out);
