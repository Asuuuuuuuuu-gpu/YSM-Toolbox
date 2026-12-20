import type {RigMapping} from './poseRig';
import type {LimbOptions} from './poseEditor';

// Keep Three.js out of the entry bundle. The active rig checks these names
// against its actual topology before any assignment can affect posing.
export interface PosePreset {
    mapping:RigMapping;
    limbs:Record<string,LimbOptions>;
}
export type PosePresets=Record<string,PosePreset>;
export function poseKey(path:string,target:string,geometry:string,topology:string){
    return JSON.stringify([path,target,geometry,topology]);
}
const role=/^(?:hips|spine|chest|neck|head|(?:left|right)(?:Shoulder|Elbow|Wrist|Hip|Knee|Ankle))$/;
const limb=/^(?:left|right)(?:Shoulder|Hip)$/;
function valid(v:LimbOptions){
    return !!v&&[v.min,v.max,v.pole,v.twist,v.cone].every(Number.isFinite)
        &&v.min>=0&&v.min<=v.max&&v.max<=175&&Math.abs(v.pole)<=180
        &&v.twist>=0&&v.twist<=180&&v.cone>=0&&v.cone<=180;
}
export function readPosePresets(raw?:PosePresets):PosePresets{
    const result:PosePresets={};
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return result;
    for(const [key,entry] of Object.entries(raw).slice(0,80)){
        if(!key.startsWith('[')||!entry)continue;
        const mapping=Object.fromEntries(Object.entries(entry.mapping??{}).filter(([id,name])=>
            role.test(id)&&typeof name==='string'));
        const limbs=Object.fromEntries(Object.entries(entry.limbs??{}).filter(([id,v])=>
            limb.test(id)&&valid(v)).map(([id,{min,max,pole,twist,cone}])=>[id,{min,max,pole,twist,cone}]));
        if(Object.keys(mapping).length||Object.keys(limbs).length)result[key]={mapping,limbs};
    }
    return result;
}
export function replacePosePreset(presets:PosePresets,key:string,preset:PosePreset){
    const next={...presets};
    delete next[key];
    if(!Object.keys(preset.mapping).length&&!Object.keys(preset.limbs).length)return next;
    return Object.fromEntries([[key,preset],...Object.entries(next).slice(0,79)]) as PosePresets;
}
