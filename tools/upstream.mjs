import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {mkdir,root,run} from './project.mjs';

// Never fetch into, reset or check out a developer's upstream checkout.
// For a clean build only pinned Git objects are needed, not a working tree.
export function upstreamRepo(name,rev,offline){
    if(!['YesSteveModel','YesSteveModel-Native'].includes(name)||!/^([0-9a-f]{40})$/.test(rev))
        throw Error('无效的模组依赖标识');
    const sibling=join(root,'..',name);
    const mirror=join(root,'native-cache','git',name+'.git');
    function contains(dir){
        try{
            run('git',['-C',dir,'cat-file','-e',rev+'^{commit}'],{stdio:'ignore'});
            return true;
        }catch{return false}
    }
    if(existsSync(join(sibling,'.git'))&&contains(sibling))return sibling;
    if(existsSync(join(mirror,'HEAD'))&&contains(mirror))return mirror;
    if(offline)throw Error('本地缺少 '+name+' '+rev+'，请先在线准备依赖');
    if(!existsSync(join(mirror,'HEAD')))run('git',['init','--bare',mkdir(mirror)]);
    run('git',['-C',mirror,'fetch','--no-tags','--depth=1','https://github.com/YesSteveModel/'+name+'.git',rev]);
    if(!contains(mirror))throw Error('上游提交校验失败 '+name);
    return mirror;
}
