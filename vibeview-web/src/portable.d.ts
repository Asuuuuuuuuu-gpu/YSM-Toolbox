declare module '*/codec.mjs' {
    export interface Codec {
        HEAPU8:Uint8Array<ArrayBuffer>;
        _malloc:(size:number)=>number;
        _free:(address:number)=>void;
        _envelope:(input:number,length:number,write:number)=>number;
        _frameSize:(input:number,length:number)=>number;
        _inflateFrame:(input:number,length:number,out:number,capacity:number)=>number;
        _deflateBound:(size:number)=>number;
        _deflateFrame:(input:number,length:number,out:number,capacity:number)=>number;
    }
    export default function init():Promise<Codec>;
}
declare module '*/sound.mjs' {
    export interface AudioCodec {
        HEAPU8:Uint8Array<ArrayBuffer>;
        UTF8ToString:(ptr:number)=>string;
        _malloc:(size:number)=>number;
        _free:(ptr:number)=>void;
        _normalize:(ptr:number,size:number,serial:number)=>number;
        _channels:()=>number;
        _frames:()=>number;
        _part:(i:number)=>number;
        _part_size:(i:number)=>number;
        _audio_error:()=>number;
        _release_audio:()=>void;
    }
    export default function init():Promise<AudioCodec>;
}
declare module '*/programs.mjs' {
    export function setDigest(digest:(expression:string)=>string):void;
    export function geometryData(json:string,v3:boolean):string;
    export function animationData(json:string,merge:boolean,historical:boolean,v3:boolean):string;
    export function controllerData(json:string,merge:boolean,historical:boolean,v3:boolean):string;
    export function encodePrograms(input:string,historical:boolean):string;
    export function decodePrograms(input:string):string;
    export function roamingFields(input:string):string;
}
declare module '*/compiler.mjs' {
    export function compilePhysics(input:string):string;
    export function setPhysicsDigest(fn:(text:string)=>string):void;
    export function expandPhysics(source:Float32Array,slots:Float32Array):boolean;
}
declare module '*/solver.mjs' {
    export interface Solver {
        HEAPU8:Uint8Array; HEAPU16:Uint16Array; HEAPF32:Float32Array;
        UTF8ToString:(address:number)=>string;
        _malloc:(size:number)=>number;
        _free:(address:number)=>void;
        _open_world:(spec:number,size:number,bones:number,dynamic:number,bodies:number)=>number;
        _last_error:()=>number;
        _bone_indices:()=>number;
        _frame_input:()=>number;
        _frame_size:()=>number;
        _step_world:()=>number;
        _frame_output:()=>number;
    }
    export default function init():Promise<Solver>;
}
