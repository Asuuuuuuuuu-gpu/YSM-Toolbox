import {BufferAttribute,DataTexture,DynamicDrawUsage,FloatType,Frustum,Matrix4,Mesh,RGBAFormat,
    type Camera,type MeshBasicMaterial,type Object3D,type Scene} from 'three';
import {mergeGeometries} from 'three/addons/utils/BufferGeometryUtils.js';

// A YSM vertex belongs to exactly one bone. Keep the original local positions
// and upload just four texels per transform, even on WebGL 2 without multi-draw.
// All geometry is indexed and has the same position/UV/UV-clamp layout.
class RigidBatch {
    private readonly mesh:Mesh;
    private readonly transforms:DataTexture;
    private readonly data:Float32Array;
    private readonly sources:Mesh[];
    private readonly visible:Uint8Array;
    private readonly indices:Uint16Array|Uint32Array;

    constructor(scene:Scene,sources:Mesh[],base:MeshBasicMaterial){
        this.sources=sources;
        this.visible=new Uint8Array(sources.length);
        const geometry=mergeGeometries(sources.map(m=>m.geometry));
        const index=geometry.index!;
        this.indices=index.array.slice() as Uint16Array|Uint32Array;
        index.setUsage(DynamicDrawUsage);
        const slots=new Float32Array(geometry.attributes.position.count);
        let start=0;
        for(const [slot,mesh] of sources.entries()){
            const end=start+mesh.geometry.attributes.position.count;
            slots.fill(slot,start,end);
            start=end;
            mesh.layers.disable(0);
        }
        geometry.setAttribute('rigidSlot',new BufferAttribute(slots,1));
        const width=4*Math.min(64,sources.length),height=Math.ceil(sources.length/64);
        this.data=new Float32Array(width*height*4);
        const palette=this.transforms=new DataTexture(this.data,width,height,RGBAFormat,FloatType);
        const material=base.clone();
        material.onBeforeCompile=(shader,renderer)=>{
            base.onBeforeCompile(shader,renderer);
            shader.uniforms.rigidMatrices={value:palette};
            shader.vertexShader='attribute float rigidSlot; uniform highp sampler2D rigidMatrices;\n'+
                shader.vertexShader.replace('#include <begin_vertex>',`
                    int slot = int(rigidSlot);
                    ivec2 p = ivec2((slot % 64) * 4, slot / 64);
                    mat4 bone = mat4(texelFetch(rigidMatrices, p, 0),
                        texelFetch(rigidMatrices, p + ivec2(1, 0), 0),
                        texelFetch(rigidMatrices, p + ivec2(2, 0), 0),
                        texelFetch(rigidMatrices, p + ivec2(3, 0), 0));
                    vec3 transformed = (bone * vec4(position, 1.0)).xyz;`);
        };
        this.mesh=new Mesh(geometry,material);
        this.mesh.frustumCulled=false;
        this.mesh.renderOrder=sources[0].renderOrder;
        scene.add(this.mesh);
    }

    update(frustum:Frustum,attached:WeakMap<Object3D,number>,frame:number){
        const {sources,visible,indices,mesh}=this;
        let changed=false;
        for(let i=0;i<sources.length;i++){
            const source=sources[i],matrix=source.matrixWorld;
            // A script can recolour a bone or fade it independently. Three
            // also reverses front-face winding per draw for mirrored bones.
            // Leave just those exceptions on the ordinary per-mesh path.
            const individual=source.material!==source.userData.baseMaterial || matrix.determinant()<0;
            if(individual)source.layers.enable(0);
            else source.layers.disable(0);
            const draw=!individual && attached.get(source)===frame && frustum.intersectsObject(source);
            if(draw)matrix.toArray(this.data,i*16);
            if(visible[i]!==+draw){visible[i]=+draw;changed=true}
        }
        // Only rebuild the submitted range when visibility really changed.
        // Hidden accessories cost no vertex or fragment work.
        if(changed || mesh.geometry.drawRange.count===Infinity){
            const index=mesh.geometry.index!;
            let read=0,write=0;
            for(let i=0;i<sources.length;i++){
                const end=read+sources[i].geometry.index!.count;
                if(visible[i]){
                    index.array.set(indices.subarray(read,end),write);
                    write+=end-read;
                }
                read=end;
            }
            mesh.geometry.setDrawRange(0,write);
            mesh.visible=write>0;
            index.needsUpdate=true;
        }
        if(mesh.visible){
            (mesh.material as MeshBasicMaterial).color.copy((sources[0].userData.baseMaterial as MeshBasicMaterial).color);
            this.transforms.needsUpdate=true;
        }
    }

    dispose(){
        this.mesh.removeFromParent();
        this.mesh.geometry.dispose();
        (this.mesh.material as MeshBasicMaterial).dispose();
        this.transforms.dispose();
    }
}

export class RigidBatches {
    private readonly batches:RigidBatch[]=[];
    private readonly frustum=new Frustum();
    private readonly projection=new Matrix4();
    private scene?:Scene;
    private readonly attached=new WeakMap<Object3D,number>();
    private frame=0;
    private markVisible=(node:Object3D)=>{
        if('isMesh' in node)this.attached.set(node,this.frame);
    };

    build(scene:Scene,sources:Map<MeshBasicMaterial,Mesh[]>,maxTextureSize:number){
        this.scene=scene;
        for(const [material,group] of sources){
            // Avoid a second geometry and texture for very small partitions.
            if(group.length>=8 && group.length<=64*maxTextureSize)
                this.batches.push(new RigidBatch(scene,group,material));
        }
    }

    update(camera:Camera){
        if(!this.batches.length)return;
        this.projection.multiplyMatrices(camera.projectionMatrix,camera.matrixWorldInverse);
        this.frustum.setFromProjectionMatrix(this.projection,camera.coordinateSystem,camera.reversedDepth);
        // Only submit meshes reachable from the actual scene. Walking up
        // from every mesh can loop forever on a detached, cyclic branch.
        this.frame++;
        this.scene!.traverseVisible(this.markVisible);
        for(const batch of this.batches)batch.update(this.frustum,this.attached,this.frame);
    }

    clear(){
        for(const batch of this.batches)batch.dispose();
        this.batches.length=0;
        this.scene=undefined;
    }
}
