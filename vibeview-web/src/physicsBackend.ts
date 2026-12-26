import type {Bone,Target,Value} from './types';

export type PhysicsInput=Pick<NonNullable<Target['physics']>,'json'|'compiled'>&{
    bones:Pick<Bone,'name'|'parent'|'pivot'|'rotation'>[];
};
export interface WorldInfo {
    names:string[];dynamic:number[];bodies:number;joints:number;
    distances:number;unanchored:number[];
    sources?:{initial:boolean;quantity:string;value:Value}[];
}
export interface PhysicsWorld extends WorldInfo {
    // Copy or consume the input synchronously. The next animation frame can
    // arrive before this result. A zero step resets; slot 4 asks for shapes.
    step:(input:Float32Array<ArrayBuffer>)=>Promise<Float32Array|{recoverable:string}>;
    close:()=>Promise<void>;
}
export type PhysicsBackend=(input:PhysicsInput,signal:AbortSignal)=>Promise<PhysicsWorld>;

async function post(path:string,body?:BodyInit){
    return fetch('/api/physics/'+path,{method:'POST',redirect:'error',
        headers:{'Content-Type':'application/octet-stream'},body});
}

export const openPhysics:PhysicsBackend=async input=>{
    const response=await post('open',JSON.stringify(input));
    if(!response.ok)throw Error(await response.text());
    const {id,...world}:WorldInfo&{id:string}=await response.json();
    return {...world,
        async step(frame){
            const reply=await post('step/'+id,frame);
            if(reply.status===422 && reply.headers.get('X-YSM-Physics-Recoverable')==='1')
                return {recoverable:await reply.text()};
            if(reply.status===410)throw Error('物理会话已过期，请重新启动物理');
            if(!reply.ok)throw Error(await reply.text());
            return new Float32Array(await reply.arrayBuffer());
        },
        async close(){await post('close/'+id)}
    };
};
