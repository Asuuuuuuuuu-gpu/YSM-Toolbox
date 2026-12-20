import {existsSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,join,relative} from 'node:path';
import {baseVersion,capture,dependency,revision,run,temp,text,tools,version} from '../tools/project.mjs';
import {architecture} from './package.mjs';

const src=import.meta.dirname;
function compilerEnv(arch,armTools){
    const vs=capture(join(process.env['ProgramFiles(x86)'],'Microsoft Visual Studio/Installer/vswhere.exe'),
        ['-utf8','-latest','-products','*','-requires','Microsoft.VisualStudio.Component.VC.Tools.x86.x64','-property','installationPath']);
    if(!vs)throw Error('需要 Visual Studio C++ 桌面开发组件与 Windows SDK');
    // The fixed VsDevCmd invocation is the only batch step. Pass paths to the
    // compiler directly, never interpolate toolchain or project paths here.
    const target=arch==='arm64'&&!armTools?'arm64':'amd64';
    const command='chcp 65001>nul && call "'+join(vs,'Common7/Tools/VsDevCmd.bat')+'" -no_logo -arch='+target+' -host_arch=amd64 >nul && set';
    const output=run(process.env.ComSpec,['/d','/s','/c',command],{stdio:['ignore','pipe','inherit'],encoding:'utf8',windowsVerbatimArguments:true});
    const env=Object.fromEntries([...output.matchAll(/^([^=\r\n]+)=(.*)$/gm)].map(([,key,value])=>[key.toUpperCase(),value]));
    if(arch==='arm64' && armTools){
        const dir=realpathSync(armTools);
        if(basename(dir)!==env.VCTOOLSVERSION.replace(/\\$/,'') || !existsSync(join(dir,'bin/Hostx64/arm64/cl.exe')) ||
           !existsSync(join(dir,'lib/arm64/libcmt.lib')))throw Error('请匹配当前 Visual Studio 工具集版本和 ARM64 运行库');
        env.PATH=join(dir,'bin/Hostx64/arm64')+';'+env.PATH;
        env.LIB=join(dir,'lib/arm64')+';'+env.LIB.replace(/\\x64(?=;|$)/gi,'\\arm64');
    }
    return env;
}

export function compile(arch,armTools,offline){
    const sdk='1.0.2903.40';
    const archive=dependency(join(tools,'desktop','Microsoft.Web.WebView2.'+sdk+'.complete.nupkg'),
        'https://api.nuget.org/v3-flatcontainer/microsoft.web.webview2/'+sdk+'/microsoft.web.webview2.'+sdk+'.nupkg',
        'EF128016DD1E51C59178C827ED5B8AA3322C57AFA8675D930F8109505542AD74',offline);
    const cwd=temp('desktop',arch+'-'),env=compilerEnv(arch,armTools);
    run('tar.exe',['-xf',archive,'-C',cwd,'build/native','LICENSE.txt','NOTICE.txt']);
    const native=join(cwd,'build/native');
    const fileVersion=baseVersion+'.'+revision;
    const manifest=text(join(src,'app.manifest')).replace('@arch@',arch==='x64'?'amd64':arch).replace('@fileVersion@',fileVersion);
    const rc=text(join(src,'App.rc')).replaceAll('@versionNumbers@',fileVersion.replaceAll('.',','))
        .replace('@fileVersion@',fileVersion).replaceAll('@version@',version);
    writeFileSync(join(cwd,'app.manifest'),manifest);
    writeFileSync(join(cwd,'App.rc'),rc);
    run('rc.exe',['/nologo','/I',src,'/fo','App.res','App.rc'],{cwd,env});
    const libs='windowsapp ole32 oleaut32 user32 shell32 shlwapi advapi32 gdi32 version winhttp dwmapi bcrypt comdlg32 uuid';
    run('cl.exe',['/nologo','/std:c++20','/utf-8','/W4','/MT','/EHsc','/O2','/DUNICODE','/D_UNICODE','/D_WIN32_WINNT=0x0A00',
        '/Zc:__cplusplus','/I',join(native,'include'),relative(cwd,join(src,'Main.cpp')),'/Fe:YSMToolbox.exe','/link','/SUBSYSTEM:WINDOWS',
        '/MANIFEST:EMBED','/MANIFESTINPUT:app.manifest','/DYNAMICBASE','/NXCOMPAT','/HIGHENTROPYVA',
        '/OPT:REF','/OPT:ICF','App.res',join(native,arch,'WebView2LoaderStatic.lib'),...libs.split(' ').map(lib=>lib+'.lib')],{cwd,env});
    if(architecture(join(cwd,'YSMToolbox.exe'))!==arch)throw Error('宿主架构不符');
    return cwd;
}
