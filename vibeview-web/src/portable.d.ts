declare module '*/compiler.mjs' {
    export function compilePhysics(input:string):string;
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
        _step_world:()=>number;
        _frame_output:()=>number;
    }
    export default function init():Promise<Solver>;
}
