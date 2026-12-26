import {pageSize as defaultPageSize,pageSizes,orders,type Order} from './library.ts';
import {hasModelService,useDocumentTree} from './platform.ts';
import {releaseTree} from './androidFolder.ts';
import {defaultPreview,readPreview,type PreviewSettings} from './previewSettings.ts';
import {defaultCapture,readCapture,type CaptureSettings} from './captureUi.ts';
import {defaults,readBindings,type Bindings} from './bindings.ts';
import type {FileGrant} from './nativeFile.ts';
import {readCustom,type LayerPresets} from './layerSettings.ts';
import {readPosePresets,type PosePresets} from './poseSettings.ts';
export {materialize,type FileGrant} from './nativeFile.ts';

interface WebView {
    postMessage(data:{id:string;type:string;data:object}):void;
    postMessageWithAdditionalObjects?(data:{id:string;type:string;data:object},files:File[]):void;
    addEventListener(name:'message',handler:(event:MessageEvent)=>void):void;
}
const bridge=hasModelService?(globalThis as typeof globalThis & {chrome?:{webview?:WebView}}).chrome?.webview:undefined;
export const desktop=hasModelService && !!bridge;
export function protectRecording(unsaved:boolean){
    bridge?.postMessage({id:'',type:'record.guard',data:{unsaved}});
}
let seq=0;
const callbacks=new Map<string,{success:(data:any)=>void;reject:(e:Error)=>void}>();
bridge?.addEventListener('message',e=>{
    const response=e.data;
    if(typeof response?.id!=='string')return;
    const callback=callbacks.get(response.id);
    if(!callback)return;
    callbacks.delete(response.id);
    if(response.ok)callback.success(response.data);
    else callback.reject(Error(response.error||'桌面操作未完成'));
});
export function invoke<T>(type:string,data:object={},file?:File):Promise<T>{
    return new Promise<T>((success,reject)=>{
        if(!bridge)return reject(Error('当前环境没有桌面宿主'));
        const id='app-'+(++seq);
        callbacks.set(id,{success,reject});
        try{
            if(file){
                if(!bridge.postMessageWithAdditionalObjects)throw Error('此 WebView 版本仅支持普通拖放');
                bridge.postMessageWithAdditionalObjects({id,type,data},[file]);
            }else bridge.postMessage({id,type,data});
        }
        catch(e){callbacks.delete(id);reject(e)}
    });
}
export function choose(type:FileGrant['type']|'reopen.folder',path?:string){
    return invoke<FileGrant[]|null>(type,path?{path}:{});
}
export function release(grant?:FileGrant){
    if(useDocumentTree && grant)releaseTree(grant.id);
    if(hasModelService && grant)void fetch('/api/desktop/release',{method:'POST',headers:{'X-YSM-Grant':grant.id}}).catch(()=>{});
}
export interface Preferences {
    bindings:Bindings;
    pointerLayout:number;
    preview:PreviewSettings;
    capture:CaptureSettings;
    wheelScale:number;
    reverseWheel:boolean;
    vanillaLighting:boolean;
    theme:'day'|'night';pageSize:number;order:Order;recent:string[];
    presets:Record<string,Record<string,number>>;
    animationLayers:LayerPresets;
    posePresets:PosePresets;
}
const currentPointerLayout=2;
export const defaultSettings:Preferences={theme:'day',pageSize:defaultPageSize,order:'path',recent:[],presets:{},vanillaLighting:false,
    pointerLayout:currentPointerLayout,
    preview:defaultPreview,capture:defaultCapture,bindings:defaults,wheelScale:1,reverseWheel:false,animationLayers:{},posePresets:{}};
const pointerGroups=[['pan','orbit','zoom'],['gamePan','gameOrbit','gameZoom'],
    ['grab','physicsOrbit','physicsZoom'],['poseDrag','poseOrbit','poseZoom']] as const;
export function preferences(raw:(Partial<Preferences>&{libraryLayout?:number})|undefined):Preferences{
    const recent=Array.isArray(raw?.recent)?raw.recent.filter(s=>typeof s==='string').slice(0,10):[];
    const presets:Preferences['presets']=Object.create(null);
    for(const [key,values] of Object.entries(raw?.presets??{}).slice(0,80)){
        presets[key]=Object.fromEntries(Object.entries(values??{}).filter(([name,v])=>/^(v|roaming)\.[a-z_0-9]+$/.test(name) && Number.isFinite(v)).slice(0,300));
    }
    // Earlier releases saved the old default even when only the theme changed.
    const saved=raw?.pageSize;
    const legacyDefault=saved===8 && !raw?.libraryLayout;
    const pageSize=saved!==undefined && pageSizes.includes(saved) && !legacyDefault?saved:defaultPageSize;
    const layout=typeof raw?.pointerLayout==='number'&&Number.isFinite(raw.pointerLayout)?raw.pointerLayout:0;
    let rawBindings=raw?.bindings;
    if(layout<currentPointerLayout && rawBindings && typeof rawBindings==='object' && !Array.isArray(rawBindings)){
        const migrated={...rawBindings};
        for(const [panKey,orbitKey,zoomKey] of pointerGroups){
            // Partial legacy settings inherit the old companion button, unless
            // the saved button already occupies it. Keep custom triples intact.
            if(migrated[panKey]===undefined && migrated[orbitKey]!=='Mouse0' && migrated[zoomKey]!=='Mouse0')migrated[panKey]='Mouse0';
            if(migrated[orbitKey]===undefined && migrated[panKey]!=='Mouse2' && migrated[zoomKey]!=='Mouse2')migrated[orbitKey]='Mouse2';
            if(migrated[panKey]==='Mouse0' && migrated[orbitKey]==='Mouse2'){
                migrated[panKey]=defaults[panKey];
                migrated[orbitKey]=defaults[orbitKey];
            }
        }
        rawBindings=migrated;
    }
    return {theme:raw?.theme==='night'?'night':'day',pageSize,vanillaLighting:raw?.vanillaLighting===true,
        pointerLayout:Math.max(currentPointerLayout,layout),
        bindings:readBindings(rawBindings),preview:readPreview(raw?.preview),capture:readCapture(raw?.capture),reverseWheel:raw?.reverseWheel===true,
        wheelScale:typeof raw?.wheelScale==='number'&&raw.wheelScale>=.25&&raw.wheelScale<=3?raw.wheelScale:1,
        animationLayers:Object.fromEntries(Object.entries(raw?.animationLayers??{}).slice(0,80).map(([k,v])=>[k,readCustom(v)])),
        posePresets:readPosePresets(raw?.posePresets),
        order:typeof raw?.order==='string'&&Object.hasOwn(orders,raw.order)?raw.order:'path',recent,presets};
}
export function modelPath(path:string,grant?:FileGrant){
    if(useDocumentTree)return 'android/'+path;
    if(!grant)return 'web/'+path;
    const full=path.includes('/')?grant.path+'/'+path.slice(path.indexOf('/')+1):grant.path;
    return 'desktop/'+full.replaceAll('\\','/').toLowerCase();
}
export function replacePreset(presets:Preferences['presets'],key:string,values?:Record<string,number>){
    const others=Object.entries(presets).filter(([k])=>k!==key);
    if(!values)return Object.fromEntries(others);
    return Object.fromEntries([[key,values],...others.slice(0,79)]);
}
export async function loadPreferences(){
    if(desktop)return preferences(await invoke<Preferences>('settings.get'));
    const json=localStorage.getItem('ysm-toolbox');
    try{return preferences(json?JSON.parse(json):undefined)}
    catch{return defaultSettings}
}
export async function savePreferences(settings:Preferences){
    const stored={...settings,libraryLayout:2,pointerLayout:Math.max(currentPointerLayout,settings.pointerLayout??0)};
    if(desktop)await invoke('settings.set',stored);
    else localStorage.setItem('ysm-toolbox',JSON.stringify(stored));
}
