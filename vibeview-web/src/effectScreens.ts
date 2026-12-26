import * as T from 'three';
import type {EffectDefinition,EffectResolution,ModelEffects} from './effectTypes.ts';
import type {EffectInputs,ScreenProgram} from './effectGpu.ts';
import {bindings,fragment,precision,preflight,shaderInputs} from './effectProgram.ts';
import {cameraPass} from './effectCamera.ts';

type Screen=Extract<EffectDefinition,{kind:'screen'}>;
type Pass='temp'|'temp2'|'composite';
const vertexShader=precision+'in vec3 position;void main(){ gl_Position=vec4(position.xy,0.,1.); }';
const composite=(remap:boolean)=>`
    // Composite ignores the author's alpha. Preserve the input coverage
    // rather than painting an opaque rectangle into transparent captures.
    float a=${remap?'c.a':'texelFetch(fxScene,ivec2(gl_FragCoord.xy),0).a'};
    fxColor=vec4(clamp(c.rgb,0.,1.)*a,a);
`;
function build(spec:Screen,kind:Pass,snippets:Record<string,string>){
    const name=spec[kind]!;
    const {code,remap}=fragment(spec,kind,snippets,name);
    const final=kind==='composite';
    const fragmentShader=shaderInputs(spec,kind)+code+`
        layout(location=0) out vec4 fxColor;
        void main(){
            vec4 c=fxClean(${final?'ysm_composite':'ysm_temp_pass'}(gl_FragCoord.xy*u_invViewportSize));
            ${final?composite(remap):'fxColor=clamp(c,-65504.,65504.);'}
        }`;
    const params=bindings(spec);
    const material=new T.RawShaderMaterial({glslVersion:T.GLSL3,vertexShader,fragmentShader,
        depthWrite:false,depthTest:false,blending:T.NoBlending,uniforms:params.uniforms});
    const prepare=preflight(material,'屏幕顶点',name);
    const resolution=kind==='temp2'?spec.resolution2??spec.resolution:spec.resolution;
    return {kind,material,params,prepare,resolution};
}

type Chain=ReturnType<typeof build>[];
const divisor=(resolution?:EffectResolution)=>resolution==='QUARTER'?4:resolution==='HALF'?2:1;
export function createScreenProgram():ScreenProgram{
    const camera=cameraPass(vertexShader);
    const quad=new T.Mesh(new T.PlaneGeometry(2,2),camera.material);
    quad.frustumCulled=false;
    const targets=new Map<string,T.WebGLRenderTarget>();
    const chains=new Map<Screen,Chain>();
    const specs=new Map<string,Screen>();
    let effects:ModelEffects|undefined;
    let size='',hdr:boolean|undefined;
    function clearTargets(){
        for(const t of targets.values())t.dispose();
        targets.clear();
    }
    function clearEffects(){
        for(const chain of chains.values())for(const pass of chain)pass.material.dispose();
        chains.clear();specs.clear();
    }
    function chainFor(spec:Screen,input:EffectInputs){
        const known=chains.get(spec);
        if(known)return known;
        if(chains.size>=32)throw Error('自定义屏幕程序过多');
        const chain:Chain=[];
        chains.set(spec,chain);
        try{
            if(spec.temp){
                const gl=input.renderer.getContext();
                hdr??=!!gl.getExtension('EXT_color_buffer_float')||!!gl.getExtension('EXT_color_buffer_half_float');
                if(!hdr)throw Error('设备不支持半浮点临时图');
            }
            for(const kind of ['temp','temp2','composite'] as const){
                if(!spec[kind])continue;
                const pass=build(spec,kind,input.effects!.snippets);
                chain.push(pass);
                pass.prepare(input.renderer);
            }
            return chain;
        }catch(e){
            for(const pass of chain)pass.material.dispose();
            chain.length=0;
            throw e;
        }
    }
    function target(input:EffectInputs,id:string,scale=1,floating=false){
        let t=targets.get(id);
        if(!t){
            t=new T.WebGLRenderTarget(Math.ceil(input.width/scale),Math.ceil(input.height/scale),{
                depthBuffer:false,type:floating?T.HalfFloatType:T.UnsignedByteType});
            targets.set(id,t);
        }
        input.renderer.setRenderTarget(t);
        if(!t.texture.userData.ready){
            const gl=input.renderer.getContext();
            if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE)throw Error('设备无法创建屏幕特效画面');
            t.texture.userData.ready=true;
        }
        return t;
    }
    function draw(input:EffectInputs,material:T.RawShaderMaterial){
        quad.material=material;
        material.uniformsNeedUpdate=true;
        input.renderer.render(quad,input.camera);
    }
    function render(input:EffectInputs){
        if(input.effects!==effects){
            clearEffects();effects=input.effects;
            for(const spec of effects?.effects??[])if(spec.kind==='screen')specs.set(spec.name,spec);
        }
        const dimensions=input.width+'x'+input.height;
        if(size!==dimensions){clearTargets();size=dimensions}
        let current=input.color,count=0;
        const destination=()=>target(input,current===targets.get('a')?.texture?'b':'a');
        for(const instance of input.frame.instances){
            const spec=specs.get(instance.name);
            if(!spec)continue;
            if(count>=4)break;
            try{
                if(spec.uses_player_mask&&!input.mask)throw Error('缺少玩家分组掩码');
                const passes=chainFor(spec,input);
                if(!passes.length)continue;
                let first:T.Texture|null=null,second:T.Texture|null=null;
                for(const pass of passes){
                    const {kind,material,params}=pass;
                    const scale=divisor(pass.resolution);
                    const dest=kind==='composite'?destination():target(input,kind+scale,scale,true);
                    try{
                        params.update(input,instance,dest.width,dest.height);
                        params.uniforms.fxScene.value=current;
                        params.uniforms.fx_temp.value=first;
                        params.uniforms.fx_temp2.value=second;
                        draw(input,material);
                    }finally{params.release()}
                    if(kind==='temp')first=dest.texture;
                    else if(kind==='temp2')second=dest.texture;
                    else current=dest.texture;
                }
                count++;
            }catch(e){input.warn('屏幕特效 '+spec.name.slice(0,64)+' · '+(e as Error).message)}
        }
        if(Object.values(input.frame.camera).some(c=>c&&c.intensity>0)){
            try{
                const dest=destination();
                camera.setup(input.frame,current);
                draw(input,camera.material);
                current=dest.texture;
            }catch(e){input.warn('镜头特效 · '+(e as Error).message)}
            finally{camera.release()}
        }
        return current;
    }
    function dispose(){
        clearTargets();clearEffects();effects=undefined;
        quad.geometry.dispose();camera.material.dispose();
    }
    return {render,releaseTargets:clearTargets,dispose};
}
