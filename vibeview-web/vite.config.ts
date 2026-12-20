import {defineConfig} from 'vite';
import {readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';
import {sevenZipPlugin} from './tools/sevenz.mjs';
import {version} from '../tools/project.mjs';
import {webSourceDigest,writeWebBuild} from '../tools/web-build.mjs';

// Worker and window fallbacks reference the same large, self-contained
// generated modules. Keep those assets byte-identical across both bundles.
function modulesChunk(id:string){
    const generated=id.replaceAll('\\','/').match(/\/(?:formats\/build|physics\/build\/browser)\/(codec|programs|sound|compiler|solver)\.mjs$/);
    if(generated)return 'ysm-'+generated[1];
}

export default defineConfig(({mode})=>{
    const platform=mode==='pages'||mode==='android'?mode:'local';
    const standalone=platform!=='local';
    const modules=['compiler.mjs','solver.mjs'].map(name=>existsSync(join(import.meta.dirname,'../physics/build/browser',name)));
    const portable=modules.every(Boolean);
    if(!portable && modules.some(Boolean))throw Error('缺少部分物理模块，请完成 physics/build-browser.mjs 构建');
    const formats=portable && ['codec.mjs','programs.mjs','sound.mjs'].every(name=>
        existsSync(join(import.meta.dirname,'../formats/build',name)));
    if(!formats && standalone)throw Error('独立构建需要完整的物理和格式模块，请先运行 node tools/build-shared.mjs');
    if(!formats)console.warn('未构建全部共享模块，桌面开发环境使用本机模型服务。');
    const aliases:Record<string,string>={
        '@toolbox/physics':join(import.meta.dirname,'src',portable?'browserPhysics.ts':'physicsBackend.ts')
    };
    if(!formats)for(const name of ['portable','produce'])aliases['./packed/'+name+'.ts']=join(import.meta.dirname,'src/serviceOnly.ts');
    let source:string;
    return {
        base:standalone?'./':'/',
        publicDir:standalone?false:'public',
        define:{__TOOLBOX_VERSION__:JSON.stringify(version),__TOOLBOX_PLATFORM__:JSON.stringify(platform),
            __TOOLBOX_JOLT__:portable,__TOOLBOX_FORMATS__:formats},
        resolve:{alias:aliases},
        worker:{format:'es',plugins:()=>[sevenZipPlugin()],rollupOptions:{output:{manualChunks:modulesChunk}}},
        optimizeDeps:{exclude:['sevenz-rust']},
        plugins:[sevenZipPlugin(),{name:'web-build-stamp',apply:'build',
            buildStart(){source=webSourceDigest()},
            writeBundle({dir}){
                if(!dir||webSourceDigest()!==source)this.error('前端源码在构建中发生变化，请重新构建');
                writeWebBuild(dir,platform,source);
            }
        },{name:'standalone-privacy',transformIndexHtml(){
            if(!standalone)return;
            // The APK has no INTERNET permission. Its WebView serves the two
            // local directory operations below from the user's SAF selection.
            const local=platform==='android'?'https://appassets.androidplatform.net/_device/':"'none'";
            return [{tag:'meta',injectTo:'head-prepend',attrs:{
                'http-equiv':'Content-Security-Policy',
                    content:"default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'none'; connect-src "+local+"; img-src 'self' blob: data:; media-src blob: data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'"
            }}];
        },generateBundle(_,bundle){
            if(!standalone)return;
            for(const file of Object.values(bundle)){
                if(file.type==='chunk' && file.code.includes('/api/'))
                    this.error('独立版包含本机服务接口，请检查 '+file.fileName);
            }
        }},{name:'local-portraits',configureServer(server){
            server.middlewares.use('/portraits/index.json',async (_req,res)=>{
                const files=await readdir(join(server.config.publicDir,'portraits'),{withFileTypes:true}).catch(()=>[]);
                const names=files.filter(f=>f.isFile()&&/^.+\.(png|webp|jpe?g)$/i.test(f.name)).map(f=>f.name);
                res.setHeader('Content-Type','application/json');
                res.end(JSON.stringify(names.sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))));
            });
        }}],
        build:{outDir:standalone?'dist-'+platform:'dist',rollupOptions:{output:{
            // Raw models need the math classes for mesh conversion. Only the gallery
            // and player need WebGL, so a failed model import can skip the renderer.
            manualChunks(id){
                if(id.endsWith('/three/build/three.core.js'))return 'three-core';
                if(id.endsWith('/three/build/three.module.js'))return 'three-webgl';
                return modulesChunk(id);
            }
        }}}
    };
});
