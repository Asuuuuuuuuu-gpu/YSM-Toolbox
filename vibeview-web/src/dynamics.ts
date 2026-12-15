interface Response {
    first:boolean;
    time:number;
    input:number;
    rate:number;
    damping:number;
    response:number;
    previousInput:number;
    value:number;
    velocity:number;
}

export type Dynamics=Map<string,Readonly<Response>>;

function advance(state:Readonly<Response>,time:number):Readonly<Response>{
    if(time<=state.time || !Number.isFinite(time))return state;
    if(state.time<=0)return {...state,time};
    const elapsed=time-state.time;
    if(state.first){
        const fraction=elapsed/state.rate;
        const value=(1-fraction)*state.value+fraction*state.input;
        return {...state,time,value:Number.isFinite(value)?value:state.input};
    }
    const frequency=Math.max(0,Math.min(5,state.rate));
    const damping=Math.max(0,Math.min(1,state.damping));
    const next={...state,time,previousInput:state.input};
    if(!frequency)return next;
    const k1=damping/(Math.PI*frequency);
    const k2=1/(2*Math.PI*frequency)**2;
    const k3=state.response*damping/(2*Math.PI*frequency);
    const target=state.input+k3*(state.input-state.previousInput)/elapsed;
    const maxStep=Math.sqrt(4*k2+k1*k1)-k1;
    const cycles=Math.ceil(elapsed/maxStep);
    if(cycles>4096)return {...next,value:state.input,velocity:0};
    const step=elapsed/cycles;
    for(let cycle=0;cycle<cycles;cycle++){
        next.value+=step*next.velocity;
        next.velocity+=step*(target-next.value-k1*next.velocity)/k2;
    }
    if(!Number.isFinite(next.value) || !Number.isFinite(next.velocity))return {...next,value:state.input,velocity:0};
    return next;
}

export function advanceDynamics(dynamics:Dynamics,time:number){
    for(const [name,state] of dynamics){
        const next=advance(state,time);
        if(next!==state)dynamics.set(name,next);
    }
}

export function sampleDynamics(dynamics:Dynamics,name:string,first:boolean,time:number,
    [input,rate=1,damping=1,response=1]:number[]){
    if(!name)return 0;
    const previous=dynamics.get(name);
    const parameters={input,rate,damping,response};
    if(!previous){
        dynamics.set(name,{first,time,...parameters,previousInput:0,value:0,velocity:0});
        return input;
    }
    const current=advance(previous,time);
    dynamics.set(name,{...current,...parameters});
    return current.value;
}
