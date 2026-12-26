import * as T from 'three';
import {parameter,color} from './effectMaterials.ts';
import type {EffectInputs} from './effectGpu';
import type {EffectSample} from './effectAssets';

const starVertex=`
    uniform vec3 center;
    uniform vec2 size;
    uniform vec4 profile;
    void main(){
        vec2 pixel=center.xy+position.xy*max(24.,profile.x+6.);
        gl_Position=vec4(2.*pixel/size-1.,0.,1.);
    }`;
const starFragment=`
    uniform sampler2D zMap;
    uniform vec3 center,radiance;
    uniform vec4 profile;
    uniform bool both;
    uniform float signZ;
    bool blocked(vec2 p){
        return signZ*(center.z-texelFetch(zMap,ivec2(p),0).r)>1e-6;
    }
    float streak(vec2 p){
        p=abs(p);
        float h=clamp(1.-p.x/profile.x,0.,1.);
        float coverage=clamp(.5*(profile.y+1.)-p.y,0.,min(1.,profile.y));
        float beam=coverage*.63*h*h/(1.+.028*p.x);
        return beam+.18*min(profile.y,1.)*exp2(-.55*p.y*p.y-.16*p.x)*h;
    }
    void main(){
        if(blocked(center.xy)||blocked(gl_FragCoord.xy))discard;
        vec2 d=gl_FragCoord.xy-center.xy;
        float r=length(d);
        vec2 along=profile.zw;
        vec2 p=vec2(dot(d,along),dot(d,vec2(-along.y,along.x)));
        float glow=.8*exp2(-.55*r)*(1.-smoothstep(16.,23.,r));
        gl_FragColor=vec4(radiance*(glow+streak(p)+(both?streak(p.yx):0.)),0.);
    }`;

const contourFragment=`
    uniform sampler2D styles,groups,zMap;
    uniform float signZ;
    uniform int reach;
    int groupId(ivec2 p){return int(texelFetch(groups,p,0).r*255.+.5);}
    float depthAt(ivec2 p){return signZ*texelFetch(zMap,p,0).r;}
    vec4 tintAt(int id){return texelFetch(styles,ivec2(id,0),0);}
    vec4 styleAt(int id){return texelFetch(styles,ivec2(id,1),0);}
    void main(){
        ivec2 p=ivec2(gl_FragCoord.xy),size=textureSize(groups,0);
        int own=groupId(p);
        vec4 rule=styleAt(own);
        bool inside=rule.w>0.;
        if(inside?rule.z!=0.:reach==0)discard;
        int radius=inside?3:reach, chosen=0;
        float nearest=17., order=256., depth=depthAt(p);
        vec2 outward=vec2(0.);
        for(int y=-radius;y<=radius;y++)for(int x=-radius;x<=radius;x++){
            ivec2 q=p+ivec2(x,y);
            float d=float(x*x+y*y);
            if(d==0.||d>float(radius*radius)||d>nearest||
                any(lessThan(q,ivec2(0)))||any(greaterThanEqual(q,size)))continue;
            int id=groupId(q);
            vec4 candidate=styleAt(id);
            if(inside){
                if(candidate.w==0.&&depthAt(q)>=depth)outward+=normalize(vec2(x,y));
            }else if(candidate.z*candidate.z>=d&&depthAt(q)<=depth&&
                (d<nearest||candidate.w<order)){
                chosen=id;
                nearest=d;
                order=candidate.w;
            }
        }
        if(inside){
            if(dot(outward,outward)<.0001)discard;
            vec4 shade=tintAt(own);
            float rim=smoothstep(.02,.76,dot(normalize(outward),rule.xy));
            gl_FragColor=vec4(shade.rgb*(rim*shade.a),0.);
        }else{
            if(chosen==0)discard;
            vec4 shade=tintAt(chosen);
            if(styleAt(chosen).z==4.)shade.a*=1.-smoothstep(1.,5.,sqrt(nearest));
            gl_FragColor=vec4(shade.rgb*shade.a,shade.a);
        }
    }`;
const allGroups=Array.from({length:255},(_,i)=>i+1);
const overlay={transparent:true,premultipliedAlpha:true,depthWrite:false,depthTest:false};
export class EffectDetails {
    private readonly vertices=new T.PlaneGeometry(2,2);
    private readonly styles=new Float32Array(256*8);
    private readonly table=new T.DataTexture(this.styles,256,2,T.RGBAFormat,T.FloatType);
    private readonly contour=new T.ShaderMaterial({...overlay,
        uniforms:{styles:{value:this.table},groups:{value:null},zMap:{value:null},signZ:{value:1},reach:{value:0}},
        vertexShader:'void main(){gl_Position=vec4(position.xy,0.,1.);}',fragmentShader:contourFragment});
    private readonly star=new T.ShaderMaterial({...overlay,
        uniforms:{zMap:{value:null},size:{value:new T.Vector2()},signZ:{value:1},center:{value:new T.Vector3()},
            profile:{value:new T.Vector4()},radiance:{value:new T.Vector3()},both:{value:false}},
        vertexShader:starVertex,fragmentShader:starFragment});
    private readonly quad=new T.Mesh(this.vertices,this.star);
    constructor(){this.quad.frustumCulled=false}
    contours(input:EffectInputs,sample:EffectSample){
        this.styles.fill(0);
        let rank=0,reach=0;
        for(const i of sample.frame.instances){
            const d=sample.assets.definitions.get(i.name);
            if(d?.kind!=='contour')continue;
            const tint=color(i),alpha=parameter(i,'opacity',1);
            if(alpha<=0||(d.style==='RIM'&&!tint.lengthSq()))continue;
            const a=-T.MathUtils.degToRad(parameter(i,'direction',-135));
            const extent=d.style==='OUTLINE'?2:d.style==='AURA'?4:0;
            for(const id of d.groups.length?d.groups:allGroups){
                const at=id*4+1024;
                if(this.styles[at+3])continue;
                this.styles.set([tint.x,tint.y,tint.z,alpha],id*4);
                this.styles.set([Math.cos(a),Math.sin(a),extent,++rank],at);
                reach=Math.max(reach,extent);
            }
            if(rank===255)break;
        }
        if(!rank)return;
        this.table.needsUpdate=true;
        const u=this.contour.uniforms;
        u.reach.value=reach;u.zMap.value=input.depth;u.groups.value=input.mask;
        u.signZ.value=input.reversed?-1:1;
        this.quad.material=this.contour;
        input.renderer.render(this.quad,input.camera);
    }
    stars(input:EffectInputs,sample:EffectSample,emission:boolean){
        let count=0;
        const {width,height,reversed,camera}=input;
        const u=this.star.uniforms;
        u.zMap.value=input.depth;
        u.size.value.set(width,height);
        u.signZ.value=reversed?-1:1;
        this.quad.material=this.star;
        const pos=new T.Vector3();
        for(const i of sample.frame.instances){
            const d=sample.assets.definitions.get(i.name);
            if(d?.kind!=='star')continue;
            const length=parameter(i,'length',60),w=parameter(i,'width',1);
            const a=-T.MathUtils.degToRad(parameter(i,'rotation',0));
            const rgb=color(i).multiplyScalar(parameter(i,'intensity',1));
            if(!length||!w||!rgb.lengthSq())continue;
            u.profile.value.set(length,w,Math.cos(a),Math.sin(a));
            u.both.value=d.shape==='CROSS';
            const multiplier=emission?parameter(i,'bloom',0):1;
            for(const point of d.points){
                const part=sample.parts.get(point.bone);
                if(!part)continue;
                const [x,y,z]=point.offset;
                pos.set(-x/16,y/16,z/16).applyMatrix4(part.matrix).project(camera);
                if(Math.abs(pos.x)>=1||Math.abs(pos.y)>=1||pos.z>1||pos.z<(reversed?0:-1))continue;
                if(++count>32)return;
                if(!multiplier)continue;
                u.center.value.set((pos.x+1)*width/2,(pos.y+1)*height/2,reversed?pos.z:(1+pos.z)/2);
                u.radiance.value.copy(rgb).multiplyScalar(multiplier*part.tint.w);
                this.star.uniformsNeedUpdate=true;
                input.renderer.render(this.quad,camera);
            }
        }
    }
    release(){
        this.star.uniforms.zMap.value=null;
        this.contour.uniforms.zMap.value=this.contour.uniforms.groups.value=null;
    }
    dispose(){
        this.star.dispose();this.contour.dispose();this.table.dispose();this.vertices.dispose();
    }
}
