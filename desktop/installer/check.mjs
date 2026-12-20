import assert from 'node:assert/strict';
import {realpathSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {fileHash,filesIn,mkdir,options,run,temp,text} from '../../tools/project.mjs';
import {hostInfo,verifyPackage} from '../package.mjs';

const {package:input,offline,'expect-incompatible':incompatible}=options([],['offline','expect-incompatible'],['package']);
const source=realpathSync(input),files=verifyPackage(source,hostInfo(source).arch);
const work=temp('installer','隔离 验收-'),setup=join(work,'YSMToolbox-Check.exe');
run(process.execPath,[join(import.meta.dirname,'build.mjs'),'--package',source,'--output',setup,'--test-mode',...(offline?['--offline']:[])]);
const target=join(work,'isolated');
mkdir(join(target,'web/portraits'));
const custom='web/portraits/用户测试文件.txt',marker='.ysm-test-marker';
writeFileSync(join(target,custom),'keep');
writeFileSync(join(target,marker),'isolated');
const {YSM_APK_PASSWORD,...env}=process.env;
const isolated={cwd:work,timeout:120000,env:{...env,YSM_INSTALL_TEST:'',YSM_INSTALL_LOG:'1'}};
const install=()=>run(setup,['/S'],isolated);
if(incompatible){
    // NSIS Abort in .onInit returns 2. A refused install must not copy any files.
    assert.throws(install,err=>err.status===2);
}else{
    install();
    for(const [name,digest] of files)assert.equal(fileHash(join(target,name)),digest,name);
    assert.equal(filesIn(target).length,files.size+3);
    console.log('隔离安装验证通过',files.size,'个文件');
    // NSIS may return from the launcher before its temporary uninstaller exits.
    run(join(target,'Uninstall.exe'),['/S'],isolated);
    for(let i=0;i<100 && filesIn(target).length>2;i++)await delay(100);
}
assert.deepEqual(filesIn(target),[marker,custom]);
assert.equal(text(join(target,custom)),'keep');
assert.equal(text(join(target,marker)),'isolated');
console.log(incompatible?'不兼容系统拒绝安装，目录未变更':'隔离卸载验证通过，已保留用户文件',target);
