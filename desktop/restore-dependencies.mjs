import {existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {copyNew,core,fileHash,options} from '../tools/project.mjs';

// Restore from an extracted package on a clean checkout, before npm ci.
const args=options([],['base-only'],['package']);
const dir=realpathSync(args.package);
const checks={
    // .NET and Node archives contain the same 3,926 files, with different ZIP metadata.
    'lib/ysm-3.0-snap2.jar':['d76cadadcfbaf54f7dbc9b6d8c2d322393016d2cba4e59486b214e0101b66511',
        '1502570a0d2332b424e94485c07320b57bed41639841b08e5a91fcc851201503'],
    'lib/ysm-jolt-physics.jar':['fd318ebec7ab77431d1872b8174f7403c3dcbe3ed97eb2170492ad3f2c8616b8'],
    'native/ysm.dll':['47c4c89e2fe6bf484ef5c40bc8f246b4b46dece3bf8991b2afd8dab48594d711'],
    'native/toolbox-physics.dll':['f04e55afc2f8d280bb41be5e2e300c18fd0cece9f5f67345c13fa0ce3958a9d9']
};
const pending=[];
for(const [name,allowed] of Object.entries(checks)){
    const physics=name==='lib/ysm-jolt-physics.jar'||name==='native/toolbox-physics.dll';
    if(physics&&args['base-only'])continue;
    const source=join(dir,name),dest=join(core,name.replace(/^lib\//,'libs/'));
    if(!allowed.includes(fileHash(source)))throw Error('请核对版本和下载来源 '+name+
        (physics?'。旧版物理库无法用于当前接口，请用 --base-only 恢复基础库，再按 physics/README.md 重建物理模块。':''));
    if(!existsSync(dest))pending.push([source,dest]);
    else if(!allowed.includes(fileHash(dest)))throw Error('已存在不同版本，请先备份或在干净的源码目录中恢复 '+dest);
}
for(const [from,to] of pending)copyNew(from,to);
console.log(args['base-only']?'基础模型库已通过校验。请按 physics/README.md 重建物理模块。':'四个模型运行库已通过 SHA-256 校验');
