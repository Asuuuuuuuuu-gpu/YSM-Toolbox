import {defineConfig} from 'vite';
import {readdir} from 'node:fs/promises';
import {existsSync} from 'node:fs';
import {join} from 'node:path';

export default defineConfig(({mode})=>{
    const platform=mode==='pages'||mode==='android'||mode==='win32'?mode:'local';
    const standalone=platform!=='local';
    const modules=['compiler.mjs','solver.mjs'].map(name=>existsSync(join(import.meta.dirname,'../physics/build/browser',name)));
    const portable=modules.every(Boolean);
    if(!portable && modules.some(Boolean))throw Error('缺少部分物理模块，请完成 physics/build-browser.mjs 构建');
    if(!portable)console.warn('未构建浏览器物理模块，仅 Windows 完整版可用 Jolt。');
    return {
        base:standalone?'./':'/',
        publicDir:standalone?false:'public',
        define:{__TOOLBOX_PLATFORM__:JSON.stringify(platform),__TOOLBOX_JOLT__:portable},
        resolve:{alias:{'@toolbox/physics':join(import.meta.dirname,'src',portable?'browserPhysics.ts':'physicsBackend.ts')}},
        plugins:[{name:'standalone-privacy',transformIndexHtml(){
            if(!standalone)return;
            return [{tag:'meta',injectTo:'head-prepend',attrs:{
                'http-equiv':'Content-Security-Policy',
                content:"default-src 'self'; object-src 'none'; connect-src 'none'; img-src 'self' blob: data:; media-src blob: data:; style-src 'self' 'unsafe-inline'; base-uri 'none'; form-action 'none'"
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
            }
        }}}
    };
});
