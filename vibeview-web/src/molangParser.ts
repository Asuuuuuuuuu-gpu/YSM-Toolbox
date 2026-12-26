// Restricted Molang grammar. No JavaScript evaluation or property access on
// JavaScript objects. A block belongs to its enclosing program's local scope.
export type Expr =
    | {kind:'unsupported';name:string}
    | {kind:'literal';value?:number|string}
    | {kind:'read';name:string}
    | {kind:'call';name:string;args:Expr[];key?:string}
    | {kind:'member';target:Expr;field:string;key?:string}
    | {kind:'index';target:Expr;index:Expr}
    | {kind:'unary';op:string;operand:Expr}
    | {kind:'binary';op:string;left:Expr;right:Expr}
    | {kind:'branch';test:Expr;yes:Expr;no:Expr}
    | {kind:'write';name:string;field?:string;value:Expr}
    | {kind:'block';steps:Expr[]}
    | {kind:'loop';count:Expr;body:Expr;local?:string}
    | {kind:'control';op:'return'|'break'|'continue';value?:Expr};
export interface Program {
    body:Expr;
    malformed:boolean;
    names:string[];
    calls:string[];
    issues:string[];
}
const precedence=new Map(Object.entries({
    '=':1,'??':2,'?':3,'||':5,'&&':6,'==':7,'!=':7,
    '<':8,'<=':8,'>':8,'>=':8,'+':9,'-':9,'*':10,'/':10,'%':10,'->':12
}));
const identifier=/^[a-z_]\w*$/;
const unset:Expr={kind:'literal'};
const syntax=Symbol(),limit=Symbol();
const lex=/\s+|\/\/[^\r\n]*|'(?:[^'\\]|\\.)*'|"[^"]*"|\d*\.?\d+(?:e[+-]?\d+)?|[a-z_]\w*|->|&&|\|\||\?\?|==|!=|<=|>=|./giy;

function tokenize(source:string){
    if(source.length>262144)throw limit;
    const result:string[]=[];
    lex.lastIndex=0;
    for(let match; (match=lex.exec(source));){
        const token=match[0];
        if(token.startsWith('//') || /^\s/.test(token))continue;
        if(token==="'" || token==='"' || result.length>=32768)throw limit;
        result.push(token.startsWith("'")?token:token.toLowerCase());
    }
    return result;
}

// ModelOriginVersion.hasMajorVersionBelow3 uses the declared release, not
// the outer YSM envelope number. Missing or unrecognized versions use 3.x.
export function historicalInstructions(version?:string){
    return typeof version==='string' && /^0*[0-2](?:\.[0-9]+)*(?:-[A-Za-z0-9._-]+)?(?:\+[A-Za-z0-9._-]+)?$/.test(version);
}

// A malformed quote cannot consume the next JSON entry. A block may span
// several entries, but an unmatched opening statement must not swallow the
// rest of the list. Keep the originals available to the diagnostic scanner.
export function recoverSegments(sources:readonly string[]){
    if(sources.length<2)return sources;
    const opens:number[]=[],bad=new Set<number>();
    for(let i=0;i<sources.length;i++){
        for(const [token] of sources[i].matchAll(/\/\/[^\r\n]*|'(?:[^'\\]|\\.)*'|"[^"]*"|[{}'"]/g)){
            if(token==="'" || token==='"'){bad.add(i);break}
            if(token==='{')opens.push(i);
            if(token==='}')opens.pop();
        }
    }
    for(const index of opens)bad.add(index);
    return bad.size?sources.filter((_,i)=>!bad.has(i)):sources;
}

export function* segments(sources:readonly string[],historical?:boolean){
    if(historical){
        // Before 3.0 each stored entry has its own locals and return boundary.
        yield* sources;
        return;
    }
    if(historical===false){
        // 3.0 compiles one program. SEGMENT_END is a statement terminator,
        // not concatenation: ["v.x=1","-2"] still writes 1, not -1.
        if(sources.length)yield sources.join('\n;\n');
        return;
    }
    // Standalone callers without a model may pass multiple ready programs.
    // Keep their existing boundaries, including blocks spanning entries.
    let level=0,start=0;
    for(let i=0;i<sources.length;i++){
        for(const match of sources[i].matchAll(/\/\/[^\r\n]*|'(?:[^'\\]|\\.)*'|"[^"]*"|[{}]/g)){
            if(match[0]==='{')level++;
            if(match[0]==='}')level=Math.max(0,level-1);
        }
        if(!level || i===sources.length-1){
            // Upstream SEGMENT_END also terminates the last statement
            // inside a block, even when a line ends with a // comment.
            yield sources.slice(start,i+1).join('\n;\n');
            start=i+1;
        }
    }
}

export function parseProgram(source:string,accept:(name:string,args:Expr[])=>boolean):Program{
    const names=new Set<string>(),calls=new Set<string>(),issues=new Set<string>();
    let tokens:string[]=[],i=0,depth=0,loops=0,malformed=false;
    function peek(){return tokens[i]??''}
    function take(token:string){
        if(peek()!==token)return false;
        i++;
        return true;
    }
    function expect(token:string){if(!take(token))throw syntax}
    function word(){
        if(!identifier.test(peek()))throw syntax;
        return tokens[i++];
    }
    function block(end:string):Expr{
        const steps:Expr[]=[];
        while(i<tokens.length && peek()!==end){
            if(take(';'))continue;
            const start=i;
            try{
                const stmt=expression(0);
                if(peek()!==end && !take(';'))throw syntax;
                steps.push(stmt);
            }catch(e){
                if(e!==syntax)throw e;
                malformed=true;
                // Skip the entire failed statement, never promote its branch
                // body or a quoted string into executable top-level code.
                let nested=0;
                i=start;
                while(i<tokens.length){
                    if(!nested && (peek()===end || take(';')))break;
                    const token=tokens[i++];
                    if(token==='{')nested++;
                    else if(token==='}')nested=Math.max(0,nested-1);
                }
                issues.add(tokens.slice(start,i).join(' '));
            }
        }
        if(end)expect(end);
        return steps.length===1?steps[0]:{kind:'block',steps};
    }
    function loop(each:boolean):Expr{
        let local;
        expect('(');
        if(each){
            const arg=expression(0);
            if(arg.kind!=='read' || !/^t\.\w+$/.test(arg.name))throw syntax;
            local=arg.name;
            expect(',');
        }
        const count=expression(0);
        expect(',');
        loops++;
        try{
            const body=expression(0);
            expect(')');
            return {kind:'loop',local,count,body};
        }finally{loops--}
    }
    function symbol(root:string):Expr{
        let name=root;
        if(root==='args' || root==='this')name=root==='args'?'t.args':'t._this';
        else {
            if(!/^(q|query|v|variable|r|roaming|temp|t|math|ctrl|ysm|fn)$/.test(root))throw syntax;
            expect('.');
            name=root+'.'+word();
            if((name==='v.roaming'||name==='variable.roaming') && take('.'))name='roaming.'+word();
            name=name.replace(/^q\./,'query.').replace(/^variable\./,'v.').replace(/^temp\./,'t.').replace(/^r\./,'roaming.');
        }
        // YSM folds these constants to floats. Use the same decimal literals
        // as PreviewExpression so source and compiled spring formulas agree.
        if(name==='math.pi' || name==='math.e')return {kind:'literal',value:name==='math.pi'?3.1415927:2.7182817};
        if(/^(v|roaming|t)\./.test(name)){
            if(!name.startsWith('t.'))names.add(name);
            return {kind:'read',name};
        }
        const args:Expr[]=[];
        if(take('(') && !take(')')){
            do args.push(expression(0));while(take(','));
            expect(')');
        }
        if(name.startsWith('fn.'))calls.add(name.slice(3));
        else if(!accept(name,args)){
            issues.add(name);
            return {kind:'unsupported',name};
        }
        let key;
        if(name==='query.position' || name==='query.position_delta'){
            const axis=args[0];
            if(axis?.kind==='literal' && typeof axis.value==='number')key=name+'('+Math.trunc(axis.value)+')';
            else for(let index=0;index<3;index++)names.add(name+'('+index+')');
        }else if(/^(ctrl\.(armor|use|swing|hold)|ysm\.equipped_enchantment_level|query\.(is_item_name_any|equipped_item_(any_tag|all_tags)))$/.test(name)){
            const filters=name.startsWith('ctrl.')?args.slice(0,2):args;
            if(filters.every(a=>a.kind==='literal' && typeof a.value==='string'))
                key=name+'('+filters.map(a=>a.kind==='literal'?"'"+a.value+"'":'').join(',')+')';
        }else if(!args.length && !/^(math\.|fn\.|query\.debug_output|ysm\.(dimension_name|entity_type|projectile_owner)|ctrl\.(state_|loop|play_once|hold_on_last_frame|indicate_reload|reset)|query\.(anim_time|life_time)$)/.test(name))key=name;
        if(key==='ysm.fx_age'||key==='ysm.fx_duration'||key==='ysm.fx_progress')key=undefined;
        if(key)names.add(key);
        return {kind:'call',name,args,key};
    }
    function primary():Expr{
        const token=peek();
        if(!token)throw syntax;
        i++;
        if(token==='-'||token==='+'||token==='!')return {kind:'unary',op:token,operand:expression(11)};
        if(token==='('){
            const value=expression(0);
            expect(')');
            return value;
        }
        if(token==='{')return block('}');
        if(token==='return')return {kind:'control',op:token,
            value:!peek()||[';','}',')',':',','].includes(peek())?undefined:expression(0)};
        if(token==='continue'||token==='break'){
            if(!loops)throw syntax;
            return {kind:'control',op:token};
        }
        if(token==='loop'||token==='for_each')return loop(token==='for_each');
        if(token==='null')return unset;
        if(token==='true'||token==='false')return {kind:'literal',value:+(token==='true')};
        if(token.startsWith("'"))return {kind:'literal',value:token.slice(1,-1).replace(/\\(['\\])/g,'$1')};
        if(Number.isFinite(Number(token)))return {kind:'literal',value:Number(token)};
        return symbol(token);
    }
    function expression(min:number):Expr{
        if(++depth>128)throw limit;
        try{
            let left=primary(),chain=0;
            while(true){
                if(++chain>256)throw limit;
                if(take('[')){
                    left={kind:'index',target:left,index:expression(0)};
                    expect(']');
                }else if(take('.')){
                    const field=word();
                    let key;
                    if(left.kind==='call' && /^ysm\.bone_(rot|pos|scale|pivot_abs)$/.test(left.name)){
                        if(!/^[xyz]$/.test(field))throw syntax;
                        const bone=left.args[0];
                        if(bone.kind==='literal' && typeof bone.value==='string'){
                            key=left.name+"('"+bone.value+"')."+field;
                            names.add(key);
                        }
                    }
                    left={kind:'member',target:left,field,key};
                }else{
                    const op=peek(),p=precedence.get(op);
                    if(p===undefined || p<min)return left;
                    i++;
                    if(op==='?'){
                        const yes=expression(p),no=take(':')?expression(p):unset;
                        left={kind:'branch',test:left,yes,no};
                    }else if(op==='='){
                        if(left.kind==='member' && left.target.kind==='read')
                            left={kind:'write',name:left.target.name,field:left.field,value:expression(p)};
                        else if(left.kind==='read')left={kind:'write',name:left.name,value:expression(p)};
                        else throw syntax;
                    }else left={kind:'binary',op,left,right:expression(p+1)};
                }
            }
        }finally{depth--}
    }
    try{
        tokens=tokenize(source);
        const body=block('');
        return {body,malformed,names:[...names],calls:[...calls],issues:[...issues]};
    }catch(e){
        if(e!==limit && !(e instanceof RangeError))throw e;
        return {body:unset,malformed:true,names:[],calls:[],issues:['limit']};
    }
}
