type ShortcutKey=Pick<KeyboardEvent,'code'|'key'|'location'>;
type OpenKey=ShortcutKey & Pick<KeyboardEvent,'ctrlKey'|'shiftKey'|'altKey'|'metaKey'|'isComposing'|'defaultPrevented'>;

// WebView2 may receive a key without a scan code. Keep physical bindings
// on other keyboard layouts whenever the browser supplies a usable code.
export function shortcutCode({code,key,location}:ShortcutKey){
    if(code && code!=='Unidentified')return code;
    if(/^[a-z]$/i.test(key))return 'Key'+key.toUpperCase();
    if(/^\d$/.test(key))return (location===3?'Numpad':'Digit')+key;
    if(key===' ')return 'Space';
    if(key==='Shift'||key==='Control')return key+(location===2?'Right':'Left');
    return key;
}

export function chord(event:Pick<MouseEvent,'ctrlKey'|'altKey'|'shiftKey'|'metaKey'>,code:string){
    const key=code.replace(/^(Control|Shift|Meta|Alt)(Left|Right)$/,'$1');
    if(['Control','Shift','Alt','Meta'].includes(key))return key;
    return (event.ctrlKey?'Control+':'')+(event.altKey?'Alt+':'')+(event.shiftKey?'Shift+':'')+(event.metaKey?'Meta+':'')+key;
}
export function keyOf(e:OpenKey){return chord(e,shortcutCode(e))}
export const openKeys={file:'Control+KeyO',folder:'Control+Shift+KeyO'};
export function startShortcut(event:OpenKey,bindings=openKeys){
    if(event.defaultPrevented||event.isComposing)return;
    const value=keyOf(event);
    if(value)return bindings.folder===value?'folder':bindings.file===value?'file':undefined;
}
