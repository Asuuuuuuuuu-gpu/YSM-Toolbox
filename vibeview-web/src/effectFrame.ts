// Immutable sample of the simulation clock. Values are in declaration,
// persistent-instance, then pulse order. No GPU resources or live script VM.
export type CameraChannel='radial_blur'|'chromatic_aberration'|'vignette'|'focus_lines'|
    'desaturate'|'invert'|'tint'|'flash';
export interface CameraValue {intensity:number;color?:readonly number[]}
export interface EffectBone {
    // RGB already includes the per-bone intensity. Absence permits emissive;
    // explicit [0,0,0] disables it. Distortion defaults to 1.
    bloom?:readonly number[];
    distortion?:number;
}
export interface EffectInstance {
    name:string;
    age:number;duration:number;progress:number;
    args:readonly number[];
    params:Readonly<Record<string,readonly number[]>>;
    origin?:readonly number[];
}
export interface EffectFrame {
    time:number;
    instances:readonly EffectInstance[];
    bones:ReadonlyMap<string,EffectBone>;
    camera:Readonly<Partial<Record<CameraChannel,CameraValue>>>;
}
