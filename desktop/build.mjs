import {cpSync,existsSync,readFileSync,readdirSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {copyNew,core,fileHash,filesIn,jdk,mkdir,options,root,temp,text} from '../tools/project.mjs';
import {architectures,packageDir,sums,zipSync} from '../tools/packages.mjs';
import {licenseFiles,webAssets} from '../tools/web.mjs';
import {assertName,manifest} from './package.mjs';
import {copyParser,runtime} from './runtime.mjs';
import {compile} from './compile.mjs';

const args=options(['arch','name','batch','java-home','arm64-toolchain'],['offline','stage-only','skip-zip']);
const {arch='x64',name='YSMToolbox-Windows-'+architectures[arch]}=args;
assertName(name,arch);
const stage=args['stage-only'],lite=arch==='x86',src=import.meta.dirname;
const dir=join(stage?temp('desktop','测试包 '):packageDir(args.batch),name);
const zip=dir+'.zip';
if([dir,zip,zip+'.sha256'].some(existsSync))throw Error('同名发行包已存在，请用 --name 指定新版本名 '+name);
const assets=webAssets(lite?'win32':'');
const java=lite?null:jdk(args['java-home']);
const lib=join(core,'build/install/vibeview-core/lib');
if(!lite)for(const path of [join(lib,'vibeview-core.jar'),join(lib,'ysm-jolt-physics.jar'),join(core,'native/ysm.dll'),join(core,'native/toolbox-physics.dll')]){
    if(!existsSync(path))throw Error('请先构建 Java 和原生服务，缺少 '+path);
}
const build=compile(arch,args['arm64-toolchain'],args.offline);
const copy=(file,path)=>copyNew(file,join(dir,path));
const license=(file,name)=>copy(file,'licenses/'+name);
copy(join(build,'YSMToolbox.exe'),'YSMToolbox.exe');
for(const [name,path] of assets)copy(path,'web/'+name);
if(!lite){
    cpSync(runtime(java),join(dir,'runtime'),{recursive:true,errorOnExist:true,force:false});
    copy(join(root,'vibeview-web/dist/portraits/使用说明.txt'),'web/portraits/使用说明.txt');
    const parser='ysm-3.0-snap2.jar';
    mkdir(join(dir,'lib'));
    for(const name of readdirSync(lib))if(name!==parser && name.endsWith('.jar'))copy(join(lib,name),'lib/'+name);
    copyParser(join(lib,parser),join(dir,'lib',parser));
    for(const name of ['ysm.dll','toolbox-physics.dll'])copy(join(core,'native',name),'native/'+name);
    copy(join(src,'start-web.bat'),'start-web.bat');
    for(const name of ['DISCLAIMER','readme.txt'])if(existsSync(join(java.dir,name)))license(join(java.dir,name),'JDK-'+name);
    const physics=join(root,'physics/licenses');
    for(const name of readdirSync(physics))if(name.endsWith('.txt'))license(join(physics,name),name);
}
let guide=text(join(src,lite?'32位兼容版.txt':'使用说明.txt'));
if(arch==='arm64'){
    guide=guide.replaceAll('Windows x64','Windows ARM64 兼容版').replaceAll('Windows 10 或 11 x64','Windows 11 ARM64')
        .replaceAll('微软获取 x64','微软获取 ARM64').replace('本包已附 Java 17 运行时',
            '界面为 ARM64 原生程序。独立的 x64 Java 模型服务和原生库依赖 Windows 11 的 x64 仿真。本包已附 Java 17 运行时');
}
writeFileSync(join(dir,'使用说明.txt'),guide.trimEnd()+'\n\nYSM 工具箱原创代码采用 Apache-2.0，全文见 LICENSE。第三方许可见 licenses/THIRD_PARTY.md。模型与素材由各自作者授权。\n');
copy(join(root,'LICENSE'),'LICENSE');
license(join(root,'THIRD_PARTY.md'),'THIRD_PARTY.md');
for(const name of ['NOTICE.txt','LICENSE.txt'])license(join(build,name),'WebView2-'+name);
for(const [key,path] of licenseFiles(lite))license(path,key.replace(/^@/,'').replace('/','-')+'.txt');
for(const name of readdirSync(join(src,'licenses')))license(join(src,'licenses',name),name);

const files=filesIn(dir);
writeFileSync(join(dir,manifest),sums(dir,files));
if(!stage && !args['skip-zip']){
    const entries=Object.fromEntries([...files,manifest].map(path=>[name+'/'+path,readFileSync(join(dir,path))]));
    writeFileSync(zip,zipSync(entries),{flag:'wx'});
    const digest=fileHash(zip);
    writeFileSync(zip+'.sha256',digest+'  '+name+'.zip\r\n',{flag:'wx'});
    console.log('ZIP',zip,'\nSHA256',digest);
}
console.log('EXE',join(dir,'YSMToolbox.exe'));
