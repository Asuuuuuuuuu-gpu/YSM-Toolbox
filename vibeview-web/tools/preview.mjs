// Shared loopback preview server and tiny fixtures for integration checks.
import {spawn} from 'node:child_process';
import {readFileSync,statSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import {createInterface} from 'node:readline';
import {join,resolve} from 'node:path';
import {zipSync} from 'fflate';
import {isolatedEnv} from '../../tools/project.mjs';
import {maxBytes,maxMembers} from '../src/archive.ts';

export const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64');
// Node has File, but not the browser FileReader needed by the raw PNG reader.
globalThis.FileReader??=class{
    async readAsDataURL(blob){
        this.result='data:'+(blob.type||'image/png')+';base64,'+Buffer.from(await blob.arrayBuffer()).toString('base64');
        this.onload();
    }
};

function serviceUrl(child){
    return new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>reject(Error('启动服务超时')),20000);
        child.once('error',e=>{clearTimeout(timer);reject(e)});
        child.once('exit',code=>{clearTimeout(timer);reject(Error('本地服务提前退出 '+code))});
        createInterface({input:child.stdout}).on('line',line=>{
            const address=line.match(/^YSM Toolbox (http:\/\/127\.0\.0\.1:\d+)$/)?.[1];
            if(address){clearTimeout(timer);resolve(address)}
        });
    });
}
export async function probe(files,sample){
    if(files.size>maxMembers||statSync(sample).size>maxBytes)throw Error('文件数量或大小超过本地服务上限');
    let total=0;
    const body=zipSync(Object.fromEntries(Array.from(files,([key,path])=>{
        total+=statSync(path).size;
        if(total>maxBytes)throw Error('源文件超过 256 MiB');
        return ['model/'+key,readFileSync(path)];
    })),{level:1});
    return withPreview(async call=>{
        const bytes=Buffer.from(await (await call('export/ysm-v3',body)).arrayBuffer());
        const game=await (await call('normalize',readFileSync(sample))).json();
        const local=await (await call('normalize',bytes)).json();
        return {bytes,game,local};
    });
}
export async function withPreview(operation,webRoot,isolatedTemp){
    const release=process.env.YSM_TEST_PACKAGE;
    const cwd=release?resolve(release):fileURLToPath(new URL('../../',import.meta.url));
    const java=release?join(cwd,'runtime'):process.env.JAVA_HOME;
    const exe=java?join(java,'bin','java.exe'):'java';
    const env=isolatedTemp && release?isolatedEnv():{...process.env};
    delete env.YSM_APK_PASSWORD;
    const flags=['-Dfile.encoding=UTF-8'];
    if(isolatedTemp && release){
        flags.push('-Djava.awt.headless=true','-Djava.io.tmpdir='+isolatedTemp);
    }
    const server=spawn(exe,[...flags,'-cp',release?'lib/*':'vibeview-core/build/install/vibeview-core/lib/*',
        'vibeview.core.PreviewServer',release?'native/ysm.dll':'vibeview-core/native/ysm.dll',webRoot??(release?'web':'vibeview-web/dist'),'0'],
        {cwd,env,windowsHide:true,stdio:['ignore','pipe','inherit']});
    try{
        const url=await serviceUrl(server);
        const call=async(endpoint,body,confirmation)=>{
            const headers={'Content-Type':'application/octet-stream'};
            if(confirmation)headers['X-YSM-Accept-Loss']=confirmation;
            const response=await fetch(url+'/api/'+endpoint,{method:'POST',redirect:'error',signal:AbortSignal.timeout(120000),
                headers,body});
            if(!response.ok)throw Error((await response.text()).slice(0,500));
            return response;
        };
        return await operation(call,url);
    }finally{
        if(server.pid && server.exitCode===null && !server.signalCode){
            await new Promise(resolve=>{server.once('exit',resolve);server.kill()});
        }
    }
}
