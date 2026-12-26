// Local WebGL2 integration test. No user models or file downloads.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdtempSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {tmpdir} from 'node:os';
import {createServer} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const out=mkdtempSync(join(tmpdir(),'ysm-shaders-'));
const server=await createServer({root:resolve(import.meta.dirname,'..'),configLoader:'runner',
    cacheDir:join(out,'vite'),server:{host:'127.0.0.1',hmr:false,watch:null}});
await server.listen();
const url=server.resolvedUrls.local[0];
const errors=[];

// Two white islands expose a dark fringe if a camera sample treats a
// transparent texel as black. Also check intentionally dark shader output.
async function transparentEdges(){
    const {Viewport}=await import('/src/scene.ts');
    const host=document.getElementById('host'),view=new Viewport(host);
    const settle=async()=>{for(let i=0;i<3;i++)await new Promise(requestAnimationFrame)};
    const check=(ok,message)=>{if(!ok)throw Error(message)};
    const color=hex=>{
        const c=document.createElement('canvas');
        c.width=c.height=1;
        const ctx=c.getContext('2d');
        ctx.fillStyle=hex;ctx.fillRect(0,0,1,1);
        return c.toDataURL();
    };
    const plane=(name,x)=>({name,parent:'',pivot:[0,0,0],rotation:[],cubes:[{
        pos:[x,-.6,0,x+.5,-.6,0,x+.5,.6,0,x,.6,0],uv:[0,0,1,0,1,1,0,1],pi:[0,1,2,3],ui:[0,1,2,3]}]});
    await view.texture(color('#fff'));
    view.setGeometry([plane('Left',-1),plane('Right',.5)]);
    view.showGrid(false);view.fit();view.alignAxis('Z');
    const shift='ysm_sample_scene(uv-vec2(.06,0.))';
    const post=body=>'vec4 ysm_composite(vec2 uv){'+body+'}';
    const screen=name=>({kind:'screen',name,composite:name,textures:[],parameters:[]});
    const effects={bone_groups:{},hide_base_bones:[],textures:{dark:color('#050505')},snippets:{
        bare:post('return '+shift+';'),wrapped:post('return ('+shift+');'),local:post('vec4 x='+shift+';return x;'),
        black:post('vec4 x='+shift+';x.rgb=vec3(0.);return x;'),dark:post('return ysm_sample_tex0(uv);'),
        body:'void ysm_fragment(out vec4 c){c=vec4(1.,0.,0.,.25);}'
    },effects:[...['bare','wrapped','local','black'].map(screen),
        {...screen('dark'),textures:[{slot:0,key:'dark',filter:'NEAREST',wrap:'CLAMP',color_space:'DATA'}]},
        {kind:'geometry',name:'body',fragment:'body',bones:['Left'],route:'OVERLAY',blend:'ALPHA',
            cull_mode:'NONE',parameters:[],textures:[]}]};
    const notes=[];
    await view.setEffects({effects},'main','skin',msg=>notes.push(msg));
    const draw=async(name,camera={})=>{
        view.setEffectFrame({time:1,instances:name?[{name,args:[],age:1,duration:0,progress:0,params:{}}]:[],
            camera,bones:new Map()});
        await settle();
    };
    const capture=background=>{
        const frame=view.captureFrame();
        try{
            const canvas=frame.render({width:400,height:300,background,antialias:false});
            return canvas.getContext('2d').getImageData(0,0,400,300).data;
        }finally{frame.dispose()}
    };
    const same=(a,b)=>a.every((v,i)=>v===b[i]);
    await draw();
    const white=capture();
    check(white.some(v=>v===255)&&white[3]===0,'empty fixture or lost transparency');
    await draw('bare');
    const moved=capture();
    check(!same(white,moved),'no UV displacement');
    for(const name of ['wrapped','local']){
        await draw(name);check(same(moved,capture()),'broken coverage '+name);
    }
    for(const channel of ['radial_blur','chromatic_aberration']){
        await draw(undefined,{[channel]:{intensity:1}});
        check(same(white,capture()),'transparent fringe '+channel);
        check(capture('#ffffff').every(v=>v===255),'opaque background '+channel);
    }
    for(const [name,rgb] of [['black',0],['dark',5]]){
        await draw(name);
        check(capture().every((v,i)=>v===(i%4===3?white[i]:white[i]?rgb:0)),'lost dark pixels '+name);
    }
    const memory=()=>view.renderer.info.memory.textures;
    view.setEffectFrame(undefined);await settle();
    const idle=memory();
    await draw('bare');
    const active=memory();
    const programs=view.renderer.info.programs.length;
    for(let i=0;i<3;i++){
        await draw();await draw('bare');
        check(memory()===active&&view.renderer.info.programs.length===programs,'pulse resources grew');
    }
    await draw();
    host.style.width='300px';host.style.height='200px';await settle();
    check(memory()===idle&&view.renderer.info.programs.length===programs,'stale render targets after resize');
    await draw('body');
    const geometry=memory();
    await draw('bare');await draw('body');
    check(memory()===geometry,'geometry kept screen buffers');
    await draw('bare');await draw();
    view.setQuality(0,.5);await settle();
    check(memory()===idle,'stale targets after display scale change');
    check(!notes.length&&!view.renderer.getContext().getError(),'unexpected GL error '+notes);
    view.dispose();view.renderer.forceContextLoss();
    return {idle,active,geometry};
}

let browser;
try{
    browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio','--disable-background-networking']});
    for(const fallback of [false,true]){
        const page=await browser.newPage({viewport:{width:400,height:300},deviceScaleFactor:fallback?1:2});
        page.on('pageerror',e=>errors.push(e.message));
        page.on('console',m=>{if(m.type()==='error')errors.push(m.text())});
        await page.route('**/*',r=>{
            const path=new URL(r.request().url());
            if(path.origin!==new URL(url).origin)return r.abort();
            if(path.pathname==='/')return r.fulfill({contentType:'text/html',body:
                '<!DOCTYPE html><style>*{margin:0}</style><div id="host" style="width:400px;height:300px"></div>'});
            return r.continue();
        });
        await page.goto(url);
        const result=await page.evaluate(async fallback=>{
            if(fallback){
                const get=WebGL2RenderingContext.prototype.getExtension;
                WebGL2RenderingContext.prototype.getExtension=function(name){
                    return /^EXT_color_buffer_(half_)?float$/.test(name)?null:get.call(this,name);
                };
            }
            const {Viewport}=await import('/src/scene.ts');
            const view=new Viewport(document.getElementById('host'));
            const gl=view.renderer.getContext();
            const hdr=!!gl.getExtension('EXT_color_buffer_float')||!!gl.getExtension('EXT_color_buffer_half_float');
            const settle=async()=>{for(let i=0;i<3;i++)await new Promise(requestAnimationFrame)};
            const skin=document.createElement('canvas');
            skin.width=skin.height=1;
            skin.getContext('2d').fillRect(0,0,1,1);
            const plane={name:'Panel',parent:'',pivot:[0,0,0],rotation:[],cubes:[{
                pos:[-1,-.65,0,1,-.65,0,1,.65,0,-1,.65,0],uv:[0,0,1,0,1,1,0,1],pi:[0,1,2,3],ui:[0,1,2,3]}]};
            await view.texture(skin.toDataURL());
            view.setGeometry([plane]);view.showGrid(false);view.fit();
            const notes=[];
            const surface=name=>({kind:'geometry',name,bones:['Panel'],fragment:name,route:'OVERLAY',blend:'WEIGHTED_OIT',
                cull_mode:'NONE',textures:[],parameters:[]});
            const screen=name=>({kind:'screen',name,textures:[],parameters:[],composite:name});
            const effects={bone_groups:{},hide_base_bones:['Panel'],textures:{},snippets:{
                red:'void ysm_fragment(out vec4 c){c=vec4(1.,0.,0.,.25);}',
                blue:'void ysm_fragment(out vec4 c){c=vec4(0.,0.,1.,.25);}',
                blocked:'#include "x"\nvec4 ysm_composite(vec2 p){return vec4(0.);}',
                malformed:'vec4 ysm_composite(vec2 p){return vec3(0.);}',
                green:'vec4 ysm_composite(vec2 p){return vec4(0.,1.,0.,1.);}',
            },effects:[surface('red'),surface('blue'),screen('blocked'),screen('malformed'),screen('green')]};
            await view.setEffects({effects},'main','skin',msg=>notes.push(msg));
            const sample=async names=>{
                view.setEffectFrame({time:0,bones:new Map(),camera:{},instances:names.map(name=>
                    ({name,params:{},args:[],age:0,duration:0,progress:0}))});
                await settle();
                const frame=view.captureFrame();
                try{
                    const image=frame.render({width:400,height:300,antialias:false});
                    const ctx=image.getContext('2d');
                    return {center:[...ctx.getImageData(200,150,1,1).data],corner:[...ctx.getImageData(0,0,1,1).data],
                        png:image.toDataURL()};
                }finally{frame.dispose()}
            };
            const a=await sample(['red','blue']),b=await sample(['blue','red']);
            const c=await sample(['red','blue','blocked','malformed','green']);
            const error=gl.getError();
            view.dispose();view.renderer.forceContextLoss();
            return {hdr,notes,error,a:a.center,b:b.center,c:c.center,corner:c.corner,png:a.png};
        },fallback);
        const {png,...report}=result;
        console.log(report);
        writeFileSync(join(out,(fallback?'fallback':'weighted')+'.png'),Buffer.from(png.split(',')[1],'base64'));
        assert.equal(result.hdr,!fallback,'Native test needs half-float color buffers');
        assert.equal(result.error,0);
        assert.deepEqual(result.corner,[0,0,0,0]);
        const near=(a,b)=>a.every((v,i)=>Math.abs(v-b[i])<=3);
        // Two equal 25% layers: weighted sums opacity, ordinary alpha uses 1-.75².
        assert(near(result.a,fallback?[109,0,146,112]:[128,0,128,128]));
        assert(near(result.b,fallback?[146,0,109,112]:[128,0,128,128]));
        assert(near(result.c,[0,255,0,fallback?112:128]));
        assert.equal(result.notes.some(m=>m.includes('加权透明')),fallback);
        assert(result.notes.some(m=>m.includes('blocked')&&m.includes('预处理')));
        assert(result.notes.some(m=>m.includes('malformed')&&m.includes('编译失败')));
        if(!fallback)console.log('Transparent edges and HiDPI',await page.evaluate(transparentEdges));
        await page.close();
    }
    assert.deepEqual(errors,[]);
    console.log('Verified geometry, fallback and shader isolation',out);
}finally{
    await browser?.close();
    await server.close();
}
