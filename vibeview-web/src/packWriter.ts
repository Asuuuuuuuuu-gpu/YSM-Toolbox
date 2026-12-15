import {maxMembers,MiB} from './archive.ts';
import {zipFiles} from './exportModel.ts';
import {packCover,packJson,packPng,type PackManifest} from './modelPack.ts';
import type {Entry} from './library.ts';

export function packFilename(name:string){
    const stem=name.replace(/[\\/:*?"<>|\x00-\x1f\x7f]/g,'_').trim().replace(/\.zip$/i,'')
        .slice(0,160).replace(/[. ]+$/,'');
    if(!stem)return '';
    return (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i.test(stem)?'_':'')+stem+'.zip';
}

// Copy selected model trees, never the whole scanned folder. Archives and
// sealed models stay byte-for-byte intact even on hosts that cannot open them.
export async function writePack(entries:Entry[],manifest:PackManifest,cover:File|undefined,
                               signal:AbortSignal,progress?:(count:number,total:number)=>void){
    signal.throwIfAborted();
    if(!entries.length)throw Error('请至少选择一个模型或文件夹');
    if(!packFilename(manifest.name))throw Error('请填写模型包名称');
    const json=new File([JSON.stringify(manifest,null,2)+'\n'],packJson,{type:'application/json'});
    if(json.size>MiB)throw Error('模型包说明超过 1 MiB');
    const files=new Map([[packJson,json]]);
    if(cover)files.set(packPng,await packCover(cover,signal));
    function add(key:string,file:File){
        if(files.has(key))throw Error('模型包中有重名文件 '+key);
        if(files.size>=maxMembers)throw Error('模型包文件超过 10000 个');
        files.set(key,file);
    }
    const pending=[{prefix:'',items:entries}];
    while(pending.length){
        const {prefix,items}=pending.pop()!;
        const used=new Set<string>();
        for(const item of items){
            const name=item.path.split('/').pop()||item.label;
            const key=prefix+name;
            if(used.has(name.toLowerCase()))throw Error('模型包中有重名项目 '+key);
            used.add(name.toLowerCase());
            if(item.file)add(key,item.file);
            else if(item.members){
                for(const [path,file] of item.members)add(key+'/'+path,file);
                if(item.children)pending.push({prefix:key+'/',items:item.children});
            }else throw Error('无法读取原文件 · '+item.path);
        }
    }
    return zipFiles(files,signal,progress);
}
