import * as T from 'three';
import type {EffectSample} from './effectAssets';
import type {EffectInputs,EffectOutput,ScreenProgram} from './effectGpu';
import {EffectMaterials,parameter} from './effectMaterials.ts';
import {EffectDetails} from './effectDetails.ts';
import {createScreenProgram} from './effectShaders.ts';

const quadVertex='varying vec2 point;void main(){point=uv;gl_Position=vec4(position.xy,0.,1.);}';
function pass(fragment:string,uniforms:Record<string,T.IUniform>){
    return new T.ShaderMaterial({depthWrite:false,depthTest:false,blending:T.NoBlending,uniforms,
        vertexShader:quadVertex,fragmentShader:'varying vec2 point;\n'+fragment});
}
function add(m:T.ShaderMaterial){
    m.transparent=true;
    m.blending=T.CustomBlending;
    m.blendSrc=m.blendDst=T.OneFactor;
    m.blendSrcAlpha=T.ZeroFactor;m.blendDstAlpha=T.OneFactor;
    return m;
}
const sampler=()=>({value:null as T.Texture|null});
const sizeError='特效画面超出设备限制，请降低分辨率或关闭特效';
function needs(sample:EffectSample){
    let mask=false,contour=false,star=false,weighted=false,screen=Object.keys(sample.frame.camera).length>0;
    let glow=!!sample.assets.emissive;
    for(const b of sample.frame.bones.values())if(b.bloom?.some(x=>x>0)){glow=true;break}
    let surface=false;
    for(const i of sample.frame.instances){
        const d=sample.assets.definitions.get(i.name);
        if(!d)continue;
        if(d.kind==='screen'){screen=true;mask||=d.uses_player_mask}
        else if(d.kind==='contour')mask=contour=true;
        else{
            if(d.kind==='star')star=true;
            else surface=true;
            if(d.kind==='geometry'){
                glow||=d.route!=='OVERLAY';
                weighted||=d.blend==='WEIGHTED_OIT'&&d.route!=='EMISSION';
            }else glow||=parameter(i,'bloom',0)>0;
        }
    }
    return {mask,contour,star,surface,weighted,glow,screen};
}
type Camera=T.PerspectiveCamera|T.OrthographicCamera;

// Own the intermediate buffers for exactly one viewport or capture. The
// original color and depth never become attachments of a pass reading them.
export class EffectRenderer {
    private readonly resources=new Map<string,T.WebGLRenderTarget>();
    private readonly materials=new EffectMaterials();
    private readonly details=new EffectDetails();
    private screens?:ScreenProgram;
    private readonly seed=pass(`
        uniform sampler2D zMap,source;
        uniform bool fill;
        void main(){
            gl_FragDepth=texelFetch(zMap,ivec2(gl_FragCoord.xy),0).r;
            gl_FragColor=fill?texture2D(source,point):vec4(0.);
        }`,{zMap:sampler(),source:sampler(),fill:{value:false}});
    private readonly finish=pass(`
        uniform sampler2D source;
        void main(){
            vec4 p=texture2D(source,point);
            // Additive light needs coverage on transparent exports. A
            // zero-energy pixel never turns the empty background opaque.
            p.a=max(p.a,max(max(p.r,p.g),p.b));
            gl_FragColor=p;
        }`,{source:sampler()});
    private readonly blur=pass(`
        uniform sampler2D source;
        uniform vec2 stepSize;
        void main(){
            vec2 e=stepSize;
            vec3 sum=texture2D(source,point).rgb*4.;
            sum+=texture2D(source,point+e).rgb+texture2D(source,point-e).rgb;
            e.y=-e.y;
            sum+=texture2D(source,point+e).rgb+texture2D(source,point-e).rgb;
            gl_FragColor=vec4(sum*.125,0.);
        }`,{source:sampler(),stepSize:{value:new T.Vector2()}});
    private readonly bloom=add(pass(`
        uniform sampler2D core,soft;
        void main(){
            vec3 light=texture2D(core,point).rgb+texture2D(soft,point).rgb*.33;
            light=clamp(light,0.,64.);
            gl_FragColor=sRGBTransferOETF(vec4(light/(1.+.8*light),0.));
        }`,{core:sampler(),soft:sampler()}));
    private readonly resolve=pass(`
        uniform sampler2D accum,opacity;
        void main(){
            vec4 value=texture2D(accum,point);
            if(value.a<=0.||any(isinf(value))||any(isnan(value)))discard;
            float coverage=clamp(texture2D(opacity,point).r,0.,1.);
            gl_FragColor=vec4(clamp(value.rgb/value.a,0.,1.)*coverage,coverage);
        }`,{accum:sampler(),opacity:sampler()});
    private readonly quad=new T.Mesh(new T.PlaneGeometry(2,2),this.finish);
    private host?:T.WebGLRenderer;
    private limit=0;
    private hdr=false;
    constructor(){
        this.quad.frustumCulled=false;
        this.seed.depthWrite=this.seed.depthTest=true;
        this.resolve.transparent=this.resolve.premultipliedAlpha=true;
        this.resolve.blending=T.NormalBlending;
    }
    private clearTargets(){
        for(const target of this.resources.values())target.dispose();
        this.resources.clear();
    }
    // A pulse can finish before the next resize. There may be no render()
    // while idle, but the old HiDPI buffers can never serve the new size.
    resize(width:number,height:number){
        const base=this.resources.get('base');
        if(!base||base.width===width&&base.height===height)return;
        this.clearTargets();
        this.screens?.releaseTargets();
    }
    checkSize(renderer:T.WebGLRenderer,width:number,height:number,sample:EffectSample){
        if(this.host!==renderer){
            const gl=renderer.getContext();
            this.limit=Math.min(renderer.capabilities.maxTextureSize,gl.getParameter(gl.MAX_RENDERBUFFER_SIZE));
            this.hdr=!!gl.getExtension('EXT_color_buffer_float')||!!gl.getExtension('EXT_color_buffer_half_float');
            this.host=renderer;
        }
        // Keep allocation bounded even when a document supplies many
        // overlapping programs. Reject oversize captures before GPU uploads.
        const {mask,glow,weighted,screen}=needs(sample);
        const bytes=20+(mask?8:0)+(glow?16:0)+(weighted?20:0)+(screen?24:0);
        if(width>this.limit||height>this.limit||width*height*bytes>448*1024*1024)throw Error(sizeError);
        return bytes;
    }
    private target(id:string,w:number,h:number,options:T.RenderTargetOptions={}){
        let t=this.resources.get(id);
        if(!t||t.width!==w||t.height!==h||t.samples!==(options.samples??0)){
            t?.dispose();
            t=new T.WebGLRenderTarget(w,h,{depthBuffer:false,...options});
            if(id==='base')t.depthTexture=new T.DepthTexture(w,h,T.UnsignedIntType);
            this.resources.set(id,t);
        }
        return t;
    }
    private draw(input:EffectInputs,material:T.ShaderMaterial){
        this.quad.material=material;
        material.uniformsNeedUpdate=true;
        input.renderer.render(this.quad,input.camera);
    }
    private bind(renderer:T.WebGLRenderer,target:T.WebGLRenderTarget){
        renderer.setRenderTarget(target);
        if(target.texture.userData.ready)return;
        const gl=renderer.getContext();
        if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error(sizeError);
        target.texture.userData.ready=true;
    }
    private initialize(input:EffectInputs,target:T.WebGLRenderTarget,fill=false){
        this.bind(input.renderer,target);
        this.seed.uniforms.source.value=input.color;
        this.seed.uniforms.zMap.value=input.depth;
        this.seed.uniforms.fill.value=fill;
        // This Three version swaps ALWAYS and NEVER for reverse-Z too.
        this.seed.depthFunc=input.reversed?T.NeverDepth:T.AlwaysDepth;
        this.seed.colorWrite=target.textures.length===1;
        if(!this.seed.colorWrite){
            // An MRT has no single RGBA seed. Clear both accumulators and
            // copy only the immutable scene depth.
            const r=input.renderer,color=r.getClearColor(new T.Color()),alpha=r.getClearAlpha();
            r.setClearColor(0,0);r.clear();r.setClearColor(color,alpha);
        }
        this.draw(input,this.seed);
    }
    private surfaces(input:EffectInputs,sample:EffectSample,out:EffectOutput){
        for(const i of sample.frame.instances){
            const d=sample.assets.definitions.get(i.name);
            if(!d||!('bones' in d))continue;
            if(d.kind==='geometry'){
                const weighted=this.hdr&&d.blend==='WEIGHTED_OIT';
                if(out==='emission'?d.route==='OVERLAY':d.route==='EMISSION'||weighted!==(out==='weighted'))continue;
            }else if(out==='weighted'||out==='emission'&&parameter(i,'bloom',0)<=0)continue;
            try{this.materials.surface(input,sample,d,i,out)}
            catch(error){input.warn(error instanceof Error?error.message:'几何特效无法绘制')}
        }
    }
    private softGlow(input:EffectInputs,core:T.WebGLRenderTarget,work:T.WebGLRenderTarget){
        const chain:T.WebGLRenderTarget[]=[];
        let source=core;
        const blur=(dest:T.WebGLRenderTarget,additive:boolean)=>{
            this.bind(input.renderer,dest);
            this.blur.uniforms.source.value=source.texture;
            this.blur.uniforms.stepSize.value.set(1/source.width,1/source.height);
            if(additive)add(this.blur);
            else{this.blur.transparent=false;this.blur.blending=T.NoBlending}
            this.draw(input,this.blur);
            source=dest;
        };
        for(let i=0;i<4&&Math.min(source.width,source.height)>1;i++){
            const next=this.target('glow'+i,Math.ceil(source.width/2),Math.ceil(source.height/2),{type:core.texture.type});
            chain.push(next);blur(next,false);
        }
        for(let i=chain.length-2;i>=0;i--)blur(chain[i],true);
        this.bind(input.renderer,work);
        this.bloom.uniforms.core.value=core.texture;
        this.bloom.uniforms.soft.value=source.texture;
        this.draw(input,this.bloom);
    }
    render(renderer:T.WebGLRenderer,scene:T.Scene,camera:Camera,sample:EffectSample,width:number,height:number,antialias:boolean){
        const bytes=this.checkSize(renderer,width,height,sample);
        const plan=needs(sample),{assets,frame,base,position}=sample;
        const previous=renderer.getRenderTarget(),auto=renderer.autoClear;
        const samples=antialias&&width*height*(bytes+32)<=384*1024*1024?Math.min(4,renderer.capabilities.maxSamples):0;
        if(antialias&&!samples)assets.warn('特效画面较大，已关闭多重采样抗锯齿');
        const original=this.target('base',width,height,{depthBuffer:true,resolveDepthBuffer:true,samples});
        const active=new Set<string>(['base','work']);
        if(plan.mask)active.add('mask');
        if(plan.weighted)active.add('weighted');
        if(plan.glow)for(const name of ['emission','glow0','glow1','glow2','glow3'])active.add(name);
        if(plan.screen)active.add('screen');
        else if(this.resources.has('screen'))this.screens?.releaseTargets();
        for(const [id,t] of this.resources)if(!active.has(id)){t.dispose();this.resources.delete(id)}
        try{
            this.bind(renderer,original);
            renderer.autoClear=true;
            renderer.render(scene,camera);
            renderer.autoClear=false;
            const input:EffectInputs={width,height,renderer,camera,reversed:renderer.capabilities.reversedDepthBuffer,
                color:original.texture,depth:original.depthTexture!,position,base,frame,effects:assets.effects,
                texture:assets.texture,warn:assets.warn};
            this.materials.begin(input);
            if(plan.mask){
                const mask=this.target('mask',width,height,{depthBuffer:true,minFilter:T.NearestFilter,magFilter:T.NearestFilter});
                this.initialize(input,mask);
                this.materials.mask(input,sample);
                input.mask=mask.texture;
            }
            const work=this.target('work',width,height,{depthBuffer:true});
            this.initialize(input,work,true);
            if(plan.surface)this.surfaces(input,sample,'overlay');
            if(plan.weighted){
                if(this.hdr){
                    const weighted=this.target('weighted',width,height,{depthBuffer:true,count:2,type:T.HalfFloatType});
                    this.initialize(input,weighted);
                    this.surfaces(input,sample,'weighted');
                    this.bind(renderer,work);
                    this.resolve.uniforms.accum.value=weighted.textures[0];
                    this.resolve.uniforms.opacity.value=weighted.textures[1];
                    this.draw(input,this.resolve);
                }else input.warn('当前设备不支持浮点混合，加权透明已改用普通透明叠加');
            }
            if(plan.star)this.details.stars(input,sample,false);
            if(plan.glow){
                if(!this.hdr)input.warn('当前设备不支持浮点泛光，已限制光晕亮度');
                const emission=this.target('emission',width,height,{depthBuffer:true,type:this.hdr?T.HalfFloatType:T.UnsignedByteType});
                this.initialize(input,emission);
                this.materials.glow(input,sample);
                this.surfaces(input,sample,'emission');
                if(plan.star)this.details.stars(input,sample,true);
                this.softGlow(input,emission,work);
            }
            if(plan.contour)this.details.contours(input,sample);
            let result=work.texture;
            if(plan.screen){
                const target=this.target('screen',width,height);
                this.bind(renderer,target);
                this.finish.uniforms.source.value=result;
                this.draw(input,this.finish);
                try{
                    this.screens??=createScreenProgram();
                    result=this.screens.render({...input,color:target.texture});
                }catch(error){input.warn(error instanceof Error?error.message:'屏幕特效无法绘制')}
            }
            renderer.setRenderTarget(previous);
            renderer.autoClear=false;
            this.finish.uniforms.source.value=result;
            this.draw(input,this.finish);
        }finally{
            this.materials.release();
            this.details.release();
            this.seed.uniforms.zMap.value=this.seed.uniforms.source.value=null;
            this.finish.uniforms.source.value=this.blur.uniforms.source.value=null;
            this.bloom.uniforms.core.value=this.bloom.uniforms.soft.value=null;
            this.resolve.uniforms.accum.value=this.resolve.uniforms.opacity.value=null;
            renderer.setRenderTarget(previous);
            renderer.autoClear=auto;
        }
    }
    dispose(){
        this.clearTargets();
        this.materials.dispose();this.details.dispose();this.screens?.dispose();
        for(const p of [this.seed,this.finish,this.blur,this.bloom,this.resolve])p.dispose();
        this.quad.geometry.dispose();
    }
}
