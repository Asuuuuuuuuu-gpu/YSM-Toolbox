import {existsSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {copyNew,run,tools} from '../tools/project.mjs';
import {unpack,zipSync} from '../tools/packages.mjs';

export function runtime(java){
    const version=java.release.match(/^JAVA_VERSION="([\d.]+)"/m)?.[1];
    if(!version || !/^OS_ARCH="(x86_64|amd64)"/m.test(java.release))throw Error('需要 Windows x64 JDK 17');
    const path=join(tools,'desktop','runtime-'+version+'-1');
    const exe=join(path,'bin/java.exe');
    if(!existsSync(exe)){
        const modules='java.base,java.desktop,java.instrument,java.logging,java.management,java.naming,java.net.http,java.prefs,java.sql,java.security.jgss,java.xml,jdk.charsets,jdk.crypto.ec,jdk.crypto.mscapi,jdk.httpserver,jdk.jfr,jdk.management,jdk.naming.dns,jdk.unsupported,jdk.zipfs';
        run(java.bin('jlink'),['--add-modules',modules,'--strip-debug','--no-header-files','--no-man-pages','--compress=2','--output',path]);
    }
    run(exe,['--list-modules'],{stdio:'ignore'});
    return path;
}

// Retain byte-identical classes and notices. Never modify the original JAR.
export function copyParser(source,destination){
    const notice='META-INF/YSM-Toolbox-changes.txt';
    let removed=false;
    const files=unpack(source,name=>{
        if(/^META-INF\/[^/]+\.(SF|RSA|DSA|EC)$/i.test(name))throw Error('不能裁剪已签名的 JAR');
        if(!/^(assets\/|data\/|META-INF\/(native|jarjar)\/|ysm\.png$|pack\.mcmeta$)/i.test(name))return true;
        removed=true;
        return false;
    });
    for(const path of ['LICENSE','NOTICE.md','META-INF/LICENSE','licenses/cityhash','licenses/legacy-chacha']){
        if(!files[path])throw Error('缺少上游许可或来源说明 '+path);
    }
    if(!removed && files[notice])return copyNew(source,destination);
    files[notice]=Buffer.from(`YSM Toolbox redistributes a reduced copy of Yes Steve Model 3.0-snap2.
The game assets (including all built-in models), data, mod icon, pack metadata,
embedded platform libraries and game-only nested JARs were removed.
Class files were not edited. See LICENSE, NOTICE.md, META-INF/LICENSE and licenses/.
Windows x64 ysm.dll is supplied separately in the application's native directory.`);
    writeFileSync(destination,zipSync(files,{mtime:new Date(2000,0,1)}),{flag:'wx'});
}
