import {realpathSync,statSync} from 'node:fs';
import {basename,join} from 'node:path';
import {capture,fileHash,github,options,repo,run,sha256,text,version} from '../tools/project.mjs';
import {packageNames,sums,tag,unpack} from '../tools/packages.mjs';
import {hostInfo,manifest,verifyPackage} from './package.mjs';

const {batch,notes,publish}=options(['notes'],['publish'],['batch']);
const dir=realpathSync(batch),folder=basename(dir);
const prefix=tag+'-preview-';
const preview=folder.startsWith(prefix) && /^\d{8}-\d{6}$/.test(folder.slice(prefix.length));
if(preview && publish)throw Error('预览签名与测试包不能公开发版');
if(!preview && folder!==tag)throw Error('请使用本版本的批次目录');
const {apk,windows,assets}=packageNames(preview);
for(const [arch,name] of windows){
    const path=join(dir,name);
    const info=hostInfo(path);
    if(info.arch!==arch || info.version!==version)throw Error('主程序架构或版本不符 '+name);
    const files=verifyPackage(path,arch);
    const entries=unpack(path+'.zip');
    if(Object.keys(entries).length!==files.size)throw Error('ZIP 文件数异常 '+name);
    for(const [file,hash] of files){
        const bytes=entries[name+'/'+file];
        if(!bytes || sha256(bytes)!==hash)throw Error('ZIP 内容不符 '+file);
    }
    console.log(arch,'版本与 ZIP 通过，校验',files.size,'个文件');
}
const app=unpack(join(dir,apk));
const androidManifest=Buffer.from(app['AndroidManifest.xml']);
const contains=id=>androidManifest.includes(Buffer.from(id,'utf16le')) || androidManifest.includes(Buffer.from(id));
if(!contains('io.github.asu.ysmtoolbox') || contains('io.github.asu.ysmtoolbox.preview')!==preview ||
   !app['classes.dex'] || !app['assets/index.html'] || !app['assets/licenses.txt'])throw Error('APK 类型或资源不符');
const sortedLines=value=>value.trim().split(/\r?\n/).sort().join('\n');
if(assets.some(name=>!statSync(join(dir,name)).size) ||
   sortedLines(text(join(dir,manifest)))!==sortedLines(sums(dir,assets)))
    throw Error('发行文件缺失或与 SHA-256 清单不一致');
console.log(assets.length,'个发行文件的 SHA-256 全部通过');

if(publish){
    if(!notes || !statSync(notes).isFile())throw Error('请提供发行说明');
    // Never upload unpacked folders, signing files or staging output.
    const files=[...assets,manifest];
    const cmd=['release','create',tag,'--repo',repo,'--verify-tag','--draft','--title','YSM 工具箱 '+tag,'--notes-file',realpathSync(notes)];
    run('gh',[...cmd,...files.map(name=>join(dir,name))]);
    const id=capture('gh',['release','view',tag,'--repo',repo,'--json','databaseId','--jq','.databaseId']);
    if(!/^\d+$/.test(id))throw Error('无法核对发行草稿');
    const draft=github('/releases/'+id);
    if(!draft.draft || draft.tag_name!==tag || draft.assets.length!==files.length)throw Error('发行草稿标签或附件数量不符');
    for(const name of files){
        const remote=draft.assets.find(asset=>asset.name===name),path=join(dir,name);
        if(remote?.state!=='uploaded' || remote.size!==statSync(path).size || remote.digest!=='sha256:'+fileHash(path))
            throw Error('附件校验未通过，保留草稿 '+name);
    }
    run('gh',['release','edit',tag,'--repo',repo,'--draft=false','--latest']);
}
