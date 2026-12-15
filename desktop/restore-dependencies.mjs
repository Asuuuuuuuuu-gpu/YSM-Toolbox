import {existsSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {copyNew,core,fileHash,options} from '../tools/project.mjs';

// Restore from an extracted package on a clean checkout, before npm ci.
const dir=realpathSync(options([],[],['package']).package);
const checks={
    // .NET and Node archives contain the same 3,926 files, with different ZIP metadata.
    'lib/ysm-3.0-snap2.jar':['d76cadadcfbaf54f7dbc9b6d8c2d322393016d2cba4e59486b214e0101b66511',
        '1502570a0d2332b424e94485c07320b57bed41639841b08e5a91fcc851201503'],
    'lib/ysm-jolt-physics.jar':['4886b623fad5bbce97c1ad48a85a8e0e5393df91a8af8fcbd53a937596b985b2'],
    'native/ysm.dll':['47c4c89e2fe6bf484ef5c40bc8f246b4b46dece3bf8991b2afd8dab48594d711'],
    'native/toolbox-physics.dll':['7062f0859c92ea00a7d3918f063bf4eccdd97f212e07099910320fdb56e0b28b',
        '71da293eccc5eb2d96b47366299b2fad67ccfd24c0e7dfda84502c895f753b78']
};
const pending=[];
for(const [name,allowed] of Object.entries(checks)){
    const source=join(dir,name),dest=join(core,name.replace(/^lib\//,'libs/'));
    if(!allowed.includes(fileHash(source)))throw Error('请核对版本和下载来源 '+name);
    if(!existsSync(dest))pending.push([source,dest]);
    else if(!allowed.includes(fileHash(dest)))throw Error('已存在不同版本，请先备份或在干净的源码目录中恢复 '+dest);
}
for(const [from,to] of pending)copyNew(from,to);
console.log('四个模型运行库已通过 SHA-256 校验');
