// Synthetic models only. Exercise the actual Three renderer in an isolated
// origin, with a JS-only fixture and no model service, disk build or network.
import assert from 'node:assert/strict';
import {createRequire} from 'node:module';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {join,relative,resolve} from 'node:path';
import {build} from 'vite';

const {chromium}=createRequire(import.meta.url)('playwright-core');
const web=resolve(import.meta.dirname,'..'),base=process.env.YSM_VISUAL_OUTPUT||join(web,'../.build-tools/browser');
mkdirSync(base,{recursive:true});
const out=mkdtempSync(join(base,'effects-core-')),entry=join(out,'entry.mjs');
console.log('Output',out);
const src=relative(out,join(web,'src')).replaceAll('\\','/');
writeFileSync(entry,'import {Viewport} from "'+src+'/scene.ts";window.Viewport=Viewport;'+
    'import {createClipPreview} from "'+src+'/captureSource.ts";window.createClipPreview=createClipPreview;');
const {output}=await build({root:web,mode:'pages',logLevel:'error',build:{write:false,rollupOptions:{input:entry}}});
const script=output.find(f=>f.type==='chunk'&&f.isEntry)?.fileName;
assert(script,'缺少特效测试入口');
const assets=new Map(output.map(file=>['/'+file.fileName,file.code??file.source]));
const browser=await chromium.launch({channel:'msedge',headless:true,args:['--mute-audio']});
try{
    const page=await browser.newPage({viewport:{width:440,height:330}});
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('console',m=>{if(m.type()==='error'){console.error(m.text());errors.push(m.text())}});
    await page.context().route('**/*',route=>{
        const url=new URL(route.request().url());
        if(url.origin!=='http://127.0.0.1')return route.abort();
        if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:
            '<!doctype html><meta charset="utf-8"><div id="view" style="width:400px;height:300px"></div>'+
            '<script type="module" src="/'+script+'"></script>'});
        const body=assets.get(url.pathname);
        if(body===undefined||!url.pathname.endsWith('.js'))return route.fulfill({status:404});
        return route.fulfill({contentType:'text/javascript',body});
    });
    await page.goto('http://127.0.0.1/');
    await page.waitForFunction(()=>!!window.Viewport);
    const inspect=async normalDepth=>{
        // Simulate a WebGL2 device without EXT_clip_control as well as
        // testing the device's native depth path.
        if(normalDepth){
            const get=WebGL2RenderingContext.prototype.getExtension;
            WebGL2RenderingContext.prototype.getExtension=function(name){
                return name==='EXT_clip_control'?null:get.call(this,name);
            };
        }
        const check=(condition,reason)=>{if(!condition)throw Error(reason)};
        const settle=()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
        const view=new Viewport(document.getElementById('view'));
        const reversed=view.renderer.capabilities.reversedDepthBuffer;
        check(!normalDepth||!reversed,'normal depth unavailable');
        const rgba=c=>c.getContext('2d').getImageData(0,0,c.width,c.height).data;
        function texture(...colors){
            const canvas=document.createElement('canvas');
            canvas.width=colors.length;canvas.height=1;
            canvas.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(colors.flat()),colors.length),0,0);
            return canvas.toDataURL();
        }
        const empty=texture([0,0,0,0]),skin=texture([70,0,0,255],[0,0,110,255]);
        const plane={name:'Panel',parent:'',pivot:[0,0,0],rotation:[],cubes:[{
            pos:[-1,-.65,0,1,-.65,0,1,.65,0,-1,.65,0],uv:[0,0,1,0,1,1,0,1],pi:[0,1,2,3],ui:[0,1,2,3]}]};
        const pin=(name,z)=>({name,pivot:[0,0,z],rotation:[],parent:'Panel',cubes:[]});
        const frame=(name,params={},bone)=>({time:1,instances:name?[{name,params,age:1,duration:2,progress:.5,args:[]}]:[],
            bones:new Map(bone?[['Panel',bone]]:[]),camera:{}});
        const image=(f,options={})=>rgba(f.render({width:400,height:300,antialias:false,...options}));
        const grab=()=>{const f=view.captureFrame();try{return image(f)}finally{f.dispose()}};
        const count=a=>a.reduce((n,v,i)=>n+Number(i%4===3&&v>0),0);
        const delta=(a,b)=>a.reduce((n,v,i)=>n+Number(Math.abs(v-b[i])>4),0);
        const notes=[],warn=message=>notes.push(message);
        const draw=async value=>{view.setEffectFrame(value);await settle();return grab()};
        await view.texture(skin);
        view.setGeometry([plane,pin('Near',-.45),pin('Far',.45)]);
        view.showGrid(false);view.fit();await settle();
        const original=grab(),pixels=count(original);
        check(pixels>10000,'empty control model');
        const config={textures:{flow:texture([255,128,0,255]),cap:texture([0,255,0,255]),
            noise:texture([0,0,0,255],[255,255,255,255])},bone_groups:{Panel:9},hide_base_bones:[],snippets:{},
            effects:[
                {name:'rim',kind:'fresnel'}, {name:'cap',kind:'matcap',matcap_texture_key:'cap'},
                {name:'warp',kind:'distortion',effect_scale:22,flow_texture_key:'flow'},
                {name:'ink',kind:'contour',style:'OUTLINE',groups:[9]},
                {name:'other',kind:'contour',style:'AURA',groups:[8]},
                ...['Near','Far'].map(name=>({name,kind:'star',points:[{bone:name,offset:[0,0,0]}],shape:'CROSS'})),
                {name:'burn',kind:'dissolve',mode:'DISSOLVE',noise_texture_key:'noise'},
            ].map(d=>({...d,bones:['Panel'],cull_mode:'NONE',parameters:[]}))};
        for(const d of config.effects)if(['star','contour'].includes(d.kind))delete d.bones;
        await view.setEffects({effects:config},'main','skin',warn);
        check(!delta(original,await draw(frame())),'static scene changed with dormant effects');
        const colors={color:[0,1,0],power:[.25],intensity:[.75]};
        const rim=delta(original,await draw(frame('rim',colors)));
        const cap=delta(original,await draw(frame('cap')));
        check(rim>pixels*.5&&cap>pixels*.9,'surface effects missing '+[rim,cap,pixels]);
        const warp=delta(original,await draw(frame('warp')));
        check(warp>1000,'refraction missing '+warp);
        check(!delta(original,await draw(frame('warp',{}, {distortion:0}))),'disabled distortion changed image');
        const ink=count(await draw(frame('ink',colors)))-pixels;
        check(ink>300&&!delta(original,await draw(frame('other',colors))),'contour group mask '+ink);
        const near=delta(original,await draw(frame('Near',colors)));
        const far=delta(original,await draw(frame('Far',colors)));
        check(near>40&&far===0,'occluded star '+[near,far]);
        const light=await draw(frame(undefined,{}, {bloom:[0,0,2]}));
        check(count(light)>pixels+100,'bone bloom missing');
        await view.setEffects({effects:{...config,hide_base_bones:['Panel']}},'main','skin',warn);
        check(!count(await draw(undefined)),'static shell leaked without effects');
        const burn=[];
        for(const p of [0,.5,1])burn.push(count(await draw(frame('burn',{progress:[p]}))));
        check(Math.abs(burn[0]-pixels)<3&&burn[1]>pixels*.35&&burn[1]<pixels*.65&&!burn[2],'dissolve '+burn);
        await view.texture(empty);
        await view.setEffects({emissive:{skin:texture([0,255,0,255])}},'main','skin',warn);
        view.fit();await settle();
        const glow=await draw(frame()),coverage=count(glow);
        check(coverage>pixels&&coverage<400*300&&glow[4*(150*400+200)+1]>120,'emissive-only coverage '+coverage);
        const frozen=view.captureFrame(),stream=view.captureStream();
        const proof=frozen.render({width:400,height:300}).toDataURL();
        const hd=image(frozen,{width:2048,height:1536,antialias:true});
        for(let x=1018;x<1030;x++)check(Math.abs(hd[(768*2048+x)*4+1]-glow[(150*400+200)*4+1])<4,'tile seam');
        view.setHiddenParts(new Set(['Panel']));
        await settle();
        check(count(image(stream))===0&&!delta(image(frozen),glow),'hidden parts affected frozen frame or leaked into stream');
        view.setHiddenParts();
        check(!count(await draw(frame(undefined,{}, {bloom:[0,0,0]}))),'disabled emissive');
        view.applyEffects(new Map([['Panel',{alpha:0,color:0xffffff,glow:-1}]]));
        check(!count(await draw(frame())),'animation transparency');
        view.applyEffects(new Map());
        view.poseFrame({clock:0,bones:new Map([['Panel',{position:[0,0,0],rotation:[0,0,0],scale:[0,1,1]}]])});
        check(!count(await draw(frame())),'zero-scale emissive');
        view.poseFrame({clock:0,bones:new Map()});
        check(!delta(glow,await draw(frame())),'restored emissive');
        const target={id:'player',geometry:{main:[plane]},textures:{skin:empty},
            emissive:{skin:texture([0,255,0,255])},animations:{test:{duration:1,loop:false,bones:{},
                timeline:[{time:.5,programs:["ysm.bone_bloom('Panel', 0);"]}]}}};
        const studio=await createClipPreview({view,target,key:'test',geometry:'main',skin:'skin',
            fps:24,signal:new AbortController().signal});
        const output={width:400,height:300,antialias:false};
        const frames=[0,.75,0].map(time=>count(rgba(studio.draw(time,output))));
        studio.dispose();
        check(frames[0]===coverage&&!frames[1]&&frames[2]===coverage,'independent clip seek '+frames);
        check(!delta(glow,grab()),'clip mutated live sample');
        stream.dispose();frozen.dispose();
        await view.setEffects({},'main','skin',warn);
        await view.texture(skin);
        check(!delta(original,await draw(undefined)),'previous model effects leaked');
        check(!notes.length,notes.join(' / '));
        check(view.renderer.info.memory.textures<6,'offscreen targets leaked '+view.renderer.info.memory.textures);
        check(!view.renderer.getContext().getError(),'WebGL error');
        view.dispose();view.renderer.forceContextLoss();
        return {proof,reversed,pixels,rim,cap,warp,ink,near,far,burn,coverage,frames};
    };
    const {proof,...native}=await page.evaluate(inspect,false);
    const {proof:_,...standard}=await page.evaluate(inspect,true);
    const report={native,standard};
    assert.deepEqual(errors,[]);
    writeFileSync(join(out,'emissive.png'),Buffer.from(proof.split(',')[1],'base64'));
    writeFileSync(join(out,'effects.json'),JSON.stringify(report,null,2));
    console.log(report);
}finally{await browser.close()}
