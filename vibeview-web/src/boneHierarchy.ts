import type {Bone} from './types';

// YSM encodes a root with a missing or empty parent. A bone itself can
// legitimately have an empty name, but a root must never attach to it.
export function parentBone(index:ReadonlyMap<string,Bone>,bone:Bone){
    return bone.parent ? index.get(bone.parent) : undefined;
}

// Resolve once before constructing any Three groups. A cycle in a detached
// branch is just as invalid as a self-reference. Keep verification iterative
// and linear even if the input lists every child before its parent.
export function boneParents(bones:readonly Bone[]){
    const index=new Map(bones.map(bone=>[bone.name,bone]));
    const parents=new Map<string,Bone|undefined>();
    const done=new Set<string>();
    const path:string[]=[];
    for(const spec of index.values()){
        let current:Bone|undefined=spec;
        while(current && !done.has(current.name)){
            if(parents.has(current.name))throw Error('骨骼父级循环 · '+current.name);
            const parent=parentBone(index,current);
            parents.set(current.name,parent);
            path.push(current.name);
            current=parent;
        }
        for(const name of path)done.add(name);
        path.length=0;
    }
    return parents;
}
