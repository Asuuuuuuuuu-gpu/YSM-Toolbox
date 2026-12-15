import {existsSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {copyNew,dependency,fileHash,inside,jdk,mkdir,options,root,run,temp,tools,version} from '../tools/project.mjs';
import {packageDir,packageNames,unpack} from '../tools/packages.mjs';
import {notices,webAssets} from '../tools/web.mjs';

const args=options(['java-home','batch','keystore','alias','version-code'],['release','offline']);
const {release,offline}=args;
const java=jdk(args['java-home']);
const [major,minor,patch]=version.split('.').map(Number);
const code=Number(args['version-code']??major*1_000_000+minor*1000+patch);
if(!Number.isInteger(code)||code<1||code>2147483647)throw Error('无效的版本代码');
const out=join(packageDir(args.batch),packageNames(!release).apk);
if(existsSync(out))throw Error('已存在同名 APK '+out);
const cache=join(tools,'android'),src=import.meta.dirname;
const app='io.github.asu.ysmtoolbox'+(release?'':'.preview');
if(release && (!args.keystore || !args.alias || !process.env.YSM_APK_PASSWORD))
    throw Error('正式版需要 PKCS12 签名库、别名和 YSM_APK_PASSWORD 环境变量');
const key=release?realpathSync(args.keystore):join(cache,'preview.p12');
if(release && inside(root,key))throw Error('正式签名库请保存在项目外');
const alias=release?args.alias:'preview';
const files=webAssets('android');
const work=temp('android'),classes=mkdir(join(work,'classes'));
const google='https://dl.google.com/dl/android/maven2/com/android/tools/';
function jar(name,url,hash){
    return dependency(join(cache,name+'.jar'),url,hash,offline);
}
const aapt=jar('aapt2',google+'build/aapt2/8.7.3-12006047/aapt2-8.7.3-12006047-windows.jar',
    '9406AF8E4742DA01E4CE65773E23BDA40ED5F599917B38CACC261C9BA0952331');
const r8=jar('r8',google+'r8/8.7.18/r8-8.7.18.jar','58366F77067207C39A17D469DE7B05701D2877212A9C55201BCB0AF43E59E903');
const sig=jar('apksig',google+'build/apksig/8.7.3/apksig-8.7.3.jar','C070ED1394629D74641AA0906F60B2FFA1EE77E6366A1F93437F59717B1AEB89');
// Compile-time Android API only. Never dex or ship android.jar.
const api=jar('android','https://repo.maven.apache.org/maven2/org/robolectric/android-all/9-robolectric-4913185-2/android-all-9-robolectric-4913185-2.jar',
    'CF4AED5E458DEB48DDC0CA92FC25156E6F478D9D5C1D948CDD1817A67EE11B32');
const build=(cmd,argv)=>run(cmd,argv,{cwd:work});
build(java.bin('jar'),['xf',aapt,'aapt2.exe']);
const aapt2=join(work,'aapt2.exe');
build(aapt2,['compile','--dir',join(src,'res'),'-o','res.zip']);
build(aapt2,['link','-I',api,'--manifest',join(src,'AndroidManifest.xml'),'--rename-manifest-package',app,
    '--version-code',String(code),'--version-name',version,'-o','unsigned.apk','res.zip']);
build(java.bin('javac'),['--release','8','-encoding','UTF-8','-classpath',api,'-d',classes,
    join(src,'src/MainActivity.java'),join(src,'src/DocumentSave.java'),join(src,'src/DocumentTree.java')]);
build(java.bin('jar'),['cf','app.jar','-C',classes,'.']);
build(java.bin('java'),['-cp',r8,'com.android.tools.r8.D8','--release','--min-api','28','--lib',api,'--output',work,'app.jar']);
// jar always writes forward slashes, even on Windows with nested asset paths.
for(const [name,path] of files)copyNew(path,join(work,'assets',name));
writeFileSync(join(work,'assets/licenses.txt'),notices());
build(java.bin('jar'),['ufM','unsigned.apk','classes.dex','assets']);
const env={...process.env,YSM_APK_PASSWORD:release?process.env.YSM_APK_PASSWORD:'android'};
if(!release && !existsSync(key)){
    run(java.bin('keytool'),['-genkeypair','-keystore',key,'-storetype','PKCS12','-alias',alias,'-keyalg','RSA','-keysize','3072',
        '-storepass:env','YSM_APK_PASSWORD','-dname','CN=YSM Toolbox Local Preview','-validity','3650'],{env});
}
const signed=join(work,'signed.apk');
run(java.bin('java'),['-cp',sig,join(src,'SignApk.java'),'unsigned.apk',signed,key,alias],{cwd:work,env});
build(aapt2,['dump','badging',signed]);
const apk=unpack(signed);
for(const name of ['classes.dex','assets/licenses.txt',...[...files.keys()].map(key=>'assets/'+key)]){
    if(!apk[name] || !readFileSync(join(work,name)).equals(apk[name]))throw Error('APK 资源不符 '+name);
}
copyNew(signed,out);
console.log('APK',out,'\nSHA256',fileHash(out));
