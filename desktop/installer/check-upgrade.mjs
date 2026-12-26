// End-to-end exercise of the generated, isolated NSIS binaries. This script
// never invokes a release installer or an uninstaller from an existing tree.
import assert from 'node:assert/strict';
import {copyFileSync,existsSync,linkSync,readFileSync,realpathSync,renameSync,symlinkSync,writeFileSync} from 'node:fs';
import {join,dirname} from 'node:path';
import {spawn,spawnSync} from 'node:child_process';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {fileHash,filesIn,mkdir,options,releases,run,temp,text,version as projectVersion} from '../../tools/project.mjs';
import {hostInfo,verifyPackage} from '../package.mjs';

const {package:input,offline}=options([],['offline'],['package']);
const latest=realpathSync(input);
const {arch,version}=hostInfo(latest);
assert.equal(arch,'x64','本机升级验收需要 x64 安装目录');
assert.equal(version,projectVersion,'请指定 v'+projectVersion+' 便携目录');
const files=verifyPackage(latest,arch);
const work=temp('installer','升级 验收-');
const {YSM_APK_PASSWORD,...env}=process.env;
console.log('仅使用隔离安装目录',work);
function build(source,name){
    const setup=join(work,name+'.exe');
    run(process.execPath,[join(import.meta.dirname,'build.mjs'),'--package',source,'--output',setup,
        '--test-mode',...(offline?['--offline']:[])]);
    return setup;
}
const upgrade=build(latest,'upgrade-x64');
const batches=[
    ['v0.1.9','YSMToolbox-v0.1.9-Windows-x64'],
    ['v0.1.9-fix','YSMToolbox-v0.1.9-fix-Windows-x64','v0.1.9'],
    ['v0.1.9r2','YSMToolbox-v0.1.9r2-Windows-x64'],
    ['v0.1.9r2-catalog-test','YSMToolbox-v0.1.9r2-CatalogTest-Windows-x64','v0.1.9r2'],
    ['v0.1.9rc3','YSMToolbox-v0.1.9rc3-Windows-x64'],
    ...['153103','155802','161508'].map(t=>['v0.1.9rc3-preview-20261220-'+t,'YSMToolbox-v0.1.9rc3-Preview-Windows-x64','v0.1.9rc3']),
    ['v0.2.1','YSMToolbox-v0.2.1-Windows-x64'],
];
const custom=['.ysm-test-marker','web/portraits/自定义.png','third-party.txt','模型/用户模型.ysm'];
const manifest='SHA256SUMS.txt';
async function check(batch,folder,sameVersion){
    const old=join(releases,batch,folder),prior=verifyPackage(old,arch);
    const home=mkdir(join(work,batch)),root=mkdir(join(home,'isolated'));
    const marker=join(root,custom[0]),record=root+'.registration.json',menu=root+'.lnk',log=root+'.check.log';
    const initial=join(home,'install.exe'),next=join(home,'upgrade.exe');
    linkSync(build(old,'legacy-'+batch),initial);
    linkSync(upgrade,next);
    const put=(path,content)=>{mkdir(dirname(path));writeFileSync(path,content,{flag:'wx'})};
    put(marker,'isolated');put(join(root,custom[1]),'portrait');
    const config=join(home,'settings.json');
    put(config,'keep');
    const open=()=>JSON.parse(text(record));
    function attempt(exe,ok=true,fault=''){
        const child=spawnSync(exe,['/S'],{cwd:home,windowsHide:true,timeout:120000,
            env:{...env,YSM_INSTALL_TEST:fault,YSM_INSTALL_LOG:'1'}});
        if(child.error)throw child.error;
        const detail=existsSync(log)?text(log).trim().split(/\r?\n/).at(-1):'无助手返回';
        assert.equal(child.status===0,ok,batch+' '+fault+' exit '+child.status+' '+detail);
        return detail;
    }
    const checkFiles=expected=>{
        for(const [name,digest] of expected)assert.equal(fileHash(join(root,name)),digest,name);
        assert.equal(text(config),'keep');
        assert.equal(text(join(root,custom[1])),'portrait');
        assert.equal(text(join(root,custom[2])),'extra');
        assert.equal(text(join(root,custom[3])),'model');
        assert(existsSync(menu));
    };
    if(batch==='v0.1.9'){
        const unknown=join(root,'unknown.txt');
        put(unknown,'keep');
        assert.match(attempt(next,false),/未知内容/);
        assert.equal(text(unknown),'keep');
        renameSync(unknown,join(home,'unknown.txt'));
    }
    attempt(initial);
    put(join(root,custom[2]),'extra');put(join(root,custom[3]),'model');
    checkFiles(prior);
    const legacy=open();
    const oldUninstaller=fileHash(join(root,'Uninstall.exe'));
    const restore=()=>writeFileSync(record,JSON.stringify(legacy));
    if(batch.startsWith('v0.1.9')){
        // Reproduce the shipped 0.1.9 registration, which predated both hashes.
        delete legacy.YSMManifest;delete legacy.YSMUninstaller;
        restore();
    }else{
        assert.equal(legacy.YSMManifest,prior.get(manifest));
        assert.equal(legacy.YSMUninstaller,oldUninstaller);
    }
    const same=()=>{
        checkFiles(prior);
        assert.deepEqual(open(),legacy);
        assert.equal(fileHash(join(root,'Uninstall.exe')),oldUninstaller);
    };
    if(sameVersion){
        const other=join(home,'same-version.exe');
        linkSync(join(work,'legacy-'+sameVersion+'.exe'),other);
        assert.match(attempt(other,false),/无需重复/);
        same();
    }
    if(batch==='v0.2.1'){
        for(const key of ['YSMManifest','YSMUninstaller']){
            writeFileSync(record,JSON.stringify({...legacy,[key]:'0'.repeat(64)}));
            assert.match(attempt(next,false),/安装清单或卸载程序已改变/);
            restore();
            same();
        }
        assert.match(attempt(next,false,'fail-register'),/验收故障/);
        same();
        assert(!existsSync(root+'.install'));
    }
    if(batch==='v0.1.9'){
        renameSync(record,record+'.saved');
        assert.match(attempt(next,false),/免安装/);
        renameSync(record+'.saved',record);
        writeFileSync(record,JSON.stringify({...legacy,InstallLocation:home}));
        assert.match(attempt(next,false),/安装位置/);restore();
        const app=join(root,'YSMToolbox.exe'),original=readFileSync(app),wrong=Buffer.from(original);
        wrong.writeUInt16LE(0xaa64,wrong.readUInt32LE(0x3c)+4);
        writeFileSync(app,wrong);
        assert.match(attempt(next,false),/架构/);
        writeFileSync(app,original);
        const list=join(root,manifest);
        writeFileSync(list,text(list)+'\r\n');
        assert.match(attempt(next,false),/清单/);
        copyFileSync(join(old,manifest),list);
        const conflict=[...files.keys()].find(name=>!prior.has(name));
        assert(conflict);
        put(join(root,conflict),'unknown');
        assert.match(attempt(next,false),/不能覆盖/);
        assert.equal(text(join(root,conflict)),'unknown');
        renameSync(join(root,conflict),join(home,'retained.txt'));
        const changed=join(root,'web/index.html');
        writeFileSync(changed,'changed');
        assert.match(attempt(next,false),/文件与清单不一致/);
        assert.equal(text(changed),'changed');
        copyFileSync(join(old,'web/index.html'),changed);
        for(const dll of [app,join(root,'runtime/bin/server/jvm.dll')]){
            const hold=spawn('powershell.exe',['-NoProfile','-NonInteractive','-Command',
                '$s=[IO.File]::Open($env:YSM_TEST_DLL,"Open","Read","None"); try{[Console]::WriteLine("held"); [Console]::ReadLine()}finally{$s.Dispose()}'],
                {env:{...env,YSM_TEST_DLL:dll},windowsHide:true,stdio:['pipe','pipe','inherit']});
            const done=once(hold,'exit');
            try{
                const [message]=await Promise.race([once(hold.stdout,'data',{signal:AbortSignal.timeout(15000)}),done]);
                assert.match(String(message),/held/);
                assert.match(attempt(next,false),/占用/);
            }finally{
                hold.stdin.end('\n');await done;
            }
        }
        const native=join(root,'native');
        renameSync(native,join(home,'linked'));
        symlinkSync(join(home,'linked'),native,'junction');
        assert.match(attempt(next,false),/链接/);
        assert.equal(fileHash(join(home,'linked/ysm.dll')),prior.get('native/ysm.dll'));
        renameSync(native,join(home,'junction'));
        renameSync(join(home,'linked'),native);
        same();
        for(const point of ['staged','replace','register']){
            assert.match(attempt(next,false,'fail-'+point),/验收故障/);
            same();
            assert(!existsSync(root+'.install'));
        }
        for(const point of ['backup','replace','register']){
            attempt(next,false,'exit-'+point);
            assert(existsSync(join(root+'.install','replacing.json')));
            assert.match(attempt(next,false,'fail-staged'),/验收故障/);
            same();
        }
        for(const phase of ['staging','restored']){
            if(phase==='staging')attempt(next,false,'exit-staged');
            else{
                attempt(next,false,'exit-backup');
                attempt(next,false,'exit-restored');
            }
            const journal=join(root+'.install',phase+'.json');
            assert(existsSync(journal));
            const extra=join(root+'.install','old/web/index.html');
            put(extra,'user backup');
            assert.match(attempt(next,false),/备份目录含有其他文件/);
            assert.equal(text(extra),'user backup');
            assert(existsSync(journal));
            same();
            renameSync(extra,join(home,phase+'-backup.html'));
            assert.match(attempt(next,false,'fail-staged'),/验收故障/);
            assert(!existsSync(root+'.install'));
            same();
        }
        console.log('通过目录冲突、免安装、路径、架构、清单、占用、链接、失败回滚及进程中断后恢复');
    }
    if(batch==='v0.1.9-fix'){
        attempt(next,false,'exit-committed');
        assert(existsSync(join(root+'.install','done.json')));
        const backup=join(root+'.install','old/web/index.html');
        writeFileSync(backup,'changed');
        assert.match(attempt(next,false),/备份内容发生变化/);
        assert.equal(text(backup),'changed');
        copyFileSync(join(old,'web/index.html'),backup);
        assert.match(attempt(next,false),/无需重复/);
    }else attempt(next);
    assert(!existsSync(root+'.install'));
    checkFiles(files);
    assert.equal(open().DisplayVersion,version);
    assert.equal(open().InstallLocation,root);
    assert.equal(open().YSMManifest,files.get(manifest));
    assert.equal(open().YSMUninstaller,fileHash(join(root,'Uninstall.exe')));
    assert.equal(filesIn(root).length,files.size+custom.length+1,'存在残留的旧受管文件');
    if(batch==='v0.1.9'||batch==='v0.2.1'){
        assert.match(attempt(next,false),/无需重复/);
        assert.match(attempt(initial,false),/不能降级/);
        checkFiles(files);
    }
    attempt(join(root,'Uninstall.exe'));
    for(let i=0;i<200&&(existsSync(record)||existsSync(root+'.install'));i++)await delay(100);
    assert(!existsSync(record),'旧注册记录未清理');
    assert(!existsSync(menu));
    assert.deepEqual(filesIn(root),[...custom].sort());
    assert.equal(text(config),'keep');
    assert.equal(text(marker),'isolated');
    assert.equal(text(join(root,custom[1])),'portrait');
    assert.equal(text(join(root,custom[2])),'extra');
    assert.equal(text(join(root,custom[3])),'model');
    if(batch==='v0.1.9'){
        assert.match(attempt(next,false),/移出安装目录后重试/);
        assert.equal(text(join(root,custom[2])),'extra');
        assert.equal(text(join(root,custom[3])),'model');
        assert(!existsSync(record));
    }
    console.log(batch,'→',version,files.size,'项校验通过，卸载保留用户文件');
}
for(const item of batches)await check(...item);
console.log('隔离升级验收完成',work);
