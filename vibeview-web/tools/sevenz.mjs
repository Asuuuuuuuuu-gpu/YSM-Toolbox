import {readFileSync} from 'node:fs';

// wasm-bindgen's bundler target imports a .wasm and its JS glue cyclically.
// Inline both in a lazy worker chunk. No remote URL or runtime code generation.
export function sevenZipModule(){
    const read=name=>readFileSync(new URL('../node_modules/sevenz-rust/sevenz_rust_bg.'+name,import.meta.url));
    const source=read('wasm');
    // The pinned 0.1.7 module declares one unbounded memory with 17 initial
    // pages. Keep the minimum and cap its workspace at 6144 pages (384 MiB).
    const memory=Buffer.from([5,3,1,0,17]);
    const offset=source.indexOf(memory);
    if(offset<0 || source.lastIndexOf(memory)!==offset)throw Error('请检查 sevenz-rust 的内存声明');
    const bytes=Buffer.concat([source.subarray(0,offset),Buffer.from([5,5,1,1,17,128,48]),source.subarray(offset+memory.length)]);
    const names=WebAssembly.Module.imports(new WebAssembly.Module(bytes)).map(item=>item.name);
    const glue=read('js').toString();
    const start="import * as wasm from './sevenz_rust_bg.wasm';";
    if(!glue.startsWith(start))throw Error('请检查 sevenz-rust 的模块入口');
    return `// Adapted from sevenz-rust 0.1.7 (Apache-2.0). Inline module with bounded memory.
const bytes=Uint8Array.from(atob('${bytes.toString('base64')}'),c=>c.charCodeAt(0));
const wasm=new WebAssembly.Instance(new WebAssembly.Module(bytes),{'./sevenz_rust_bg.js':{${names.join(',')}}}).exports;
`+glue.slice(start.length);
}

export function sevenZipPlugin(){
    const id='\0toolbox-sevenz.js';
    return {name:'toolbox-sevenz',enforce:'pre',
        resolveId(source){if(source==='sevenz-rust')return id},
        load(path){if(path===id)return sevenZipModule()}
    };
}
