import {existsSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fileHash,gradle,inside,jdk,options,root,run,version,web} from '../tools/project.mjs';
import {packageDir,packageNames,sums,tag} from '../tools/packages.mjs';
import {hostInfo,manifest} from './package.mjs';

const args=options(['java-home','arm64-toolchain','keystore','alias'],['offline','release']);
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
const physics=new Set();
for(const mode of ['production','win32','android','pages']){
    run(node,['node_modules/vite/bin/vite.js','build','--mode',mode],{cwd:web});
    const assets=join(web,mode==='production'?'dist':'dist-'+mode,'assets');
    const worker=readdirSync(assets).find(file=>file.startsWith('physicsWorker-'));
    if(!worker)throw Error('缺少共用物理模块，请先运行 node physics/build-browser.mjs');
    physics.add(fileHash(join(assets,worker)));
}
if(physics.size!==1)throw Error('各端使用的物理核心不一致');
console.log('四种前端构建使用同一物理核心',...physics);
run(node,['pages/build.mjs',...(release?['--matrix']:[])]);
run(node,['android/build.mjs',...common,...signing],release?{env:process.env}:{});
for(const [arch,name] of windows){
    const folder=join(dir,name);
    run(node,['desktop/build.mjs','--arch',arch,'--name',name,...common,...(arch==='arm64'?arm:[])]);
    if(hostInfo(folder).version!==version)throw Error('请统一 Windows 文件版本和前端版本 '+version);
    run(node,['desktop/installer/build.mjs','--package',folder,'--output',folder+'-Setup.exe',...network]);
}
writeFileSync(join(dir,manifest),sums(dir,assets),{flag:'wx'});
console.log('已准备',assets.length,'个发行文件和',manifest,'，未上传。目录',dir);
