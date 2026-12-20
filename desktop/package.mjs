import {readFileSync,realpathSync} from 'node:fs';
import {join} from 'node:path';
import {fileHash,inside,text} from '../tools/project.mjs';
import {architectures} from '../tools/packages.mjs';

export const manifest='SHA256SUMS.txt';
export function assertName(name,arch){
    if(!Object.hasOwn(architectures,arch)||!/^[\w][\w.-]{0,95}$/.test(name)||name.endsWith('.'))
        throw Error('无效的包名或架构 '+name);
    const matches=name.matchAll(/(?:^|[-_])(arm64|x64|x86|32bit-Compat)(?=$|[-_.])/gi);
    for(const [,label] of matches)if(![arch,architectures[arch].toLowerCase()].includes(label.toLowerCase()))
        throw Error('文件名与目标架构不符 '+name);
}

export function architecture(file){
    const data=readFileSync(file);
    if(data.readUInt16LE(0)!==0x5a4d)throw Error('无效的 Windows 程序 '+file);
    const pe=data.readUInt32LE(0x3c);
    if(data.readUInt32LE(pe)!==0x4550)throw Error('无效的 PE 文件 '+file);
    const arch=({0x8664:'x64',0xaa64:'arm64',0x014c:'x86'})[data.readUInt16LE(pe+4)];
    if(!arch)throw Error('无法识别程序架构 '+file);
    return arch;
}

export function hostInfo(dir){
    const path=join(dir,'YSMToolbox.exe'),arch=architecture(path);
    // VS_FIXEDFILEINFO signature, structure version, then the file and product versions.
    const data=readFileSync(path);
    const offset=data.indexOf(Buffer.from('bd04effe00000100','hex'));
    if(offset===-1)throw Error('找不到程序版本信息 '+path);
    const number=i=>[2,0,6,4].map(n=>data.readUInt16LE(offset+i+n));
    const fileVersion=number(8).join('.'),product=number(16);
    // The fourth numeric component is shared by revision and RC builds.
    // Use the embedded string so older packages keep their own label.
    const base=product.slice(0,3).join('.');
    const labels=product[3]?['r','rc'].map(tag=>base+tag+product[3]):[base];
    const version=labels.find(label=>data.includes(Buffer.from(label+'\0','utf16le')));
    if(fileVersion!==product.join('.') || !version || !data.includes(Buffer.from(fileVersion+'\0','utf16le')))
        throw Error('程序版本信息不一致 '+path);
    if(!Object.hasOwn(architectures,arch))throw Error('不支持的宿主架构 '+arch);
    for(const lib of ['runtime/bin/java.exe','runtime/bin/server/jvm.dll','native/ysm.dll','native/toolbox-physics.dll']){
        if(architecture(join(dir,lib))!=='x64')throw Error('模型服务组件必须统一为 x64 架构 '+lib);
    }
    return {arch,version,fileVersion};
}

// The same allowlist drives ZIP verification, installer contents and uninstall.
export function manifestEntries(content,arch){
    if(!Object.hasOwn(architectures,arch))throw Error('不支持的宿主架构 '+arch);
    const names=new Set(),files=new Map();
    for(const line of content.replace(/\r?\n$/,'').split(/\r?\n/)){
        const [,hash,name]=line.match(/^([0-9a-f]{64})  (.+)$/i)??[];
        if(!name||/[\\:$"*?<>|!\x00-\x1f]/.test(name)||name.split('/').some(p=>!p||/[. ]$/.test(p)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(p))||
            /^(Uninstall\.exe|SHA256SUMS\.txt)$/i.test(name)||names.has(name.toLowerCase()))throw Error('清单路径无效或重复 '+line);
        if(/^web\/portraits\//i.test(name) && name!=='web/portraits/使用说明.txt')throw Error('不能打包个人立绘 '+name);
        names.add(name.toLowerCase());
        files.set(name,hash.toLowerCase());
    }
    const required=['YSMToolbox.exe','web/index.html','lib/vibeview-core.jar','native/ysm.dll','runtime/bin/java.exe'];
    for(const name of required)if(!files.has(name))throw Error('清单缺少 '+name);
    return files;
}

export function verifyPackage(dir,arch){
    dir=realpathSync(dir);
    const path=join(dir,manifest);
    const files=manifestEntries(text(path),arch);
    files.set(manifest,fileHash(path));
    for(const [name,hash] of files){
        const file=realpathSync(join(dir,name));
        if(!inside(dir,file)||fileHash(file)!==hash)throw Error('校验失败 '+name);
    }
    return files;
}
