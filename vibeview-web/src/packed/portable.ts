import {MiB} from '../archive.ts';
import {codec} from './codec.ts';
import {previewV3,type PackedPreview} from './v3Preview.ts';

export type PackedJob={action:'read';file:File;format:'ysm-v3'|'mxc'};

export async function readPacked(job:PackedJob,signal?:AbortSignal):Promise<PackedPreview>{
    signal?.throwIfAborted();
    const mxc=job.format==='mxc';
    if(job.file.size>(mxc?128:66)*MiB)throw Error(mxc?'MXC 文件超过 128 MiB':'YSM v3 文件超过 66 MiB');
    const c=await codec();
    const bytes=new Uint8Array(await job.file.arrayBuffer());
    signal?.throwIfAborted();
    if(mxc){
        const [{openContainer},{previewMxc}]=await Promise.all([import('./container.ts'),import('./mxcPreview.ts')]);
        return previewMxc(openContainer(bytes,c),job.file.name,c);
    }
    return previewV3(c.read(bytes),job.file.name);
}
