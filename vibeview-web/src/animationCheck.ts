import {historicalInstructions,parseProgram,type Expr} from './molangParser.ts';
import type {Bundle,Target} from './types';

// A finite result at the end of a clip is insufficient. The AOT engine
// validates arguments before a math intrinsic such as sin() is invoked.
function divisor(source:string){
    if(!/\/\s*\(*\s*v(?:ariable)?\./i.test(source))return;
    const parsed=parseProgram(source,()=>true);
    if(parsed.malformed)return;
    const stack:Expr[]=[parsed.body];
    while(stack.length){
        const node=stack.pop()!;
        switch(node.kind){
            case 'binary':{
                if(node.op==='/'){
                    let term=node.right;
                    while(term.kind==='binary' && (term.op==='/'||term.op==='*') && term.right.kind==='literal')
                        term=term.left;
                    if(term.kind==='read' && /^(?:v|variable)\./.test(term.name)){
                        // abs(v.x)/v.x at zero produces NaN, which YSM normalizes to 0.
                        const a=node.left;
                        if(a.kind==='call'&&a.name==='math.abs'&&a.args[0]?.kind==='read'&&a.args[0].name===term.name)break;
                        return term.name;
                    }
                }
                stack.push(node.right,node.left);break;
            }
            case 'block':stack.push(...node.steps);break;
            case 'write':case 'control':if(node.value)stack.push(node.value);break;
            case 'unary':stack.push(node.operand);break;
            case 'call':stack.push(...node.args);break;
            // Skip conditional branches. The author may already guard zero.
        }
    }
}

export function divisionWarnings(bundle:Pick<Bundle,'targets'>){
    const warnings:string[]=[];
    const seen=new Set<string>();
    for(const target of bundle.targets){
        if(historicalInstructions(target.originVersion))continue;
        for(const [name,clip] of Object.entries(target.animations)){
            for(const [bone,channels] of Object.entries(clip.bones)){
                for(const [channel,frames] of Object.entries(channels))for(const frame of frames){
                    for(const vector of [frame.pre,frame.post])for(const value of vector){
                        if(typeof value!=='string'||!value.includes('/')||seen.has(value))continue;
                        if(seen.size>=4096)return warnings;
                        seen.add(value);
                        const variable=divisor(value);
                        if(variable){
                            warnings.push(name+' · '+bone+' · '+channel+'，分母包含 '+variable);
                            if(warnings.length>=4)return warnings;
                        }
                    }
                }
            }
        }
    }
    return warnings;
}

// The game looks up the exact bone name before it blends animations.
// Suggestions here must never rename tracks or merge rigs.
export function animationBindings(target:Target){
    const main=target.geometry.main?'main':Object.keys(target.geometry)[0];
    function index(key:string){
        const names=new Set((target.geometry[key]??[]).map(b=>b.name));
        const cases=new Map<string,string>();
        for(const name of names){
            const folded=name.toLowerCase();
            cases.set(folded,cases.has(folded)?'':name);
        }
        return {key,names,cases};
    }
    const body=index(main);
    const arm=target.geometry.arm?index('arm'):body;
    return Object.entries(target.animations).map(([key,clip])=>{
        // ExpressionSet routes only fp_arm to the first-person rig.
        const rig=target.id==='player'&&/^fp[_.]arm\//.test(key)?arm:body;
        const matched:string[]=[],missing:string[]=[];
        for(const [bone,track] of Object.entries(clip.bones)){
            if(!track.rotation?.length&&!track.position?.length&&!track.scale?.length)continue;
            (rig.names.has(bone)?matched:missing).push(bone);
        }
        const describe=(name:string)=>{
            const caseMatch=rig.cases.get(name.toLowerCase());
            return caseMatch?name+'（模型中为 '+caseMatch+'）':name;
        };
        return {key,geometry:rig.key,matched,missing,describe};
    });
}

const mainActions=['walk','run','jump','idle','swim','fly','elytra_fly','hover','hover_fadeout','focus'];
function priority(key:string){
    const index=mainActions.indexOf(key.replace(/^main\//,''));
    return index<0?mainActions.length:index;
}

function describeMissing(row:ReturnType<typeof animationBindings>[number]){
    const {key,missing,describe}=row;
    const example=missing.slice(0,6).map(describe).join('、');
    return key+' 有 '+missing.length+' 条未匹配轨道，包括 '+example+(missing.length>6?' 等':'');
}

export function inspectAnimations(bundle:Pick<Bundle,'previewAnimation'|'targets'>,checkDivision=false){
    const messages:string[]=[];
    const divisions=checkDivision?divisionWarnings(bundle):[];
    let affected=0,unbound=0;
    const examples:{rank:number;line:string}[]=[];
    for(const target of bundle.targets){
        const isPlayer=target.id==='player';
        const preview=isPlayer?bundle.previewAnimation||'idle':'';
        const keys=Object.keys(target.animations);
        const previewKey=isPlayer&&(keys.find(k=>k===preview||k==='main/'+preview)
            ??keys.find(k=>k.slice(k.indexOf('/')+1)===preview));
        if(isPlayer&&bundle.previewAnimation&&!previewKey)
            messages.push('找不到选择界面动画「'+preview+'」，请核对 properties.preview_animation。');
        for(const row of animationBindings(target)){
            const {key,missing}=row,short=key.slice(key.indexOf('/')+1);
            if(isPlayer && short!==short.trim() && ['hover','hover_fadeout','focus',preview].includes(short.trim()))
                messages.push('动画名 '+JSON.stringify(short)+' 含首尾空白，游戏可能无法触发。');
            if(!missing.length||!row.geometry)continue;
            affected++;unbound+=missing.length;
            if(key===previewKey)messages.unshift('选择界面 · '+describeMissing(row));
            else {
                const rank=isPlayer?priority(key):mainActions.length+1;
                if(examples.length===5&&examples[4].rank<=rank)continue;
                const line=(isPlayer?'':target.id+' · ')+describeMissing(row);
                examples.push({rank,line});
                examples.sort((a,b)=>a.rank-b.rank);
                if(examples.length>5)examples.pop();
            }
        }
    }
    if(!messages.length&&!affected&&!divisions.length)return;
    return {
        summary:affected?affected+' 个动画中的 '+unbound+' 条轨道未匹配模型骨骼':
            divisions.length?'发现可能为零的动画除数':'选择界面动画可能无法触发',
        divisions,details:[...messages.slice(0,8),...examples.map(e=>e.line)],
    };
}
export type AnimationNotice=NonNullable<ReturnType<typeof inspectAnimations>>;
