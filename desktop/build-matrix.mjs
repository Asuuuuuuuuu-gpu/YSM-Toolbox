import {existsSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileHash,gradle,inside,jdk,options,root,run,version,web} from '../tools/project.mjs';
import {packageDir,packageNames,sums,tag} from '../tools/packages.mjs';
import {hostInfo,manifest} from './package.mjs';

const args=options(['java-home','arm64-toolchain','keystore','alias','version-code'],['offline','release']);
const {release,offline}=args,java=jdk(args['java-home']);
const arm=args['arm64-toolchain']?['--arm64-toolchain',realpathSync(args['arm64-toolchain'])]:[];
if(release && (!args.keystore||!args.alias||!process.env.YSM_APK_PASSWORD||inside(root,realpathSync(args.keystore))))
    throw Error('正式构建需要项目外的 Android 签名库、别名和签名环境变量');
const signing=release?['--release','--keystore',realpathSync(args.keystore),'--alias',args.alias]:[];
const now=new Date();
const stamp=new Date(now-now.getTimezoneOffset()*60000).toISOString().slice(0,19).replace(/[-:]/g,'').replace('T','-');
const batch=release?tag:tag+'-preview-'+stamp,dir=packageDir(batch);
if(existsSync(dir))throw Error('同名批次已存在 '+dir);
const {assets,windows}=packageNames(!release);
const network=offline?['--offline']:[];
const common=['--batch',batch,'--java-home',java.dir,...network];
const node=process.execPath;

gradle(java,['check','installDist'],offline);
run(node,['--test','test/*.test.mjs'],{cwd:web});
// All targets share the same source. Type-check it just once per batch.
run(node,['node_modules/typescript/bin/tsc','--noEmit','--noUnusedLocals','--noUnusedParameters'],{cwd:web});
const shared=new Map();
for(const mode of ['production','android','pages']){
    run(node,['node_modules/vite/bin/vite.js','build','--mode',mode],{cwd:web});
    const assets=join(web,mode==='production'?'dist':'dist-'+mode,'assets');
    const files=readdirSync(assets);
    for(const module of ['physicsWorker','unpackWorker','gifWorker','ysm-compiler','ysm-solver','ysm-codec','ysm-programs','ysm-sound']){
        const chunks=files.filter(file=>file.startsWith(module+'-'));
        if(chunks.length!==1)throw Error(mode+' 缺少或重复打包 '+module+'，请先运行 node tools/build-shared.mjs');
        const hash=fileHash(join(assets,chunks[0]));
        if(shared.has(module)&&shared.get(module)!==hash)throw Error(mode+' 共用组件与桌面不一致 '+module);
        shared.set(module,hash);
    }
}
console.log('桌面、安卓、网页共用格式、物理和录制模块',Object.fromEntries(shared));
run(node,['pages/build.mjs',...(release?['--matrix']:[])]);
const code=args['version-code']===undefined?[]:['--version-code',args['version-code']];
run(node,['android/build.mjs',...common,...signing,...code],release?{env:process.env}:{});
for(const [arch,name] of windows){
    const folder=join(dir,name);
    run(node,['desktop/build.mjs','--arch',arch,'--name',name,...common,...(arch==='arm64'?arm:[])]);
    if(hostInfo(folder).version!==version)throw Error('请统一 Windows 文件版本和前端版本 '+version);
    run(node,['desktop/installer/build.mjs','--package',folder,'--output',folder+'-Setup.exe',...network]);
}
writeFileSync(join(dir,manifest),sums(dir,assets),{flag:'wx'});
console.log('已准备',assets.length,'个发行文件和',manifest,'，未上传。目录',dir);
