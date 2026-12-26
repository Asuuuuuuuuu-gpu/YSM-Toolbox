import {evaluateNumber,inspectProgram} from './expression.ts';
import type {Expr,Program} from './molangParser';

const clocks=new WeakMap<Program,number>();
const math=new Set(['math.abs','math.sign','math.min','math.max','math.clamp','math.floor','math.ceil','math.round',
    'math.sin','math.cos','math.mod','math.trunc']);

// Only pure clock expressions may be sampled between two displayed frames.
// Do not replay user functions, assignments, random streams or model queries.
function clockSources(program:Program){
    const cached=clocks.get(program);
    if(cached!==undefined)return cached;
    let flags=0,budget=128;
    function pure(node:Expr):boolean{
        if(--budget<0)return false;
        switch(node.kind){
            case 'literal':return typeof node.value==='number';
            case 'call':
                if(!node.args.length&&node.name==='query.anim_time'){flags|=1;return true}
                if(!node.args.length&&node.name==='query.life_time'){flags|=2;return true}
                return math.has(node.name)&&node.args.every(pure);
            case 'unary':return pure(node.operand);
            case 'binary':return node.op!=='->'&&pure(node.left)&&pure(node.right);
            case 'branch':return pure(node.test)&&pure(node.yes)&&pure(node.no);
            case 'block':return node.steps.length===1&&pure(node.steps[0]);
            case 'control':return node.op==='return'&&!!node.value&&pure(node.value);
            default:return false;
        }
    }
    const result=!program.issues.length&&pure(program.body)?flags:0;
    clocks.set(program,result);
    return result;
}

// The last rising edge, expressed on the global effect clock. Ordinary
// playback usually needs no probes: an active instance simply continues.
// Long seeks have a fixed upper bound even on very long or looping clips.
export function activationTime(source:string,time:number,local:number,life:number,previous?:number){
    if(time<=0||previous!==undefined&&time-previous<=1/30+1e-9)return;
    const flags=clockSources(inspectProgram(source));
    if(!flags)return;
    const span=Math.min(time-(previous??0),flags&1?local:Infinity,flags&2?life:Infinity);
    if(!(span>0))return;
    const inputs=new Map<string,number>();
    function active(age:number){
        inputs.set('query.life_time',life-age);
        return !!evaluateNumber(source,local-age,inputs);
    }
    const count=Math.min(60,Math.ceil(span*30));
    let on=0;
    for(let step=1;step<=count;step++){
        let off=span*step/count;
        if(active(off)){on=off;continue}
        for(let i=0;i<40&&off-on>1e-10;i++){
            const middle=(on+off)/2;
            if(active(middle))on=middle;
            else off=middle;
        }
        return time-on;
    }
    return previous===undefined?time-span:undefined;
}
