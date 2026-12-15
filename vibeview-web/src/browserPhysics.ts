import {openPhysics as nativePhysics,type PhysicsBackend,type PhysicsWorld,type WorldInfo} from './physicsBackend.ts';
import {hasModelService,portableJolt} from './platform.ts';

type Frame=Awaited<ReturnType<PhysicsWorld['step']>>;

// One in-flight operation per world. JoltSession coalesces intermediate poses
// while a step is pending. Closing a tab also interrupts a pending compilation.
export const openPhysics:PhysicsBackend=async(input,signal)=>{
    signal.throwIfAborted();
    if(!portableJolt && hasModelService)return nativePhysics(input,signal);
    const worker=new Worker(new URL('./physicsWorker.ts',import.meta.url),{type:'module',name:'ysm-jolt'});
    let stopped=false;
    let rejectPending:((reason:unknown)=>void)|undefined;
    const close=async()=>{
        if(stopped)return;
        stopped=true;
        signal.removeEventListener('abort',close);
        worker.terminate();
        rejectPending?.(new DOMException('物理会话已关闭','AbortError'));
    };
    signal.addEventListener('abort',close,{once:true});
    function request<T>(packet:unknown){
        return new Promise<T>((resolve,reject)=>{
            if(stopped)throw Error('物理会话已关闭');
            if(rejectPending)throw Error('上一物理帧仍在计算');
            const timeout=setTimeout(()=>fail(Error('物理模块响应超时')),60000);
            function finish(){
                clearTimeout(timeout);
                rejectPending=undefined;
            }
            function fail(reason:unknown){finish();reject(reason)}
            rejectPending=fail;
            worker.onerror=event=>{
                event.preventDefault();
                fail(Error(event.message||'无法加载物理模块'));
            };
            worker.onmessageerror=()=>fail(Error('物理数据传输失败'));
            worker.onmessage=({data})=>{
                if(data?.error)fail(Error(data.error));
                else{finish();resolve(data)}
            };
            // Copy the input. JoltSession immediately reuses its frame buffer.
            try{worker.postMessage(packet)}catch(error){fail(error)}
        });
    }
    try{
        const world=await request<WorldInfo>(input);
        return {...world,step:frame=>request<Frame>(frame),close};
    }catch(error){
        await close();
        throw error;
    }
};
