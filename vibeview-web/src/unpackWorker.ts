import {unpack} from './unpack.ts';

// File/Blob contents are shared across the structured-clone boundary.
// Only send validated, immutable members back, never the working buffers.
self.onmessage=async({data}:MessageEvent<File>)=>{
    try{self.postMessage({result:await unpack(data)})}
    catch(error){
        self.postMessage({error:error instanceof Error?error.message:'模型解包失败',
            name:error instanceof DOMException?error.name:undefined});
    }
};
self.postMessage({ready:true});
