import {readFileSync,realpathSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {filesIn,github,options,repo,tools} from '../tools/project.mjs';

const {site,publish}=options([],['publish'],['site']);
const dir=realpathSync(site);
if(dirname(dir)!==realpathSync(join(tools,'pages')) || !/^site-[\w-]+$/.test(basename(dir)))
    throw Error('请使用 node pages/build.mjs 输出的站点目录');
const allowed=/^(\.nojekyll|index\.html|site\.css|mark\.svg|viewer\/(index\.html|licenses\.txt|assets\/[\w-]+\.(css|svg|js)))$/;
const utf8=new TextDecoder('utf-8',{fatal:true});
const tree=filesIn(dir).map(path=>{
    if(!allowed.test(path))throw Error('意外文件 '+path);
    const content=utf8.decode(readFileSync(join(dir,path)));
    if(/([A-Z]:[\\/](?:Users|Asu)[\\/]|-----BEGIN .{0,12}PRIVATE KEY-----)/i.test(content))throw Error('文件含本机路径或密钥标记 '+path);
    return {path,mode:'100644',type:'blob',content};
});
const files=new Map(tree.map(({path,content})=>[path,content]));
for(const path of ['.nojekyll','index.html','site.css','mark.svg','viewer/index.html','viewer/licenses.txt']){
    if(!files.has(path))throw Error('缺少 '+path);
}
if(!files.get('viewer/index.html').replaceAll('&#39;',"'").includes("connect-src 'none';"))throw Error('网页缺少本地读取限制');
const links=[...files.get('index.html').matchAll(/href="([^"]+\/releases\/download\/(v[\d.]+(?:-r\d+)?)\/([^"]+))"/g)];
const tag=links[0]?.[2];
if(!tag || links.some(([,url,v,name])=>v!==tag || url!=='https://github.com/'+repo+'/releases/download/'+tag+'/'+name || /preview/i.test(name)))
    throw Error('下载链接的仓库或版本不一致');
console.log('已检查',tree.length,'个静态文件及',tag,'下载链接');

if(publish){
    const release=github('/releases/tags/'+tag);
    if(release.draft || release.prerelease || release.tag_name!==tag)throw Error('请先公开正式发行版');
    const uploaded=release.assets.filter(a=>a.state==='uploaded'&&a.size>0).map(a=>a.name);
    for(const [,,,name] of links)if(!uploaded.includes(name))throw Error('发行版缺少正式下载文件 '+name);
    const branch='gh-pages',source={branch,path:'/'};
    const pages=github('').has_pages && github('/pages');
    if(pages && (pages.source?.branch!==branch || pages.source?.path!=='/'))throw Error('请核对 Pages 的发布来源');
    const ref='heads/'+branch;
    const parent=github('/git/matching-refs/'+ref).find(item=>item.ref==='refs/'+ref)?.object.sha;
    const previous=parent && github('/git/trees/'+parent+'?recursive=1');
    if(previous && (previous.truncated || previous.tree.some(f=>f.type!=='tree' && !allowed.test(f.path))))
        throw Error('远程站点含其他资源，请先核对分支内容');
    const next=github('/git/trees',{tree});
    if(!/^[0-9a-f]{40}$/.test(next.sha) || next.truncated)throw Error('GitHub 目录创建失败');
    if(previous?.sha!==next.sha){
        const {sha}=github('/git/commits',{tree:next.sha,parents:parent?[parent]:[],message:'Publish YSM Toolbox website and local model viewer'});
        if(!/^[0-9a-f]{40}$/.test(sha))throw Error('GitHub 提交创建失败');
        if(parent)github('/git/refs/'+ref,{sha,force:false},'PATCH');
        else github('/git/refs',{ref:'refs/'+ref,sha});
        console.log(branch,sha);
    }
    console.log((pages || github('/pages',{source})).html_url);
}
