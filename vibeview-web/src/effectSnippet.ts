import type {EffectDefinition} from './effectTypes.ts';

export type CustomEffect=Extract<EffectDefinition,{kind:'screen'|'geometry'}>;
export type Stage='vertex'|'fragment'|'temp'|'temp2'|'composite';
const entries={vertex:'ysm_vertex_offset',fragment:'ysm_fragment',temp:'ysm_temp_pass',
    temp2:'ysm_temp_pass',composite:'ysm_composite'};
const words=(s:string)=>new Set(s.split(/\s+/));
const types=words('void float int uint bool vec2 vec3 vec4 ivec2 ivec3 ivec4 uvec2 uvec3 uvec4 bvec2 bvec3 bvec4 mat2 mat3 mat4');
const intrinsics=words('radians degrees sin cos tan asin acos atan sinh cosh tanh asinh acosh atanh pow exp log exp2 log2 sqrt inversesqrt abs sign floor trunc round roundEven ceil fract mod min max clamp mix step smoothstep isnan isinf length distance dot cross normalize faceforward reflect refract matrixCompMult outerProduct transpose determinant inverse lessThan lessThanEqual greaterThan greaterThanEqual equal notEqual any all not dFdx dFdy fwidth');
const keywords=words('const in out inout true false return if else for break continue discard');
const blocked=words('main do while switch case default struct layout lowp mediump highp precision invariant uniform attribute varying subroutine buffer shared coherent volatile restrict readonly writeonly atomic_uint sampler2D samplerCube texelFetch texture textureLod textureSize');
const globals=words('u_time u_fxAge u_fxDuration u_fxProgress u_fxArgs u_viewportSize u_invViewportSize u_nearFar u_cameraForward u_entityRelPos u_startupRelPos u_fogColor u_fogStartEnd u_view u_invView u_proj u_invProj u_viewProj u_invViewProj u_pipelineFlags');
const geometry=words('v_uv v_modelPos v_camRelPos v_worldNormal v_color v_vertexOffset v_groupId');
const reserved=/^(?:gl_|GL_|v_|u_|ysm_)|__/;
const id=/^[A-Za-z_]\w*$/;
const local=(name:string)=>'userZ'+name;
function normal(name:string){
    return !blocked.has(name)&&!keywords.has(name)&&!intrinsics.has(name)&&!types.has(name)&&!reserved.test(name);
}

export function parameterName(name:string){
    if(!id.test(name)||name.length>128||!normal(name))throw Error('着色器参数名无效或保留 · '+name.slice(0,64));
    return local(name);
}

export function allowedCalls(spec:CustomEffect,stage:Stage){
    const set=new Set<string>();
    for(const slot of spec.textures)if(stage!=='vertex'||slot.color_space==='DATA')set.add('ysm_sample_tex'+slot.slot);
    if(stage==='vertex')return set;
    if(spec.kind==='screen'||spec.uses_scene_color)set.add('ysm_sample_scene').add('ysm_scene_size');
    if(spec.uses_depth)set.add('ysm_sample_depth').add('ysm_linear_depth').add('ysm_reconstruct_cam_rel_pos');
    if(stage==='fragment'){
        set.add('ysm_sample_base').add('ysm_camera_fade');
        if(spec.uses_depth)set.add('ysm_depth_fade');
    }else if(spec.kind==='screen'){
        if(spec.uses_player_mask)set.add('ysm_fetch_player_mask').add('ysm_sample_player_mask');
        if(spec.temp&&stage!=='temp')set.add('ysm_sample_temp').add('ysm_temp_size');
        if(spec.temp2&&stage==='composite')set.add('ysm_sample_temp2').add('ysm_temp2_size');
    }
    return set;
}

interface Token {value:string;line:number}
function lex(text:string){
    if(text.length>65536||new TextEncoder().encode(text).length>65536)throw Error('片段超过 64 KiB');
    const tokens:Token[]=[];
    // Lex before inspecting identifiers. Comments cannot splice tokens or
    // hide a directive, and are never passed on to Three or to the driver.
    const pattern=/\s+|\/\/[^\r\n]*|\/\*[\s\S]*?\*\/|[A-Za-z_]\w*|0[xX][0-9a-fA-F]+[uU]?|(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?[fFuU]?|\+\+|--|<<|>>|&&|\|\||\^\^|[+\-*/%!=<>&|^]=|[(){}[\].,;?:~+=\-*/%<>!&|^]/gy;
    let line=1;
    while(pattern.lastIndex<text.length){
        const at=pattern.lastIndex;
        const match=pattern.exec(text);
        if(!match||text.startsWith('/*',at)&&!match[0].endsWith('*/'))
            throw Error('第 '+line+' 行 · '+(text[at]==='#'?'不支持宏或预处理指令':'无法识别的字符或注释'));
        const value=match[0];
        if(/^(?:\s|\/\/|\/\*)/.test(value)){line+=value.match(/\r\n?|\n/g)?.length??0;continue}
        if(tokens.length>=4096||value.length>128)throw Error('第 '+line+' 行 · 片段过于复杂');
        tokens.push({value,line});
    }
    return tokens;
}

interface Cost {tokens:number;reads:number}
interface FunctionBody {start:number;end:number;cost?:Cost;active?:boolean}
function signature(spec:CustomEffect,stage:Stage,type:string,args:string[]){
    const shape=type+'('+args.join(',')+')';
    if(stage==='vertex')return shape==='vec3(vec3,vec3,vec3,vec2)';
    if(stage!=='fragment')return shape==='vec4(vec2)';
    if(spec.kind!=='geometry')return false;
    return shape==='void(out vec4,out vec3)'||spec.route==='OVERLAY'&&shape==='void(out vec4)'||
        spec.route==='EMISSION'&&shape==='void(out vec3)';
}

// Only a bounded subset of the author's GLSL reaches the WebGL compiler.
// The driver still checks exact types and overloads. No user identifier may
// reference a sampler, writable output, Three macro, or private loop counter.
export function validateSnippet(spec:CustomEffect,stage:Stage,text:string){
    const tokens=lex(text),entry=entries[stage],allowed=allowedCalls(spec,stage);
    const functions=new Map<string,FunctionBody>();
    const output:string[]=[],pairs=new Map<number,number>(),stack:number[]=[];
    const at=(i:number)=>tokens[i]?.value??'';
    function fail(i:number,message:string):never{
        throw Error('第 '+(tokens[i]?.line??tokens.at(-1)?.line??1)+' 行 · '+message);
    }
    let arity=0;
    for(let i=0;i<tokens.length;i++){
        const value=at(i);
        output[i]=value;
        if(value==='('||value==='{'){
            if(stack.push(i)>24)fail(i,'嵌套超过 24 层');
        }else if(value===')'||value==='}'){
            const open=stack.pop();
            if(open===undefined||at(open)!==(value===')'?'(':'{'))fail(i,'括号不匹配');
            pairs.set(open,i);
        }else if(value==='['||value===']'){
            // Only constant component indexing on declared inputs. No arrays
            // or type extents whose size could explode during compilation.
            const j=value==='['?i:i-2;
            if(at(j)!=='['||!globals.has(at(j-1))||!(/^[0-3]$/).test(at(j+1))||at(j+2)!==']')fail(i,'不支持数组或动态索引，请使用分量名');
        }else if(id.test(value)){
            if(value==='discard'&&stage!=='fragment')fail(i,'仅几何片元允许 discard');
            if(blocked.has(value))fail(i,'不允许 '+value);
            if(at(i-1)==='.'){
                if(!/^(?:[xyzw]{1,4}|[rgba]{1,4}|[stpq]{1,4})$/.test(value))fail(i,'无效的向量分量');
            }else if(normal(value))output[i]=local(value);
            else if(reserved.test(value)){
                if(geometry.has(value)||globals.has(value)){
                    let j=i+1;
                    while(at(j)==='.')j+=2;
                    if(/^(?:\+\+|--)$/.test(at(i-1))||/^(?:\+\+|--|[+\-*/%&|^]?=)$/.test(at(j)))
                        fail(i,value+' 为只读输入');
                }
                if(value==='v_worldNormal'&&stage==='fragment')output[i]='fxNormal()';
                else if(value!==entry&&!globals.has(value)&&!allowed.has(value)&&
                    !(stage==='fragment'&&geometry.has(value))&&
                    !(stage!=='vertex'&&(value==='gl_FragCoord'||value==='gl_FrontFacing')))
                    fail(i,value+' 在当前阶段不可用，请核对输入声明');
            }
        }
    }
    if(stack.length)fail(stack.at(-1)!,'括号未闭合');
    for(let i=0;i<tokens.length;){
        if(at(i)==='const'){
            if(!types.has(at(i+1))||!normal(at(i+2))||at(i+3)!=='=')fail(i,'仅支持全局常量与函数');
            for(i+=4;at(i)!==';';i++){
                if(!at(i)||at(i)==='{'||at(i)==='for'||at(i)==='}')fail(i,'常量声明无效');
                if(id.test(at(i))&&at(i+1)==='('&&!types.has(at(i))&&!intrinsics.has(at(i)))fail(i,'全局常量不可调用自定义函数');
            }
            i++;continue;
        }
        const type=at(i),name=at(i+1),end=pairs.get(i+2);
        if(!types.has(type)||!id.test(name)||at(i+2)!=='('||end===undefined||at(end+1)!=='{')
            fail(i,'只允许定义函数和常量');
        if(name!==entry&&!normal(name))fail(i,'保留函数名 '+name);
        if(functions.has(name)||functions.size>=32)fail(i,'函数重名或数量超过 32');
        const args:string[]=[];
        for(let p=i+3;p<end;){
            const mode=at(p);
            if(mode==='in'||mode==='out'||mode==='inout')p++;
            if(!types.has(at(p))||!id.test(at(p+1))||!normal(at(p+1)))fail(p,'参数声明无效');
            args.push((mode==='out'||mode==='inout'?mode+' ':'')+at(p));
            p+=2;
            if(p<end&&at(p++)!==',')fail(p,'函数参数缺少逗号');
        }
        if(name===entry){
            if(!signature(spec,stage,type,args))fail(i,'入口签名不符 · '+entry);
            arity=args.length;
        }
        const close=pairs.get(end+1)!;
        functions.set(name,{start:end+2,end:close});
        i=close+1;
    }
    if(!arity)fail(0,'缺少入口 '+entry);

    function cost(fn:FunctionBody,depth=0):Cost{
        if(fn.active||depth>16)fail(fn.start,'函数递归或调用过深');
        if(fn.cost)return fn.cost;
        fn.active=true;
        const total={tokens:0,reads:0};
        let multiplier=1;
        const loops:{end:number;times:number}[]=[];
        for(let i=fn.start;i<fn.end;i++){
            const value=at(i);
            if(i===loops.at(-1)?.end)multiplier/=loops.pop()!.times;
            if(value==='for'){
                const end=pairs.get(i+1);
                if(at(i+1)!=='('||end===undefined||at(end+1)!=='{')fail(i,'for 循环须有固定边界和花括号');
                const header=tokens.slice(i+2,end).map(t=>t.value).join(' ').replace(/- (\d+)/g,'-$1');
                const h=/^int (\w+) = (-?\d{1,4}) ; \1 (<=|<|>=|>) (-?\d{1,4}) ; (?:(\+\+|--) \1|\1 (\+\+|--))$/.exec(header);
                if(!h||!id.test(h[1])||!normal(h[1])||/^(-?)0\d/.test(h[2])||/^(-?)0\d/.test(h[4]))
                    fail(i,'只支持固定整数边界且步长为 1 的 for 循环');
                const step=(h[5]??h[6])==='++'?1:-1;
                const count=(Number(h[4])-Number(h[2]))*step+Number(h[3].length===2);
                if((h[3][0]==='<')!==(step===1)||count<1||count>32||(multiplier*=count)>64)
                    fail(i,'循环次数过多或方向无效');
                // A call with an out/inout argument can modify the local copy
                // but never the private induction variable.
                const k='fxLoop'+i;
                output[i]='for(int '+k+'='+h[2]+';'+k+h[3]+h[4]+';'+k+(h[5]??h[6])+'){int '+local(h[1])+'='+k+';';
                output.fill('',i+1,end+2);
                loops.push({end:pairs.get(end+1)!,times:count});
                i=end+1;continue;
            }
            total.tokens+=multiplier;
            if(id.test(value)&&at(i+1)==='('){
                const sub=functions.get(value);
                if(sub){
                    const c=cost(sub,depth+1);
                    total.tokens+=multiplier*c.tokens;total.reads+=multiplier*c.reads;
                }else if(allowed.has(value))total.reads+=multiplier;
                else if(!types.has(value)&&!intrinsics.has(value)&&value!=='if'&&value!=='return')fail(i,'不支持的函数 '+value);
            }
            if(total.tokens>4096||total.reads>64)fail(i,'片段运算或采样次数超限');
        }
        fn.active=false;
        return fn.cost=total;
    }
    for(const fn of functions.values())cost(fn);
    // Move coverage with the source only when every exit returns an
    // unmodified scene sample. Parentheses and an immediately returned
    // vec4 local are equivalent. Anything that could change the local
    // (including an out argument) keeps the destination's original alpha.
    const body=functions.get(entry)!;
    function unwrap(start:number,end:number){
        while(at(start)==='('&&pairs.get(start)===end-1){start++;end--}
        return [start,end];
    }
    function remapsScene(){
        let found=false;
        for(let i=body.start;i<body.end;i++){
            if(at(i)!=='return')continue;
            let stop=i+1;
            while(stop<body.end&&at(stop)!==';')stop++;
            let [start,end]=unwrap(i+1,stop);
            if(end===start+1&&at(i-1)===';'){
                let decl=i-2;
                while(decl>body.start&&![';','{','}'].includes(at(decl-1)))decl--;
                if(at(decl)==='const')decl++;
                if(at(decl)!=='vec4'||at(decl+1)!==at(start)||at(decl+2)!=='=')return false;
                [start,end]=unwrap(decl+3,i-1);
            }
            if(at(start)!=='ysm_sample_scene'||at(start+1)!=='('||pairs.get(start+1)!==end-1)return false;
            found=true;
        }
        return found;
    }
    let source='',line=1;
    for(const [i,t] of tokens.entries()){
        source+=(t.line===line?' ':'\n'.repeat(t.line-line))+output[i];line=t.line;
    }
    return {source,arity,remap:stage==='composite'&&remapsScene()};
}
