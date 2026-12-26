export type Vec = number[];
export type Value = number | string | {format:number;bytecode:string};
export interface Cube { pos:number[]; uv:number[]; pi:readonly number[]; ui:readonly number[] }
export interface Bone {name:string; parent:string; pivot:Vec; rotation:Vec; cubes:Cube[]}
export interface Frame {time:number; pre:Value[]; post:Value[]; smooth:boolean}
export type Tracks = Partial<Record<'rotation'|'position'|'scale',Frame[]>>;
export interface TimelineFrame {time:number; programs:Value[]}
export interface SoundFrame {time:number; effect:string}
export interface Clip {duration:number; loop:boolean; hold?:boolean; blendWeight?:Value; bones:Record<string,Tracks>; timeline?:TimelineFrame[]; soundEffects?:SoundFrame[]}
export interface ControllerState {
    animations:{name:string;condition?:Value}[];
    transitions:{target:string;condition?:Value}[];
    onEntry:Value[];
    onExit:Value[];
    soundEffects?:string[];
    blendTransition?:number;
    blendPoints?:{time:number;value:number}[];
}
export interface AnimationController {initialState:string; states:Record<string,ControllerState>}
export type ModelFunctions=Record<string,Value>;
export interface Target {
    kind?:'player'|'vehicle'|'projectile';
    matches?:string[];
    originVersion?:string;
    functions?:ModelFunctions;
    checkboxVariables?:ReadonlySet<string>;
    id:string;
    physics?:{json?:string;compiled?:string;chains?:number;colliders?:number;error?:string};
    forceCulling?:boolean;
    individualExtraPlayerUpdate?:boolean;
    individualShadowPlayerUpdate?:boolean;
    textures:Record<string,string>;
    emissive?:Record<string,string>;
    effects?:import('./effectTypes').ModelEffects;
    geometry:Record<string,Bone[]>;
    animations:Record<string,Clip>;
    controllers?:Record<string,AnimationController>;
}
export interface ModelSource {
    name:string;
    files:ReadonlyMap<string,File>;
    thumbnail?:File;
    declaredVersion?:string;
}
export interface WheelEntry {key:string;text:string}
export interface WheelGroup {id:string;entries:WheelEntry[]}
export interface WheelForm {
    type:string;title:string;description:string;
    read:Value;write?:Value;min:number;max:number;step:number;
    labels:{name:string;action:Value}[];
}
export interface WheelButton {id:string;name:string;sound:string;forms:WheelForm[]}
export interface Wheel {entries:WheelEntry[];groups:WheelGroup[];buttons:WheelButton[]}
export interface Bundle {
    wheel?:Wheel;
    version:1;
    name:string;
    authors?:string[];
    previewAnimation?:string;
    catalog?:{disableRotation:boolean;widthScale:number;heightScale:number;background?:string;foreground?:string;displayName?:string};
    defaultTexture?:string;
    targets:Target[];
    source?:ModelSource;
    expandedBytes?:number;
    warnings?:string[];
    audio?:import('./audio').SoundBank;
    format?:string;
    legacyInnerVersion?:number;
}

