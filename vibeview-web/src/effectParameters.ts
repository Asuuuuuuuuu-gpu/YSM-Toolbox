import type {EffectParameter} from './effectTypes.ts';

type Dict=Record<string,unknown>;
export function check(ok:unknown,message:string):asserts ok {
    if(!ok)throw Error('模型特效 · '+message);
}
export function object(v:unknown,field:string):Dict{
    check(v && typeof v==='object' && !Array.isArray(v),field+' 应为对象');
    return v as Dict;
}
export function fields(row:Dict,keys:string[]){
    for(const key of Object.keys(row))check(keys.includes(key),'不支持字段 '+key);
}
export function list(v:unknown,field:string):unknown[]{
    check(Array.isArray(v),field+' 应为数组');
    return v;
}
export function text(v:unknown,field:string):string{
    check(typeof v==='string'&&!!v.trim(),field+' 应为非空字符串');
    return v;
}
export function oneOf<const T extends readonly string[]>(v:unknown,values:T,field:string):T[number]{
    const key=typeof v==='string'?v.toUpperCase():'';
    check(values.includes(key),field+' 取值无效');
    return key;
}
export function number(v:unknown,field:string,min=-Infinity,max=Infinity){
    check(typeof v==='number'&&Number.isFinite(Math.fround(v))&&v>=min&&v<=max,field+' 数值超出范围');
    return v;
}
export function integer(v:unknown,field:string,min:number,max:number){
    const value=number(v,field,min,max);
    check(Number.isInteger(value),field+' 应为整数');
    return value;
}
export const parameterTypes=['FLOAT','VEC2','VEC3','VEC4','INT','BOOL'] as const;
type Type=EffectParameter['type'];
export const components=(type:Type)=>type.startsWith('VEC')?Number(type[3]):1;
type Param=[string,number,number?,number?];
const color:Param=['color',1,0,1],strength:Param=['intensity',1,0,4],bloom:Param=['bloom',0,0,4];
const presets:Record<string,Param[]>={
    fresnel:[['power',3,.25,16],color,strength,bloom],
    matcap:[strength],
    dissolve:[['progress',0,0,1],['edge_width',.08,0,1],color,strength,bloom],
    star:[['length',60,0,128],['width',1,0,8],['rotation',0],color,strength,bloom],
    contour:[color,['opacity',1,0,1]],
};

function values(value:unknown,name:string,type:Type){
    const n=components(type),row=n===1?[value]:list(value,name);
    check(row.length===n,name+' 分量数量应为 '+n);
    return row;
}
function parameter(row:Dict,type:Type,[name,fallback,min,max]:Param):EffectParameter{
    check(!('startup' in row&&'dynamic' in row),name+' 不能同时指定 startup 和 dynamic');
    const initial=row.default===undefined?Array<number>(components(type)).fill(fallback):
        values(row.default,name,type).map(v=>{
            if(type==='BOOL'){check(typeof v==='boolean',name+' 应为布尔值');return +v}
            if(type==='INT')return integer(v,name,-2147483648,2147483647);
            return number(v,name,min,max);
        });
    const result:EffectParameter={name,type,default:initial};
    for(const key of ['startup','dynamic'] as const)if(key in row)
        result[key]=values(row[key],name,type).map(v=>text(v,name));
    return result;
}
export function presetFields(kind:string,style?:string):Param[]{
    const spec=Object.hasOwn(presets,kind)?presets[kind]:[];
    return kind==='contour'&&style==='RIM'?[...spec,['direction',-135]]:spec;
}
export function presetParameters(spec:Param[],body:Dict){
    return spec.map(item=>{
        const [name]=item,v=body[name];
        const isObject=v!==null&&typeof v==='object'&&!Array.isArray(v);
        const row=isObject?object(v,name):{default:v};
        if(isObject){
            fields(row,['default','startup','dynamic']);
            check('startup' in row||'dynamic' in row,name+' 缺少 startup 或 dynamic');
        }
        return parameter(row,name==='color'?'VEC3':'FLOAT',item);
    });
}
export function customParameters(v:unknown){
    return list(v===undefined?[]:v,'parameters').map(raw=>{
        const row=object(raw,'parameter');
        fields(row,['name','type','default','startup','dynamic']);
        return parameter(row,oneOf(row.type,parameterTypes,'type'),[text(row.name,'name'),0]);
    });
}
// Also validate compiled parameter tables instead of letting malformed MXC
// values alter the GPU parameter layout used by a later draw.
export function validateParameters(params:EffectParameter[],spec:Param[]){
    const seen=new Set<string>();
    if(spec.length)check(params.length===spec.length,'预设参数数量不匹配');
    let offset=0;
    for(const [index,p] of params.entries()){
        const {name,type,default:defaults}=p,n=components(type);
        check(!seen.has(name)&&/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(name)&&!/^(u_|ysm_|gl_)/.test(name),'参数名重复或无效 '+name);
        seen.add(name);
        const align=n===1?4:n===2?8:16;
        offset=Math.ceil(offset/align)*align+n*4;
        check(offset<=1024,'参数超过 1024 字节');
        const expected=spec[index];
        if(expected)check(name===expected[0]&&type===(name==='color'?'VEC3':'FLOAT'),'预设参数顺序或类型不匹配 '+name);
        check(defaults.length===n&&(!p.startup||p.startup.length===n)&&(!p.dynamic||p.dynamic.length===n),'参数分量数量无效 '+name);
        for(const v of defaults)number(v,name,expected?.[2],expected?.[3]);
    }
}
