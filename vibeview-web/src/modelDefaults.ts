import type {Bundle,Target} from './types';

export function initialTarget(bundle:Bundle){
    return bundle.targets.find(t=>t.id==='player')??bundle.targets[0];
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
