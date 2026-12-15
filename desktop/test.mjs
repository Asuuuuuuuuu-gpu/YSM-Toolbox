import assert from 'node:assert/strict';
import {existsSync,readdirSync,realpathSync,writeFileSync} from 'node:fs';
import {createConnection} from 'node:net';
import {join} from 'node:path';
import {isolatedEnv,mkdir,options,run,temp,text} from '../tools/project.mjs';
import {hostInfo,verifyPackage} from './package.mjs';

const {package:input,registration,recovery}=options([],['registration','recovery'],['package']);
const dir=realpathSync(input),{arch}=hostInfo(dir),lite=arch==='x86';
if(lite && (registration||recovery))throw Error('32位兼容版无桌面目录授权与配置恢复');
const count=verifyPackage(dir,arch).size;
const cwd=temp('desktop','离线 自检-'),profile=join(cwd,'test-profile');
console.log('已校验',count,'个文件，测试配置目录',cwd);
if(registration){
    const fixture=mkdir(join(profile,'授权测试 · 目录/离线预览'));
    const write=(name,data)=>writeFileSync(join(fixture,name),JSON.stringify(data));
    write('ysm.json',{metadata:{name:'离线预览'},files:{player:{model:'m.json',animation:'a.json'}}});
    write('m.json',{'minecraft:geometry':[{bones:[{name:'root',cubes:[{origin:[-2,0,-2],size:[4,6,4],uv:[0,0]}]}]}]});
    write('a.json',{animations:{idle:{loop:true,animation_length:1,bones:{root:{rotation:[0,0,0]}}}}});
}
const env=isolatedEnv();
const rounds=lite?1:recovery?3:2;
const broken='{"schema":1,"broken":';
for(let n=1;n<=rounds;n++){
    if(n===3)writeFileSync(join(profile,'settings.json'),broken);
    const flags=['--self-test'];
    if(n===2)flags.push('--restore');
    if(registration)flags.push('--registration');
    try{
        run(join(dir,'YSMToolbox.exe'),flags,{cwd,env,timeout:90000});
    }catch(e){
        for(const file of [join(profile,'last-service-error.log'),join(cwd,'selftest-error.txt')])
            if(existsSync(file))console.error(text(file).slice(-1500));
        throw e;
    }
    const report=JSON.parse(text(join(cwd,'selftest.json')));
    assert(report.ok,'宿主自检失败');
    if(lite){
        assert(!report.pid&&!report.port);
        console.log('32位兼容版离线启动、模型选择与 WebGL 2 通过');
        continue;
    }
    if(registration)assert(report.registered && report.preview,'目录授权或预览失败');
    if(n===2)assert(report.restored,'设置未恢复');
    if(n===3){
        const backup=readdirSync(profile).filter(name=>/^settings-damaged-.*\.json$/.test(name));
        assert.equal(backup.length,1);
        assert.equal(text(join(profile,backup[0])),broken);
    }
    assert(Number.isInteger(report.pid) && report.pid>0);
    assert.throws(()=>process.kill(report.pid,0),{code:'ESRCH'});
    assert.deepEqual(readdirSync(join(profile,'temp')),[]);
    await new Promise((resolve,reject)=>{
        const socket=createConnection(report.port,'127.0.0.1');
        socket.once('connect',()=>{socket.destroy();reject(Error('本机服务端口未释放'))});
        socket.once('error',e=>e.code==='ECONNREFUSED'?resolve():reject(e));
    });
    console.log('第',n,'次桌面自检通过，已释放服务和临时目录');
}
