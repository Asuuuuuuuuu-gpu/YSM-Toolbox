import * as T from 'three';
import type {EffectFrame} from './effectFrame';
import type {EffectTexture,ModelEffects} from './effectTypes';
import type {Bone,Target} from './types';
import type {Tint} from './feedback';
import {collapsedQuad,cubeSurface,fullUv,type InspectTexture} from './faces';

export interface EffectPart {
    matrix:T.Matrix4;
    tint:T.Vector4;
    group:number;
    hiddenBase:boolean;
    meshes:readonly T.Mesh<T.BufferGeometry>[];
}
export interface EffectSample {
    assets:EffectAssets;
    frame:EffectFrame;
    position:T.Vector3;
    base:T.Texture;
    parts:Map<string,EffectPart>;
}

const white=()=>new Uint8Array([255,255,255,255]);
const localImage=/^(?:blob:|data:image\/(?:png|jpeg|webp|avif);base64,)/i;
export class EffectAssets {
    readonly effects?:ModelEffects;
    readonly hidden:Set<string>;
    readonly definitions;
    private readonly images=new Map<string,T.Texture>();
    private readonly textures=new Map<string,T.Texture>();
    private readonly shapes=new Map<string,T.Mesh<T.BufferGeometry>[]>();
    private readonly placeholder=new T.MeshBasicMaterial();
    private readonly starts=new WeakMap<readonly number[],number[]>();
    private texturePixels=0;
    private readonly notes=new Set<string>();
    private readonly fallback=new T.DataTexture(white(),1,1);
    private closed=false;
    private emissiveUrl?:string;
    private readonly notify?:(reason:string)=>void;
    constructor(target:Target,skin:string|undefined,notify?:(message:string)=>void){
        this.notify=notify;
        this.effects=target.effects;
        this.hidden=new Set(this.effects?.hide_base_bones);
        this.definitions=new Map(this.effects?.effects.map(d=>[d.name,d]));
        if(skin!==undefined&&target.emissive&&Object.hasOwn(target.emissive,skin))this.emissiveUrl=target.emissive[skin];
        this.fallback.needsUpdate=true;
    }
    warn=(message:string)=>{
        if(this.closed||this.notes.has(message)||this.notes.size>=16)return;
        this.notes.add(message);
        this.notify?.(message);
    };
    get emissive(){return this.emissiveUrl?this.images.get(this.emissiveUrl):undefined}
    get hasAlternateBounds(){return !!this.emissiveUrl||this.hidden.size>0}
    async load(maxSize:number){
        const urls=new Set(Object.values(this.effects?.textures??{}));
        if(this.emissiveUrl)urls.add(this.emissiveUrl);
        let pixels=0;
        for(const url of urls){
            if(this.closed)return;
            if(!localImage.test(url)){this.warn('特效贴图必须来自当前模型包');continue}
            if(this.images.size>=64||pixels>=64*1024*1024){this.warn('特效贴图过多，已跳过其余贴图');break}
            try{
                const map=await new T.TextureLoader().loadAsync(url);
                if(this.closed){map.dispose();return}
                const {width,height}=map.image;
                if(width>maxSize || height>maxSize || width*height>16777216 || (pixels+=width*height)>64*1024*1024){
                    map.dispose();this.warn('特效贴图尺寸超出设备限制');continue;
                }
                map.generateMipmaps=false;
                map.magFilter=map.minFilter=T.LinearFilter;
                map.colorSpace=T.SRGBColorSpace;
                this.images.set(url,map);
            }catch{this.warn('特效贴图无法读取，已保留基础预览')}
        }
    }
    texture=(binding:EffectTexture)=>{
        const {key,filter,wrap,color_space}=binding;
        const id=JSON.stringify([key,filter,wrap,color_space]);
        let value=this.textures.get(id);
        if(!value){
            const source=this.images.get(this.effects?.textures[key]??'');
            if(!source)throw Error('特效贴图不可用：'+key.slice(0,64));
            const pixels=source.image.width*source.image.height;
            if(this.textures.size>=96||this.texturePixels+pixels>64*1024*1024)throw Error('特效纹理组合过多');
            this.texturePixels+=pixels;
            value=source.clone();
            value.flipY=false;
            value.wrapS=value.wrapT=wrap==='CLAMP'?T.ClampToEdgeWrapping:T.RepeatWrapping;
            value.magFilter=value.minFilter=filter==='NEAREST'?T.NearestFilter:T.LinearFilter;
            value.colorSpace=color_space==='COLOR'?T.SRGBColorSpace:T.NoColorSpace;
            value.needsUpdate=true;
            this.textures.set(id,value);
        }
        return value;
    };
    // Build from the source faces, including transparent UVs. The ordinary
    // renderer correctly removes those faces, but an emissive map or an
    // authored shell may still need them. Keep one normal per quad.
    private shape(bone:Bone,force:boolean,inspect?:InspectTexture){
        const known=this.shapes.get(bone.name);
        if(known)return known;
        const batches=[false,true].map(cull=>({cull,xyz:[] as number[],uv:[] as number[],indices:[] as number[]}));
        const {pivot}=bone;
        for(const cube of bone.cubes){
            const faces=[];
            for(let i=0;i<cube.pi.length;i+=4)faces.push(inspect?.(cube,i)??{alpha:'mixed' as const,bounds:fullUv});
            const {cull}=cubeSurface(cube,faces,force);
            const {xyz,uv,indices}=batches[+cull];
            for(let i=0;i<cube.pi.length;i+=4){
                if(collapsedQuad(cube,i))continue;
                const a=xyz.length/3;
                for(let j=i;j<i+4;j++){
                    const at=cube.pi[j]*3,t=cube.ui[j]*2;
                    xyz.push(cube.pos[at]-(pivot[0]??0),cube.pos[at+1]-(pivot[1]??0),cube.pos[at+2]-(pivot[2]??0));
                    uv.push(cube.uv[t],1-cube.uv[t+1]);
                }
                indices.push(a,a+1,a+2,a,a+2,a+3);
            }
        }
        const list=batches.filter(batch=>batch.xyz.length).map(({cull,xyz,uv,indices})=>{
            const g=new T.BufferGeometry();
            g.setAttribute('position',new T.Float32BufferAttribute(xyz,3));
            g.setAttribute('uv',new T.Float32BufferAttribute(uv,2));
            g.setIndex(indices);
            g.computeVertexNormals();
            g.computeBoundingBox();
            const m=new T.Mesh<T.BufferGeometry>(g,this.placeholder);
            m.userData.cull=cull;
            m.matrixAutoUpdate=m.frustumCulled=false;
            return m;
        });
        this.shapes.set(bone.name,list);
        return list;
    }
    // If all ordinary texels are transparent, an emissive-only model or a
    // dedicated dissolve shell still needs a usable camera on first load.
    measure(bones:Bone[],nodes:Map<string,T.Group>,hidden:ReadonlySet<string>|undefined,
        tints:ReadonlyMap<string,Tint>,force:boolean,inspect:InspectTexture|undefined,visit:(object:T.Object3D)=>void){
        if(!this.hasAlternateBounds)return;
        for(const bone of bones){
            const node=nodes.get(bone.name);
            if(!node||(!this.emissiveUrl&&!this.hidden.has(bone.name))||!bone.cubes.length||
                hidden?.has(bone.name)||tints.get(bone.name)?.alpha===0||!node.visible||node.matrixWorld.determinant()===0)continue;
            for(const mesh of this.shape(bone,force,inspect)){
                mesh.matrixWorld.copy(node.matrixWorld);
                visit(mesh);
            }
        }
    }
    sample(frame:EffectFrame,root:T.Group,bones:Bone[],nodes:Map<string,T.Group>,base:T.Texture|null,
        hidden:ReadonlySet<string>|undefined,tints:ReadonlyMap<string,Tint>,force:boolean,main:boolean,inspect?:InspectTexture):EffectSample|undefined{
        if(!main)frame={...frame,bones:new Map(),instances:frame.instances.filter(i=>this.definitions.get(i.name)?.kind==='screen')};
        if(!frame.instances.length&&!this.emissive&&!Object.keys(frame.camera).length&&
            ![...frame.bones.values()].some(b=>b.bloom?.some(v=>v>0)))return;
        // The simulation's world coordinates can run indefinitely, while
        // the toolbox displays a short, camera-relative travel range. Latch
        // each instance at its actual staged position, without retaining VM
        // history or changing samples already captured by a frozen frame.
        if(frame.instances.some(i=>i.origin))frame={...frame,instances:frame.instances.map(i=>{
            if(!i.origin)return i;
            let origin=this.starts.get(i.origin);
            if(!origin){origin=root.position.toArray();this.starts.set(i.origin,origin)}
            return {...i,origin};
        })};
        const parts=new Map<string,EffectPart>();
        let all=!!this.emissive;
        const geometry=new Set(frame.bones.keys()),points=new Set<string>();
        for(const i of frame.instances){
            const d=this.definitions.get(i.name);
            if(!d)continue;
            if(d.kind==='star')for(const point of d.points)points.add(point.bone);
            else if('bones' in d)for(const name of d.bones)geometry.add(name);
            else if(d.kind==='contour'||d.uses_player_mask)all=true;
        }
        if(main&&(all||geometry.size||points.size)){
            root.updateMatrixWorld(true);
            for(const bone of bones){
                const draw=all||geometry.has(bone.name);
                if(!draw&&!points.has(bone.name))continue;
                const node=nodes.get(bone.name);
                if(!node||hidden?.has(bone.name)||!node.visible||node.matrixWorld.determinant()===0)continue;
                const style=tints.get(bone.name);
                if(style?.alpha===0)continue;
                const rgb=style?.color??0xffffff;
                const tint=new T.Vector4((rgb>>16&255)/255,(rgb>>8&255)/255,(rgb&255)/255,(style?.alpha??255)/255);
                const hiddenBase=this.hidden.has(bone.name);
                parts.set(bone.name,{matrix:node.matrixWorld.clone(),tint,hiddenBase,
                    group:this.effects?.bone_groups[bone.name]??(hiddenBase?0:1),
                    meshes:draw&&bone.cubes.length?this.shape(bone,force,inspect):[]});
            }
        }
        return {assets:this,frame,parts,position:root.position.clone(),base:base??this.fallback};
    }
    clearShapes(){
        for(const batch of this.shapes.values())for(const mesh of batch){
            mesh.geometry.dispose();
        }
        this.shapes.clear();
    }
    dispose(){
        this.closed=true;
        this.clearShapes();
        for(const t of this.images.values())t.dispose();
        for(const t of this.textures.values())t.dispose();
        this.fallback.dispose();
        this.placeholder.dispose();
        this.images.clear();this.textures.clear();
    }
}
