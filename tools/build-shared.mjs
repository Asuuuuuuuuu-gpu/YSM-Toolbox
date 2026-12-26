// Build dependencies once, then package the same outputs in all three hosts.
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {core,gradle,jdk,options,root,run} from './project.mjs';

const args=options(['emscripten','java-home'],['offline']);
const java=jdk(args['java-home']),offline=args.offline?['--offline']:[];
const sdk=args.emscripten?['--emscripten',args.emscripten]:[];
const jvm=['--java-home',java.dir];
if(!existsSync(join(core,'libs/ysm-3.0-snap2.jar')))
    throw Error('请按 README 准备原模组解析库 vibeview-core/libs/ysm-3.0-snap2.jar');
run(process.execPath,['formats/index-animations.mjs','--check']);
if(!existsSync(join(core,'libs/ysm-jolt-physics.jar'))||
    ['upstream-physics','JoltPhysics-main','yalantinglibs'].some(d=>!existsSync(join(root,'native-cache',d))))
    run(process.execPath,['physics/prepare.mjs',...jvm,...offline]);
run(process.execPath,['physics/build-browser.mjs',...sdk,...jvm,...offline]);
run(process.execPath,['formats/build.mjs',...sdk,...offline]);
gradle(java,['compileFormatsWeb'],args.offline);
console.log('共享模块已生成。网页、桌面和 Android 现在可以分别构建。');
