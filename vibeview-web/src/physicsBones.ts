import type {Bone} from './types';

// Automatic leaf endpoints use the centroid of the baked cube vertices in
// model space. Avoid copying all meshes into the physics worker or HTTP frame.
export function physicsBones(bones:Bone[]){
    return bones.map(({name,parent,pivot,rotation,cubes})=>{
        const bone={name,parent,pivot,rotation};
        if(!cubes?.length)return bone;
        const center=[0,0,0];
        let count=0;
        for(const cube of cubes){
            for(let i=0;i<cube.pos.length;i+=3){
                for(let axis=0;axis<3;axis++)center[axis]+=cube.pos[i+axis];
                count++;
            }
        }
        return count?{...bone,center:center.map(v=>v/count)}:bone;
    });
}
