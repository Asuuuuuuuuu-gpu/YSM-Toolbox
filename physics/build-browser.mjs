// Build the same parser and solver for every WebView and for the static site.
// The generated ES modules stay outside source control and are bundled by Vite.
import {copyFileSync,existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {gradle,jdk,options,root,run,text} from '../tools/project.mjs';

const args=options(['emscripten','java-home'],['offline']);
const folder=args.emscripten || (process.env.EMSDK && join(process.env.EMSDK,'upstream/emscripten'));
if(!folder)throw Error('请激活 emsdk，或用 --emscripten 指向包含 emcmake.py 的目录');
const sdk=realpathSync(folder);
if(!/^4\.0\.19(?:-git)?$/.test(text(join(sdk,'emscripten-version.txt')).trim()))
    throw Error('请使用 Emscripten 4.0.19');
for(const dir of ['JoltPhysics-main','upstream-physics','yalantinglibs']){
    if(!existsSync(join(root,'native-cache',dir)))throw Error('请先运行 node physics/prepare.mjs');
}
const build='physics/build/emscripten-main';
run(process.env.EMSDK_PYTHON || 'python',[join(sdk,'emcmake.py'),'cmake','-G','Ninja',
    '-S','physics','-B',build,'-DCMAKE_BUILD_TYPE=Release']);
run('cmake',['--build',build,'--parallel','5']);
gradle(jdk(args['java-home']),['compilePhysicsWeb'],args.offline);
copyFileSync(join(root,build,'solver.mjs'),join(root,'physics/build/browser/solver.mjs'));
console.log('共用 Jolt 模块已生成，请重新构建前端');
