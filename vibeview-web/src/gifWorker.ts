import {gifStream,type GifInput} from './gif.ts';

const stream=gifStream();
globalThis.onmessage=({data}:{data:GifInput|null})=>{
    try{postMessage(data?stream.append(data):stream.finish())}
    catch(error){postMessage(error instanceof Error?error.message:String(error))}
};
postMessage('ready');
