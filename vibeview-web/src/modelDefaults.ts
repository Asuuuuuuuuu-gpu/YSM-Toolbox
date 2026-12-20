import type {Bundle,Target} from './types';

export function initialTarget(bundle:Bundle){
    return bundle.targets.find(t=>t.id==='player')??bundle.targets[0];
}

// YSM keeps fp_arm in its own animation store. The ordinary "arm" file
// contains third-person actions and belongs to the same store as "main".
export function firstPersonClip(target:Target,key:string){
    return (target.kind??'player')==='player' && /^fp[_.]arm\//.test(key);
}

export function previewKey(target:Target,action:string,base=false) {
    const animations=target.animations;
    const resolve=(name:string)=>[name,'main/'+name,'extra/'+name].find(k=>Object.hasOwn(animations,k) && !firstPersonClip(target,k))
        ??Object.keys(animations).find(key=>key.slice(key.indexOf('/')+1)===name && !firstPersonClip(target,key));
    const name=typeof action==='string'?action.trim():'';
    return (name && resolve(name)) || (base && resolve('idle')) || '';
}

export function geometryKey(target:Target){
    return target.geometry.main?'main':Object.keys(target.geometry)[0]??'';
}

export function skinKey(target:Target,preferred?:string){
    return preferred && Object.hasOwn(target.textures,preferred) && target.textures[preferred]
        ?preferred:Object.keys(target.textures)[0]??'';
}

export function previewAssets(target:Target,preferred?:string){
    return {bones:target.geometry[geometryKey(target)],texture:target.textures[skinKey(target,preferred)]??''};
}
