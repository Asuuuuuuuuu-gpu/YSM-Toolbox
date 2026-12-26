import type {EffectDefinition} from '../effectTypes.ts';
import {kinds} from '../effectConfig.ts';
import {check} from '../effectParameters.ts';
import type {Message} from './proto.ts';

// mixel.asset.model.data.EffectDefinition has one body, fields 3..10.
// The repeated parameter and texture tags differ across the body messages.
export const parameterTag:Record<EffectDefinition['kind'],number>={
    distortion:0,geometry:9,screen:6,fresnel:3,matcap:3,dissolve:3,star:3,contour:3,
};
export function bodyOf(row:Message){
    const items=kinds.filter((_,index)=>row.has(index+3));
    check(items.length===1,'MXC 效果类型无效');
    const kind=items[0],tag=kinds.indexOf(kind)+3;
    check(row.all(tag).length===1,'MXC 效果主体重复');
    return {kind,body:row.msg(tag)};
}
export function visitEffectPrograms(model:Message,visit:(bytes:Uint8Array)=>void){
    for(const item of model.msg(5).many(1)){
        if(item.has(2))visit(item.bytes(2));
        const {kind,body}=bodyOf(item);
        if(kind!=='distortion')for(const param of body.many(parameterTag[kind]))for(const bytes of param.all(7))visit(bytes);
    }
}
