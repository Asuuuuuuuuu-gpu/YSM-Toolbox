import {defineConfig} from 'vite';
import {readdir} from 'node:fs/promises';
import {join} from 'node:path';

export default defineConfig({
    // The packaged application obtains this list from the local PreviewServer.
    plugins:[{name:'local-portraits',configureServer(server){
        server.middlewares.use('/portraits/index.json',async (_req,res)=>{
            const files=await readdir(join(server.config.publicDir,'portraits'),{withFileTypes:true}).catch(()=>[]);
            const names=files.filter(f=>f.isFile()&&/^.+\.(png|webp|jpe?g)$/i.test(f.name)).map(f=>f.name);
            res.setHeader('Content-Type','application/json');
            res.end(JSON.stringify(names.sort((a,b)=>a.localeCompare(b,'en',{numeric:true}))));
        });
    }}],
    build:{rollupOptions:{output:{
        // Raw models need the math classes for mesh conversion. Only the gallery
        // and player need WebGL, so a failed model import can skip the renderer.
        manualChunks(id){
            if(id.endsWith('/three/build/three.core.js'))return 'three-core';
            if(id.endsWith('/three/build/three.module.js'))return 'three-webgl';
        }
    }}}
});
