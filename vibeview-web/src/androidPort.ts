import {platform} from './platform.ts';

// Transferred once, by the host, to the packaged top-level document only.
// No native file API or Android content URIs are exposed to the page.
export function androidPort(name:string){
    let port:MessagePort|undefined;
    if(platform==='android' && typeof window!=='undefined'){
        function accept(event:MessageEvent){
            if(event.data!==name || event.ports.length!==1 || (event.source && event.source!==window))return;
            port=event.ports[0];
            window.removeEventListener('message',accept);
        }
        window.addEventListener('message',accept);
    }
    return ()=>port;
}
