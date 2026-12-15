import {desktop,invoke} from './desktop.ts';
import {revealTree} from './androidFolder.ts';
import type {Entry} from './library.ts';
import {useDocumentTree} from './platform.ts';
import {pickHandles,type Source} from './sources.ts';

// A member's logical path can contain several nested archives. Only the
// outermost archive or real source directory can be opened on disk.
export function modelLocation(source:Source,entry:Pick<Entry,'path'|'container'|'kind'>){
    const path=entry.container??entry.path;
    if(!path || (source.folder ? path!==source.name&&!path.startsWith(source.name+'/') : path!==source.name))
        throw Error('无法定位原始文件，请重新打开模型');
    const relative=source.folder?path.slice(source.name.length+1):path;
    const parts=relative?relative.split('/'):[];
    if(parts.some(p=>!p||p==='.'||p==='..'||/[\\\0]/.test(p)))throw Error('模型路径无效');
    const directory=!entry.container&&['目录','旧版目录','文件夹','模型包'].includes(entry.kind);
    if(!directory)parts.pop();
    return {path,relative,folders:parts};
}

export async function revealModel(source:Source,entry:Entry){
    const {path,relative,folders}=modelLocation(source,entry);
    if(source.grant){
        if(desktop)return void await invoke('reveal.model',{grant:source.grant.id,path:relative});
        if(useDocumentTree)return revealTree(source.grant.id,folders.join('/'));
    }
    // The File System Access API can position a system picker, but does not
    // expose absolute paths or allow launching a local file manager.
    if(source.handle){
        let start=source.handle;
        for(const name of folders){
            if(start.kind!=='directory')throw Error('所选目录已失效，请重新打开模型');
            start=await start.getDirectoryHandle(name);
        }
        const selection=pickHandles(false,start);
        if(selection)return await selection;
    }
    throw Error('当前只授权了文件，无法打开系统目录。模型位置 · '+path);
}
