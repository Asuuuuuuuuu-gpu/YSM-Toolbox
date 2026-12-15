import {existsSync,realpathSync,statSync,writeFileSync} from 'node:fs';
import {basename,dirname,isAbsolute,join,resolve} from 'node:path';
import {copyNew,dependency,fileHash,inside,options,run,temp,tools} from '../../tools/project.mjs';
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
const install=[],remove=[],guard=[],folders=new Set();
let size=0,last;
for(const path of [...files.keys()].sort()){
    const name=path.replaceAll('/','\\');
    size+=statSync(join(src,path)).size;
    let dir=dirname(name);
    if(dir!==last){
        install.push('SetOutPath "$INSTDIR'+(dir==='.'?'':'\\'+dir)+'"');
        last=dir;
    }
    while(dir!=='.' && !folders.has(dir)){folders.add(dir);dir=dirname(dir)}
    install.push('File "${PACKAGE}\\'+name+'"');
    guard.push('IfFileExists "$INSTDIR\\'+name+'" occupied');
    if(name!=='YSMToolbox.exe')remove.push('Delete "$INSTDIR\\'+name+'"');
}
const sorted=[...folders].sort((a,b)=>a.length-b.length);
const directories=['',...sorted.map(d=>'\\'+d)].map(d=>'!insertmacro CheckDirectory "$INSTDIR'+d+'"');
for(const dir of sorted.reverse())remove.push('RMDir "$INSTDIR\\'+dir+'"');
for(const [name,lines] of Object.entries({install,remove,check:guard,directories})){
    writeFileSync(join(work,name+'.nsh'),'\ufeff'+lines.join('\r\n')+'\r\n');
}

const archive=dependency(join(cache,'nsis-3.13.zip'),'https://downloads.sourceforge.net/project/nsis/NSIS%203/3.13/nsis-3.13.zip',
    'BA63DFFC4410EE89193E1CB5A41989991BD77C61068DA17E3156D136B7B0B3D8',offline);
run('tar.exe',['-xf',archive,'-C',work]);
const icon=join(import.meta.dirname,'../YSMToolbox.ico');
const args=['/NOCD','/NOCONFIG','/INPUTCHARSET','UTF8','/V2','/WX','/DVERSION='+version,'/DFILE_VERSION='+fileVersion,
    '/DPACKAGE='+src,'/DAPPICON='+icon,'/DWORK='+work,'/DSIZE_KIB='+Math.ceil(size/1024)];
if(arch==='x86')args.push('/DX86_LITE');
if(arch==='arm64')args.push('/DARM64_HOST');
if(testMode)args.push('/DISOLATED_TEST');
run(join(work,'nsis-3.13/Bin/makensis.exe'),[...args,join(import.meta.dirname,'setup.nsi')]);
copyNew(join(work,'YSMToolbox-Setup.exe'),out);
console.log('EXE',out,'\nSHA256',fileHash(out));
