import type {Bundle} from './types';

export type SoundFiles=Record<string,File>;

// This request is made only after opting into sound playback for a model.
// It uses the already selected input, never a filesystem path or a URL from a script.
export function packedSounds(body:Blob,count:number,source:boolean):Bundle['packedAudio']{
    if(!(count>0))return;
    return {count,async load(signal){
        const response=await fetch(source?'/api/audio/source':'/api/audio',{
            method:'POST',headers:{'Content-Type':'application/octet-stream'},body,signal,redirect:'error'
        });
        if(!response.ok)throw Error((await response.text()).slice(0,240)||'无法读取封装音效');
        return soundFiles(await response.formData(),count);
    }};
}

export function soundFiles(parts:FormData,count:number):SoundFiles{
    const index=parts.get('index');
    if(typeof index!=='string')throw Error('模型音效索引缺失');
    const aliases=JSON.parse(index);
    if(!Array.isArray(aliases))throw Error('模型音效索引异常');
    const files:SoundFiles=Object.create(null);
    for(const [i,names] of aliases.entries()){
        const file=parts.get(String(i));
        if(!Array.isArray(names)||!names.length||!(file instanceof File)||file.type!=='audio/ogg'||!file.size)
            throw Error('模型音频数据不完整');
        for(const name of names){
            if(typeof name!=='string'||!name||Object.hasOwn(files,name))throw Error('模型音效名称异常');
            files[name]=file;
        }
    }
    if(Object.keys(files).length!==count)throw Error('模型音效数量与清单不符');
    return files;
}
