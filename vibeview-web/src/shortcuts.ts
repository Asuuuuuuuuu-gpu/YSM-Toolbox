type ShortcutKey=Pick<KeyboardEvent,'code'|'key'|'location'>;
type OpenKey=ShortcutKey & Pick<KeyboardEvent,'ctrlKey'|'shiftKey'|'altKey'|'metaKey'|'isComposing'|'defaultPrevented'>;

// WebView2 may receive a key without a scan code. Keep physical bindings
// on other keyboard layouts whenever the browser supplies a usable code.
export function shortcutCode({code,key,location}:ShortcutKey){
    if(code && code!=='Unidentified')return code;
    if(/^[a-z]$/i.test(key))return 'Key'+key.toUpperCase();
    if(key===' ')return 'Space';
    if(key==='Shift'||key==='Control')return key+(location===2?'Right':'Left');
    return key;
}

export function startShortcut(event:OpenKey){
    if(event.defaultPrevented||event.isComposing||shortcutCode(event)!=='KeyO')return;
    if(!event.ctrlKey||event.altKey||event.metaKey)return;
    return event.shiftKey?'folder':'file';
}
