import {evaluateNumber} from './expression.ts';
import {copyInputs,overlay} from './molangHost.ts';
import type {WorldInfo} from './physicsBackend';
import type {Runtime} from './runtime';

type Source=NonNullable<WorldInfo['sources']>[number];
type Binding=Source & {index:number};
export type PhysicsWrite=(frame:Runtime,change:Pick<Runtime,'values'|'variables'|'dynamics'|'checkpoint'>)=>void;

// The first complete submission owns installation values. Offsets always
// follow the declaration table, even though initial programs execute first.
export class PhysicsParameters {
    private readonly initial:Binding[]=[];
    private readonly dynamic:Binding[]=[];
    private previous?:Runtime['feedback'];
    private error?:string;
    installed=false;

    constructor(sources:Source[],offset:number){
        sources.forEach((source,i)=>(source.initial?this.initial:this.dynamic).push({...source,index:offset+i}));
    }
    sample(state:Runtime,packet:Float32Array,commit?:PhysicsWrite){
        // One log per actual animation sample; pause and paint reuse it.
        if(this.previous===state.feedback)return this.error;
        this.previous=state.feedback;
        this.error=undefined;
        if(this.installed&&!this.dynamic.length)return;
        const variables=new Map(state.variables),dynamics=new Map(state.dynamics);
        const inputs=copyInputs(state.values);
        // Runtime omits lifetime from its inspector snapshot. Physics runs
        // outside all animation layers, so q.anim_time is zero.
        inputs.set('query.life_time',state.overrides.get('query.life_time')??state.session.age);
        if(inputs.host)inputs.host={...inputs.host,feedback:undefined};
        const touched=new Set<string>();
        const values=Object.assign(inputs,{objects:variables,writes:variables,touched,overrides:state.overrides,
            sampling:dynamics,allowActions:false,parameter:'physics' as const});
        const phase=(bindings:Binding[])=>{
            for(const {quantity,value,index} of bindings){
                const n=evaluateNumber(value,0,values);
                if(n===undefined||!Number.isFinite(Math.fround(n)))return '物理参数无效或非有限 · '+quantity;
                packet[index]=quantity==='ACTIVE'||quantity==='TARGET_POSE'?Number(!!n):n;
            }
        };
        this.error=(!this.installed?phase(this.initial):undefined)??phase(this.dynamic);
        // Publish CONTEXT writes for the next MAIN step without mutating a
        // saved animation frame or replaying ACTION calls (including arguments).
        if(commit&&(touched.size||dynamics.size!==state.dynamics.size||
            [...dynamics].some(([name,response])=>state.dynamics.get(name)!==response))){
            const checkpoint=state.checkpoint.feedback===state.feedback?
                {...state.checkpoint,variables,dynamics}:state.checkpoint;
            const next=copyInputs(state.values);
            for(const name of touched)next.delete(name);
            commit(state,{variables,dynamics,checkpoint,values:overlay(next,variables,state.overrides)});
        }
        return this.error;
    }
}
