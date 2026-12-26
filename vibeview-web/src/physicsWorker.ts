import init,{type Solver} from '../../physics/build/browser/solver.mjs';
import type {PhysicsInput,WorldInfo} from './physicsBackend.ts';
import {sha256} from '@noble/hashes/sha2.js';
import {bytesToHex} from '@noble/hashes/utils.js';

type Spec=Omit<WorldInfo,'dynamic'>&{spec:string;dynamic:number;slots:number};
let wasm:Solver,world:WorldInfo;
let expand:typeof import('../../physics/build/browser/compiler.mjs').expandPhysics;
let parameterSlots=0,reset=false;

async function open(input:PhysicsInput){
    const json=JSON.stringify(input);
    if(new TextEncoder().encode(json).length>16*1024*1024)throw Error('物理输入过大');
    const {compilePhysics,expandPhysics,setPhysicsDigest}=await import('../../physics/build/browser/compiler.mjs');
    setPhysicsDigest(text=>bytesToHex(sha256(new TextEncoder().encode(text))));
    expand=expandPhysics;
    const parsed:Spec|{error:string}=JSON.parse(compilePhysics(json));
    if('error' in parsed)throw Error(parsed.error);
    const {spec,dynamic,slots,...info}=parsed;
    parameterSlots=slots;
    wasm=await init();
    const bytes=atob(spec),ptr=wasm._malloc(bytes.length);
    if(!ptr)throw Error('物理模块内存不足');
    try{
        const heap=wasm.HEAPU8;
        for(let i=0;i<bytes.length;i++)heap[ptr+i]=bytes.charCodeAt(i);
        if(wasm._open_world(ptr,bytes.length,info.names.length,dynamic,info.bodies))
            throw Error(wasm.UTF8ToString(wasm._last_error()));
    }finally{wasm._free(ptr)}
    if(wasm._frame_size()!==5+14*info.names.length+slots)throw Error('物理模块参数布局不一致');
    const start=wasm._bone_indices()/2;
    world={...info,dynamic:Array.from(wasm.HEAPU16.subarray(start,start+dynamic))};
    self.postMessage(world);
}

const reasons:Record<number,string>={
    5:'不支持负缩放',6:'缩放超出物理范围',7:'此骨骼需要等比缩放',
    8:'物理输入包含非有限数值',9:'物理步长不能为负',10:'物理初始参数超出有效范围'
};
function step(frame:Float32Array){
    const end=5+world.names.length*14,offset=wasm._frame_input()/4;
    if(frame.length!==end+(world.sources?.length??0))throw Error('物理输入帧大小错误');
    if(parameterSlots){
        const slots=wasm.HEAPF32.subarray(offset+end,offset+end+parameterSlots);
        if(!expand(frame.subarray(end),slots)){
            reset=true;
            self.postMessage({recoverable:'物理参数超出有效范围'});
            return;
        }
        if(reset)frame[0]=0;
        reset=false;
        wasm.HEAPF32.set(frame.subarray(0,end),offset);
    }else wasm.HEAPF32.set(frame,offset);
    const status=wasm._step_world();
    if(status<0)throw Error(wasm.UTF8ToString(wasm._last_error()));
    if(status){
        const bone=world.names[(status&0xfffff)-1];
        const reason=reasons[status>>>20]??'物理输入无效';
        self.postMessage({recoverable:reason+(bone?' · '+bone:'')});
        return;
    }
    // The solver may grow its memory, so reacquire the view after each step.
    const start=wasm._frame_output()/4;
    const count=7*world.dynamic.length+(frame[4]?11*world.bodies:0);
    const output=wasm.HEAPF32.slice(start,start+count);
    self.postMessage(output,{transfer:[output.buffer]});
}

self.onmessage=async({data}:MessageEvent<PhysicsInput|Float32Array>)=>{
    try{
        if(data instanceof Float32Array)step(data);
        else await open(data);
    }catch(error){
        self.postMessage({error:error instanceof Error && error.message || '物理求解失败'});
    }
};
