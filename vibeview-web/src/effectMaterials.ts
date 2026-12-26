import * as T from 'three';
import type {EffectInputs,EffectOutput,GeometryProgram} from './effectGpu';
import type {EffectDefinition,EffectCull} from './effectTypes';
import type {EffectPart,EffectSample} from './effectAssets';
import type {EffectInstance} from './effectFrame';
import {createGeometryProgram} from './effectShaders.ts';

type Surface=Extract<EffectDefinition,{bones:string[]}>;
type Blend=Extract<Surface,{kind:'geometry'}>['blend'];
const geometryVertex=`
    varying vec3 viewNormal,eye;
    varying vec2 skinUV;
    void main(){
        vec4 point=modelViewMatrix*vec4(position,1.);
        gl_Position=projectionMatrix*point;
        eye=-point.xyz;
        viewNormal=normalMatrix*normal;
        skinUV=uv;
    }`;

// One shader for the trusted, fixed-cost surface presets. Bind separate
// samplers for color (linear sampling), data maps and the unmodified scene.
const geometryFragment=`
    varying vec3 viewNormal,eye;
    varying vec2 skinUV;
    uniform sampler2D skin,detail,sceneColor;
    uniform vec4 tint,settings;
    uniform vec3 accent;
    uniform vec2 resolution;
    uniform int mode;
    uniform bool emission;
    void main(){
        vec4 base=texture2D(skin,skinUV);
        float opacity=base.a*tint.a;
        if(mode==0){
            if(opacity<.08)discard;
            gl_FragColor=vec4(settings.x,0.,0.,1.);
            return;
        }
        if(mode==1){
            vec4 light=settings.x>0.?texture2D(detail,skinUV):base*vec4(tint.rgb,1.);
            gl_FragColor=vec4(clamp(light.rgb*accent*(light.a*tint.a),0.,64.),0.);
            return;
        }
        vec2 author=vec2(skinUV.x,1.-skinUV.y);
        if(mode==2){
            vec4 flow=texture2D(detail,author);
            vec2 pixels=clamp((flow.rg*255.-128.)/127.,-1.,1.)*(settings.x*flow.a);
            vec2 p=gl_FragCoord.xy/resolution, q=p+pixels/resolution;
            vec2 edge=smoothstep(vec2(0.),vec2(.04),min(min(p,q),1.-max(p,q)));
            float fade=edge.x*edge.y;
            float strength=fade*flow.a*tint.a*smoothstep(0.,.1,length(pixels)*fade);
            if(!(strength>0.))discard;
            vec4 warped=texture2D(sceneColor,mix(p,q,fade));
            // Both samples already carry their transparent coverage.
            gl_FragColor=mix(texture2D(sceneColor,p),warped,strength);
            return;
        }
        if(mode==3&&settings.y>0.)opacity=tint.a;
        if(opacity<=0.)discard;
        vec3 glow=vec3(0.);
        vec4 fill=vec4(0.);
        if(mode==3){
            float edge=1.-min(abs(dot(normalize(viewNormal),normalize(eye))),1.);
            glow=accent*pow(edge,settings.x);
        }else if(mode==4){
            vec2 uv=vec2(.5)+vec2(.5,-.5)*normalize(viewNormal).xy;
            vec4 cap=texture2D(detail,uv);
            glow=cap.rgb*cap.a*accent;
        }else{
            float p=settings.x;
            if(p>=1.)discard;
            if(p>0.){
                float remaining=texture2D(detail,author).r-p;
                if(remaining<0.)discard;
                if(remaining<settings.y)glow=accent*(1.-remaining/settings.y);
            }
            if(settings.z>0.)fill=vec4(base.rgb*tint.rgb,1.)*opacity;
        }
        glow*=opacity;
        gl_FragColor=emission?vec4(glow*settings.w,0.):fill+vec4(glow,0.);
    }`;

export function parameter(i:EffectInstance,key:string,fallback:number){
    return i.params[key]?.[0]??fallback;
}
export function color(i:EffectInstance){
    return new T.Vector3().fromArray(i.params.color??[1,1,1]);
}
function configure(m:T.ShaderMaterial,blend:Blend|undefined,reversed:boolean){
    m.forceSinglePass=true;
    m.transparent=blend!==undefined;
    m.depthWrite=blend===undefined;
    m.depthTest=true;
    m.polygonOffset=true;
    m.polygonOffsetUnits=reversed?2:-2;
    if(blend===undefined||blend==='REPLACE_REFRACT')m.blending=T.NoBlending;
    else{
        m.blending=T.CustomBlending;
        m.blendSrc=blend==='ALPHA'||blend==='ADDITIVE'?T.SrcAlphaFactor:T.OneFactor;
        m.blendDst=blend==='ADDITIVE'||blend==='WEIGHTED_OIT'?T.OneFactor:T.OneMinusSrcAlphaFactor;
        m.blendSrcAlpha=blend==='ADDITIVE'?T.ZeroFactor:T.OneFactor;
        m.blendDstAlpha=blend==='ADDITIVE'?T.OneFactor:m.blendDst;
    }
}
export class EffectMaterials {
    private readonly uniforms={
        skin:{value:null as T.Texture|null},sceneColor:{value:null as T.Texture|null},
        detail:{value:null as T.Texture|null},resolution:{value:new T.Vector2()},mode:{value:0},
        tint:{value:new T.Vector4()},settings:{value:new T.Vector4()},emission:{value:false},accent:{value:new T.Vector3()},
    };
    private readonly preset=new T.ShaderMaterial({
        uniforms:this.uniforms,vertexShader:geometryVertex,fragmentShader:geometryFragment,
    });
    private readonly user=new Map<string,GeometryProgram|undefined>();
    private remaining=0;
    begin(input:EffectInputs){
        this.remaining=8192;
        const u=this.uniforms;
        u.skin.value=input.base;
        u.sceneColor.value=input.color;
        u.resolution.value.set(input.width,input.height);
    }
    release(){
        const u=this.uniforms;
        u.skin.value=u.detail.value=u.sceneColor.value=null;
    }
    private draw(input:EffectInputs,part:EffectPart,m:T.ShaderMaterial,cull:EffectCull,blend?:Blend){
        configure(m,blend,input.reversed);
        this.uniforms.tint.value.copy(part.tint);
        for(const mesh of part.meshes){
            if(--this.remaining<0)throw Error('单帧特效绘制过多，已跳过其余表面');
            const side=cull==='FRONT'?T.BackSide:cull==='BACK'||(cull==='AUTO'&&mesh.userData.cull)?T.FrontSide:T.DoubleSide;
            if(m.side!==side){m.side=side;m.needsUpdate=true}
            m.uniformsNeedUpdate=true;
            mesh.matrix.copy(part.matrix);
            mesh.matrixWorld.copy(part.matrix);
            const placeholder=mesh.material;
            mesh.material=m;
            try{input.renderer.render(mesh,input.camera)}
            finally{mesh.material=placeholder}
        }
    }
    mask(input:EffectInputs,sample:EffectSample){
        const u=this.uniforms;
        u.mode.value=0;
        for(const part of sample.parts.values()){
            if(!part.group||part.hiddenBase)continue;
            u.settings.value.x=part.group/255;
            this.draw(input,part,this.preset,'AUTO');
        }
    }
    glow(input:EffectInputs,sample:EffectSample){
        const u=this.uniforms;
        u.mode.value=1;
        const image=sample.assets.emissive;
        u.detail.value=image??null;
        u.settings.value.x=image?1:0;
        for(const [name,part] of sample.parts){
            if(part.hiddenBase)continue;
            const bloom=sample.frame.bones.get(name)?.bloom;
            if(!image&&!bloom)continue;
            u.accent.value.fromArray(bloom??[1,1,1]);
            if(u.accent.value.lengthSq())this.draw(input,part,this.preset,'AUTO','PREMULTIPLIED');
        }
    }
    surface(input:EffectInputs,sample:EffectSample,d:Surface,i:EffectInstance,out:EffectOutput){
        if(d.kind==='geometry'){
            const id=out+'/'+d.name;
            if(!this.user.has(id)){
                if(this.user.size>=96)throw Error('自定义几何程序数量超限');
                this.user.set(id,undefined);
                this.user.set(id,createGeometryProgram(d,input.effects!.snippets,out));
            }
            const program=this.user.get(id);
            if(!program)return;
            for(const name of d.bones){
                const part=sample.parts.get(name);
                if(!part?.meshes.length)continue;
                try{
                    program.update(input,i,part.group,part.tint);
                    const blend=out==='emission'?'PREMULTIPLIED':d.blend==='REPLACE_REFRACT'||
                        (d.blend==='WEIGHTED_OIT'&&out==='overlay')?'ALPHA':d.blend;
                    this.draw(input,part,program.material,d.cull_mode,blend);
                }finally{program.release?.()}
            }
            return;
        }
        const u=this.uniforms;
        const fetch=(key:string,cap=false)=>input.texture({key,slot:0,wrap:cap?'CLAMP':'REPEAT',
            filter:'LINEAR',color_space:cap?'COLOR':'DATA'});
        const settings=u.settings.value;
        settings.set(0,0,0,parameter(i,'bloom',0));
        u.accent.value.copy(color(i)).multiplyScalar(parameter(i,'intensity',1));
        u.emission.value=out==='emission';
        if(d.kind==='distortion'){
            u.mode.value=2;
            u.detail.value=fetch(d.flow_texture_key);
        }else if(d.kind==='fresnel'){
            u.mode.value=3;
            settings.x=parameter(i,'power',3);
        }else if(d.kind==='matcap'){
            u.mode.value=4;
            u.detail.value=fetch(d.matcap_texture_key,true);
        }else{
            u.mode.value=5;
            u.detail.value=fetch(d.noise_texture_key);
            settings.x=parameter(i,'progress',0);
            settings.y=parameter(i,'edge_width',.08);
            settings.z=Number(d.mode==='DISSOLVE');
        }
        for(const name of d.bones){
            const part=sample.parts.get(name);
            if(!part?.meshes.length)continue;
            if(d.kind==='fresnel')settings.y=Number(part.hiddenBase);
            if(d.kind==='distortion')settings.x=d.effect_scale*(sample.frame.bones.get(name)?.distortion??1);
            this.draw(input,part,this.preset,d.cull_mode,d.kind==='distortion'?'REPLACE_REFRACT':'PREMULTIPLIED');
        }
    }
    dispose(){
        this.preset.dispose();
        for(const program of this.user.values())program?.material.dispose();
        this.user.clear();
    }
}
