// Optional local adapter for compiled models and older browser engines.
// It never retries an error from the shared container or manifest reader.
import {packedSounds} from './audio.ts';
import type {Bundle} from './types';

export async function normalize(body:Blob,signal?:AbortSignal):Promise<Bundle>{
    const response=await fetch('/api/normalize',{
        method:'POST',headers:{'Content-Type':'application/octet-stream'},body,signal,redirect:'error'
    });
    if(!response.ok)throw Error((await response.text()).slice(0,300));
    const {functions,originVersion,soundCount,targets,source:_,...info}=await response.json();
    for(const target of targets){
        target.functions=functions;
        target.originVersion=originVersion;
    }
    return {...info,targets,audio:packedSounds(body,soundCount,false),format:response.headers.get('X-YSM-Format')??undefined};
}
