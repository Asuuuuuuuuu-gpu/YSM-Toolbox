import {readFileSync,writeFileSync} from 'node:fs';
import {delimiter,join} from 'node:path';
import {dependency,mkdir,root,run} from '../tools/project.mjs';
import {upstreamRepo} from '../tools/upstream.mjs';

export const cache=join(root,'native-cache');
export const parser='src/main/java/com/elfmcys/ysm/format/parser';
const plugin='libs/protoc-gen-quickbuf-1.4.1-ysm-shaded.jar';

// Read committed snapshots without checking out or modifying either upstream tree.
export function snapshot(work,native,files,offline=true,pin){
    const name=native?'YesSteveModel-Native':'YesSteveModel';
    const rev=pin??(native?'6d67a180ee4d8027008aa6f4202426449d8c6dda':'9f11443f7262b5173316fcd84850b70ba7be7ff2');
    const dir=mkdir(join(work,name)),tar=dir+'.tar';
    run('git',['-C',upstreamRepo(name,rev,offline),'archive','--format=tar','--output='+tar,rev,...files,'LICENSE',
        ...(native?['THIRD_PARTY_LICENSES.md']:['NOTICE.md',plugin])]);
    run('tar.exe',['-xf',tar,'-C',dir]);
    return dir;
}

export function quickbuf(java,dir,protos,offline){
    const protoc=dependency(join(cache,'protoc.exe'),
        'https://repo.maven.apache.org/maven2/com/google/protobuf/protoc/3.21.12/protoc-3.21.12-windows-x86_64.exe',
        '6edb2a02f51f65b3e2e8086a643aac5254b11d71d7d9f55387b475af696c76e5',offline);
    const cmd=join(dir,'protoc-gen-quickbuf.cmd'),out=mkdir(join(dir,'generated'));
    writeFileSync(cmd,'@"%JAVA_HOME%\\bin\\java.exe" -jar "%~dp0'+plugin.replaceAll('/','\\')+'"\r\n');
    const settings='replace_package=ysm=com.elfmcys.ysm.proto,replace_package=^mixel=com.elfmcys.ysm.proto.mixel,indent=4:';
    run(protoc,['--proto_path='+join(dir,'src/main/proto'),'--plugin=protoc-gen-quickbuf='+cmd,'--quickbuf_out='+settings+out,...protos],
        {env:{...process.env,JAVA_HOME:java.dir,YSM_APK_PASSWORD:undefined}});
    return out;
}

export function compile(java,out,classpath,sources){
    run(java.bin('javac'),['-J-Dfile.encoding=UTF-8','--release','17','-encoding','UTF-8','-cp',classpath.join(delimiter),'-d',mkdir(out),...sources]);
    return out;
}

export function shade(file){
    const src=readFileSync(file,'utf8').replaceAll('us.hebi.quickbuf','com.elfmcys.quickbuf')
        .replaceAll('import org.jetbrains.annotations.Nullable;','').replaceAll('@Nullable','');
    writeFileSync(file,src);
}
