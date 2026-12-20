import {gifFrame} from './gif.ts';

globalThis.onmessage=({data}:{data:{image:ImageData;first:boolean;transparent:boolean;loop:boolean}})=>{
    try{postMessage(gifFrame(data.image,0,data.transparent,data.first,data.loop))}
    catch{postMessage('GIF 编码失败，请减小分辨率后重试')}
};
postMessage('ready');
