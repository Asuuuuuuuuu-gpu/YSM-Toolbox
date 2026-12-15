import {lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';
import {root,web,text} from './project.mjs';

const checkout=root.replaceAll('\\','/').toLowerCase()+'/';
export function checkWebContent(path,content){
    // Embedded WebAssembly strings and source paths can also be JS-escaped.
    const normalized=content.replace(/\\+/g,'/').toLowerCase();
    if(normalized.includes(checkout) || normalized.includes('/.build-tools/') ||
        /\b[a-z]:\/(?:users|documents and settings)\//.test(normalized) ||
        /(?:^|[^a-z0-9:/])\/(?:home|users)\/[^/\s]+\/[^\s]/.test(normalized) ||
        /-----begin .{0,12}private key-----/.test(normalized))
        throw Error('文件含本机路径或密钥标记 '+path);
}

// Only compiled application assets can enter a package, never local portraits.
export function webAssets(mode=''){
    const dir=join(web,mode?'dist-'+mode:'dist');
    const files=new Map([['index.html',join(dir,'index.html')]]);
    for(const name of readdirSync(join(dir,'assets'))){
        if(!/^[\w-]+\.(css|svg|js)$/.test(name))throw Error('意外前端资源 '+name);
        files.set('assets/'+name,join(dir,'assets',name));
    }
    for(const [name,path] of files){
        if(!lstatSync(path).isFile())throw Error('无效前端资源 '+path);
        checkWebContent(name,text(path));
    }
    const html=text(files.get('index.html')).replaceAll('&#39;',"'");
    const connection=mode==='android'?'https://appassets.androidplatform.net/_device/':"'none'";
    if(mode && (!html.includes('connect-src '+connection+';') || !html.includes('./assets/')))
        throw Error('请检查离线限制并运行 npm run build:'+mode);
    return files;
}

const {project,common}=JSON.parse(text(join(web,'licenses.json')));
export function licenseFiles(){
    const files=common.map(name=>[name,join(web,'node_modules',name,'LICENSE')]);
    const physics=join(root,'physics/licenses');
    for(const name of ['YesSteveModel','YesSteveModel-Native','JoltPhysics','yalantinglibs','yalantinglibs-NOTICE'])
        files.push([name,join(physics,name+'.txt')]);
    for(const dir of [join(physics,'browser'),join(root,'formats/licenses')]){
        for(const file of readdirSync(dir).sort())if(file.endsWith('.txt'))
            files.push([file.slice(0,-4),join(dir,file)]);
    }
    return files;
}
export function notices(){
    return [[project,join(root,'LICENSE')],...licenseFiles()].map(([name,path])=>name+'\n\n'+text(path)).join('\n\n');
}
