import {inspectExpression} from './expression.ts';
import type {ModelFunctions,Target,Value} from './types';

// Inspect the same programs as the sampler, without evaluating a function
// or introducing temporary names, effect clocks or pulse arguments as inputs.
export function parameterInputs(values:Iterable<Value>,files?:ModelFunctions){
    const names=new Set<string>();
    let unsupported=0;
    for(const value of values){
        const info=inspectExpression(value,files);
        info.names.forEach(name=>names.add(name));
        if(!info.supported)unsupported++;
    }
    return {names:[...names].sort(),unsupported};
}

function* effectPrograms(target:Target){
    for(const effect of target.effects?.effects??[]){
        if(effect.active!==undefined)yield effect.active;
        for(const parameter of effect.parameters){
            if(parameter.startup)yield* parameter.startup;
            if(parameter.dynamic)yield* parameter.dynamic;
        }
    }
}

export function effectInputs(target:Target){
    if(!target.effects?.effects.length)return;
    const result=parameterInputs(effectPrograms(target),target.functions);
    if(result.names.length)return result;
}
