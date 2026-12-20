import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {constants,copyFileSync,existsSync,mkdirSync,mkdtempSync,readdirSync,readFileSync,realpathSync} from 'node:fs';
import {dirname,isAbsolute,join,relative,resolve,sep} from 'node:path';
import {parseArgs} from 'node:util';

export const root=resolve(import.meta.dirname,'..'),web=join(root,'vibeview-web'),core=join(root,'vibeview-core');
export const tools=join(root,'.build-tools'),releases=join(root,'releases');
export const repo='Asuuuuuuuuu-gpu/YSM-Toolbox';
export const text=file=>readFileSync(file,'utf8');
const metadata=JSON.parse(text(join(web,'package.json')));
export const {version:baseVersion,revision=0}=metadata;
const revisionTag=metadata.revisionTag??'r';
if(!/^\d+\.\d+\.\d+$/.test(baseVersion) || !Number.isInteger(revision) || revision<0 || revision>65535 ||
    !['r','rc'].includes(revisionTag))throw Error('请使用三段版本号，修订号可选 r 或 rc 加数字');
export const version=baseVersion+(revision?revisionTag+revision:'');

export function options(strings=[],flags=[],required=[]){
    const spec=Object.fromEntries([...strings,...flags,...required].map(name=>[name,{type:flags.includes(name)?'boolean':'string'}]));
    const {values}=parseArgs({options:spec});
    for(const key of required)if(!values[key])throw Error('需要参数 --'+key);
    return values;
}
export const mkdir=path=>{mkdirSync(path,{recursive:true});return path};
export const temp=(area,prefix='run-')=>mkdtempSync(join(mkdir(join(tools,area)),prefix));
export function inside(dir,path){
    const rel=relative(dir,path);
    return rel!=='' && rel!=='..' && !rel.startsWith('..'+sep) && !isAbsolute(rel);
}
export const sha256=bytes=>createHash('sha256').update(bytes).digest('hex');
export const fileHash=path=>sha256(readFileSync(path));
export function copyNew(from,to){
    mkdir(dirname(to));
    copyFileSync(from,to,constants.COPYFILE_EXCL);
}
export function filesIn(dir){
    return readdirSync(dir,{recursive:true,withFileTypes:true}).flatMap(entry=>{
        if(entry.isDirectory())return [];
        if(!entry.isFile())throw Error('不允许链接或特殊文件 '+entry.name);
        return relative(dir,join(entry.parentPath,entry.name)).split(sep).join('/');
    }).sort();
}

// Run tools with a real argument vector. Pass the signing password only to the signer.
const {YSM_APK_PASSWORD,...env}=process.env;
export function isolatedEnv(){
    const clean={...env};
    for(const key of Object.keys(clean))if(/^(JAVA_HOME|NODE_PATH|PATH)$/i.test(key))delete clean[key];
    clean.PATH=env.WINDIR+'\\System32;'+env.WINDIR;
    return clean;
}
export function run(command,args,config={}){
    return execFileSync(command,args,{cwd:root,stdio:'inherit',windowsHide:true,env,...config});
}
export function capture(command,args,input){
    return run(command,args,{stdio:['pipe','pipe','inherit'],encoding:'utf8',maxBuffer:16*1024*1024,input}).trim();
}
export function github(path,data,method='POST'){
    const args=['api','repos/'+repo+path];
    if(data)args.push('--method',method,'--input','-');
    const result=capture('gh',args,data && JSON.stringify(data));
    return result && JSON.parse(result);
}
export function jdk(home=env.JAVA_HOME||'C:/Program Files/Zulu/zulu-17'){
    const dir=realpathSync(home);
    const release=text(join(dir,'release'));
    if(!/^JAVA_VERSION="17[.\d]*"/m.test(release) || !existsSync(join(dir,'bin','javac.exe')))
        throw Error('请指定 Windows JDK 17 的 --java-home');
    return {dir,release,bin:name=>join(dir,'bin',name+'.exe')};
}
export function gradle(java,tasks,offline){
    run(java.bin('java'),['-cp',join(core,'gradle/wrapper/gradle-wrapper.jar'),'org.gradle.wrapper.GradleWrapperMain',
        '-p',core,...tasks,...(offline?['--offline']:[])],{env:{...env,JAVA_HOME:java.dir}});
}

// Do not replace a mismatched cached tool. Validate the download before using it.
export function dependency(path,url,expected,offline){
    if(!existsSync(path)){
        if(offline)throw Error('缺少离线依赖 '+path);
        const file=join(temp('downloads'),'artifact');
        run('curl.exe',['--fail','--location','--proto','=https','--proto-redir','=https','--max-time','1200','-o',file,url]);
        if(fileHash(file)!==expected.toLowerCase())throw Error('下载校验失败 '+url);
        copyNew(file,path);
    }
    if(fileHash(path)!==expected.toLowerCase())throw Error('依赖校验失败 '+path);
    return path;
}
