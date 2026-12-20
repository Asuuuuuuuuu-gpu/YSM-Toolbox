import {existsSync,readFileSync,realpathSync,statSync,writeFileSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {copyNew,dependency,fileHash,inside,options,run,temp,text,tools} from '../../tools/project.mjs';
import {assertName,hostInfo,verifyPackage} from '../package.mjs';

const {package:input,output,offline,'test-mode':testMode}=options([],['offline','test-mode'],['package','output']);
const src=realpathSync(input),cache=join(tools,'installer');
if(!isAbsolute(output)||!output.toLowerCase().endsWith('.exe'))throw Error('请用 --output 指定安装程序的绝对路径');
const out=resolve(output);
if(existsSync(out)||inside(src,out))throw Error('请为安装程序选择包目录外的新路径 '+out);
if(testMode&&!inside(cache,out))throw Error('隔离测试包只能写入 .build-tools/installer');
const {arch,version,fileVersion}=hostInfo(src);
assertName(basename(out),arch);
const files=verifyPackage(src,arch);
const work=temp('installer');
const install=[];
let size=0,last;
for(const path of [...files.keys()].sort()){
    const name=path.replaceAll('/','\\');
    size+=statSync(join(src,path)).size;
    const dir=dirname(name);
    if(dir!==last){
        install.push('SetOutPath "$PLUGINSDIR\\payload'+(dir==='.'?'':'\\'+dir)+'"');
        last=dir;
    }
    install.push('File "${PACKAGE}\\'+name+'"');
}
writeFileSync(join(work,'install.nsh'),'\ufeff'+install.join('\r\n')+'\r\n');
const known=[];
for(const line of text(join(import.meta.dirname,'known-manifests.txt')).split(/\r?\n/)){
    if(!line || line.startsWith('#'))continue;
    const match=/^([a-f0-9]{64}) (arm64|x64) ([0-9a-z.-]+)$/.exec(line);
    if(!match)throw Error('旧版本清单指纹格式无效 '+line);
    if(match[2]===arch)known.push('{"'+match[1]+'","'+match[3]+'"}');
}
const stamp=files.get('SHA256SUMS.txt');
writeFileSync(join(work,'Package.cs'),`using System.Collections.Generic;
static class Package {
    public const string Arch="${arch}", Label="${version}", Number="${fileVersion}", Digest="${stamp}";
    public const int Size=${Math.ceil(size/1024)};
    public static readonly Dictionary<string,string> Prior=new Dictionary<string,string>{${known.join(',')}};
}`);
const csc=join(process.env.WINDIR,'Microsoft.NET/Framework64/v4.0.30319/csc.exe');
run(csc,['/nologo','/target:winexe','/platform:anycpu','/optimize+','/warnaserror+','/codepage:65001',
    '/reference:System.Web.Extensions.dll','/reference:Microsoft.CSharp.dll','/out:'+join(work,'InstallFiles.exe'),
    ...(testMode?['/define:ISOLATED_TEST']:[]),join(work,'Package.cs'),join(import.meta.dirname,'InstallFiles.cs')]);
const helper=readFileSync(join(work,'InstallFiles.exe'));
for(const marker of ['YSM_INSTALL_TEST','YSM_INSTALL_LOG','.ysm-test-marker']){
    if(helper.includes(Buffer.from(marker,'utf16le'))!==!!testMode)throw Error('安装助手与安装包测试模式不一致');
}

const archive=dependency(join(cache,'nsis-3.13.zip'),'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip',
    'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8',offline);
run('tar.exe',['-xf',archive,'-C',work]);
const icon=join(import.meta.dirname,'../YSMToolbox.ico');
const args=['/NOCD','/NOCONFIG','/INPUTCHARSET','UTF8','/V2','/WX','/DVERSION='+version,'/DFILE_VERSION='+fileVersion,
    '/DPACKAGE='+src,'/DAPPICON='+icon,'/DWORK='+work];
if(arch==='arm64')args.push('/DARM64_HOST');
if(testMode)args.push('/DISOLATED_TEST');
run(join(work,'nsis-3.13/Bin/makensis.exe'),[...args,join(import.meta.dirname,'setup.nsi')]);
copyNew(join(work,'YSMToolbox-Setup.exe'),out);
console.log('EXE',out,'\nSHA256',fileHash(out));
