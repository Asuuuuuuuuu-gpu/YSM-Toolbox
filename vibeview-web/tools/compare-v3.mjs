import {isDeepStrictEqual} from 'node:util';
import {createHash} from 'node:crypto';
import {readFileSync,readdirSync,statSync,openSync,closeSync,readSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

// Read the public, NUL-terminated header only. No model data is unpacked.
export function readHeader(bytes){
    if(bytes.subarray(0,8).toString('utf8')!=='\ufeffYSGP\n' && bytes.subarray(0,9).toString('utf8')!=='\ufeffYSGP\r\n')
        throw Error('不是带公开摘要的 YSM 文件');
    const end=bytes.indexOf(0);
    if(end<0||end+5>bytes.length)throw Error('公开摘要被截断或过大');
    const data=bytes.subarray(0,end).toString('utf8').replaceAll('\r','');
    const headerId=data.match(/^<hash>\s+([a-f0-9]{32})$/mi)?.[1]?.toLowerCase();
    const codec=data.split('[ Codec Version ]').at(-1);
    const format=codec.match(/^<format>\s+(\d+)$/m)?.[1];
    const declared=codec.match(/^<crypto>\s+(\d+)$/m)?.[1];
    const crypto=bytes.readUInt32LE(end+1);
    if(!headerId||!format||crypto!==3||(declared && Number(declared)!==crypto))throw Error('无法核对模型标识或格式版本');
    const hashes=data.split('[ Source SHA-256 ]').at(-1)?.split('[ Codec Version ]')[0]??'';
    const assets=[];
    let section='';
    for(const raw of hashes.split('\n')){
        const line=raw.trim();
        if(/^<(player|vehicle|projectile)-model>/.test(line)){section=line;continue}
        if(/^<(function|sound|language)>/.test(line))section='';
        const m=line.match(/^(<[^>]+>.*?)\s+([a-f0-9]{64})$/i);
        if(m)assets.push({section,role:m[1].trim(),sha256:m[2].toLowerCase()});
    }
    return {format:Number(format),crypto,headerId,assets};
}

export function headerOf(file){
    const fd=openSync(file,'r');
    try{
        const buffer=Buffer.alloc(Math.min(statSync(file).size,16*1024*1024+5));
        const size=readSync(fd,buffer,0,buffer.length,0);
        return readHeader(buffer.subarray(0,size));
    }finally{closeSync(fd)}
}

export function sourceFiles(folder){
    const files=new Map();
    function visit(path,relative){
        for(const item of readdirSync(path,{withFileTypes:true})){
            const key=relative+item.name;
            if(key.startsWith('_debug')||item.isSymbolicLink())continue;
            if(item.isDirectory())visit(join(path,item.name),key+'/');
            if(item.isFile())files.set(key,join(path,item.name));
        }
    }
    visit(folder,'');
    return files;
}

// OpenYSM/YSMParser 1b84f01, ProjectReader.cpp folderHash().
// MD5 here is exclusively a historical identifier for comparisons.
export function compare(files,header){
    const id=createHash('md5');
    const available=new Set();
    const sorted=Array.from(files).filter(([key])=>!key.startsWith('_debug'))
        .map(([key,entry])=>[Buffer.from(key.replaceAll('\\','/').replace(/^(\.\/)+/,'').replace(/^\/+/,''),'utf8'),entry])
        .sort(([a],[b])=>Buffer.compare(a,b));
    for(const [path,entry] of sorted){
        const bytes=Buffer.isBuffer(entry)?entry:readFileSync(entry);
        available.add(createHash('sha256').update(bytes).digest('hex'));
        id.update(path).update(createHash('md5').update(bytes).digest('hex'));
    }
    const folderId=id.digest('hex');
    const missing=header.assets.filter(a=>!available.has(a.sha256)).map(a=>a.role);
    return {format:header.format,crypto:header.crypto,files:sorted.length,
        listed:header.assets.length,matched:header.assets.length-missing.length,missing,
        folderId,headerId:header.headerId,match:folderId===header.headerId};
}
// Match by content with multiplicity. Some models refer to a texture more than once.
function subtract(entries,other){
    const counts=new Map();
    for(const {sha256} of other)counts.set(sha256,(counts.get(sha256)??0)+1);
    return entries.filter(({sha256})=>{
        const n=counts.get(sha256)??0;
        if(!n)return true;
        counts.set(sha256,n-1);
        return false;
    }).map(e=>e.role);
}
export function compareHeaders(original,candidate){
    const labels=h=>h.assets.map(a=>JSON.stringify([a.section,a.role,a.sha256])).sort();
    const originalOnly=subtract(original.assets,candidate.assets);
    const candidateOnly=subtract(candidate.assets,original.assets);
    return {
        sameVersion:original.format===candidate.format&&original.crypto===candidate.crypto,
        sameModelId:original.headerId===candidate.headerId,
        sameResourceRoles:original.assets.length&&candidate.assets.length?isDeepStrictEqual(labels(original),labels(candidate)):null,
        sameResources:original.assets.length&&candidate.assets.length?!originalOnly.length&&!candidateOnly.length:null,
        originalOnly,candidateOnly,
    };
}

// Compare the actual preview data rather than just the number of bones or clips.
// Avoid dumping model content into logs. List the top-level fields that differ.
export function comparePreviews(first,second){
    const differences=[],numericOnly={},tolerance=1e-5;
    function compareValues(a,b,key){
        if(isDeepStrictEqual(a,b))return;
        differences.push(key);
        let count=0,maxDelta=0;
        function near(x,y){
            if(x===y)return true;
            if(typeof x==='number'&&typeof y==='number'){
                maxDelta=Math.max(maxDelta,Math.abs(x-y));
                count++;
                return maxDelta<tolerance;
            }
            if(!x||!y||typeof x!=='object'||typeof y!=='object'||Array.isArray(x)!==Array.isArray(y))return false;
            const keys=Object.keys(x);
            if(keys.length!==Object.keys(y).length)return false;
            return keys.every(k=>Object.hasOwn(y,k)&&near(x[k],y[k]));
        }
        if(near(a,b)&&count)numericOnly[key]={count,maxDelta};
    }
    function fields(a,b,prefix='',skip=''){
        for(const key of new Set([...Object.keys(a),...Object.keys(b)])){
            if(key!==skip)compareValues(a[key],b[key],prefix+key);
        }
    }
    fields(first,second,'','targets');
    const a=first.targets,b=second.targets;
    if(!isDeepStrictEqual(a.map(t=>t.id),b.map(t=>t.id)))differences.push('targets');
    for(const target of a){
        const other=b.find(t=>t.id===target.id);
        if(other)fields(target,other,target.id+'.');
    }
    const functions=bundle=>Object.entries(bundle.functions??{}).map(([key,body])=>[key.toLowerCase(),body]);
    // Controller handlers with the same event depend on their declaration order.
    const functionNameCaseOnly=differences.includes('functions') && isDeepStrictEqual(functions(first),functions(second));
    const remaining=differences.filter(k=>!Object.hasOwn(numericOnly,k)&&!(k==='functions'&&functionNameCaseOnly));
    return {samePreview:!differences.length,differences,tolerance,numericOnly,functionNameCaseOnly,remaining,
        origins:[first.originVersion,second.originVersion]};
}

if(process.argv[1]&&import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
    const [, ,folder,file,candidate]=process.argv;
    if(!folder||!file)throw Error('node tools/compare-v3.mjs <模型源目录> <游戏导出的.ysm> [工具箱导出的.ysm | --check-export]');
    const files=sourceFiles(folder),original=headerOf(file);
    const game=compare(files,original);
    let result=game;
    if(candidate){
        const checked=candidate==='--check-export'
            ?await (await import('./v3-probe.mjs')).probe(files,file):undefined;
        const local=checked?readHeader(checked.bytes):headerOf(candidate);
        result={game,toolbox:compare(files,local),...compareHeaders(original,local),
            ...(checked?comparePreviews(checked.game,checked.local):{})};
    }
    console.log(JSON.stringify(result,null,2));
}
