// YSM's Gson reader accepts comments in model files. Leave strings (URLs,
// Molang and escaped quotes) untouched and preserve offsets for diagnostics.
function withoutComments(text:string){
    if(!text.includes('//') && !text.includes('/*'))return text;
    const parts:string[]=[];
    let start=0;
    for(let i=0;i<text.length;i++){
        if(text[i]==='"'){
            for(i++;i<text.length && text[i]!=='"';i++)if(text[i]==='\\')i++;
            continue;
        }
        if(text[i]!=='/')continue;
        let end=i+2;
        if(text[i+1]==='/'){
            while(end<text.length && text[end]!=='\r' && text[end]!=='\n')end++;
        }else if(text[i+1]==='*'){
            const close=text.indexOf('*/',end);
            if(close<0)throw new SyntaxError('块注释缺少结束标记 */');
            end=close+2;
        }else continue;
        parts.push(text.slice(start,i),text.slice(i,end).replace(/[^\r\n]+/g,s=>' '.repeat(s.length)));
        start=end;
        i=end-1;
    }
    return start?parts.join('')+text.slice(start):text;
}

// JSON.parse keeps the last value. Gson rejects repeated map keys (for
// example in extra_animation). Inspect only validated manifest objects.
function repeatedKeys(source:string){
    const stack:Set<string>[]=[];
    const repeated=new Set<string>();
    for(const [token,quoted,colon] of source.matchAll(/("(?:[^"\\]|\\.)*")(\s*:)?|[{}]/g)){
        if(token==='{')stack.push(new Set());
        else if(token==='}')stack.pop();
        else if(colon){
            const scope=stack[stack.length-1],key=JSON.parse(quoted);
            if(scope.has(key))repeated.add(key);
            scope.add(key);
        }
    }
    return [...repeated];
}

export function modelJson(text:string,name:string,warnings?:string[]){
    try{
        const source=withoutComments(text);
        const data=JSON.parse(source);
        if(warnings){
            const keys=repeatedKeys(source);
            if(keys.length)warnings.push(name+' 存在重复字段「'+keys.slice(0,4).join('、')+'」。预览采用最后一次定义，原模组编译时可能报错。');
        }
        return {data,source};
    }catch(error){
        if(error instanceof SyntaxError)throw new SyntaxError(name+' 解析失败 · '+error.message);
        throw error;
    }
}
