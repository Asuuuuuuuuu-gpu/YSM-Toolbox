// Shared limits for the local service, ZIP sources and read-only YSM containers.
export const MiB=1024*1024;
export const maxBytes=256*MiB;
export const maxMembers=10_000;
export const parent=(path:string)=>path.slice(0,path.lastIndexOf('/')+1);
export const isManifest=(path:string)=>/(^|\/)ysm\.json$/i.test(path);
export const isLegacyMain=(path:string,files:Map<string,File>)=>
    /(^|\/)main\.json$/.test(path) && files.has(parent(path)+'arm.json');

export function validRelativePath(path:string){
    return !path.split('/').some(part=>!part || part==='.' || part==='..' || /[\\\0]/.test(part));
}

// Source packages must also open on case-insensitive Windows filesystems.
export function validateSource(files:ReadonlyMap<string,File>){
    if(files.size>maxMembers)throw Error('模型源文件超过 10000 个，请选择单个模型目录');
    const names=new Set<string>(),directories=new Set<string>();
    let total=0;
    for(const [path,file] of files){
        if(path.length>8192 || !validRelativePath(path) || /[:*?"<>|\x00-\x1f]/.test(path)
            || path.split('/').some(p=>!p.trim() || /[. ]$/.test(p)
                || /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(\.|$)/i.test(p)))
            throw Error('模型源文件路径无效：'+path);
        const name=path.toLowerCase();
        if(names.has(name) || directories.has(name))throw Error('模型中有重名文件 '+path);
        for(let i=name.indexOf('/');i>=0;i=name.indexOf('/',i+1)){
            const parent=name.slice(0,i);
            if(names.has(parent))throw Error('目录与文件重名 '+parent);
            directories.add(parent);
        }
        names.add(name);
        total+=file.size;
        if(total>maxBytes)throw Error('模型源文件合计超过 256 MiB');
    }
    return total;
}

export function archivePath(name:string,kind:'ZIP'|'7Z'|'YSM'){
    const path=name.replaceAll('\\','/').replace(/^(\.\/)+/,'');
    if(!validRelativePath(path) || (kind==='YSM'?/[:\x00-\x1f]/:/^[A-Za-z]:/).test(path))
        throw Error(kind+' 内文件路径无效 '+path);
    return path;
}

export function memberFile(path:string,parts:BlobPart[],lastModified:number){
    return new File(parts,path.slice(path.lastIndexOf('/')+1),{
        type:/\.png$/i.test(path)?'image/png':/\.ogg$/i.test(path)?'audio/ogg':'',lastModified
    });
}

export type ModelFormat='mxc'|'ysm-v3'|'ysm-v2'|'ysm-v1';
// Keep the UTF-8 BOM. Some v3 files start the summary immediately after YSGP.
export function modelFormat(head:Uint8Array):ModelFormat|undefined{
    const marker=new TextDecoder('utf-8',{ignoreBOM:true}).decode(head.subarray(0,10));
    if(marker.startsWith('\ufeffYSGP2\n\n'))return 'mxc';
    if(marker.startsWith('\ufeffYSGP'))return 'ysm-v3';
    if(head.length<8 || !marker.startsWith('YSGP'))return;
    const version=new DataView(head.buffer,head.byteOffset,8).getUint32(4);
    if(version===1 || version===2)return version===1?'ysm-v1':'ysm-v2';
}
