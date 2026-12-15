import {lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {root,web,text} from './project.mjs';

// Only compiled application assets can enter a package, never local portraits.
export function webAssets(mode=''){
    const dir=join(web,mode?'dist-'+mode:'dist');
    const files=new Map([['index.html',join(dir,'index.html')]]);
    for(const name of readdirSync(join(dir,'assets'))){
        if(!/^[\w-]+\.(css|svg|js)$/.test(name))throw Error('意外前端资源 '+name);
        files.set('assets/'+name,join(dir,'assets',name));
    }
    for(const path of files.values())if(!lstatSync(path).isFile())throw Error('无效前端资源 '+path);
    const html=text(files.get('index.html')).replaceAll('&#39;',"'");
    if(mode && (!html.includes("connect-src 'none'") || !html.includes('./assets/')))
        throw Error('请检查离线限制并运行 npm run build:'+mode);
    return files;
}

const {project,common,standalone}=JSON.parse(text(join(web,'licenses.json')));
export function licenseFiles(lite){
    return (lite?[...common,...standalone]:common).map(name=>[name,join(web,'node_modules',name,'LICENSE')]);
}
export function notices(){
    return [[project,join(root,'LICENSE')],...licenseFiles(true)].map(([name,path])=>name+'\n\n'+text(path)).join('\n\n');
}
